import { useQuery } from "@tanstack/react-query";
import { searchLocations } from "@/lib/mapbox/api";
import { MAP_CONSTANTS } from "@/lib/mapbox/constants";

/** Search-as-you-type suggestions from Mapbox. */
export const useLocationSearch = (query: string, enabled: boolean) => {
  const text = query.trim();
  return useQuery({
    queryKey: ["mapbox-search", text],
    queryFn: ({ signal }) =>
      searchLocations({
        query: text,
        country: MAP_CONSTANTS.SEARCH.DEFAULT_COUNTRY,
        limit: MAP_CONSTANTS.SEARCH.DEFAULT_LIMIT,
        proximity: MAP_CONSTANTS.SEARCH.DEFAULT_PROXIMITY,
        signal,
      }),
    enabled: enabled && text.length >= 2,
    staleTime: 5 * 60_000,
    retry: 1,
  });
};
