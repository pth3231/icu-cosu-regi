// The design rules in DESIGN.md that only a browser can check.
import { expect, test } from "./test";

const AMBER = "rgb(233, 180, 76)";

test("marks the current page and view in amber", async ({ page }, info) => {
  const phone = info.project.name === "phone";
  await page.goto("/timetable");
  const current = page.locator('nav[aria-label="Main"]:visible [aria-current="page"]');
  await expect(phone ? current.locator(".tab-ico") : current).toHaveCSS("background-color", AMBER);
  if (phone) {
    await expect(page.locator('[data-view-button="courses"]')).toHaveCSS("background-color", AMBER);
  }
});

test("draws the phone's new plan button instead of typing a sign", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "phone layout");
  await page.goto("/timetable");
  await page.locator('[data-view-button="plan"]').click();
  const add = page.getByRole("button", { name: "New plan" });
  await expect(add).toHaveText("", { useInnerText: true });
  await expect(add.locator(".tt-short")).toHaveCSS("background-image", /linear-gradient/);
  const box = await add.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(43.5);
  expect(box?.height).toBeGreaterThanOrEqual(43.5);
});

test("gives the footer link a 44px target", async ({ page }) => {
  await page.goto("/");
  const link = page.getByRole("contentinfo").getByRole("link", { name: "Privacy" });
  const box = await link.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(43.5);
  expect(box?.height).toBeGreaterThanOrEqual(43.5);
});

test("gives the Super strip a 44px target on the narrowest laptop layout", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "laptop", "a phone has a button beside the list instead (#261)");
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/timetable");
  await expect(page.locator("#tt-list li").first()).toBeVisible(); // drawn for good
  const box = await page.locator('.tt-super-btn[data-day="M"][data-period="4"]').boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(43.5);
  expect(box?.height).toBeGreaterThanOrEqual(43.5);
  // What is left of the cell still takes a tap for the normal period.
  const cell = await page.locator('.tt-cell-btn[data-day="M"][data-period="4"]').boundingBox();
  expect((box?.x ?? 0) - (cell?.x ?? 0)).toBeGreaterThanOrEqual(43.5);
});
