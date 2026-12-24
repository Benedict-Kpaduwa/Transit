import { expect, openMap, test } from "./fake-city";

test("switching city, and keeping each one's things apart", async ({ page, city }) => {
  await openMap(page);
  await expect(page).toHaveTitle("Calgary Transit");
  await page.getByLabel("Search CTrain stations").fill("beta");
  await page.getByRole("button", { name: "Beta Station" }).first().click();
  await page.getByRole("button", { name: "Save Beta Station" }).click();

  await page.getByRole("combobox", { name: "City" }).selectOption("vancouver");
  await expect(page).toHaveTitle("Vancouver Transit");
  await expect(page.getByLabel("Search SkyTrain stations")).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove Beta Station from saved" })).toHaveCount(0);
  expect(city.calls.at(-1)?.pathname).toMatch(/^\/api\/vancouver\//);
  await page.getByRole("button", { name: "Show live buses" }).click();
  await expect(page.getByText("No live buses here yet")).toBeVisible();

  await page.reload();
  await expect(page).toHaveTitle("Vancouver Transit");
  await page.getByRole("combobox", { name: "City" }).selectOption("calgary");
  await expect(page.getByRole("button", { name: "Remove Beta Station from saved" })).toBeVisible();
});

test("a link opens its own city, for that tab only", async ({ page, context }) => {
  await openMap(page, "#stop=1234&city=toronto");
  await expect(page).toHaveTitle("Toronto Transit");
  await expect(page.getByText("Stop 1234")).toBeVisible();
  await expect(page).toHaveURL(/city=toronto/);
  const other = await context.newPage();
  await openMap(other);
  await expect(other).toHaveTitle("Calgary Transit");
});

test.describe("somewhere else", () => {
  test.use({ geolocation: { latitude: 45.5, longitude: -73.57 }, permissions: ["geolocation"] });
  test("offers the city someone is in", async ({ page }) => {
    await openMap(page);
    await expect(page.getByText("You're in Montréal")).toBeVisible();
    await page.getByRole("button", { name: "Switch", exact: true }).click();
    await expect(page).toHaveTitle("Montréal Transit");
    await expect(page.getByText("You're in Montréal")).toHaveCount(0);
  });
});

test.describe("a first visit from another time zone", () => {
  test.use({ timezoneId: "America/Vancouver" });
  test("starts in that city", async ({ page }) => {
    await openMap(page);
    await expect(page).toHaveTitle("Vancouver Transit");
  });
});
