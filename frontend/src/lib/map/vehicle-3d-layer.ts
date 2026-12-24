import mapboxgl from "mapbox-gl";
import * as THREE from "three";
import { MAP_CONSTANTS } from "@/lib/mapbox/constants";
import {
  BUS_LENGTH,
  CAR_BOGIE,
  CAR_PITCH,
  LIVERY,
  loadModel,
  MIN_PIXELS,
  TRAIN_CARS,
  type Model,
  type VehicleType,
} from "@/lib/map/vehicle-models";
import { sunPosition } from "@/lib/sun";
import { vehicleAnimator, type AnimatedPosition } from "@/lib/vehicle-animator";

export interface Vehicle3D {
  id: string;
  vehicleType: VehicleType;
  color: string;
}

/**
 * Below this zoom vehicles are 2D markers only. Further out, models have to be
 * drawn many times life size to be seen, and downtown becomes a pile of buses.
 */
export const MIN_3D_ZOOM = 15;
/** Headlights light up the road only where they are near life size. */
const BEAM_ZOOM = 16;

const TRAIN_LENGTH = CAR_PITCH * TRAIN_CARS;
const RAD = Math.PI / 180;

/**
 * Many copies of one model, drawn together. However many vehicles there are,
 * the GPU gets one draw call per material rather than several per vehicle.
 */
class Batch {
  private capacity = 0;
  private count = 0;
  private matrices!: THREE.InstancedBufferAttribute;
  private colors!: THREE.InstancedBufferAttribute;
  private readonly meshes: THREE.InstancedMesh[];

  constructor(
    scene: THREE.Scene,
    parts: Array<{ geometry: THREE.BufferGeometry; material: THREE.Material; tinted?: boolean }>,
    renderOrder = 0
  ) {
    this.meshes = parts.map(({ geometry, material, tinted }) => {
      const mesh = new THREE.InstancedMesh(geometry, material, 0);
      mesh.frustumCulled = false; // vehicles are culled one by one instead
      mesh.renderOrder = renderOrder;
      mesh.userData.tinted = tinted;
      scene.add(mesh);
      return mesh;
    });
    this.grow(32);
  }

  private grow(capacity: number) {
    const matrices = new Float32Array(capacity * 16);
    const colors = new Float32Array(capacity * 3);
    if (this.capacity) {
      matrices.set(this.matrices.array);
      colors.set(this.colors.array);
    }
    this.capacity = capacity;
    // The parts of a model share their placement.
    this.matrices = new THREE.InstancedBufferAttribute(matrices, 16);
    this.colors = new THREE.InstancedBufferAttribute(colors, 3);
    this.matrices.setUsage(THREE.DynamicDrawUsage);
    this.colors.setUsage(THREE.DynamicDrawUsage);
    for (const mesh of this.meshes) {
      mesh.dispose(); // frees the old buffers
      mesh.instanceMatrix = this.matrices;
      if (mesh.userData.tinted) mesh.instanceColor = this.colors;
    }
  }

  reset() {
    this.count = 0;
  }

  add(matrix: THREE.Matrix4, color: THREE.Color) {
    if (this.count === this.capacity) this.grow(this.capacity * 2);
    matrix.toArray(this.matrices.array, this.count * 16);
    color.toArray(this.colors.array, this.count * 3);
    this.count++;
  }

  commit() {
    this.matrices.needsUpdate = true;
    this.colors.needsUpdate = true;
    for (const mesh of this.meshes) {
      mesh.count = this.count;
      mesh.visible = this.count > 0;
    }
  }

  dispose() {
    this.meshes.forEach((mesh) => {
      mesh.removeFromParent();
      mesh.dispose();
    });
  }
}

