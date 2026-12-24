export type LngLat = [number, number];

export interface Station {
  name: string;
  coords: LngLat;
  line: "Red" | "Blue";
  /** Served by both lines (the downtown 7 Avenue stations). */
  shared: boolean;
  order: number;
}

export interface TrackLine {
  line: "Red" | "Blue";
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
