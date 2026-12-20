import { expect, type Page, test } from "@playwright/test";

const run = Math.random().toString(36).slice(2, 8);

// Real catalog files are static assets. Tests read what is there and never rely on particular courses.
async function firstCourse(page: Page) {
  return page.evaluate(async () => {
    const index = await (await fetch("/catalog/index.json")).json();
    const term = index.terms[0].term as string;
    const c = (await (await fetch(`/catalog/${term}.json`)).json()).courses[0];
    return { term, code: c.code as string, title: c.title as string };
  });
}

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe("timetable page: courses", () => {
  test("a guest sees a term and course cards without signing in", async ({ page }) => {
    await page.goto("/timetable");
    await expect(page.locator("#tt-terms button").first()).toBeVisible();
    await expect(page.locator("#tt-terms button[aria-pressed=true]")).toHaveCount(1);
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    await expect(page.locator("#tt-count")).toContainText(/\d+ courses?/);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });

  test("search and filters make no network call", async ({ page }) => {
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const { code } = await firstCourse(page);
    const calls: string[] = [];
    page.on("request", (r) => calls.push(r.url()));
    await page.getByLabel("Search courses").fill(code);
    await expect(page.locator("#tt-list li").first()).toContainText(code);
    await page.getByRole("button", { name: "Japanese" }).click();
    await page.getByRole("button", { name: "English" }).click();
    await page.getByRole("button", { name: "All" }).click();
    await page.getByLabel("Search courses").fill("zzzz-no-such-course");
    await expect(page.locator("#tt-count")).toHaveText("No courses match.");
    expect(calls).toEqual([]);
  });

  test("language filter keeps only that language", async ({ page }) => {
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    await page.getByRole("button", { name: "Japanese" }).click();
    const tags = await page.locator("#tt-list li .tt-card-head").allTextContents();
    expect(tags.length).toBeGreaterThan(0);
    for (const t of tags) expect(t).toContain("JP");
  });

  test("phone: Courses and Timetable switch; laptop: both show", async ({ page }, info) => {
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    if (info.project.name === "phone") {
      await expect(page.locator("#tt-plan")).toBeHidden();
      await page.getByRole("button", { name: "Timetable", exact: true }).first().click();
      await expect(page.locator("#tt-plan")).toBeVisible();
      await expect(page.locator("#tt-list")).toBeHidden();
      await page.getByRole("button", { name: "Courses" }).click();
      await expect(page.locator("#tt-list")).toBeVisible();
    } else {
      await expect(page.locator("#tt-plan")).toBeVisible();
      await expect(page.locator("#tt-list")).toBeVisible();
      await expect(page.getByRole("button", { name: "Courses" })).toBeHidden();
    }
  });

  test("every tap target is at least 44px and nothing scrolls sideways", async ({ page }) => {
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const small = await page.evaluate(() =>
      [...document.querySelectorAll("a, button, input, select, textarea")]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && !el.closest("footer");
        })
        .filter((el) => el.getBoundingClientRect().height < 43.5)
        .map((el) => `${el.tagName} ${el.textContent?.trim().slice(0, 20)}`),
    );
    expect(small).toEqual([]);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });

  test("an admin reaches the timetable from the navigation and sees the same page", async ({
    page,
  }, info) => {
    await page.goto("/dev/login");
    await page.getByLabel("Email").fill(`tt-admin-${run}-${info.project.name}@icu.ac.jp`);
    await page.getByLabel("Role").selectOption("admin");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page
      .locator('nav[aria-label="Main"]:visible')
      .getByRole("link", { name: "Timetable" })
      .click();
    await expect(page).toHaveURL("/timetable");
    await expect(page.locator("#timetable")).toHaveAttribute("data-signed-in", "true");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
  });
});