/** A pool of light on the road, fading out ahead of the lamps at `front`. */
function beamGeometry(front: number): THREE.BufferGeometry {
  const rows = [
    [0, 0.9, 0.75],
    [6, 2.4, 0.4],
    [14, 4, 0.12],
    [22, 5, 0],
  ];
  const positions: number[] = [];
  const colors: number[] = [];
  const index: number[] = [];
  rows.forEach(([ahead, width, light], i) => {
    for (const [side, strength] of [[-1, 0], [0, 1], [1, 0]]) {
      positions.push(side * width, front + ahead, 0.2);
      // Additive blending, so black is no light at all.
      const level = light * (i ? strength : Math.max(strength, 0.4));
      colors.push(level, level * 0.93, level * 0.75);
    }
    if (i) {
      const a = (i - 1) * 3;
      for (const k of [a, a + 1]) index.push(k, k + 1, k + 4, k, k + 4, k + 3);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(index);
  return geometry;
}

const onGround = (geometry: THREE.BufferGeometry, y = 0) => geometry.translate(0, y, 0.15);
const ground = (opacity: number) =>
  new THREE.MeshBasicMaterial({ transparent: true, opacity, depthWrite: false });

/**
 * Draws vehicles as 3D models inside Mapbox's own WebGL scene.
 *
 * The three.js world is measured in metres east/north/up from the centre of
 * the current view. Mapbox's own space is a 0..1 square covering the Earth
 * with y pointing south: drawing in it directly mirrors every model and runs
 * out of float precision at street level, which shows up as shaking.
 */
export class Vehicle3DLayer implements mapboxgl.CustomLayerInterface {
  readonly id = "vehicles-3d";
  readonly type = "custom" as const;
  readonly renderingMode = "3d" as const;

  private map: mapboxgl.Map | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private readonly camera = new THREE.Camera();
  private readonly scene = new THREE.Scene();
  private readonly sky = new THREE.HemisphereLight();
  private readonly sun = new THREE.DirectionalLight();

  private readonly batches: Partial<Record<string, Batch>> = {};
  private readonly beams = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  private readonly glass: THREE.MeshStandardMaterial[] = [];
  private darkMap = true;
  private beamsOn = false;
  private litAt = 0;

  private vehicles: Array<Vehicle3D & { paint: THREE.Color }> = [];
  private unsubscribe: (() => void) | null = null;
  private readonly onReady: (type: VehicleType) => void;

  constructor(onReady: (type: VehicleType) => void) {
    this.onReady = onReady;
    this.scene.add(this.sky, this.sun);
  }

  onAdd(map: mapboxgl.Map, gl: WebGL2RenderingContext) {
    this.map = map;
    // The same layer is re-added after every style change; keep its renderer.
    if (!this.renderer) {
      this.renderer = new THREE.WebGLRenderer({
        canvas: map.getCanvas(),
        context: gl,
        antialias: true,
      });
      this.renderer.autoClear = false;
      for (const type of ["CTrain", "Bus"] as const) {
        loadModel(type)
          .then((model) => {
            if (!this.renderer) return;
            this.addModel(type, model);
            this.onReady(type);
            this.map?.triggerRepaint();
          })
          .catch((error) =>
            // The 2D markers stay up, so this isn't fatal.
            console.warn(`3D ${type} model unavailable`, error)
          );
      }
    }
    // Mapbox only draws when asked; ask while something is moving.
    this.unsubscribe ??= vehicleAnimator.subscribe(() => {
      if (this.map && this.vehicles.length && this.map.getZoom() >= MIN_3D_ZOOM) {
        this.map.triggerRepaint();
      }
    });
  }

  private addModel(type: VehicleType, model: Model) {
    for (const [name, parts] of Object.entries(model)) {
      this.batches[name] = new Batch(
        this.scene,
        parts.map((p) => ({ ...p, tinted: p.material.name === LIVERY }))
      );
      for (const { material } of parts) {
        if (material.name === "Glass" && material instanceof THREE.MeshStandardMaterial) {
          material.emissive.set("#ffd7a1");
          this.glass.push(material);
        }
      }
    }
    // Route colour on the ground. Trains wear Calgary's livery whatever their
    // line, so it's the only thing that tells a Red Line train from a Blue one.
    const radius = BUS_LENGTH * 0.68;
    const marks =
      type === "Bus"
        ? [
            [new THREE.CircleGeometry(radius, 40), 0.25] as const,
            [new THREE.RingGeometry(radius * 0.9, radius, 48), 0.95] as const,
          ]
        : [[new THREE.PlaneGeometry(4.6, CAR_PITCH / 2), 0.7] as const];
    this.batches[`${type}Ground`] = new Batch(
      this.scene,
      marks.map(([geometry, opacity]) => ({
        geometry: onGround(geometry, type === "Bus" ? 0 : CAR_PITCH / 4),
        material: ground(opacity),
        tinted: true,
      })),
      -2
    );
    this.batches[`${type}Beam`] = new Batch(
      this.scene,
      [{ geometry: beamGeometry(type === "Bus" ? 6.2 : 13.2), material: this.beams }],
      -1
    );
    this.litAt = 0; // the new glass needs lighting too
  }

  setVehicles(vehicles: Vehicle3D[]) {
    this.vehicles = vehicles.map((v) => ({ ...v, paint: new THREE.Color(v.color) }));
    this.map?.triggerRepaint();
  }

  /** On a pale map, full night would leave black vehicles on white streets. */
  setDarkMap(dark: boolean) {
    this.darkMap = dark;
    this.litAt = 0;
    this.map?.triggerRepaint();
  }

  /** Light the scene the way Calgary is lit right now. */
  private light() {
    const now = Date.now();
    if (now - this.litAt < 60_000) return;
    this.litAt = now;
    const { lat, lng } = mapboxgl.LngLat.convert(MAP_CONSTANTS.CENTER);
    const { altitude, azimuth } = sunPosition(new Date(now), lat, lng);
    // 0 in full daylight, 1 once twilight is over.
    const dusk = THREE.MathUtils.clamp((6 - altitude) / 12, 0, 1);
    const night = this.darkMap ? dusk : dusk * 0.4;
    const low = THREE.MathUtils.clamp(1 - Math.abs(altitude - 2) / 10, 0, 1);
    this.beamsOn = this.darkMap && dusk > 0;
    this.sky.color.set("#ffffff").lerp(new THREE.Color("#8fa3d6"), night);
    this.sky.groundColor.set("#8d99a8").lerp(new THREE.Color("#2b3348"), night);
    this.sky.intensity = THREE.MathUtils.lerp(2.2, 1.1, night);
    this.sun.color
      .set("#ffffff")
      .lerp(new THREE.Color("#ffb066"), low * 0.8)
      .lerp(new THREE.Color("#a9bcf5"), night);
    this.sun.intensity = THREE.MathUtils.lerp(2.4, 0.5, night);
    // After dark this is moonlight, from wherever the sun isn't.
    const height = Math.max(20, Math.abs(altitude)) * RAD;
    this.sun.position.set(
      Math.sin(azimuth * RAD) * Math.cos(height),
      Math.cos(azimuth * RAD) * Math.cos(height),
      Math.sin(height)
    );
    this.beams.opacity = dusk * 0.7;
    for (const material of this.glass) material.emissiveIntensity = night * 0.25;
  }

  render(_gl: WebGL2RenderingContext, matrix: number[]) {
    const { map, renderer, batches } = this;
    if (!map || !renderer || !this.vehicles.length || map.getZoom() < MIN_3D_ZOOM) return;
    this.light();

    const origin = mapboxgl.MercatorCoordinate.fromLngLat(map.getCenter());
    const unit = origin.meterInMercatorCoordinateUnits();
    const metersPerPixel = 1 / (unit * 512 * 2 ** map.getZoom());

    this.camera.projectionMatrix
      .fromArray(matrix)
      .multiply(new THREE.Matrix4().makeTranslation(origin.x, origin.y, 0))
      .multiply(new THREE.Matrix4().makeScale(unit, -unit, unit));
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    const view = new THREE.Frustum().setFromProjectionMatrix(this.camera.projectionMatrix);

    const toLocal = ({ lng, lat }: { lng: number; lat: number }, out: THREE.Vector3) => {
      const at = mapboxgl.MercatorCoordinate.fromLngLat([lng, lat]);
      return out.set((at.x - origin.x) / unit, (origin.y - at.y) / unit, 0);
    };
    const beams = this.beamsOn && map.getZoom() >= BEAM_ZOOM;
    const place = (name: string, matrix: THREE.Matrix4, color: THREE.Color) =>
      batches[name]?.add(matrix, color);

    for (const batch of Object.values(batches)) batch?.reset();
    const bounds = new THREE.Sphere();
    const pose = new THREE.Matrix4();
    for (const { id, vehicleType, paint } of this.vehicles) {
      const position = vehicleAnimator.getPosition(id);
      if (!position) continue;
      const length = vehicleType === "Bus" ? BUS_LENGTH : TRAIN_LENGTH;
      const scale = Math.max(1, (MIN_PIXELS[vehicleType] * metersPerPixel) / length);
      toLocal(position, bounds.center);
      bounds.radius = length * scale;
      if (!view.intersectsSphere(bounds)) continue;

      if (vehicleType === "Bus") {
        // Compass bearings run clockwise, rotations about "up" anticlockwise.
        setPose(pose, bounds.center, -(position.bearing ?? 0) * RAD, scale);
        place("Bus", pose, paint);
        place("BusGround", pose, paint);
        if (beams) place("BusBeam", pose, paint);
        continue;
      }
      this.placeTrain(position, bounds.center, scale, toLocal, (name, turn, at) => {
        if (name === "CTrainBeam" && !beams) return;
        place(name, setPose(pose, at, turn, scale), paint);
      });
    }
    for (const batch of Object.values(batches)) batch?.commit();

    renderer.resetState();
    // Draw over the buildings: a train hidden behind a tower isn't much use.
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
  }

  /** Lay each car along the track, bent at its joint. */
  private placeTrain(
    position: AnimatedPosition,
    middle: THREE.Vector3,
    scale: number,
    toLocal: (at: { lng: number; lat: number }, out: THREE.Vector3) => THREE.Vector3,
    place: (name: string, turn: number, at: THREE.Vector3) => void
  ) {
    const { track } = position;
    const heading = (position.bearing ?? 0) * RAD;
    const pointAt = (offset: number) =>
      track
        ? toLocal(track.path.at(track.distance + offset * scale), new THREE.Vector3())
        : new THREE.Vector3(Math.sin(heading), Math.cos(heading), 0)
            .multiplyScalar(offset * scale)
            .add(middle);
    const facing = (from: THREE.Vector3, to: THREE.Vector3) =>
      Math.atan2(-(to.x - from.x), to.y - from.y);

    for (let car = 0; car < TRAIN_CARS; car++) {
      const offset = (car - (TRAIN_CARS - 1) / 2) * CAR_PITCH;
      const joint = pointAt(offset);
      const ahead = pointAt(offset + CAR_BOGIE);
      const behind = pointAt(offset - CAR_BOGIE);
      const front = facing(joint, ahead);
      const back = facing(joint, behind);
      for (const turn of [front, back]) {
        place("TrainEnd", turn, joint);
        place("CTrainGround", turn, joint);
      }
      place("TrainJoint", facing(behind, ahead), joint);
      place("TrainPantograph", front, joint);
      if (car === TRAIN_CARS - 1) place("CTrainBeam", front, joint);
    }
  }

  onRemove() {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.map = null;
  }

  /** Release GPU resources. The layer can't be used afterwards. */
  dispose() {
    this.onRemove();
    Object.values(this.batches).forEach((batch) => batch?.dispose());
    this.beams.dispose();
    this.renderer?.dispose();
    this.renderer = null;
  }
}

function setPose(out: THREE.Matrix4, at: THREE.Vector3, turn: number, scale: number) {
  return out.makeRotationZ(turn).scale(new THREE.Vector3(scale, scale, scale)).setPosition(at);
}
