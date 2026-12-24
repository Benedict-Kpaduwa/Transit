import { create } from "zustand";
import type { Map as MapboxMap } from "mapbox-gl";
import type { SharedView } from "@/lib/share-link";
import type { BusStop, Place, Station } from "@/types";
import type { Arrival, Coords } from "@/services/api";
import type { LocationFeature } from "@/lib/mapbox/utils";

export type BaseMap = "default" | "satellite" | "terrain";

export interface TrackedVehicle {
  tripId: string;
  vehicleType: "CTrain" | "Bus";
  label: string;
  headsign: string;
  color: string;
}

/** Only the destination is needed; the rest falls back to "from here, now". */
export type RequestedTrip = Pick<TripView, "to"> & Partial<TripView>;
type TripView = Extract<SharedView, { kind: "trip" }>;

const LAYERS_OFF = {
  showLiveBuses: false,
  showLiveTrains: false,
  showBusStops: false,
  showTrainLines: false,
};

type LayerKey = keyof typeof LAYERS_OFF;

interface MapStore extends Record<LayerKey, boolean> {
  toggleLayer: (layer: LayerKey, on?: boolean) => void;
  resetMap: () => void;

  baseMap: BaseMap;
  setBaseMap: (baseMap: BaseMap) => void;

  selectedStation: Station | null;
  setSelectedStation: (station: Station | null) => void;
  selectedStop: BusStop | null;
  setSelectedStop: (stop: BusStop | null) => void;
  userLocation: Coords | null;
  setUserLocation: (location: Coords | null) => void;
  trackedVehicle: TrackedVehicle | null;
  setTrackedVehicle: (vehicle: TrackedVehicle | null) => void;
  trackArrival: (arrival: Arrival) => void;
  searchResult: LocationFeature | null;
  setSearchResult: (location: LocationFeature | null) => void;

  /** Trip planner: open state, and a trip handed over from the map or a link. */
  plannerOpen: boolean;
  setPlannerOpen: (open: boolean) => void;
  requestedTrip: RequestedTrip | null;
  getDirectionsTo: (place: Place) => void;
  openTrip: (trip: RequestedTrip) => void;
  clearRequestedTrip: () => void;

  mobileView: "home" | "map";
  setMobileView: (view: "home" | "map") => void;
  mapInstance: MapboxMap | null;
  setMapInstance: (map: MapboxMap | null) => void;
}

export const useMapStore = create<MapStore>((set, get) => ({
  ...LAYERS_OFF,
  toggleLayer: (layer, on) =>
    set((state) => ({ [layer]: on ?? !state[layer] })),
  resetMap: () =>
    set({
      ...LAYERS_OFF,
      selectedStation: null,
      selectedStop: null,
      trackedVehicle: null,
      searchResult: null,
    }),

  baseMap: "default",
  setBaseMap: (baseMap) => set({ baseMap }),

  selectedStation: null,
  setSelectedStation: (selectedStation) =>
    set(selectedStation ? { selectedStation, selectedStop: null } : { selectedStation }),
  selectedStop: null,
  setSelectedStop: (selectedStop) =>
    set(selectedStop ? { selectedStop, selectedStation: null } : { selectedStop }),
  userLocation: null,
  setUserLocation: (userLocation) => set({ userLocation }),
  trackedVehicle: null,
  setTrackedVehicle: (trackedVehicle) => set({ trackedVehicle }),
  trackArrival: (arrival) =>
    set({
      selectedStation: null,
      selectedStop: null,
      trackedVehicle: {
        tripId: arrival.trip_id,
        vehicleType: arrival.vehicle_type,
        label: arrival.line ?? arrival.route_short_name,
        headsign: arrival.headsign,
        color: arrival.color,
      },
    }),
  searchResult: null,
  setSearchResult: (searchResult) => set({ searchResult }),

  plannerOpen: false,
  setPlannerOpen: (plannerOpen) => set({ plannerOpen }),
  requestedTrip: null,
  getDirectionsTo: (to) => get().openTrip({ to }),
  openTrip: (requestedTrip) =>
    set({
      requestedTrip,
      plannerOpen: true,
      mobileView: "map",
      selectedStation: null,
      selectedStop: null,
      searchResult: null,
    }),
  clearRequestedTrip: () => set({ requestedTrip: null }),

  mobileView: "home",
  setMobileView: (mobileView) => set({ mobileView }),
  mapInstance: null,
  setMapInstance: (mapInstance) => set({ mapInstance }),
}));
