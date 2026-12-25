import { useEffect } from "react";
import { listenForTaps, syncPush } from "@/lib/push";
import { mayNotify } from "@/lib/notify";
import { useSavedStore } from "@/stores/useSavedStore";

/** Keep the server's copy of what to notify about the same as this browser's. */
export function usePushSync() {
  const { routes, commute, push, setPush } = useSavedStore();
  const { on, leadMinutes } = push;

  useEffect(() => {
    if (!on) return;
    // Taken back in the browser's settings, perhaps.
    if (!mayNotify()) {
      setPush({ on: false });
      return;
    }
    // Wait for changes to settle. Opening the app also renews the subscription.
    const timer = setTimeout(() => void syncPush().catch(() => {}), 1000);
    return () => clearTimeout(timer);
  }, [on, leadMinutes, routes, commute, setPush]);

  useEffect(listenForTaps, []);
}
