/**
 * Notifications from an open tab, in front or in the background. Reaching a
 * closed browser would need a push server; the iOS app covers that case.
 */

export const canNotify = () => "Notification" in window;
export const mayNotify = () => canNotify() && Notification.permission === "granted";

export async function askToNotify(): Promise<boolean> {
  if (!canNotify()) return false;
  return (await Notification.requestPermission()) === "granted";
}

export async function notify(title: string, body: string, tag: string): Promise<void> {
  if (!mayNotify()) return;
  const options: NotificationOptions = { body, tag, icon: "/icons/icon-192.png" };
  try {
    // Chrome on Android only allows notifications through the service worker.
    const worker = await navigator.serviceWorker?.getRegistration();
    if (worker) await worker.showNotification(title, options);
    else new Notification(title, options);
  } catch {
    // The same information is on screen.
  }
}
