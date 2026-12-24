const RAD = Math.PI / 180;

export interface SunPosition {
  /** Degrees above the horizon; negative at night. */
  altitude: number;
  /** Degrees clockwise from north. */
  azimuth: number;
}

/** Where the sun is, to within about a degree (NOAA's low-precision formulas). */
export function sunPosition(date: Date, lat: number, lng: number): SunPosition {
  const days = date.getTime() / 86_400_000 - 10_957.5; // since noon, 1 Jan 2000 UTC
  const anomaly = (357.529 + 0.98560028 * days) * RAD;
  const longitude =
    (280.459 + 0.98564736 * days + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) *
    RAD;
  const tilt = 23.439 * RAD;
  const declination = Math.asin(Math.sin(tilt) * Math.sin(longitude));
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(longitude), Math.cos(longitude));
  const sidereal = (280.46062 + 360.98564737 * days + lng) * RAD;
  const hour = sidereal - ascension;
  const phi = lat * RAD;
  const altitude = Math.asin(
    Math.sin(phi) * Math.sin(declination) +
      Math.cos(phi) * Math.cos(declination) * Math.cos(hour)
  );
  const azimuth = Math.atan2(
    -Math.cos(declination) * Math.sin(hour),
    Math.sin(declination) * Math.cos(phi) -
      Math.cos(declination) * Math.sin(phi) * Math.cos(hour)
  );
  return { altitude: altitude / RAD, azimuth: ((azimuth / RAD) % 360 + 360) % 360 };
}
