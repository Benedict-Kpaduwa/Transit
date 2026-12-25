/**
 * Notifications that arrive with the app closed. The server is given this
 * browser's push address, the routes watched and the commute's stops and
 * times. It is never given a home or work address.
 */

import { planOf } from "@/lib/commute";
import { askToNotify, mayNotify } from "@/lib/notify";
import { getPushKey, subscribeToPush, unsubscribeFromPush } from "@/services/api";
import { useSavedStore } from "@/stores/useSavedStore";
import { language } from "@/lib/i18n";

export type PushResult = "on" | "blocked" | "unsupported" | "failed";

const supported = () => "serviceWorker" in navigator && "PushManager" in window;

/** iPhones allow these only for apps on the Home Screen. */
export const needsHomeScreen = () => !supported() && /iPhone|iPad/.test(navigator.userAgent);

function toBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const text = atob(base64url.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
}

const sameBytes = (a: ArrayBuffer | null, b: Uint8Array) =>
  !!a && a.byteLength === b.length && new Uint8Array(a).every((byte, i) => byte === b[i]);

/** The browser's subscription, made or replaced if it doesn't fit the server's key. */
async function subscription(): Promise<PushSubscription> {
  const worker = await navigator.serviceWorker.getRegistration();
  if (!worker) throw new Error("No service worker");
  const key = toBytes(await getPushKey());
  const current = await worker.pushManager.getSubscription();
  if (current && sameBytes(current.options.applicationServerKey, key)) return current;
  await current?.unsubscribe();
  return worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
}

/** Tell the server what to send. Safe to repeat: it replaces what was there. */
export async function syncPush(): Promise<void> {
  const { routes, commute, push } = useSavedStore.getState();
  await subscribeToPush({
    subscription: (await subscription()).toJSON(),
    routes: routes.map((r) => r.route),
    commute: planOf(commute),
    lead_minutes: push.leadMinutes,
    lang: language,
  });
}

export async function enablePush(): Promise<PushResult> {
  if (!supported()) return "unsupported";
  if (!mayNotify() && !(await askToNotify())) return "blocked";
  try {
    await syncPush();
  } catch {
    return "failed"; // an open tab can still notify
  }
  useSavedStore.getState().setPush({ on: true });
  return "on";
}

/**
 * Off for this city. The browser's own subscription stays, because another
 * city may be using it; without a server's interest it does nothing.
 */
export async function disablePush(): Promise<void> {
  const worker = await navigator.serviceWorker?.getRegistration();
  const current = await worker?.pushManager.getSubscription();
  if (current) await unsubscribeFromPush(current.endpoint);
  useSavedStore.getState().setPush({ on: false });
}

/** A tapped notification asks an open page to show something. */
export function listenForTaps(): () => void {
  const listen = ({ data }: MessageEvent<{ open?: string }>) => {
    if (typeof data?.open !== "string" || !data.open.startsWith("/#")) return;
    const { hash } = new URL(data.open, window.location.origin);
    if (hash === window.location.hash) window.dispatchEvent(new HashChangeEvent("hashchange"));
    else window.location.hash = hash;
  };
  navigator.serviceWorker?.addEventListener("message", listen);
  return () => navigator.serviceWorker?.removeEventListener("message", listen);
}

