import { useCallback, useState } from "react";
import {
  AlertTriangle,
  Briefcase,
  Bus,
  CheckCircle2,
  Clock,
  HelpCircle,
  MapPin,
  Navigation,
  Search,
  Star,
  Train,
} from "lucide-react";
import {
  Sidebar,
  SidebarHeader,
  SidebarContent,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { CityPicker } from "@/components/city-picker";
import CommuteCard from "@/components/commute-card";
import SavedPanel from "@/components/saved-panel";
import NearbyDepartures from "@/components/nearby-departures";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useSidebar } from "@/context/sidebar-context";
import { useAlerts, useLiveSources, useStations } from "@/hooks/queries";
import { formatClock } from "@/lib/format";
import { CITY } from "@/lib/city";
import { cn, plain } from "@/lib/utils";
import { useMapStore } from "@/stores/useMapStore";
import { useTheme } from "@/stores/use-theme-store";
import type { Station } from "@/types";

function NavItem({
  icon: Icon,
  label,
  className,
  active,
  onClick,
}: {
  icon: typeof Train;
  label: string;
  className?: string;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          onClick={onClick}
          aria-label={label}
          aria-pressed={active}
          className={cn(
            "flex w-full items-center justify-center rounded-xl p-3 text-zinc-400 hover:bg-zinc-500/10",
            active && "bg-zinc-500/20",
            className
          )}
        >
          <Icon className="size-5" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="right" className="font-medium">
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

/** What the city's alert feed says; no answer is not the same as no alerts. */
function useServiceStatus() {
  const { data: alerts, isLoading, dataUpdatedAt } = useAlerts();
  const { data: sources } = useLiveSources();
  const base = { alerts: alerts ?? [], updated: dataUpdatedAt };
  if (!alerts) {
    return {
      ...base,
      icon: HelpCircle,
      color: "text-zinc-400",
      label: sources?.alerts === false ? "Not published" : isLoading ? "Checking…" : "Unknown",
    };
  }
  if (!alerts.length) {
    return { ...base, icon: CheckCircle2, color: "text-green-700 dark:text-green-500", label: "No alerts" };
  }
  return {
    ...base,
    icon: AlertTriangle,
    color: "text-amber-700 dark:text-amber-500",
    label: `${alerts.length} alert${alerts.length > 1 ? "s" : ""}`,
  };
}

function Section({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof Train;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mb-4 overflow-hidden rounded-xl border border-sidebar-border">
      <h2 className="flex items-center gap-2 border-b border-sidebar-border bg-sidebar-accent/30 px-3 py-2 text-xs font-medium text-muted-foreground">
        <Icon className="size-3.5" /> {title}
      </h2>
      {children}
    </section>
  );
}

function LineDots({ station }: { station: Station }) {
  return (
    <span className="flex gap-1">
      {station.lines.map((line) => (
        <span
          key={line.name}
          title={line.label}
          className="size-2.5 rounded-full"
          style={{ backgroundColor: line.color }}
        />
      ))}
    </span>
  );
}

const Logo = () => (
  <div className="flex size-10 items-center justify-center rounded-xl bg-sidebar-primary text-sidebar-primary-foreground shadow-lg shadow-sidebar-primary/25">
    <Train className="size-5" />
  </div>
);

const AppSidebar = () => {
  const { state, setOpen } = useSidebar();
  const { data: stations } = useStations();
  const status = useServiceStatus();
  const store = useMapStore();
  const [query, setQuery] = useState("");

  const { resolvedTheme, setTheme } = useTheme();

  const handleThemeToggle = useCallback(
    (e?: React.MouseEvent) => {
      const newMode = resolvedTheme === "dark" ? "light" : "dark";
      const root = document.documentElement;

      // A full-screen clip-path wipe is a large moving surface — skip it
      // when the platform can't do view transitions or the user has asked
      // for reduced motion (the CSS also degrades it to a short fade).
      const reduceMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)"
      ).matches;

      if (!document.startViewTransition || reduceMotion) {
        setTheme(newMode);
        return;
      }

      // Anchor the reveal to the click so it emerges from the control.
      if (e) {
        root.style.setProperty("--x", `${e.clientX}px`);
        root.style.setProperty("--y", `${e.clientY}px`);
      }

      document.startViewTransition(() => {
        setTheme(newMode);
      });
    },
    [resolvedTheme, setTheme]
  );

  if (state === "collapsed") {
    return (
      <Sidebar className="border-r border-sidebar-border">
        <SidebarHeader className="flex items-center justify-center py-4">
          <Logo />
        </SidebarHeader>
        <SidebarContent className="flex flex-col items-center space-y-2 px-2 py-4">
          <NavItem icon={Search} label="Find a station" onClick={() => setOpen(true)} />
          <NavItem
            icon={status.icon}
            label={`Service: ${status.label}`}
            className={status.color}
            onClick={() => setOpen(true)}
          />
          <NavItem
            icon={Navigation}
            label="Plan a trip"
            active={store.plannerOpen}
            onClick={() => store.setPlannerOpen(!store.plannerOpen)}
          />
          <div className="my-2 h-px w-8 bg-sidebar-border" />
          <NavItem
            icon={Train}
            label="Live trains"
            active={store.showLiveTrains}
            onClick={() => store.toggleLayer("showLiveTrains")}
          />
          <NavItem
            icon={Bus}
            label="Live buses"
            active={store.showLiveBuses}
            onClick={() => store.toggleLayer("showLiveBuses")}
          />
        </SidebarContent>
        <div className="mt-auto flex justify-center border-t border-sidebar-border p-3">
          <SidebarTrigger className="text-muted-foreground hover:text-foreground" />
        </div>
      </Sidebar>
    );
  }

  const all = stations ?? [];
  const text = plain(query.trim());
  const matches = text ? all.filter((s) => plain(s.name).includes(text)) : [];

  return (
    <Sidebar className="border-r border-sidebar-border">
      <SidebarHeader className="px-5">
        <div className="flex w-full items-center justify-between">
          <div className="flex items-center gap-3">
            <Logo />
            <div>
              <h1 className="text-base font-bold tracking-tight">{CITY.name} Transit</h1>
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                Live Tracker
              </p>
            </div>
          </div>
          <SidebarTrigger className="text-muted-foreground hover:text-foreground" />
        </div>
      </SidebarHeader>

      <SidebarContent className="px-4 py-4">
        <div className="relative mb-5">
          <Input
            type="text"
            aria-label={`Search ${CITY.rail} stations`}
            placeholder={`Search ${CITY.rail} stations`}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setQuery("")}
          />
          <p role="status" className="sr-only">
            {text && `${matches.length} ${matches.length === 1 ? "station" : "stations"} found`}
          </p>
          {text && (
            <div className="absolute inset-x-0 top-full z-50 mt-1 max-h-[300px] overflow-y-auto rounded-xl border border-sidebar-border bg-sidebar p-2 shadow-xl">
              {matches.map((station) => (
                <button
                  key={station.name}
                  onClick={() => {
                    store.setSelectedStation(station);
                    setQuery("");
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-zinc-500/15"
                >
                  {station.name}
                  <LineDots station={station} />
                </button>
              ))}
              {!matches.length && (
                <p className="px-3 py-2 text-sm text-muted-foreground">No station matches</p>
              )}
            </div>
          )}
        </div>

        <div className="mb-4 grid grid-cols-2 gap-2">
          <div className="rounded-xl border border-sidebar-border p-3">
            <p className="mb-1 text-xs font-medium text-muted-foreground">Service</p>
            <p className={cn("flex items-center gap-1.5 text-sm font-semibold", status.color)}>
              <status.icon className="size-4" /> {status.label}
            </p>
          </div>
          <div className="rounded-xl border border-sidebar-border p-3">
            <p className="mb-1 text-xs font-medium text-muted-foreground">{CITY.rail}</p>
            <p className="text-sm font-semibold">{all.length} stations</p>
          </div>
        </div>

        <Section icon={Briefcase} title="My commute">
          <CommuteCard />
        </Section>
        {status.alerts.length > 0 && (
          <Section icon={AlertTriangle} title="Service alerts">
            <div className="max-h-60 divide-y divide-sidebar-border overflow-y-auto">
              {status.alerts.map((alert) => (
                <details key={alert.id} className="px-3 py-2 text-xs">
                  <summary className="cursor-pointer font-medium">
                    {alert.title}
                    {alert.routes.length > 0 && (
                      <span className="text-muted-foreground">
                        {" "}
                        ({alert.routes.slice(0, 6).join(", ")}
                        {alert.routes.length > 6 && "…"})
                      </span>
                    )}
                  </summary>
                  <p className="mt-1.5 whitespace-pre-line text-muted-foreground">
                    {alert.description}
                  </p>
                </details>
              ))}
            </div>
          </Section>
        )}

        <Section icon={Star} title="Saved">
          <SavedPanel />
        </Section>
        <Section icon={Clock} title={`Nearby ${CITY.rail} departures`}>
          <NearbyDepartures vehicleType="CTrain" />
        </Section>
        <Section icon={Clock} title="Nearby bus departures">
          <NearbyDepartures vehicleType="Bus" />
        </Section>
      </SidebarContent>

      <div className="flex items-center gap-3 border-t border-sidebar-border p-4 px-6">
        <MapPin className="size-4 text-muted-foreground" />
        <div className="flex-1 text-xs text-muted-foreground">
          <CityPicker className="font-medium" />
          {status.updated > 0 && <p>Alerts checked {formatClock(status.updated / 1000)}</p>}
        </div>
        <Button variant="ghost" size="icon" className="size-8" onClick={handleThemeToggle}>
          <img src="/brightness.svg" alt="" className="size-5 dark:invert" />
          <span className="sr-only">Toggle theme</span>
        </Button>
      </div>
    </Sidebar>
  );
};

export default AppSidebar;
