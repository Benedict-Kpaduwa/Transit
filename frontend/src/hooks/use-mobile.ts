import { useSyncExternalStore } from "react";

/** Below Tailwind's `md`, in rem like it: larger text needs the narrower layout. */
const query = "(width < 48rem)";

function subscribe(onChange: () => void) {
  const media = window.matchMedia(query);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

export const useIsMobile = () =>
  useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
