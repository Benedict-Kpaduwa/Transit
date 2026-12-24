import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

export type VehicleType = "CTrain" | "Bus";

interface ModelSpec {
  url: string;
  /** Real length in metres. */
  length: number;
  /** Turn (radians, about the up axis) that makes the model face north. */
  heading: number;
  /** Never drawn shorter than this on screen, so it stays findable. */
  minPixels: number;
}

export const MODELS: Record<VehicleType, ModelSpec> = {
  // One light-rail car, modelled along Z and symmetric end to end.
  CTrain: { url: "/models/train.glb", length: 27, heading: 0, minPixels: 90 },
  // Modelled along X with the windscreen at −X, i.e. facing west.
  Bus: { url: "/models/bus.glb", length: 12, heading: -Math.PI / 2, minPixels: 56 },
};

/**
 * Wrap a glTF scene so that it is `length` metres long, centred on the
 * origin, standing on z = 0 and facing north, in a right-handed
 * east/north/up space. Callers can then move, turn and scale the wrapper
 * without disturbing any of that.
 */
function normalize(scene: THREE.Object3D, spec: ModelSpec): THREE.Group {
  scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(scene);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());

  const centered = new THREE.Group();
  centered.position.set(-center.x, -box.min.y, -center.z);
  centered.add(scene);

  const upright = new THREE.Group(); // glTF is Y-up
  upright.rotation.x = Math.PI / 2;
  upright.scale.setScalar(spec.length / Math.max(size.x, size.z));
  upright.add(centered);

  const facing = new THREE.Group();
  facing.rotation.z = spec.heading;
  facing.add(upright);

  const model = new THREE.Group();
  model.add(facing);
  return model;
}

const cache = new Map<VehicleType, Promise<THREE.Group>>();

/** The template for a vehicle type. Clone it; geometry stays shared. */
export function loadModel(type: VehicleType): Promise<THREE.Group> {
  let model = cache.get(type);
  if (!model) {
    const spec = MODELS[type];
    model = new GLTFLoader()
      .loadAsync(spec.url)
      .then((gltf) => normalize(gltf.scene, spec));
    // A failed download shouldn't be remembered.
    model.catch(() => cache.delete(type));
    cache.set(type, model);
  }
  return model;
}
