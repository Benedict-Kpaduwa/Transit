import AxeBuilder from "@axe-core/playwright";
import { expect, openMap, test, PLACES } from "./fake-city";

test("live vehicles appear, and tell you about themselves", async ({ page }) => {
  await openMap(page);
  await page.getByRole("button", { name: "Show live trains" }).click();
  await page.getByRole("button", { name: "Show live buses" }).click();
  await expect(page.getByText("Live: 1 Red, 0 Blue and 1 bus", { exact: true })).toBeVisible();
  await expect(page.locator(".vehicle-marker:visible")).toHaveCount(2);

  await page.locator(".vehicle-marker.is-bus").dispatchEvent("click");
  await expect(page.getByText("Route 9", { exact: true })).toBeVisible();
  await expect(page.getByText("On time 71% of the time in the last 4 weeks")).toBeVisible();
  await page.getByRole("button", { name: "Follow", exact: true }).click();
  await expect(page.getByText("Following this bus live")).toBeVisible();
});

test("a station can be saved, and is still there after a reload", async ({ page }) => {
  await openMap(page);
  await page.getByLabel("Search CTrain stations").fill("beta");
  await page.getByRole("button", { name: "Beta Station" }).first().click();
  const sheet = page.getByRole("region", { name: "Beta Station" });
  await expect(sheet.getByText("Gamma").first()).toBeVisible();
  await expect(page).toHaveURL(/#station=Beta\+Station$/);

  await sheet.getByRole("button", { name: "Save Beta Station" }).click();
  await page.reload();
  await expect(page.getByRole("button", { name: "Remove Beta Station from saved" })).toBeVisible();
  // The link in the address bar brings the station back too.
  await expect(page.getByRole("region", { name: "Beta Station" })).toBeVisible();
});

test("a shared stop opens", async ({ page }) => {
  await openMap(page, "#stop=1234");
  await expect(page.getByText("Centre St @ 16 Av", { exact: true })).toBeVisible();
  await expect(page.getByText("Stop 1234")).toBeVisible();
});

test("a route being watched shows its alerts", async ({ page, city }) => {
  await openMap(page);
  await page.getByRole("button", { name: "Show live buses" }).click();
  await page.locator(".vehicle-marker.is-bus").dispatchEvent("click");
  await page.getByRole("button", { name: "Alert me" }).click();
  city.alerts.push({ id: "1", title: "Detour on 16 Av", description: "", routes: ["9"] });
  await page.reload();
  await expect(page.getByRole("list", { name: "Route alerts" })).toContainText("Detour on 16 Av");
});

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`${colorScheme} theme`, () => {
    test.use({ colorScheme });

    test("the main screens pass an accessibility check", async ({ page }) => {
      const check = async (screen: string) => {
        const { violations } = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
          .exclude(".mapboxgl-ctrl-attrib") // Mapbox's own, and required as it is
          .analyze();
        const found = violations.flatMap((v) =>
          v.nodes.map((n) => `${screen}: ${v.id}: ${n.html.slice(0, 160)}`)
        );
        expect.soft(found).toEqual([]);
      };
      await openMap(page);
      await check("map");
      await page.getByLabel("Search CTrain stations").fill("beta");
      await page.getByRole("button", { name: "Beta Station" }).first().click();
      const sheet = page.getByRole("region", { name: "Beta Station" });
      await sheet.getByRole("button", { name: "Save Beta Station" }).click();
      await expect(sheet).toHaveCSS("opacity", "1");
      await check("station");
      await sheet.getByRole("button", { name: "Directions here" }).click();
      await check("planner");
      await page.goto(`/#to=${PLACES.work[1]},${PLACES.work[0]},Work&from=51.04,-114.07,Home`);
      await page.getByRole("button", { name: /11 min/ }).first().click();
      await page.getByRole("button", { name: "Start trip" }).click();
      await expect(page.getByRole("button", { name: "End trip" })).toBeVisible();
      await check("trip");
    });
  });
}
