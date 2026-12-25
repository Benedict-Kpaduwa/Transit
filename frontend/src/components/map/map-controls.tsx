import {
  Bus,
  Home,
  Loader2,
  LocateFixed,
  MapPin,
  Minus,
  Plus,
  Route,
  Train,
} from "lucide-react";
import { useMap } from "@/context/map-context";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { useMapStore } from "@/stores/useMapStore";
import { t } from "@/lib/i18n";

const CONTROL = "rounded-2xl border p-2.5 backdrop-blur-sm transition-all xl:p-3";
const IDLE = "border-zinc-800 bg-zinc-900/95 text-zinc-300 hover:bg-zinc-800";

/** On or off, the label says what pressing it does: "Show live trains". */
function ControlButton({
  icon: Icon,
  label,
  active,
  activeClass = "bg-blue-600 border-blue-500 text-white",
  onClick,
  busy,
}: {
  icon: typeof Bus;
  label: string;
  active?: boolean;
  activeClass?: string;
  onClick: () => void;
  busy?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={busy}
      aria-label={label}
      aria-busy={busy}
      title={label}
      className={cn(
        CONTROL,
        active
          ? activeClass
          : IDLE
      )}
    >
      {busy ? <Loader2 className="size-5 animate-spin" /> : <Icon className="size-5" />}
    </button>
  );
}

/** Camera and layer buttons down the right-hand side. */
export default function MapControls({
  onReset,
  onLocate,
  isLocating,
  children,
}: {
  /** More buttons for the top of the column. */
  children?: React.ReactNode;
  onReset: () => void;
  onLocate: () => void;
  isLocating: boolean;
}) {
  const { map } = useMap();
  const isMobile = useIsMobile();
  const store = useMapStore();

  return (
    <>
      <div className="absolute right-4 top-4 z-10 flex flex-col gap-1.5 xl:gap-2 short:top-20 short:flex-row">
        {children}
        <ControlButton icon={Home} label={t("Reset map view")} onClick={onReset} />
        <ControlButton
          icon={LocateFixed}
          label={t("My location")}
          active={!!store.userLocation}
          busy={isLocating}
          onClick={onLocate}
        />
        {/* On mobile these live on the home screen, to keep the map clear. */}
        {!isMobile && (
          <>
            <ControlButton
              icon={Train}
              label={store.showLiveTrains ? t("Hide live trains") : t("Show live trains")}
              active={store.showLiveTrains}
              activeClass="bg-red-600 border-red-500 text-white"
              onClick={() => store.toggleLayer("showLiveTrains")}
            />
            <ControlButton
              icon={Bus}
              label={store.showLiveBuses ? t("Hide live buses") : t("Show live buses")}
              active={store.showLiveBuses}
              activeClass="bg-emerald-600 border-emerald-500 text-white"
              onClick={() => store.toggleLayer("showLiveBuses")}
            />
            <ControlButton
              icon={MapPin}
              label={store.showBusStops ? t("Hide bus stops") : t("Show bus stops")}
              active={store.showBusStops}
              activeClass="bg-green-600 border-green-500 text-white"
              onClick={() => store.toggleLayer("showBusStops")}
            />
            <ControlButton
              icon={Route}
              label={store.showTrainLines ? t("Hide train lines") : t("Show train lines")}
              active={store.showTrainLines}
              activeClass="bg-purple-600 border-purple-500 text-white"
              onClick={() => store.toggleLayer("showTrainLines")}
            />
          </>
        )}
      </div>
      <div className="absolute bottom-8 right-4 z-10 flex flex-col gap-1.5 short:bottom-6 short:flex-row narrow:bottom-20">
        <ControlButton icon={Plus} label={t("Zoom in")} onClick={() => map?.zoomIn()} />
        <ControlButton icon={Minus} label={t("Zoom out")} onClick={() => map?.zoomOut()} />
      </div>
    </>
  );
}
