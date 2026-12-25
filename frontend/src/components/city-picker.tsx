import { useState } from "react";
import { ChevronDown, Languages, X } from "lucide-react";
import { CITIES, CITY, cityAt, switchCity } from "@/lib/city";
import { cn } from "@/lib/utils";
import { useMapStore } from "@/stores/useMapStore";
import { language, LANGUAGES, setLanguage, t, type Language } from "@/lib/i18n";

/** The city's name, and the others behind it. */
export function CityPicker({ className }: { className?: string }) {
  const text = `${CITY.name}, ${t(CITY.region)}`;
  if (CITIES.length < 2) return <p className={className}>{text}</p>;
  return (
    <label className={cn("relative inline-flex items-center gap-1", className)}>
      <span aria-hidden>{text}</span>
      <ChevronDown className="size-3.5 shrink-0" aria-hidden />
      {/* The phone's own list, laid over the text that stands in for it. */}
      <select
        aria-label={t("City")}
        value={CITY.id}
        onChange={(e) => switchCity(e.target.value)}
        className="absolute inset-0 w-full cursor-pointer appearance-none bg-white text-base text-black opacity-0"
      >
        {CITIES.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}, {t(c.region)}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Each language under its own name, so whoever needs it can find it. */
export function LanguagePicker({ className }: { className?: string }) {
  return (
    <label className={cn("relative inline-flex items-center gap-1", className)}>
      <Languages className="size-3.5 shrink-0" aria-hidden />
      <span aria-hidden>{LANGUAGES[language].name}</span>
      <ChevronDown className="size-3.5 shrink-0" aria-hidden />
      <select
        // In both, for someone who can't read the one that is showing.
        aria-label="Language / Langue"
        value={language}
        onChange={(e) => setLanguage(e.target.value as Language)}
        className="absolute inset-0 w-full cursor-pointer appearance-none bg-white text-base text-black opacity-0"
      >
        {Object.entries(LANGUAGES).map(([code, { name }]) => (
          <option key={code} value={code} lang={code}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Offers the city someone is standing in when they're looking at another. */
export function CitySuggestion() {
  const location = useMapStore((s) => s.userLocation);
  const [dismissed, setDismissed] = useState(false);
  const here = location && cityAt(location.lng, location.lat);
  if (!here || here.id === CITY.id || dismissed) return null;
  return (
    <div className="mb-safe fixed bottom-4 left-1/2 md:bottom-24 z-[60] flex w-max max-w-[calc(100vw-1.5rem)] -translate-x-1/2 items-center gap-2 rounded-3xl border border-zinc-700 bg-zinc-900 py-1.5 pl-4 pr-2 text-sm text-white shadow-xl">
      <span role="status">{t("You're in {city}", { city: here.name })}</span>
      <button
        onClick={() => switchCity(here.id)}
        className="rounded-full bg-blue-600 px-3 py-1.5 font-semibold hover:bg-blue-700"
      >
        {t("Switch")}
      </button>
      <button
        onClick={() => setDismissed(true)}
        aria-label={t("Stay in {city}", { city: CITY.name })}
        className="rounded-full p-2 text-zinc-300 hover:bg-zinc-800"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
