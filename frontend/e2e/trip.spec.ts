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

test("a line that is down can be left out, and let back in", async ({ page, city }) => {
  const ride = city.trip.segments[1];
  city.trip.disrupted = ["Red Line"];
  ride.route_id = "201";
  ride.alerts = [{ id: "9", title: "No trains", description: "Buses instead." }];
  await openMap(page, link(`&from=${START.lat},${START.lng},Home`));
  await expect(page.getByText("Disrupted: part of Red Line isn't running")).toBeVisible();
  await page.getByRole("button", { name: /11 min.*Direct/ }).click();
  await page.getByRole("button", { name: "Find a way without Red Line" }).click();
  await expect(page.getByRole("button", { name: /15 min.*Direct/ })).toBeVisible();
  await page.getByRole("button", { name: /Without Red Line/ }).click();
  await expect(page.getByRole("button", { name: /11 min.*Direct/ })).toBeVisible();
});

test("a change says how often it works", async ({ page, city }) => {
  city.trip.segments[1].connection = {
    spare_seconds: 130, percent: 55, level: "risky",
    next_departure: Math.floor(Date.now() / 1000) + 1500,
  };
  await openMap(page, link(`&from=${START.lat},${START.lng},Home`));
  const option = page.getByRole("button", { name: /Risky change: works about 55% of the time/ });
  await option.click();
  await expect(page.getByText(/works about 55% of the time, with 2 min to spare/)).toBeVisible();
  await expect(page.getByText(/If you miss it, the next one leaves at/)).toBeVisible();
});

test("drive or cycle to the train, or cycle all the way", async ({ page, city }) => {
  await openMap(page, link(`&from=${START.lat},${START.lng},Home`));
  await expect(page.getByRole("button", { name: /11 min.*Direct/ })).toBeVisible();
  // Worked out only for whoever asks.
  const asked = (access: string) => city.calls.some((u) => u.searchParams.get("access") === access);
  expect(asked("car") || asked("bike")).toBe(false);

  await page.getByRole("button", { name: /^Bike/ }).click();
  await expect(page.getByRole("button", { name: /25 min.*By bike/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /17 min.*Direct/ })).toBeVisible();
  // The tab gives the quicker of the two.
  await expect(page.getByRole("button", { name: /^Bike\s*17 min/ })).toBeVisible();
  await page.getByRole("button", { name: /^Park & ride/ }).click();
  await page.getByRole("button", { name: /17 min.*Direct/ }).click();
  await expect(page.getByText("Drive to Alpha park and ride").first()).toBeVisible();
  await expect(page.getByText(/Then 4 min to park.*Some of the parking here is free/)).toBeVisible();
});

test("the whole app in French, the server too", async ({ page, city }) => {
  await openMap(page);
  await page.getByLabel("Language / Langue").selectOption("fr");
  await expect(page.locator("html")).toHaveAttribute("lang", /^fr/);
  await page.getByRole("button", { name: /Planifier un trajet/ }).last().click();
  await expect(page.getByRole("combobox", { name: "De", exact: true })).toBeVisible();
  await expect.poll(() => city.calls.at(-1)?.searchParams.get("lang")).toBe("fr");
  await page.reload();
  await expect(page.getByRole("button", { name: /Planifier un trajet/ }).last()).toBeVisible();
});
