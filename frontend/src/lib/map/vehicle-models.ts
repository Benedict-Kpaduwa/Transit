import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

export type VehicleType = "CTrain" | "Bus";

/**
 * Built by scripts/build_vehicle_models.py: in metres, on the ground, facing
 * north. The train comes in parts, placed relative to the joint in the middle
 * of a car.
 */
const URLS: Record<VehicleType, string> = {
  CTrain: "/models/train.glb",
  Bus: "/models/bus.glb",
};

export const BUS_LENGTH = 12.6;
/**
 * The city doesn't publish how long each train is. Three cars is the usual
 * length, so that is what every train is drawn with.
 */
export const TRAIN_CARS = 3;
/** Joint to joint, coupled. */
export const CAR_PITCH = 27;
/** From the joint to the wheels at each end of a car. */
export const CAR_BOGIE = 9.2;

/** Never drawn shorter than this on screen, so a vehicle stays findable. */
export const MIN_PIXELS: Record<VehicleType, number> = { CTrain: 170, Bus: 64 };

/** The parts of a model that are repainted in the route's colour. */
export const LIVERY = "Livery";

export interface ModelPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}

/** Meshes by name ("Bus", "TrainEnd"...), each a list of single-material parts. */
export type Model = Record<string, ModelPart[]>;

function takeApart(scene: THREE.Object3D): Model {
  const model: Model = {};
  const upright = new THREE.Matrix4().makeRotationX(Math.PI / 2); // glTF is Y-up
  scene.updateMatrixWorld(true);
  scene.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const geometry = child.geometry.clone();
    geometry.applyMatrix4(new THREE.Matrix4().multiplyMatrices(upright, child.matrixWorld));
    let material: THREE.Material = child.material;
    if (material.name === "Lights") {
      // Lamps and signs glow whatever the lighting.
      material = new THREE.MeshBasicMaterial({ name: "Lights", vertexColors: true });
    } else if (material.name === LIVERY) {
      // White, so that each instance's own colour shows.
      material = new THREE.MeshStandardMaterial({ name: LIVERY, roughness: 0.5 });
    }
    // Several materials make a mesh into a group named after it.
    const named = /^(Bus|Train[A-Z][a-z]+)/;
    const name = [child, child.parent].map((o) => o?.name.match(named)?.[0]).find(Boolean);
    if (name) (model[name] ??= []).push({ geometry, material });
  });
  return model;
}

const cache = new Map<VehicleType, Promise<Model>>();

export function loadModel(type: VehicleType): Promise<Model> {
  let model = cache.get(type);
  if (!model) {
    model = new GLTFLoader().loadAsync(URLS[type]).then((gltf) => takeApart(gltf.scene));
    // A failed download shouldn't be remembered.
    model.catch(() => cache.delete(type));
    cache.set(type, model);
  }
  return model;
}
