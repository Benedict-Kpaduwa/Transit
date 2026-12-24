import { create } from "zustand";
import { persist } from "zustand/middleware";
import { storageKey } from "@/lib/city";
import type { Timetable } from "@/services/api";
import type { LngLat, Place } from "@/types";

export interface SavedStop {
  kind: "station" | "stop";
  /** A stop id, or a station's name. */
  id: string;
  name: string;
  coords: LngLat;
}

export interface SavedRoute {
  route: string;
  label: string;
  color: string;
}

interface SavedStore {
  home: Place | null;
  work: Place | null;
  stops: SavedStop[];
  /** Routes to be warned about. */
  routes: SavedRoute[];
  /** Alerts already announced, so nobody hears about one twice. */
  seenAlerts: string[];
  stepFree: boolean;
  setPlace: (slot: "home" | "work", place: Place | null) => void;
  toggleStop: (stop: SavedStop) => void;
  toggleRoute: (route: SavedRoute) => void;
  markAlertsSeen: (ids: string[]) => void;
  setStepFree: (stepFree: boolean) => void;
}

const toggled = <T,>(list: T[], item: T, same: (a: T) => boolean) =>
  list.some(same) ? list.filter((x) => !same(x)) : [...list, item];

/** The rider's own things. They live in this browser and go nowhere else. */
export const useSavedStore = create<SavedStore>()(
  persist(
    (set) => ({
      home: null,
      work: null,
      stops: [],
      routes: [],
      seenAlerts: [],
      stepFree: false,
      setPlace: (slot, place) => set({ [slot]: place }),
      toggleStop: (stop) =>
        set(({ stops }) => ({
          stops: toggled(stops, stop, (s) => s.kind === stop.kind && s.id === stop.id),
        })),
      toggleRoute: (route) =>
        set(({ routes }) => ({
          routes: toggled(routes, route, (r) => r.route === route.route),
        })),
      markAlertsSeen: (seenAlerts) => set({ seenAlerts }),
      setStepFree: (stepFree) => set({ stepFree }),
    }),
    { name: storageKey("saved") }
  )
);

export const useIsSaved = (kind: SavedStop["kind"], id: string) =>
  useSavedStore((s) => s.stops.some((x) => x.kind === kind && x.id === id));

/** Timetables of saved stops, for when there's no connection. */
interface TimetableStore {
  tables: Record<string, Timetable & { savedAt: number }>;
  keep: (key: string, table: Timetable) => void;
  prune: (keys: string[]) => void;
}

export const stopKey = (stop: Pick<SavedStop, "kind" | "id">) => `${stop.kind}:${stop.id}`;

export const useTimetableStore = create<TimetableStore>()(
  persist(
    (set) => ({
      tables: {},
      keep: (key, table) =>
        set(({ tables }) => ({ tables: { ...tables, [key]: { ...table, savedAt: Date.now() } } })),
      prune: (keys) =>
        set(({ tables }) => ({
          tables: Object.fromEntries(Object.entries(tables).filter(([k]) => keys.includes(k))),
        })),
    }),
    { name: storageKey("timetables") }
  )
);
