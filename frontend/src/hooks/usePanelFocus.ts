import { useEffect, useRef } from "react";

/**
 * Keyboard and screen reader manners for a panel over the map: focus goes in
 * when it opens, Escape closes it, and focus goes back to where it was.
 *
 * `view` names what the panel is showing, or is falsy while it's closed; a
 * change of view moves focus to the new title if the old one took it along.
 */
export function usePanelFocus<T extends HTMLElement>(
  view: string | false | null | undefined,
  onClose: () => void,
  /** Where focus goes if whatever opened the panel has gone. */
  returnTo = ".mapboxgl-canvas"
) {
  const ref = useRef<T>(null);
  const isOpen = !!view;
  const openNow = useRef(false);

  useEffect(() => {
    if (!isOpen) return;
    openNow.current = true;
    const panel = ref.current;
    const opener = document.activeElement as HTMLElement | null;
    return () => {
      openNow.current = false;
      // Once what comes next has had the chance to take focus itself.
      requestAnimationFrame(() => {
        const at = document.activeElement;
        if (openNow.current || (at && at !== document.body && !panel?.contains(at))) return;
        if (opener && opener !== document.body) opener.focus({ preventScroll: true });
        if (opener && opener === document.activeElement && opener !== document.body) return;
        document.querySelector<HTMLElement>(returnTo)?.focus({ preventScroll: true });
      });
    };
  }, [isOpen, returnTo]);

  useEffect(() => {
    if (!view) return;
    // Next frame: on a phone, the map may only now be coming out from behind
    // the home screen, and can't take focus until it has.
    const frame = requestAnimationFrame(() => {
      const panel = ref.current;
      if (!panel || panel.contains(document.activeElement)) return;
      // Never the panel itself: TalkBack would then read it as one long item.
      (
        panel.querySelector<HTMLElement>("[data-panel-title]") ??
        panel.querySelector<HTMLElement>("button, input")
      )?.focus({ preventScroll: true });
      panel.scrollTop = 0;
    });
    return () => cancelAnimationFrame(frame);
  }, [view]);

  return {
    ref,
    onKeyDown: (event: React.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    },
  };
}
