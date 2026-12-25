import CityMap from "@/CityMap";
import AppContent from "@/components/layout/app-content";
import AppShell from "@/components/layout/app-shell";
import AppSidebar from "@/components/layout/app-sidebar";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { t } from "@/lib/i18n";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failures) => navigator.onLine && failures < 2,
      // Fail when offline rather than wait: saved timetables take over then.
      networkMode: "always",
      // Live transit data refetches on its own interval; avoid redundant
      // refetches every time the browser tab regains focus.
      refetchOnWindowFocus: false,
      staleTime: 30_000,
    },
  },
});

const App = () => {
  return (
    <QueryClientProvider client={queryClient}>
      <AppShell variant="sidebar">
        <button
          type="button"
          onClick={() => document.querySelector<HTMLElement>(".mapboxgl-canvas")?.focus()}
          className="sr-only z-[70] rounded-lg bg-white px-4 py-2 font-semibold text-black focus:not-sr-only focus:fixed focus:left-4 focus:top-4 max-md:hidden"
        >
          {t("Skip to the map")}
        </button>
        <AppSidebar />
        <AppContent variant="sidebar">
          <CityMap />
        </AppContent>
      </AppShell>
    </QueryClientProvider>
  );
};

export default App;
