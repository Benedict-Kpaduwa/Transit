import { lineNamed } from "@/lib/city";
import { useReliability } from "@/hooks/queries";
import { t } from "@/lib/i18n";

/** "On time 84% of the time lately", once enough has been recorded to say so. */
export default function PunctualityNote({
  route,
  className,
}: {
  route: string | undefined;
  className?: string;
}) {
  const { data } = useReliability();
  const key = lineNamed(route)?.route ?? route;
  const found = data?.find((r) => r.route_short_name === key);
  if (!found) return null;
  return (
    <p className={className}>
      {t("On time {percent}% of the time in the last 4 weeks", { percent: found.on_time_percent })}
    </p>
  );
}
