import type { Line } from "@/lib/city";

export type LngLat = [number, number];

export interface Station {
  name: string;
  coords: LngLat;
  /** Every line that calls there. */
  lines: Line[];
}

export interface TrackLine {
  line: Line;
  coordinates: LngLat[];
}

export interface BusStop {
  id: string;
  name: string;
  code: string;
  coords: LngLat;
  routes: string[];
}

/** A place someone can ask for directions to. */
export interface Place {
  name: string;
  coordinates: LngLat;
}
