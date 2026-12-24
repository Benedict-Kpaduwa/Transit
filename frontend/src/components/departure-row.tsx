import type { Arrival } from "@/services/api";
import { arrivalColor, formatArrival, formatDelay, routeLabel } from "@/lib/format";
import { cn } from "@/lib/utils";

/** One line of a departure board. Clicking it follows the vehicle. */
export default function DepartureRow({
  arrival,
  onClick,
}: {
  arrival: Arrival;
  onClick: () => void;
}) {
  const late = arrival.realtime && Math.abs(arrival.delay_seconds) >= 60;
  return (
    <button
      onClick={onClick}
      className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-zinc-500/15"
      title={arrival.realtime ? "Follow on the map" : "Scheduled; not on the road yet"}
    >
      <span
        className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-bold text-white"
        style={{ backgroundColor: arrival.color }}
      >
        {routeLabel(arrival)}
      </span>
      <span className="min-w-0 flex-1 truncate text-xs">{arrival.headsign}</span>
      <span className="shrink-0 text-right leading-tight">
        <span className={cn("block text-xs font-bold", arrivalColor(arrival.minutes_away))}>
          {formatArrival(arrival.minutes_away)}
        </span>
        <span className="block text-[10px] text-zinc-600 dark:text-zinc-400">
          {!arrival.realtime ? "Scheduled" : late ? formatDelay(arrival.delay_seconds) : "Live"}
        </span>
      </span>
    </button>
  );
}
