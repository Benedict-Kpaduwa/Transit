import AxeBuilder from "@axe-core/playwright";
import { expect, openMap, PLACES, test } from "./fake-city";

test("a commute is set up once, and says when to leave", async ({ page, city }) => {
  await openMap(page);
  await page.getByRole("button", { name: /Set up my commute/ }).click();
  for (const slot of ["home", "work"]) {
    await page.getByRole("button", { name: `Where is ${slot}?` }).click();
    await page.getByLabel(`Address for ${slot}`).fill("Work Tower");
    await page.getByRole("button", { name: "Work Tower 1 Test Av" }).click();
  }
  await page.getByRole("button", { name: "Friday" }).click(); // off on Fridays
  await expect(page.getByRole("radio")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Save commute" })).toHaveCSS("opacity", "1");
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .exclude(".mapboxgl-ctrl-attrib")
    .analyze();
  expect(violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html} ${n.any[0]?.message}`))).toEqual([]);
  await page.getByRole("button", { name: "Save commute" }).click();

  await expect(page.getByText(/Leave by/)).toBeVisible();
  await expect(page.getByText("3 min late")).toBeVisible();
  await expect(page.getByText("201: Delays")).toBeVisible();
  expect(city.posts["/commute/next"][0]).toEqual({
    days: [0, 1, 2, 3],
    work: expect.objectContaining({ rides: [{ from_stop: "A", to_stop: "C" }] }),
    home: expect.anything(),
  });

  await page.reload();
  await expect(page.getByText(/Leave by/)).toBeVisible();
});

const saved = (extra: object) => ({
  state: {
    home: { name: "Home", coordinates: PLACES.alpha },
    work: { name: "Work", coordinates: PLACES.work },
    stops: [],
    routes: [],
    seenAlerts: [],
    stepFree: false,
    ...extra,
  },
  version: 0,
});
const way = { time: "09:00", rides: [{ from_stop: "A", to_stop: "C" }], walks: [0, 0] };

test("a tapped notification opens the trip it is about", async ({ page, city }) => {
  await page.addInitScript(
    (value) => localStorage.setItem("saved", JSON.stringify(value)),
    saved({})
  );
  await openMap(page);
  await page.evaluate(() =>
    navigator.serviceWorker.dispatchEvent(
      new MessageEvent("message", { data: { open: "/#commute=home" } })
    )
  );
  await expect(page.getByRole("combobox", { name: "To", exact: true })).toHaveValue("Home");
  await expect(page.getByRole("combobox", { name: "From", exact: true })).toHaveValue("Work");
  expect(city.calls.some((c) => c.pathname.endsWith("/trip/plan"))).toBe(true);
});

test("moving house works the commute out again", async ({ page, city }) => {
  await page.addInitScript(
    (value) => localStorage.setItem("saved", JSON.stringify(value)),
    saved({
      commute: { days: [0], workBy: "08:00", homeAt: "16:00", work: way, home: way, places: "before" },
    })
  );
  await openMap(page);
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("saved")))
    .not.toContain("before");
  expect(city.posts["/commute/options"]).toHaveLength(2);
});
