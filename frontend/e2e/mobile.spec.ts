import { build, expect, test } from "./fake-city";

test("a saved stop's timetable opens with no connection", async ({ browser }) => {
  // A context of its own: this one needs the service worker.
  const context = await browser.newContext({ serviceWorkers: "allow" });
  await build(context);
  const page = await context.newPage();
  await page.goto("/#station=Alpha+Station");
  await page.getByRole("button", { name: "Save Alpha Station" }).click();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("timetables") ?? ""))
    .toContain("Offline Gamma");

  await context.unroute(/\/api\//);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("heading", { name: "No connection" })).toBeVisible();
  await expect(page.getByText("Offline Gamma").first()).toBeVisible();
  await context.close();
});

test("home screen to a trip and back", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Where to?" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Home Set address/ })).toBeVisible();
  await page.getByRole("button", { name: /Plan your journey/ }).click();
  await expect(page.getByRole("region", { name: "Trip planner" })).toBeVisible();
  await page.getByRole("combobox", { name: "To", exact: true }).fill("Work Tower");
  await expect(page.getByRole("option", { name: /Work Tower/ })).toBeVisible();
  // Nothing may stick out sideways on a phone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
