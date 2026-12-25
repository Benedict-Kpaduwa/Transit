import { useEffect } from "react";
import { Bus, RefreshCw, Train, WifiOff } from "lucide-react";
import OfflineTimes from "@/components/offline-times";
import { useSavedStore } from "@/stores/useSavedStore";
import { t } from "@/lib/i18n";

/** No connection: show the timetables kept for saved stops. */
export default function OfflineScreen({
  onRetry,
  retrying,
}: {
  onRetry: () => void;
  retrying: boolean;
}) {
  const stops = useSavedStore((s) => s.stops);
  useEffect(() => {
    window.addEventListener("online", onRetry);
    return () => window.removeEventListener("online", onRetry);
  }, [onRetry]);

  return (
    <div className="dark fixed inset-0 z-50 overflow-y-auto bg-zinc-950 text-white">
      <div className="mx-auto max-w-md space-y-4 p-5 pt-safe-4">
        <header className="flex items-center gap-3">
          <WifiOff className="size-6 shrink-0 text-amber-400" aria-hidden />
          <div className="flex-1">
            <h1 className="text-lg font-bold">{t("No connection")}</h1>
            <p className="text-sm text-zinc-400">{t("Timetables saved on this device")}</p>
          </div>
          <button
            onClick={onRetry}
            disabled={retrying}
            className="flex items-center gap-1.5 rounded-xl bg-zinc-800 px-3 py-2 text-sm font-semibold hover:bg-zinc-700"
          >
            <RefreshCw className={retrying ? "size-4 animate-spin" : "size-4"} /> {t("Retry")}
          </button>
        </header>
        {stops.map((stop) => (
          <section
            key={`${stop.kind}:${stop.id}`}
            className="rounded-2xl border border-zinc-800 bg-zinc-900 p-2"
          >
            <h2 className="flex items-center gap-1.5 px-2 py-1 text-sm font-semibold">
              {stop.kind === "station" ? (
                <Train className="size-4 text-blue-400" />
              ) : (
                <Bus className="size-4 text-green-400" />
              )}
              {stop.name}
            </h2>
            <OfflineTimes stop={stop} limit={8} />
          </section>
        ))}
      </div>
    </div>
  );
}
