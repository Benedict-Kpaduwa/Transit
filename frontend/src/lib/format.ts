import { zoneAt } from "@/lib/city";
import { language, locale, t } from "@/lib/i18n";

export function formatDuration(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return t("{n} min", { n: minutes });
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? t("{hours} hr {n} min", { hours, n: rest }) : t("{hours} hr", { hours });
}

export function formatDistance(meters: number): string {
  if (meters >= 1000) {
    const km = (meters / 1000).toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    return `${km} km`;
  }
  return `${meters >= 100 ? Math.round(meters / 10) * 10 : Math.round(meters)} m`;
}

export function formatClock(unix: number): string {
  const date = new Date(unix * 1000);
  return date.toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
    hour12: language === "en",
    timeZone: zoneAt(date),
  });
}

export function formatAgo(unix: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.round(now / 1000 - unix));
  if (seconds < 60) return t("{n}s ago", { n: seconds });
  if (seconds < 3600) return t("{n} min ago", { n: Math.floor(seconds / 60) });
  return formatClock(unix);
}

export function formatDelay(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  if (minutes === 0) return t("On time");
  return minutes > 0 ? t("{n} min late", { n: minutes }) : t("{n} min early", { n: -minutes });
}

export function formatArrival(minutesAway: number): string {
  if (minutesAway <= 0) return t("Now");
  if (minutesAway < 60) return t("{n} min", { n: minutesAway });
  return formatDuration(minutesAway * 60);
}

export function arrivalColor(minutesAway: number): string {
  if (minutesAway <= 2) return "text-red-700 dark:text-red-400";
  if (minutesAway <= 5) return "text-orange-700 dark:text-orange-400";
  if (minutesAway <= 10) return "text-yellow-800 dark:text-yellow-400";
  return "text-green-800 dark:text-green-400";
}

/** The public name of a route: "Red", "MAX Orange" or "9". */
export function routeLabel(route: {
  vehicle_type?: string;
  line?: string | null;
  route_short_name?: string;
}): string {
  return route.line || route.route_short_name || "?";
}
