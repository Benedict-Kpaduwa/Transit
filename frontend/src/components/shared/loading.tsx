import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/** A spinner that says what it's for to those who can't see it spin. */
export default function Loading({ label, className }: { label: string; className?: string }) {
  return (
    <span className={cn("block w-fit", className)}>
      <Loader2 className="size-4 animate-spin" />
      <span className="sr-only">{label}</span>
    </span>
  );
}
