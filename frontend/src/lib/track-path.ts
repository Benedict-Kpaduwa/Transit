const M_PER_DEG_LAT = 111_320;
/** Headings are read across this much track, so vertices don't make them jump. */
const HEADING_SPAN_M = 8;

export interface PathPoint {
  lng: number;
  lat: number;
}

/** A line on the map that can be asked "where is 1,250 metres along?" */
export class TrackPath {
  private readonly coordinates: [number, number][];
  private readonly distances: number[];

  constructor(coordinates: [number, number][], distances: number[]) {
    this.coordinates = coordinates;
    this.distances = distances;
  }

  /** Runs on straight past either end, so a train can overhang a terminus. */
  at(distance: number): PathPoint {
    const { coordinates, distances } = this;
    let lo = 0;
    let hi = distances.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (distances[mid] <= distance) lo = mid;
      else hi = mid;
    }
    const span = distances[hi] - distances[lo];
    const t = span > 0 ? (distance - distances[lo]) / span : 0;
    const [aLng, aLat] = coordinates[lo];
    const [bLng, bLat] = coordinates[hi];
    return { lng: aLng + (bLng - aLng) * t, lat: aLat + (bLat - aLat) * t };
  }

  /** Degrees clockwise from north, facing along the line. */
  heading(distance: number): number {
    return headingBetween(
      this.at(distance - HEADING_SPAN_M),
      this.at(distance + HEADING_SPAN_M)
    );
  }
}

export function headingBetween(a: PathPoint, b: PathPoint): number {
  const east = (b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180);
  const north = b.lat - a.lat;
  return ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360;
}

export function metersBetween(a: PathPoint, b: PathPoint): number {
  const east = (b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(east, b.lat - a.lat) * M_PER_DEG_LAT;
}
