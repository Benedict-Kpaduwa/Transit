import { create } from "zustand";
import { persist } from "zustand/middleware";
import { storageKey } from "@/lib/city";
import { startProgress, type Progress } from "@/lib/guidance";
import type { Coords, TripRoute } from "@/services/api";
import type { Place } from "@/types";

export interface ActiveTrip {
  route: TripRoute;
  destination: Place;
}

interface GuidanceStore {
  trip: ActiveTrip | null;
  progress: Progress;
  /** The last thing announced, so a reload doesn't repeat it. */
  announced: string | null;
  start: (trip: ActiveTrip, location: Coords | null) => void;
  setProgress: (progress: Progress) => void;
  setAnnounced: (key: string) => void;
  stop: () => void;
}

/** Kept across reloads: phones discard background tabs mid-trip. */
export const useGuidanceStore = create<GuidanceStore>()(
  persist(
    (set) => ({
      trip: null,
      progress: startProgress(null),
      announced: null,
      start: (trip, location) =>
        set({ trip, progress: startProgress(location), announced: null }),
      setProgress: (progress) => set({ progress }),
      setAnnounced: (announced) => set({ announced }),
      stop: () => set({ trip: null }),
    }),
    {
      name: storageKey("active-trip"),
      // A trip that should have ended hours ago isn't one to resume.
      merge: (saved, current) => {
        const stored = saved as Partial<GuidanceStore> | undefined;
        const ends = stored?.trip?.route.summary.arrive_at ?? 0;
        return ends + 2 * 3600 > Date.now() / 1000 ? { ...current, ...stored } : current;
      },
    }
  )
);
