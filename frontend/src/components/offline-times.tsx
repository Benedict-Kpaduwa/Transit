import { useEffect, useState } from "react";
import { formatClock } from "@/lib/format";
import { stopKey, useTimetableStore, type SavedStop } from "@/stores/useSavedStore";

/** The next departures from the timetable saved on this device. */
export default function OfflineTimes({ stop, limit }: { stop: SavedStop; limit: number }) {
  const table = useTimetableStore((s) => s.tables[stopKey(stop)]);
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now() / 1000), 15_000);
    return () => clearInterval(timer);
  }, []);
  const next = table?.departures.filter(([at]) => at > now - 30).slice(0, limit) ?? [];

  if (!next.length) {
    return (
      <p className="px-2 py-1 text-xs text-zinc-600 dark:text-zinc-400">
        {table ? "The saved timetable has run out" : "No timetable saved for this stop yet"}
      </p>
    );
  }
  return (
    <ul>
      {next.map(([at, index]) => {
        const service = table.services[index];
        return (
          <li key={`${at}-${index}`} className="flex items-center gap-2 px-2 py-1 text-xs">
            <span
              className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-bold text-white"
              style={{ backgroundColor: service.color }}
            >
              {service.line ?? service.route_short_name}
            </span>
            <span className="min-w-0 flex-1 truncate">{service.headsign}</span>
            <span className="tabular-nums">{formatClock(at)}</span>
          </li>
        );
      })}
      <li className="px-2 text-[10px] text-zinc-600 dark:text-zinc-400">Saved timetable, no live times</li>
    </ul>
  );
}
