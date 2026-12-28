import type { Course } from "../src/timetable/catalog";
import { type BrowserContext, expect, type Page, test } from "./test";

const chip = (page: Page, term: string) => page.locator(`#tt-terms button[data-term="${term}"]`);
const stored = (page: Page) => page.evaluate(() => localStorage.getItem("icu:timetable:v1"));

/** Two tabs of one browser. The old one read the course list from before `course` was published. */
async function twoTabs(context: BrowserContext, page: Page) {
  await page.goto("/timetable");
  const pressed = page.locator("#tt-terms button[aria-pressed=true]");
  const term = (await pressed.getAttribute("data-term")) as string;
  const course: Course = await page.evaluate(async (term) => {
    const { courses } = await (await fetch(`/catalog/${term}.json`)).json();
    return courses.find((c: Course) => c.slots.length); // one with a class time can be added
  }, term);

  const old = await context.newPage();
  const list = `**/catalog/${term}.json`;
  await old.route(list, async (route) => {
    const json = await (await route.fetch()).json();
    json.courses = json.courses.filter((c: Course) => c.id !== course.id);
    await route.fulfill({ json });
  });
  await old.goto("/timetable");
  await old.getByLabel("Search courses").fill(course.code);
  await expect(old.locator("#tt-count")).toHaveText(/\d+ courses?|No courses match/); // it has loaded
  await expect(old.locator(`li[data-id="${course.id}"]`)).toHaveCount(0);
  await old.unroute(list);

  const add = async () => {
    await page.getByLabel("Search courses").fill(course.code);
    await page
      .locator(`li[data-id="${course.id}"]`)
      .getByRole("button", { name: `Add ${course.code}` })
      .click();
  };
  return { old, term, course, list, add };
}

test("a tab with an older course list keeps a course added in another tab", async ({
  context,
  page,
}) => {
  const { old, course, add } = await twoTabs(context, page);
  await add();
  await expect(old.locator(`li[data-id="${course.id}"]`)).toBeVisible();
  expect(await stored(old)).toContain(`"${course.id}"`);
});

test("an older list that cannot be read again is still shown, and removes nothing", async ({
  context,
  page,
}) => {
  const { old, term, course, list, add } = await twoTabs(context, page);
  const other = old.locator(`#tt-terms button[data-term]:not([data-term="${term}"])`).first();
  await other.click();
  await expect(other).toHaveAttribute("aria-pressed", "true");
  await old.route(list, (route) => route.abort());
  await add();

  await chip(old, term).click();
  await expect(chip(old, term)).toHaveAttribute("aria-pressed", "true");
  await expect(old.locator("#tt-error")).toBeHidden();
  await expect(old.locator(`li[data-id="${course.id}"]`)).toHaveCount(0); // still the older list
  expect(await stored(old)).toContain(`"${course.id}"`);
  await expect(old.locator("#tt-notice")).toBeEmpty(); // nothing is reported as dropped
});
