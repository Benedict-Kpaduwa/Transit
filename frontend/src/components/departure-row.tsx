import RouteBadge from "@/components/shared/route-badge";
import type { Arrival } from "@/services/api";
import { arrivalColor, formatArrival, formatDelay, routeLabel } from "@/lib/format";
import { cn } from "@/lib/utils";
import { t } from "@/lib/i18n";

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
      className="flex w-full items-center gap-2 narrow:flex-wrap rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-zinc-500/15"
      title={arrival.realtime ? t("Follow on the map") : t("Scheduled; not on the road yet")}
    >
      <RouteBadge color={arrival.color}>{routeLabel(arrival)}</RouteBadge>
      <span className="line-clamp-2 min-w-0 flex-1 text-xs narrow:order-last narrow:basis-full">{arrival.headsign}</span>
      <span className="ml-auto shrink-0 text-right leading-tight">
        <span className={cn("block text-xs font-bold", arrivalColor(arrival.minutes_away))}>
          {formatArrival(arrival.minutes_away)}
        </span>
        <span className="block text-xs text-zinc-600 dark:text-zinc-400">
          {!arrival.realtime ? t("Scheduled") : late ? formatDelay(arrival.delay_seconds) : t("Live")}
        </span>
      </span>
    </button>
  );
}
