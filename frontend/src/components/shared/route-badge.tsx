import { inkOn } from "@/lib/ink";
import { cn } from "@/lib/utils";

/** A route's name on its own colour, in whichever ink can be read there. */
export default function RouteBadge({
  color,
  className,
  children,
}: {
  color: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn("shrink-0 rounded px-1.5 py-0.5 text-xs font-bold", className)}
      style={{ backgroundColor: color, color: inkOn(color) }}
    >
      {children}
    </span>
  );
}
