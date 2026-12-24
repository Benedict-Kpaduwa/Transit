import mapboxgl from "mapbox-gl";
import * as THREE from "three";
import { vehicleAnimator } from "@/lib/vehicle-animator";
import { loadModel, MODELS, type VehicleType } from "@/lib/map/vehicle-models";

export interface Vehicle3D {
  id: string;
  vehicleType: VehicleType;
  color: string;
}

/** Below this zoom vehicles are 2D markers only. */
export const MIN_3D_ZOOM = 14;

const HALO = new THREE.CircleGeometry(1, 40);
const RING = new THREE.RingGeometry(0.9, 1, 48);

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

  private readonly templates = new Map<VehicleType, THREE.Group>();
  private readonly paintwork = new Map<string, THREE.Material>();
  private readonly nodes = new Map<string, THREE.Group>();
  private vehicles: Vehicle3D[] = [];
  private unsubscribe: (() => void) | null = null;
  private readonly onReady: (type: VehicleType) => void;

  constructor(onReady: (type: VehicleType) => void) {
    this.onReady = onReady;
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8d99a8, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 2.4);
    sun.position.set(-60, -90, 120); // from the south-west, as in Calgary
    this.scene.add(sun);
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
            this.templates.set(type, model);
            this.sync();
            this.onReady(type);
          })
          .catch((error) =>
            // The 2D markers stay up, so this isn't fatal.
            console.warn(`3D ${type} model unavailable`, error)
          );
      }
    }
    // Mapbox only draws when asked; ask while something is moving.
    this.unsubscribe ??= vehicleAnimator.subscribe(() => {
      if (this.map && this.nodes.size && this.map.getZoom() >= MIN_3D_ZOOM) {
        this.map.triggerRepaint();
      }
    });
  }

  setVehicles(vehicles: Vehicle3D[]) {
    this.vehicles = vehicles;
    this.sync();
  }

  private material(key: string, create: () => THREE.Material): THREE.Material {
    let material = this.paintwork.get(key);
    if (!material) this.paintwork.set(key, (material = create()));
    return material;
  }

  private createNode(vehicle: Vehicle3D, template: THREE.Group): THREE.Group {
    const { vehicleType, color } = vehicle;
    const node = new THREE.Group();
    const body = template.clone(true);
    if (vehicleType === "Bus") {
      // The bus model ships unpainted, with gaps and inverted faces.
      const paintwork = this.material(
        `bus:${color}`,
        () =>
          new THREE.MeshStandardMaterial({
            color,
            roughness: 0.65,
            metalness: 0,
            flatShading: true,
            side: THREE.DoubleSide,
          })
      );
      body.traverse((child) => {
        if (child instanceof THREE.Mesh) child.material = paintwork;
      });
    }
    node.add(body);

    // Trains wear Calgary's livery whatever their line, so the line colour
    // goes on the ground around them.
    const radius = MODELS[vehicleType].length * 0.68;
    for (const [geometry, opacity] of [[HALO, 0.25], [RING, 0.95]] as const) {
      const disc = new THREE.Mesh(
        geometry,
        this.material(
          `ground:${color}:${opacity}`,
          () =>
            new THREE.MeshBasicMaterial({
              color,
              transparent: true,
              opacity,
              depthWrite: false,
            })
        )
      );
      disc.scale.setScalar(radius);
      disc.position.z = 0.15;
      disc.renderOrder = -1;
      node.add(disc);
    }
    node.userData = { color, vehicleType };
    return node;
  }

  /** Add, replace and remove nodes to match the current vehicle list. */
  private sync() {
    const wanted = new Set(this.vehicles.map((v) => v.id));
    for (const [id, node] of this.nodes) {
      if (!wanted.has(id)) {
        this.scene.remove(node);
        this.nodes.delete(id);
      }
    }
    for (const vehicle of this.vehicles) {
      const existing = this.nodes.get(vehicle.id);
      if (existing?.userData.color === vehicle.color) continue;
      const template = this.templates.get(vehicle.vehicleType);
      if (!template) continue;
      if (existing) this.scene.remove(existing);
      const node = this.createNode(vehicle, template);
      this.nodes.set(vehicle.id, node);
      this.scene.add(node);
    }
    this.map?.triggerRepaint();
  }

  render(_gl: WebGL2RenderingContext, matrix: number[]) {
    const { map, renderer } = this;
    if (!map || !renderer || !this.nodes.size || map.getZoom() < MIN_3D_ZOOM) return;

    const origin = mapboxgl.MercatorCoordinate.fromLngLat(map.getCenter());
    const unit = origin.meterInMercatorCoordinateUnits();
    const metersPerPixel = 1 / (unit * 512 * 2 ** map.getZoom());

    for (const [id, node] of this.nodes) {
      const position = vehicleAnimator.getPosition(id);
      node.visible = !!position;
      if (!position) continue;
      const at = mapboxgl.MercatorCoordinate.fromLngLat([position.lng, position.lat]);
      node.position.set((at.x - origin.x) / unit, (origin.y - at.y) / unit, 0);
      // Compass bearings run clockwise, rotations about "up" anticlockwise.
      node.rotation.z = -THREE.MathUtils.degToRad(position.bearing ?? 0);
      const { length, minPixels } = MODELS[node.userData.vehicleType as VehicleType];
      node.scale.setScalar(Math.max(1, (minPixels * metersPerPixel) / length));
    }

    this.camera.projectionMatrix
      .fromArray(matrix)
      .multiply(new THREE.Matrix4().makeTranslation(origin.x, origin.y, 0))
      .multiply(new THREE.Matrix4().makeScale(unit, -unit, unit));
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    renderer.resetState();
    // Draw over the buildings: a train hidden behind a tower isn't much use.
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
  }

  onRemove() {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.map = null;
  }

  /** Release GPU resources. The layer can't be used afterwards. */
  dispose() {
    this.onRemove();
    this.scene.clear();
    this.nodes.clear();
    this.paintwork.forEach((material) => material.dispose());
    this.paintwork.clear();
    this.renderer?.dispose();
    this.renderer = null;
  }
}
