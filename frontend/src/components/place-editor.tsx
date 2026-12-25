import { usePanelFocus } from "@/hooks/usePanelFocus";
import { useState } from "react";
import { X } from "lucide-react";
import { useGeocode } from "@/hooks/queries";
import { useDebounce } from "@/hooks/useDebounce";
import { useSavedStore } from "@/stores/useSavedStore";
import { plural, t } from "@/lib/i18n";

/** Type an address, pick it, done. */
const WORDS = {
  home: {
    set: t("Set home"), address: t("Address for home"), where: t("Where is home?"),
    remove: t("Remove home"),
  },
  work: {
    set: t("Set work"), address: t("Address for work"), where: t("Where is work?"),
    remove: t("Remove work"),
  },
};

export default function PlaceEditor({ slot, onDone }: { slot: "home" | "work"; onDone: () => void }) {
  const [text, setText] = useState("");
  const query = useDebounce(text, 300);
  const { data: results, isFetching, isError } = useGeocode(query, true);
  const current = useSavedStore((s) => s[slot]);
  const panel = usePanelFocus<HTMLFormElement>("edit", onDone, `[data-opens="place-${slot}"]`);
  const setPlace = useSavedStore((s) => s.setPlace);
  return (
    <form
      {...panel}
      aria-label={WORDS[slot].set}
      onSubmit={(e) => {
        e.preventDefault();
        if (!results?.length) return;
        setPlace(slot, { name: results[0].name, coordinates: results[0].coordinates });
        onDone();
      }}
      className="rounded-xl border border-zinc-500/30 p-2 outline-none"
    >
      <div className="flex items-center gap-1">
        <input
          type="text"
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label={WORDS[slot].address}
          placeholder={current?.name ?? WORDS[slot].where}
          className="min-w-0 flex-1 rounded-lg bg-zinc-500/10 px-2.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <button type="button" onClick={onDone} className="p-2 text-zinc-600 dark:text-zinc-400" aria-label={t("Cancel")}>
          <X className="size-4" />
        </button>
      </div>
      <p role="status" className="sr-only">
        {query.trim().length >= 2 && results && !isFetching && plural(results.length, "{n} place found", "{n} places found")}
      </p>
      {query.trim().length >= 2 && (
        <ul className="mt-1">
          {results?.slice(0, 5).map((r, i) => (
            <li key={`${r.place_name}-${i}`}>
              <button
                type="button"
                onClick={() => {
                  setPlace(slot, { name: r.name, coordinates: r.coordinates });
                  onDone();
                }}
                className="w-full rounded-lg px-2 py-1.5 text-left text-xs hover:bg-zinc-500/15"
              >
                <span className="block truncate font-medium">{r.name}</span>
                <span className="block truncate text-zinc-600 dark:text-zinc-400">{r.place_name}</span>
              </button>
            </li>
          ))}
          {!results?.length && (
            <li className="px-2 py-1.5 text-xs text-zinc-600 dark:text-zinc-400">
              {isError ? t("Search is unavailable") : isFetching ? t("Searching…") : t("No matches")}
            </li>
          )}
        </ul>
      )}
      {current && (
        <button
          type="button"
          onClick={() => {
            setPlace(slot, null);
            onDone();
          }}
          className="mt-1 p-2 text-xs text-red-700 dark:text-red-400"
        >
          {WORDS[slot].remove}
        </button>
      )}
    </form>
  );
}
