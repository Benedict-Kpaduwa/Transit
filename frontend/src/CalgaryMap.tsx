import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import Map from "@/components/Map";
import { RefreshCw, ArrowLeft, Navigation } from "lucide-react";
import SplashScreen from "@/components/shared/splash-screen";
import OfflineScreen from "@/components/shared/offline-screen";
import ErrorScreen from "@/components/shared/error-screen";
import { useStations, useTracks } from "@/hooks/queries";
import { useInitialLocation } from "@/hooks/useUserLocation";
import { useOpenLink } from "@/hooks/useSharedLink";
import { useOfflineTimetables, useRouteAlerts } from "@/hooks/useSavedThings";
import { useSavedStore } from "@/stores/useSavedStore";
import { useMapStore } from "@/stores/useMapStore";
import { MobileHome } from "@/components/mobile-home";
import MapSearch from "@/components/map/map-search";
import { useIsMobile } from "@/hooks/use-mobile";
import type { TrackLine } from "@/types";

const NO_TRACKS: TrackLine[] = [];

const CalgaryMap = () => {
  const isMobile = useIsMobile();
  const queryClient = useQueryClient();
  const [isRefreshing, setIsRefreshing] = useState(false);
  const refresh = async () => {
    setIsRefreshing(true);
    await queryClient.invalidateQueries();
    setIsRefreshing(false);
  };
  const stationsQuery = useStations();
  const tracksQuery = useTracks();
  const { data: stations, error } = stationsQuery;
  const {
    selectedStation,
    selectedStop,
    trackedVehicle,
    mobileView,
    setMobileView,
    resetMap,
  } = useMapStore();
  useInitialLocation();
  const hasSavedStops = useSavedStore((s) => s.stops.length > 0);
  useOpenLink();
  useOfflineTimetables();
  useRouteAlerts();

  // Following a train or opening a station from the home screen shows the map.
  useEffect(() => {
    if (selectedStation || selectedStop || trackedVehicle) setMobileView("map");
  }, [selectedStation, selectedStop, trackedVehicle, setMobileView]);

  const uniqueStations = useMemo(() => {
    const { red = [], blue = [] } = stations ?? {};
    return [...red, ...blue.filter((s) => !s.shared)];
  }, [stations]);

  if (stationsQuery.isLoading || tracksQuery.isLoading) {
    return (
      <SplashScreen
        steps={[
          { label: "Loading station data", done: !!stations },
          { label: "Fetching train lines", done: !!tracksQuery.data },
        ]}
      />
    );
  }

  if (error) {
    if (hasSavedStops) return <OfflineScreen onRetry={refresh} retrying={isRefreshing} />;
    return (
      <ErrorScreen
        error={error.message}
        handleRefresh={refresh}
        refreshing={isRefreshing}
      />
    );
  }

  return (
    <div className="relative flex flex-col lg:flex-row h-dvh w-full bg-zinc-950 overflow-hidden animate-in fade-in duration-500">
      {/* Mobile "home" dashboard — a sheet over the map; slides down to
          reveal the map, slides back up to return. */}
      {isMobile && <MobileHome open={mobileView === "home"} />}

      {/* Mobile Header - Always visible when Map is active on mobile */}
      {isMobile && mobileView === "map" && (
        <div className="lg:hidden shrink-0 relative scroll-edge-bottom bg-zinc-950/80 backdrop-blur-xl p-4 pt-safe-4 z-20 animate-in fade-in slide-in-from-top-2 duration-300"
          style={{ ["--edge-color" as string]: "rgb(9 9 11 / 0.55)" }}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              {/* Back to Home Button on Map View */}
              <button
                onClick={() => { resetMap(); setMobileView("home"); }}
                className="p-2.5 bg-zinc-900 border border-zinc-800 rounded-xl hover:bg-zinc-800 transition-colors mr-1"
                aria-label="Back to home"
              >
                <ArrowLeft className="size-5 text-white" />
              </button>
              <div className="p-2 bg-linear-to-br from-zinc-800 to-zinc-900 rounded-lg">
                <Navigation className="w-5 h-5 text-white" />
              </div>
              <div>
                <h1 className="text-sm font-black text-white leading-none">Map View</h1>
                <p className="text-zinc-500 text-[10px] font-bold uppercase tracking-widest mt-0.5">Live Network</p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1.5 px-2 py-1 bg-red-500/10 rounded-lg border border-red-500/20">
                <div className="w-2 h-2 rounded-full bg-red-500"></div>
                <span className="text-red-400 text-[10px] font-black uppercase">Red</span>
              </div>
              <div className="flex items-center gap-1.5 px-2 py-1 bg-blue-500/10 rounded-lg border border-blue-500/20">
                <div className="w-2 h-2 rounded-full bg-blue-500"></div>
                <span className="text-blue-400 text-[10px] font-black uppercase">Blue</span>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="flex-1 relative min-h-0 h-full">
        {!isMobile && (
          <div className="absolute top-4 left-4 xl:left-6 xl:top-6 flex flex-col gap-2 z-10">
            <div className="bg-zinc-950/90 backdrop-blur-xl border border-zinc-800 rounded-2xl p-2.5 lg:p-3 xl:p-4 shadow-2xl flex items-center gap-3 lg:gap-4 xl:gap-6">
              <div className="flex items-center gap-2.5 lg:gap-3 xl:gap-4">
                <div className="flex items-center gap-2 lg:gap-2.5 xl:gap-3">
                  <div className="text-center">
                    <div className="text-base lg:text-lg xl:text-2xl font-black text-white leading-none">
                      {uniqueStations.length}
                    </div>
                    <div className="text-zinc-500 text-[10px] font-bold uppercase tracking-widest mt-1">Stations</div>
                  </div>
                  <div className="h-6 xl:h-8 w-px bg-zinc-800"></div>
                  <div className="flex items-center gap-2 lg:gap-3 xl:gap-4">
                    <div className="flex items-center gap-1.5 xl:gap-2">
                      <div className="w-2.5 h-2.5 xl:w-3 xl:h-3 rounded-full bg-red-500 shadow-[0_0_10px_rgba(239,68,68,0.5)]"></div>
                      <span className="text-zinc-300 text-xs xl:text-sm font-bold">
                        {stations?.red.length}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 xl:gap-2">
                      <div className="w-2.5 h-2.5 xl:w-3 xl:h-3 rounded-full bg-blue-500 shadow-[0_0_10px_rgba(59,130,246,0.5)]"></div>
                      <span className="text-zinc-300 text-xs xl:text-sm font-bold">
                        {stations?.blue.length}
                      </span>
                    </div>
                  </div>
                </div>

                <button
                  onClick={refresh}
                  disabled={isRefreshing}
                  className="pointer-events-auto bg-zinc-900/90 backdrop-blur-md border border-zinc-800 text-zinc-100 hover:bg-zinc-800 disabled:opacity-50 disabled:cursor-not-allowed px-2.5 lg:px-3 xl:px-4 py-2 lg:py-2.5 rounded-xl shadow-xl flex items-center gap-2 transition-all active:scale-95"
                >
                  <RefreshCw
                    className={`size-3.5 xl:size-4 text-blue-400 ${isRefreshing ? "animate-spin" : ""}`}
                  />
                  <span className="text-xs xl:text-sm font-black uppercase tracking-wider">
                    Sync
                  </span>
                </button>
              </div>
            </div>
            <MapSearch
              className="w-full rounded-lg shadow-lg"
            />
          </div>
        )}

        <div className="absolute inset-0">
          <Map stations={uniqueStations} tracks={tracksQuery.data ?? NO_TRACKS} />
        </div>
      </div>
    </div>
  );
};

export default CalgaryMap;
