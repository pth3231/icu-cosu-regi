import type { Course } from "../src/timetable/catalog";
import { expect, test } from "./test";

test("a tab with an older course list keeps a course added in another tab", async ({
  context,
  page,
}) => {
  await page.goto("/timetable");
  const term = await page.locator("#tt-terms button[aria-pressed=true]").getAttribute("data-term");
  const course: Course = await page.evaluate(async (term) => {
    const { courses } = await (await fetch(`/catalog/${term}.json`)).json();
    return courses.find((c: Course) => c.slots.length); // one with a class time can be added
  }, term);

  // The old tab reads the list from before this course was published.
  const old = await context.newPage();
  await old.route(`**/catalog/${term}.json`, async (route) => {
    const json = await (await route.fetch()).json();
    json.courses = json.courses.filter((c: Course) => c.id !== course.id);
    await route.fulfill({ json });
  });
  await old.goto("/timetable");
  await old.getByLabel("Search courses").fill(course.code);
  await expect(old.locator(`li[data-id="${course.id}"]`)).toHaveCount(0);
  await old.unroute(`**/catalog/${term}.json`);

  await page.getByLabel("Search courses").fill(course.code);
  await page
    .locator(`li[data-id="${course.id}"]`)
    .getByRole("button", { name: `Add ${course.code}` })
    .click();

  await expect(old.locator(`li[data-id="${course.id}"]`)).toBeVisible();
  expect(await old.evaluate(() => localStorage.getItem("icu:timetable:v1"))).toContain(
    `"${course.id}"`,
  );
});
