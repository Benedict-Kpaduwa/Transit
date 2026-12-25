import * as React from "react";
import { PanelLeftIcon } from "lucide-react";

import { useIsMobile } from "@/hooks/use-mobile";
import { SidebarContext, useSidebar } from "@/context/sidebar-context";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "./tooltip";
import { t } from "@/lib/i18n";

const SIDEBAR_WIDTH_ICON = "4.5rem";

export function SidebarProvider({
  defaultOpen = true,
  open: controlledOpen,
  onOpenChange,
  children,
  className,
}: {
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: React.ReactNode;
  className?: string;
}) {
  const isMobile = useIsMobile();
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen);
  const [openMobile, setOpenMobile] = React.useState(false);

  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : uncontrolledOpen;

  const setOpen = React.useCallback(
    (value: boolean) => {
      if (isControlled) {
        onOpenChange?.(value);
      } else {
        setUncontrolledOpen(value);
      }
    },
    [isControlled, onOpenChange]
  );

  const toggleSidebar = React.useCallback(() => {
    if (isMobile) {
      setOpenMobile((prev) => !prev);
    } else {
      setOpen(!open);
    }
  }, [open, setOpen, isMobile]);

  const state: "expanded" | "collapsed" = open ? "expanded" : "collapsed";

  const value = React.useMemo(
    () => ({ state, open, setOpen, isMobile, toggleSidebar, openMobile, setOpenMobile }),
    [state, open, setOpen, isMobile, toggleSidebar, openMobile, setOpenMobile]
  );

  return (
    <SidebarContext.Provider value={value}>
      <TooltipProvider delayDuration={0}>
        <div
          style={
            {
              "--sidebar-width-icon": SIDEBAR_WIDTH_ICON,
            } as React.CSSProperties
          }
          className={cn("flex h-dvh w-full overflow-hidden bg-[#0a0a0a]", className)}
        >
          {children}
        </div>
      </TooltipProvider>
    </SidebarContext.Provider>
  );
}

export function Sidebar({ children, className }: React.ComponentProps<"div">) {
  const { state, isMobile } = useSidebar();

  if (isMobile) {
    return null;
  }

  return (
    <aside
      aria-label={t("Search and departures")}
      data-state={state}
      className={cn(
        "group sticky top-0 z-20 hidden h-dvh transition-[width] duration-300 ease-in-out md:block shrink-0",
        state === "expanded"
          ? "md:w-64 lg:w-72 xl:w-80 2xl:w-[22rem]"
          : "w-(--sidebar-width-icon)",
        className
      )}
    >
      <div className="flex h-full w-full flex-col bg-sidebar backdrop-blur-md overflow-hidden">
        {children}
      </div>
    </aside>
  );
}

// --- Header, Content, Footer ---
export function SidebarHeader({
  children,
  className,
}: React.ComponentProps<"div">) {
  const { state } = useSidebar();
  return (
    <div
      className={cn(
        "flex h-20 items-center shrink-0 transition-all duration-300",
        state === "expanded" ? "px-4" : "px-2 justify-center",
        className
      )}
    >
      {children}
    </div>
  );
}

export function SidebarContent({
  children,
  className,
}: React.ComponentProps<"div">) {
  const { state } = useSidebar();
  return (
    <div
      className={cn(
        // fade-scroll-y: content dissolves at the top/bottom edges instead of
        // meeting the header/footer at a hard line (§ materials).
        "flex-1 overflow-y-auto overflow-x-hidden custom-scrollbar fade-scroll-y transition-all duration-300",
        state === "expanded" ? "px-3 py-2 space-y-4" : "px-1 py-2",
        className
      )}
    >
      {children}
    </div>
  );
}

// --- Trigger ---
export function SidebarTrigger({ className }: { className?: string }) {
  const { toggleSidebar, state } = useSidebar();

  return (
    <Button
      variant="ghost"
      size="icon"
      className={cn(
        "rounded-full h-9 w-9 hover:bg-slate-100 dark:hover:bg-slate-800",
        className
      )}
      onClick={toggleSidebar}
      aria-expanded={state === "expanded"}
    >
      <PanelLeftIcon
        className={cn(
          "size-5 transition-transform duration-300",
          state === "collapsed" && "rotate-180 text-sidebar-primary"
        )}
      />
      <span className="sr-only">{t("Sidebar")}</span>
    </Button>
  );
}
