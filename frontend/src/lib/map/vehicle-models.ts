import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

export type VehicleType = "CTrain" | "Bus";

interface ModelSpec {
  url: string;
  /** Length in metres, as modelled. */
  length: number;
  /** Never drawn shorter than this on screen, so it stays findable. */
  minPixels: number;
}

/** Built by scripts/build_vehicle_models.py: in metres, on the ground, facing north. */
export const MODELS: Record<VehicleType, ModelSpec> = {
  CTrain: { url: "/models/train.glb", length: 26.8, minPixels: 100 },
  Bus: { url: "/models/bus.glb", length: 12.6, minPixels: 64 },
};

/** The parts of a model that are repainted in the route's colour. */
export const LIVERY = "Livery";

function prepare(scene: THREE.Object3D): THREE.Group {
  scene.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    // Lamps and signs glow whatever the lighting.
    if (child.material.name === "Lights") {
      child.material = new THREE.MeshBasicMaterial({ vertexColors: true });
    }
  });
  const model = new THREE.Group();
  model.rotation.x = Math.PI / 2; // glTF is Y-up; the map is Z-up
  model.add(scene);
  const template = new THREE.Group();
  template.add(model);
  return template;
}

const cache = new Map<VehicleType, Promise<THREE.Group>>();

/** The template for a vehicle type. Clone it; geometry stays shared. */
export function loadModel(type: VehicleType): Promise<THREE.Group> {
  let model = cache.get(type);
  if (!model) {
    const spec = MODELS[type];
    model = new GLTFLoader()
      .loadAsync(spec.url)
      .then((gltf) => prepare(gltf.scene));
    // A failed download shouldn't be remembered.
    model.catch(() => cache.delete(type));
    cache.set(type, model);
  }
  return model;
}
