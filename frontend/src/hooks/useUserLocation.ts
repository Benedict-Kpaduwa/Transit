import { useCallback, useEffect, useState } from "react";
import { useMapStore } from "@/stores/useMapStore";
import type { Coords } from "@/services/api";

const MESSAGES: Record<number, string> = {
  1: "Location is blocked. Allow it in your browser's site settings.",
  2: "Location unavailable",
  3: "Location request timed out",
};

/** Browser geolocation. The result is shared through the map store. */
export function useUserLocation() {
  const setUserLocation = useMapStore((s) => s.setUserLocation);
  const [isLocating, setIsLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(null), 6000);
    return () => clearTimeout(timer);
  }, [error]);

  const locate = useCallback(
    (onFound?: (location: Coords) => void) => {
      if (!("geolocation" in navigator)) {
        setError("Geolocation is not supported by your browser");
        return;
      }
      setError(null);
      setIsLocating(true);
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          const location = { lng: coords.longitude, lat: coords.latitude };
          setIsLocating(false);
          setUserLocation(location);
          onFound?.(location);
        },
        ({ code }) => {
          setIsLocating(false);
          setError(MESSAGES[code] ?? "Couldn't get your location");
        },
        { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 }
      );
    },
    [setUserLocation]
  );

  return { isLocating, error, clearError: () => setError(null), locate };
}

/** Ask once when the app opens. Nobody requested it, so failures stay quiet. */
export function useInitialLocation() {
  const setUserLocation = useMapStore((s) => s.setUserLocation);
  useEffect(() => {
    navigator.geolocation?.getCurrentPosition(
      ({ coords }) => setUserLocation({ lng: coords.longitude, lat: coords.latitude }),
      () => {},
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 }
    );
  }, [setUserLocation]);
}
