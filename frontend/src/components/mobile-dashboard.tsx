import type { ComponentType } from "react";
import { Train, Bus, MapPin, Navigation, Radio } from "lucide-react";
import { useMapStore } from "@/stores/useMapStore";
import { cn } from "@/lib/utils";
import { CityPicker, LanguagePicker } from "@/components/city-picker";
import { RAIL } from "@/lib/city";
import MapSearch from "@/components/map/map-search";
import CommuteCard from "@/components/commute-card";
import SavedPanel from "@/components/saved-panel";
import NearbyDepartures from "@/components/nearby-departures";
import { t } from "@/lib/i18n";

export function MobileDashboard() {
  const {
    setMobileView,
    setPlannerOpen,
    showLiveBuses,
    showLiveTrains,
    showBusStops,
    showTrainLines,
    toggleLayer,
  } = useMapStore();

  return (
    <div className="dark flex flex-col min-h-dvh bg-zinc-950 text-white pb-safe-10 overflow-x-hidden">
      {/* Header / Search */}
      <div
        className="sticky top-0 z-20 scroll-edge-bottom bg-zinc-950/80 backdrop-blur-xl p-5 pt-safe-4"
        style={{ ["--edge-color" as string]: "rgb(9 9 11 / 0.6)" }}
      >
        <div className="mb-1 flex items-center justify-between gap-3">
          <h1 data-home-title tabIndex={-1} className="text-2xl font-black tracking-tight">{t("Where to?")}</h1>
          <div className="flex flex-col items-end gap-1 text-sm font-semibold text-zinc-300">
            <CityPicker />
            <LanguagePicker />
          </div>
        </div>
        <MapSearch 
          onSelect={() => setMobileView("map")}
          className="w-full static shadow-none border border-zinc-900 rounded-2xl overflow-hidden mt-4" 
        />
      </div>

      <div className="p-5 space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
        <section>
          <h2 className="mb-4 px-1 text-sm font-black uppercase tracking-widest text-zinc-400">
            {t("My commute")}
          </h2>
          <div className="overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-900 p-2">
            <CommuteCard />
          </div>
        </section>

        {/* Quick Actions Horizontal Scroller */}
        <section>
          <div className="flex items-center justify-between mb-4 px-1">
            <h2 className="text-sm font-black uppercase tracking-widest text-zinc-400">{t("Quick Actions")}</h2>
          </div>
          <div className="flex gap-4 overflow-x-auto pb-4 -mx-5 px-5 scrollbar-hide no-scrollbar snap-x-cards">
            <QuickActionButton
              icon={Radio}
              label={t("Live Trains")}
              on={showLiveTrains}
              color={showLiveTrains ? "bg-red-600 shadow-red-500/20" : "bg-zinc-900 border border-zinc-900"}
              onClick={() => { toggleLayer("showLiveTrains"); setMobileView("map"); }}
            />
            <QuickActionButton
              icon={MapPin}
              label={t("Bus Stops")}
              on={showBusStops}
              color={showBusStops ? "bg-green-600 shadow-green-500/20" : "bg-zinc-900 border border-zinc-900"}
              onClick={() => { toggleLayer("showBusStops"); setMobileView("map"); }}
            />
            <QuickActionButton
              icon={Bus}
              label={t("Live Buses")}
              on={showLiveBuses}
              color={showLiveBuses ? "bg-emerald-600 shadow-emerald-500/20" : "bg-zinc-900 border border-zinc-900"}
              onClick={() => { toggleLayer("showLiveBuses"); setMobileView("map"); }}
            />
            <QuickActionButton 
              icon={Train} 
              label={t("Route Lines")} 
              on={showTrainLines}
              color={showTrainLines ? "bg-purple-600 shadow-purple-500/20" : "bg-zinc-900 border border-zinc-900"} 
              onClick={() => { toggleLayer("showTrainLines"); setMobileView("map"); }} 
            />
          </div>
        </section>

        {/* Plan a Trip Card */}
        <section>
           <button
             onClick={() => { setPlannerOpen(true); setMobileView("map"); }}
             className="w-full bg-linear-to-br from-blue-600 to-indigo-700 p-6 rounded-[2.5rem] text-left relative overflow-hidden group shadow-xl shadow-blue-500/20 transition-transform duration-150 ease-out active:scale-[0.98]"
           >
             <div className="relative z-10">
               <div className="bg-white/20 w-fit p-3 rounded-2xl mb-4 backdrop-blur-md">
                 <Navigation className="size-6 text-white" />
               </div>
               <h2 className="text-2xl font-black text-white leading-tight mb-2">{t("Plan your journey")}</h2>
               <p className="text-white font-medium">{t("Get live directions and {rail} schedules", { rail: RAIL })}</p>
             </div>
             <div className="absolute top-0 right-0 p-8 opacity-20 group-hover:scale-110 transition-transform duration-500">
                <Navigation className="size-32 text-white" />
             </div>
           </button>
        </section>

        <section>
          <h2 className="mb-4 px-1 text-sm font-black uppercase tracking-widest text-zinc-400">
            {t("Saved")}
          </h2>
          <div className="overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-900 p-2">
            <SavedPanel />
          </div>
        </section>
        <section>
          <h2 className="mb-4 px-1 text-sm font-black uppercase tracking-widest text-zinc-400">
            {t("Nearby {rail}", { rail: RAIL })}
          </h2>
          <div className="overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-900 p-2">
            <NearbyDepartures vehicleType="CTrain" />
          </div>
        </section>
        <section>
          <h2 className="mb-4 px-1 text-sm font-black uppercase tracking-widest text-zinc-400">
            {t("Nearby Buses")}
          </h2>
          <div className="overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-900 p-2">
            <NearbyDepartures vehicleType="Bus" />
          </div>
        </section>
      </div>
    </div>
  );
}

interface QuickActionButtonProps {
  icon: ComponentType<{ className?: string }>;
  label: string;
  color: string;
  on: boolean;
  onClick: () => void;
}

function QuickActionButton({ icon: Icon, label, color, on, onClick }: QuickActionButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className="group flex w-20 shrink-0 flex-col items-center gap-3"
    >
      <div className={cn(
        "size-16 rounded-[1.75rem] flex items-center justify-center text-white shadow-lg transition-transform duration-150 ease-out group-active:scale-90",
        color
      )}>
        <Icon className="size-7" />
      </div>
      <span className="text-xs font-bold uppercase tracking-wide text-zinc-400">
        {label}
        {/* In words too, not only by colour. */}
        <span className={cn("block font-medium normal-case", on && "text-white")} aria-hidden>
          {on ? t("On") : t("Off")}
        </span>
      </span>
    </button>
  );
}
