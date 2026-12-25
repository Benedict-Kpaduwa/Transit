import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, PLACES, START, test } from "./fake-city";

/** Every screen, in both themes, on a computer and on a phone. */

const TRIP = `/#to=${PLACES.work[1]},${PLACES.work[0]},Work&from=${START.lat},${START.lng},Home`;

async function check(page: Page, screen: string) {
  // Half-faded things have half their contrast: let what's moving arrive.
  await page.waitForTimeout(700);
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
    .exclude(".mapboxgl-ctrl-attrib") // Mapbox's own, and required as it is
    .analyze();
  const found = violations.flatMap((v) =>
    v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 150)} | ${n.any[0]?.message ?? n.none[0]?.message ?? ""}`)
  );
  expect.soft(found, screen).toEqual([]);
}

/** Nothing sticks out past the side of the screen, or is cut off by it. */
async function fits(page: Page) {
  const out = await page.evaluate(() =>
    [...document.querySelectorAll("button, a, input, select, h1, h2, p, label")]
      .filter((el) => el.checkVisibility({ opacityProperty: true }) && !el.closest("[inert]"))
      .filter((el) => !el.closest(".sr-only, .no-scrollbar, .mapboxgl-control-container, .station-marker, .vehicle-marker"))
      .filter((el) => {
        const { left, right, width } = el.getBoundingClientRect();
        return width > 1 && (left < -1 || right > innerWidth + 1);
      })
      .map((el) => el.outerHTML.slice(0, 120))
  );
  expect.soft(out).toEqual([]);
}

const showMap = async (page: Page, isMobile: boolean, hash = "") => {
  await page.goto(`/${hash}`);
  if (isMobile && !hash) {
    await page.getByRole("button", { name: "Live Trains" }).click();
    await page.getByRole("button", { name: "Back to home" }).click();
    await page.getByRole("button", { name: "Live Buses" }).click();
  } else if (!isMobile) {
    await page.getByRole("button", { name: "Show live trains" }).click();
    await page.getByRole("button", { name: "Show live buses" }).click();
  }
};

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`${colorScheme} theme`, () => {
    test.use({
      colorScheme,
      geolocation: { latitude: START.lat, longitude: START.lng },
      permissions: ["geolocation"],
    });

    test("home", async ({ page, city }) => {
      city.alerts.push({ id: "1", title: "Detour", description: "Moved.", routes: ["9"] });
      await page.goto("/");
      await expect(page.getByText("My commute").first()).toBeVisible({ timeout: 30_000 });
      await check(page, "home");
      await page.getByRole("button", { name: /Set up my commute/ }).click();
      await check(page, "commute setup");
      await page.getByRole("button", { name: "Cancel" }).click();
      await page.getByRole("button", { name: /Home Set address/ }).click();
      await page.getByLabel("Address for home").fill("Work");
      await expect(page.getByRole("button", { name: /Work Tower/ })).toBeVisible();
      await check(page, "address search");
    });

    test("vehicles", async ({ page, isMobile }) => {
      await showMap(page, isMobile);
      await page.locator(".vehicle-marker.is-bus").first().waitFor({ timeout: 30_000 });
      await check(page, "map with vehicles");
      await page.locator(".vehicle-marker.is-bus").first().dispatchEvent("click");
      await check(page, "bus");
      await page.getByRole("button", { name: "Follow", exact: true }).click();
      await check(page, "following a bus");
    });

    test("stations and stops", async ({ page }) => {
      await page.goto("/#station=Alpha+Station");
      const station = page.getByRole("region", { name: "Alpha Station" });
      await station.getByRole("button", { name: "Save Alpha Station" }).click({ timeout: 30_000 });
      await check(page, "station");
      await page.goto("/#stop=S");
      await page.reload();
      await expect(page.getByText("Centre St @ 16 Av").first()).toBeVisible({ timeout: 30_000 });
      await check(page, "bus stop");
    });

    test("trips", async ({ page }) => {
      await page.goto(TRIP);
      const option = page.getByRole("button", { name: /11 min.*Direct/ }).first();
      await expect(option).toBeVisible({ timeout: 30_000 });
      await check(page, "trip options");
      await option.click();
      await check(page, "trip steps");
      await page.getByRole("button", { name: "Start trip" }).click();
      await expect(page.getByRole("button", { name: "End trip" })).toBeVisible();
      await check(page, "guidance");
    });

    test("other ways to get there", async ({ page, city }) => {
      const ride = city.trip.segments[1];
      city.trip.disrupted = ["Red Line"];
      ride.route_id = "201";
      ride.alerts = [{ id: "9", title: "No trains", description: "Buses instead." }];
      await page.goto(TRIP);
      await expect(page.getByText(/part of Red Line isn't running/).first()).toBeVisible({ timeout: 30_000 });
      await check(page, "disrupted trip");
      await page.getByRole("button", { name: /11 min.*Direct/ }).first().click();
      await page.getByRole("button", { name: "Find a way without Red Line" }).click();
      await expect(page.getByRole("button", { name: /Without Red Line/ })).toBeVisible();
      await check(page, "a route left out");
      await page.getByRole("button", { name: /^Park & ride/ }).click();
      await page.getByRole("button", { name: /17 min.*Direct/ }).click();
      await expect(page.getByText(/Then 4 min to park/)).toBeVisible();
      await check(page, "park and ride");
    });

    test("in French", async ({ page, isMobile }) => {
      await page.addInitScript(() => localStorage.setItem("language", "fr"));
      await page.goto("/");
      await expect(page.getByText("Mon trajet quotidien").first()).toBeVisible({ timeout: 30_000 });
      await check(page, "accueil");
      if (isMobile) await fits(page);
      await page.goto(TRIP);
      await page.reload();
      await expect(page.getByRole("button", { name: /11 min.*Direct/ }).first()).toBeVisible({ timeout: 30_000 });
      await check(page, "trajets");
      await fits(page);
    });

    test("the map as a list", async ({ page, isMobile }) => {
      await showMap(page, isMobile);
      await page.getByRole("button", { name: "Map as a list" }).click();
      await expect(page.getByRole("dialog").getByRole("button", { name: /Bus 9/ })).toBeVisible();
      await check(page, "list");
    });

    test("loading", async ({ page, context }) => {
      await context.route(/\/api\/.*stations/, () => {}); // never answers
      await page.goto("/");
      await expect(page.getByRole("progressbar")).toBeVisible();
      await check(page, "loading");
    });

    test("nothing to show", async ({ page, context }) => {
      await context.route(/\/api\/.*stations/, (route) => route.fulfill({ status: 500, json: {} }));
      await page.goto("/");
      await expect(page.getByRole("button", { name: /Retry/ })).toBeVisible({ timeout: 45_000 });
      await check(page, "error");
    });
  });
}

test("trips can be planned from the keyboard alone", async ({ page }) => {
  await page.goto("/#station=Alpha+Station");
  const station = page.getByRole("region", { name: "Alpha Station" });
  await expect(station.getByRole("heading", { name: "Alpha Station" })).toBeFocused({
    timeout: 30_000,
  });
  await station.getByRole("button", { name: "Directions here" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Plan a trip" })).toBeFocused();

  const from = page.getByRole("combobox", { name: "From", exact: true });
  await from.fill("Work");
  await expect(page.getByRole("option", { name: /Work Tower/ })).toBeVisible();
  await from.press("ArrowDown");
  await expect(page.getByRole("listbox").getByRole("option", { selected: true })).toHaveText(/Work Tower/);
  // Escape takes away the list, then the panel.
  await from.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await from.fill("Work T");
  await expect(page.getByRole("option", { name: /Work Tower/ })).toBeVisible();
  // A click alone, with no pointer behind it, is how a screen reader picks.
  await page.getByRole("option", { name: /Work Tower/ }).dispatchEvent("click");
  await expect(from).toHaveValue("Work Tower");
  await from.fill("Work T");
  await expect(page.getByRole("option", { name: /Work Tower/ })).toBeVisible();
  await from.press("ArrowDown");
  await from.press("Enter");
  await expect(from).toHaveValue("Work Tower");
  await expect(page.getByRole("status").filter({ hasText: "1 route found, 11 min" })).toBeAttached();

  await page.getByRole("button", { name: /11 min.*Direct/ }).press("Enter");
  await expect(page.getByRole("heading", { name: "Trip details" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: /Plan a trip|tap for steps/ })).toBeFocused();
});

test("everything on the map can be reached from the list", async ({ page, isMobile }) => {
  await showMap(page, isMobile);
  const open = page.getByRole("button", { name: "Map as a list" });
  await open.press("Enter");
  const list = page.getByRole("dialog", { name: "On the map" });
  await expect(list.getByRole("heading", { name: "On the map" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();

  await open.press("Enter");
  await list.getByLabel("Find in this list").fill("9");
  await list.getByRole("button", { name: /Bus 9/ }).press("Enter");
  const bus = page.getByRole("dialog", { name: "Bus 9" });
  await expect(bus.getByRole("heading", { name: "Route 9" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(bus).toHaveCount(0);

  await open.press("Enter");
  await list.getByRole("button", { name: /Centre St @ 16 Av/ }).press("Enter");
  await expect(page.getByRole("heading", { name: "Centre St @ 16 Av" })).toBeFocused();
  await page.keyboard.press("Escape");

  await open.press("Enter");
  await list.getByRole("button", { name: /Beta Station/ }).press("Enter");
  await expect(page.getByRole("heading", { name: "Beta Station" })).toBeFocused();
  await page.keyboard.press("Escape");

  // On a phone a station takes the planner's place, instead of hiding behind it.
  await page.getByRole("button", { name: /Plan a trip/ }).click();
  await open.press("Enter");
  await list.getByRole("button", { name: /Beta Station/ }).press("Enter");
  await page.getByRole("button", { name: "Close station" }).click({ trial: true });
});

test("nothing glides about for those who ask for less movement", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#station=Gamma+Station");
  const marker = page.locator('.station-marker[aria-label="Gamma Station"]');
  await expect(page.getByRole("region", { name: "Gamma Station" })).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(300);
  const before = await marker.boundingBox();
  await page.waitForTimeout(700);
  expect(await marker.boundingBox()).toEqual(before);
});

test("text can be twice the size", async ({ page, context }) => {
  const browser = await context.newCDPSession(page);
  await browser.send("Page.setFontSizes", { fontSizes: { standard: 32 } });
  await page.setViewportSize({ width: 412, height: 800 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Where to?" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Where to?" })).toHaveCSS("font-size", "48px");
  await fits(page);
  await page.goto(TRIP);
  await page.reload();
  const route = page.getByRole("button", { name: /11 min.*Direct/ });
  await expect(route).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Close trip planner" }).click({ trial: true });
  await fits(page);
  await route.click();
  await fits(page);
  await page.getByRole("button", { name: "Start trip" }).click();
  await page.getByRole("button", { name: "End trip" }).click({ trial: true });
  await fits(page);
  await page.goto("/#stop=S");
  await page.reload();
  const stop = page.getByRole("dialog", { name: "Centre St @ 16 Av" });
  await stop.getByRole("button", { name: "Close" }).click({ trial: true, timeout: 30_000 });
  await stop.getByRole("button", { name: "Directions here" }).click({ trial: true });
  await fits(page);
});

// 1280 by 1024 at 400%, a phone on its side, and a laptop at 200%.
for (const [width, height] of [[320, 256], [740, 360], [720, 450]]) {
  test(`everything can be reached at ${width} by ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const inReach = async (name: string | RegExp) => {
      const button = page.getByRole("button", { name }).first();
      await button.scrollIntoViewIfNeeded();
      await button.click({ trial: true });
    };
    await page.goto("/#station=Alpha+Station");
    await expect(page.getByRole("region", { name: "Alpha Station" })).toBeVisible({ timeout: 30_000 });
    await inReach("Close station");
    await inReach("Directions here");
    await fits(page);
    await page.goto(TRIP);
    await page.reload();
    await expect(page.getByRole("button", { name: /11 min.*Direct/ })).toBeVisible({ timeout: 30_000 });
    await inReach("Close trip planner");
    await inReach("Swap start and destination");
    await inReach(/11 min.*Direct/);
    await fits(page);
  });
}
