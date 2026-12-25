import { useState } from "react";
import { Bell, BellRing, Check, Share2, Star } from "lucide-react";
import { linkTo, type SharedView } from "@/lib/share-link";
import { enablePush } from "@/lib/push";
import { cn } from "@/lib/utils";
import { useIsSaved, useSavedStore, type SavedRoute, type SavedStop } from "@/stores/useSavedStore";
import { t } from "@/lib/i18n";

const BUTTON = "rounded-full p-2 text-current opacity-80 hover:bg-current/15 hover:opacity-100";

/** The phone's own share sheet where there is one, the clipboard elsewhere. */
export function ShareButton({
  view,
  title,
  label = t("Share {what}", { what: title }),
  className,
}: {
  view: SharedView;
  /** Goes with the link. */
  title: string;
  /** What the button says it does. */
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const share = async () => {
    const url = linkTo(view);
    try {
      if (navigator.share) {
        await navigator.share({ title, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (error) {
      if ((error as Error).name !== "AbortError") window.prompt(t("Copy this link"), url);
    }
  };
  return (
    <button
      type="button"
      onClick={share}
      className={cn(BUTTON, className)}
      aria-label={copied ? t("Link copied") : label}
      title={copied ? t("Link copied") : t("Share")}
    >
      {copied ? <Check className="size-4" /> : <Share2 className="size-4" />}
      <span role="status" className="sr-only">
        {copied ? t("Link copied") : ""}
      </span>
    </button>
  );
}

export function SaveStopButton({ stop, className }: { stop: SavedStop; className?: string }) {
  const saved = useIsSaved(stop.kind, stop.id);
  const toggle = useSavedStore((s) => s.toggleStop);
  return (
    <button
      type="button"
      onClick={() => toggle(stop)}
      aria-pressed={saved}
      aria-label={t("Save {stop}", { stop: stop.name })}
      title={saved ? t("Remove from saved") : t("Save")}
      className={cn(BUTTON, className)}
    >
      <Star className={cn("size-4", saved && "fill-amber-400 text-amber-400")} />
    </button>
  );
}

/** Watch a route for service alerts. */
export function WatchRouteButton({
  route,
  className,
}: {
  route: SavedRoute;
  className?: string;
}) {
  const watched = useSavedStore((s) => s.routes.some((r) => r.route === route.route));
  const toggle = useSavedStore((s) => s.toggleRoute);
  const Icon = watched ? BellRing : Bell;
  return (
    <button
      type="button"
      onClick={() => {
        toggle(route);
        if (!watched) void enablePush();
      }}
      aria-pressed={watched}
      className={cn("flex items-center justify-center gap-1.5", className)}
    >
      <Icon className={cn("size-3.5", watched && "text-amber-400")} />
      {watched ? t("Alerts on") : t("Alert me")}
    </button>
  );
}
