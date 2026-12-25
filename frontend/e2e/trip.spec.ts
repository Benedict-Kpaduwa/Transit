import { expect, liveTrip, openMap, PLACES, START, test } from "./fake-city";

const link = (from = "") => `#to=${PLACES.work[1]},${PLACES.work[0]},Work+Tower${from}`;
const point = ([longitude, latitude]: [number, number]) => ({ latitude, longitude, accuracy: 10 });

test("plan a trip by typing", async ({ page, city }) => {
  await openMap(page);
  await page.getByRole("button", { name: /Plan a trip/ }).last().click();
  for (const end of ["From", "To"]) {
    await page.getByRole("combobox", { name: end, exact: true }).fill("Work Tower");
    await page.getByRole("option", { name: /Work Tower/ }).click();
  }
  await expect(page.getByText("$4.00")).toBeVisible();

  await page.getByText("Step-free", { exact: true }).first().click();
  await expect
    .poll(() => city.calls.filter((u) => u.pathname === "/api/calgary/trip/plan").at(-1)?.search)
    .toContain("accessibility=strict");
  await expect(page.getByTitle(/listed as accessible/)).toBeVisible();
});

test("home is one tap away once set", async ({ page, context }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: START.lat, longitude: START.lng });
  await openMap(page);
  await page.getByRole("button", { name: /Home Set address/ }).click();
  await page.getByLabel("Address for home").fill("Work Tower");
  await page.getByRole("button", { name: /Work Tower/ }).click();
  await page.getByRole("button", { name: /Home Work Tower/ }).click();
  await expect(page.getByText("$4.00")).toBeVisible();
  // The sender's location never goes into a link.
  await expect(page).toHaveURL(/#to=/);
  expect(page.url()).not.toContain("from=");
});

test("guided from the front door to the destination", async ({ page, context, city }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: START.lat, longitude: START.lng, accuracy: 10 });
  await openMap(page, link());
  await page.getByRole("button", { name: /11 min.*Direct/ }).click();
  await page.getByRole("button", { name: "Start trip" }).click();

  const now = page.getByRole("status").filter({ hasText: /./ });
  const says = (text: string | RegExp) =>
    expect(now.filter({ hasText: text })).toBeVisible({ timeout: 25_000 });
  await says(/Leave in \d min/);

  // A reload, as when a phone drops the tab, picks the trip up again.
  await page.reload();
  await says(/Leave in \d min/);

  await context.setGeolocation(point(PLACES.alpha));
  await says(/train is \d+ min away/);

  // The train has left Alpha and passed Beta, with the rider on it.
  const past = liveTrip(city.trip, Math.floor(Date.now() / 1000));
  past.stops[0].passed = past.stops[1].passed = true;
  city.live = past;
  await context.setGeolocation(point([-114.07, 51.054]));
  await says("Get off at the next stop");
});

test("a cancelled train offers another way", async ({ page, context, city }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: START.lat, longitude: START.lng });
  city.live!.cancelled = true;
  await openMap(page, link());
  await page.getByRole("button", { name: /11 min.*Direct/ }).click();
  await page.getByRole("button", { name: "Start trip" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "cancelled" })).toBeVisible();
  const before = city.calls.filter((u) => u.pathname === "/api/calgary/trip/plan").length;
  await page.getByRole("button", { name: "Find another way" }).click();
  await expect(page.getByRole("combobox", { name: "To", exact: true })).toHaveValue("Work Tower");
  expect(before).toBeGreaterThan(0);
});
