import { MapIcon, Moon, Mountain, Satellite, Sun } from "lucide-react";
import { cn } from "@/lib/utils";
import { useMapStore, type BaseMap } from "@/stores/useMapStore";
import { useTheme } from "@/stores/use-theme-store";
import { t } from "@/lib/i18n";

const OPTIONS: Array<{ id: BaseMap; label: string; icon: typeof MapIcon }> = [
  { id: "default", label: t("Default"), icon: MapIcon },
  { id: "satellite", label: t("Satellite"), icon: Satellite },
  { id: "terrain", label: t("Terrain"), icon: Mountain },
];

/** Base map and theme switcher. Map.tsx applies the choice. */
export default function MapStyles() {
  const { baseMap, setBaseMap } = useMapStore();
  const { resolvedTheme, setTheme } = useTheme();
  const other = resolvedTheme === "dark" ? "light" : "dark";

  return (
    <div className="absolute bottom-8 short:bottom-6 left-4 z-10 flex items-center gap-2">
      <div
        role="group"
        aria-label={t("Map style")}
        className="flex rounded-xl border border-zinc-800 bg-zinc-900/95 p-1 shadow-lg"
      >
        {OPTIONS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setBaseMap(id)}
            aria-pressed={baseMap === id}
            aria-label={label}
            className={cn(
              "flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium",
              baseMap === id ? "bg-zinc-700 text-white" : "text-zinc-400 hover:text-white"
            )}
          >
            <Icon className="size-4" />
            <span className="hidden lg:inline">{label}</span>
          </button>
        ))}
      </div>
      <button
        onClick={() => setTheme(other)}
        className="rounded-xl border border-zinc-800 bg-zinc-900/95 p-2.5 shadow-lg hover:bg-zinc-800"
        aria-label={other === "light" ? t("Switch to light mode") : t("Switch to dark mode")}
      >
        {resolvedTheme === "dark" ? (
          <Sun className="size-4 text-amber-400" />
        ) : (
          <Moon className="size-4 text-blue-400" />
        )}
      </button>
    </div>
  );
}
