import { expect, openMap, test } from "./fake-city";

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
