import { useState } from "react";
import { Loader, MapPin, X } from "lucide-react";
import {
  Command,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
} from "@/components/ui/command";
import { useDebounce } from "@/hooks/useDebounce";
import { cn } from "@/lib/utils";
import { retrieveLocation } from "@/lib/mapbox/api";
import { iconMap, type LocationSuggestion } from "@/lib/mapbox/utils";
import { CITY } from "@/lib/city";
import { MAP_CONSTANTS } from "@/lib/mapbox/constants";
import { useLocationSearch } from "@/hooks/useMapboxSearch";
import { useMapStore } from "@/stores/useMapStore";
import { plural, t } from "@/lib/i18n";

interface MapSearchProps {
  onClear?: () => void;
  onSelect?: () => void;
  className?: string;
}

/** Search for any place in the city; the map shows the result. */
export default function MapSearch({ onClear, onSelect, className }: MapSearchProps) {
  const { mapInstance: map, setSearchResult } = useMapStore();
  const [query, setQuery] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const [isRetrieving, setIsRetrieving] = useState(false);
  const [retrieveError, setRetrieveError] = useState<string | null>(null);

  const debouncedQuery = useDebounce(query, MAP_CONSTANTS.SEARCH.DEBOUNCE_MS);
  const search = useLocationSearch(debouncedQuery, isOpen);
  const results = search.data ?? [];
  const isSearching = search.isFetching || (isOpen && query !== debouncedQuery);
  const error = retrieveError ?? search.error?.message;

  const handleInputChange = (value: string) => {
    setQuery(value);
    setRetrieveError(null);
    setIsOpen(!!value.trim());
  };

  const handleSelect = async (suggestion: LocationSuggestion) => {
    setIsRetrieving(true);
    try {
      const [feature] = await retrieveLocation(suggestion.mapbox_id);
      if (!feature) throw new Error("That place has no location on the map");
      setQuery(suggestion.name);
      setSearchResult(feature);
      setIsOpen(false);
      onSelect?.();
      map?.flyTo({
        center: feature.geometry.coordinates,
        zoom: MAP_CONSTANTS.FLY_TO.ZOOM,
        speed: MAP_CONSTANTS.FLY_TO.SPEED,
        curve: MAP_CONSTANTS.FLY_TO.CURVE,
      });
    } catch (err) {
      setRetrieveError(err instanceof Error ? err.message : t("Couldn't open that place"));
    } finally {
      setIsRetrieving(false);
    }
  };

  const clearSearch = () => {
    setQuery("");
    setIsOpen(false);
    setRetrieveError(null);
    setSearchResult(null);
    onClear?.();
  };

  const hasResults = results.length > 0;
  const showEmptyState =
    isOpen && !isSearching && query.trim().length >= 2 && !hasResults && !error;
  const isLoading = isSearching || isRetrieving;

  return (
      <section role="search" className={cn("z-10", className)}>
        {/* Mapbox has already matched these; filtering again hides good ones. */}
        <Command label={t("Search places in {city}", { city: CITY.name })} shouldFilter={false} className="rounded-lg focus-within:ring-2 focus-within:ring-inset focus-within:ring-blue-500">
          <div
            className={cn(
              "w-full flex items-center justify-between px-3 gap-1",
              isOpen && "border-b"
            )}
          >
            <CommandInput
              placeholder={t("Search places in {city}", { city: CITY.name })}
              value={query}
              onValueChange={handleInputChange}
              className="flex-1"
            />
            {query && !isLoading && (
              <button
                type="button"
                onClick={clearSearch}
                aria-label={t("Clear search")}
                className="-m-1.5 p-2 shrink-0 rounded-full text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
              >
                <X className="size-4" />
              </button>
            )}
            {isLoading && (
              <Loader
                className="size-4 shrink-0 text-primary animate-spin"
                aria-label={t("Searching")}
              />
            )}
          </div>

          <p role="status" className="sr-only">
            {!isOpen || isLoading
              ? ""
              : (error ?? (showEmptyState ? t("No places found") : plural(results.length, "{n} place found", "{n} places found")))}
          </p>
          {/* Always there, because the input refers to it by id. */}
          <CommandList className={cn("max-h-60 overflow-y-auto", !isOpen && "hidden")}>
              {!isOpen ? null : error ? (
                <CommandEmpty className="py-6 text-center">
                  <div className="flex flex-col items-center justify-center space-y-1">
                    <p className="text-sm font-medium text-destructive">
                      {t("Search failed")}
                    </p>
                    <p className="text-xs text-muted-foreground">{error}</p>
                  </div>
                </CommandEmpty>
              ) : showEmptyState ? (
                <CommandEmpty className="py-6 text-center">
                  <div className="flex flex-col items-center justify-center space-y-1">
                    <p className="text-sm font-medium">{t("No locations found")}</p>
                    <p className="text-xs text-muted-foreground">
                      {t("Try a different search term")}
                    </p>
                  </div>
                </CommandEmpty>
              ) : hasResults ? (
                <CommandGroup>
                  {results.map((location) => (
                    <CommandItem
                      key={location.mapbox_id}
                      onSelect={() => handleSelect(location)}
                      value={location.mapbox_id}
                      className="flex items-center py-3 px-2 cursor-pointer hover:bg-accent rounded-md"
                    >
                      <div className="flex items-center space-x-2">
                        <div className="bg-primary/10 p-1.5 rounded-full shrink-0">
                          {location.maki && iconMap[location.maki] ? (
                            iconMap[location.maki]
                          ) : (
                            <MapPin className="h-4 w-4 text-primary" />
                          )}
                        </div>
                        <div className="flex flex-col min-w-0">
                          <span className="text-sm font-medium truncate">
                            {location.name}
                          </span>
                          <span className="text-xs text-muted-foreground truncate">
                            {location.place_formatted}
                          </span>
                        </div>
                      </div>
                    </CommandItem>
                  ))}
                </CommandGroup>
              ) : null}
            </CommandList>
        </Command>
      </section>
  );
}
