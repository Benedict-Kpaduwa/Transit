import { create } from "zustand";
import type { Map as MapboxMap } from "mapbox-gl";
import type { Place, Station } from "@/types";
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
  userLocation: Coords | null;
  setUserLocation: (location: Coords | null) => void;
  trackedVehicle: TrackedVehicle | null;
  setTrackedVehicle: (vehicle: TrackedVehicle | null) => void;
  trackArrival: (arrival: Arrival) => void;
  searchResult: LocationFeature | null;
  setSearchResult: (location: LocationFeature | null) => void;

  /** Trip planner: open state, and a destination handed over from the map. */
  plannerOpen: boolean;
  setPlannerOpen: (open: boolean) => void;
  requestedDestination: Place | null;
  getDirectionsTo: (place: Place) => void;
  clearRequestedDestination: () => void;

  mobileView: "home" | "map";
  setMobileView: (view: "home" | "map") => void;
  mapInstance: MapboxMap | null;
  setMapInstance: (map: MapboxMap | null) => void;
}

export const useMapStore = create<MapStore>((set) => ({
  ...LAYERS_OFF,
  toggleLayer: (layer, on) =>
    set((state) => ({ [layer]: on ?? !state[layer] })),
  resetMap: () =>
    set({
      ...LAYERS_OFF,
      selectedStation: null,
      trackedVehicle: null,
      searchResult: null,
    }),

  baseMap: "default",
  setBaseMap: (baseMap) => set({ baseMap }),

  selectedStation: null,
  setSelectedStation: (selectedStation) => set({ selectedStation }),
  userLocation: null,
  setUserLocation: (userLocation) => set({ userLocation }),
  trackedVehicle: null,
  setTrackedVehicle: (trackedVehicle) => set({ trackedVehicle }),
  trackArrival: (arrival) =>
    set({
      selectedStation: null,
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
  requestedDestination: null,
  getDirectionsTo: (requestedDestination) =>
    set({
      requestedDestination,
      plannerOpen: true,
      mobileView: "map",
      selectedStation: null,
      searchResult: null,
    }),
  clearRequestedDestination: () => set({ requestedDestination: null }),

  mobileView: "home",
  setMobileView: (mobileView) => set({ mobileView }),
  mapInstance: null,
  setMapInstance: (mapInstance) => set({ mapInstance }),
}));
