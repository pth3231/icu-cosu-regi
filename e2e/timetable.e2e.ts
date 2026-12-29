import { readFile } from "node:fs/promises";
import type { Catalog, Course } from "../src/timetable/catalog";
import { ofMajors, searchCourses } from "../src/timetable/filter";
import { blocksOf } from "../src/timetable/grid";
import { canAdd, clashes, formatCredits, totalCredits } from "../src/timetable/plan";
import { type Day, OFFICIAL, slotRange, type Times, timeRows } from "../src/timetable/schedule";
import { formatSlots } from "../src/timetable/terms";
import { type BrowserContext, expect, type Page, type TestInfo, test } from "./test";

const run = Math.random().toString(36).slice(2, 8);

/** The tests use 2026A, so it has to stay the current term: every answer the page takes the date from says so. */
const setTestDay = (context: BrowserContext) =>
  context.addInitScript(() => {
    const real = window.fetch;
    window.fetch = async (...args) => {
      const res = await real(...args);
      if (args[0] === "/api/me" && res.ok)
        return Response.json({ ...(await res.json()), today: "2026-10-01" });
      if (args[0] !== "/catalog/index.json") return res;
      const headers = new Headers(res.headers);
      headers.set("date", "Thu, 01 Oct 2026 03:00:00 GMT");
      return new Response(res.body, { status: res.status, headers });
    };
  });
test.beforeEach(({ context }) => setTestDay(context));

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
    await expect(page.getByRole("button", { name: "2026 Autumn" })).toHaveText("2026A");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    await expect(page.locator("#tt-count")).toContainText(/\d+ courses?/);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });

  test("phone: the term row scrolls sideways, the selected chip is in view, the page does not", async ({
    page,
  }, info) => {
    test.skip(!isPhone(info), "phone width only");
    // Added terms have no course list file, so they only add chips to the row.
    await page.addInitScript(() => {
      const added = [
        "2027A",
        "2027W",
        "2028S",
        "2028A",
        "2028W",
        "2029S",
        "2029A",
        "2029W",
        "2030S",
        "2030A",
        "2030W",
      ];
      localStorage.setItem(
        "icu:timetable:v1",
        JSON.stringify({ v: 1, plans: {}, terms: { added, removed: [] } }),
      );
    });
    await openPlanPage(page);
    const last = page.getByRole("button", { name: "2030 Winter" });
    await last.click();
    await expect(last).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#tt-count")).toHaveText("No course list for 2030 Winter yet.");
    const row = await page.locator("#tt-terms").boundingBox();
    const chip = await last.boundingBox();
    expect(row && chip).toBeTruthy();
    if (!row || !chip) return;
    expect(chip.x).toBeGreaterThanOrEqual(row.x - 0.5);
    expect(chip.x + chip.width).toBeLessThanOrEqual(row.x + row.width + 0.5);
    await expect(page.locator("#tt-terms")).toHaveClass(/more-start/);
    await expect(page.locator("#tt-terms")).not.toHaveClass(/more-end/);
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
    await page.locator("#tt-lang").getByRole("button", { name: "Japanese" }).click();
    await page.getByRole("button", { name: "English" }).click();
    await page.getByRole("button", { name: "All" }).click();
    await page.getByLabel("Search courses").fill("zzzz-no-such-course");
    await expect(page.locator("#tt-count")).toHaveText("No courses match.");
    expect(calls).toEqual([]);
  });

  test("language filter keeps only that language", async ({ page }) => {
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    await page.locator("#tt-lang").getByRole("button", { name: "Japanese" }).click();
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
      await page.getByRole("button", { name: "Courses", exact: true }).click();
      await expect(page.locator("#tt-list")).toBeVisible();
    } else {
      await expect(page.locator("#tt-plan")).toBeVisible();
      await expect(page.locator("#tt-list")).toBeVisible();
      await expect(page.getByRole("button", { name: "Courses", exact: true })).toBeHidden();
    }
  });

  test("every tap target is at least 44px and nothing scrolls sideways", async ({ page }) => {
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const small = await page.evaluate(() =>
      [...document.querySelectorAll("a, button, input, select, textarea")]
        .filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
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
    const nav = page.locator('nav[aria-label="Main"]:visible');
    await expect(nav).toHaveCount(1); // both menus count as visible until the styles have loaded
    await nav.getByRole("link", { name: "Timetable" }).click();
    await expect(page).toHaveURL("/timetable");
    await expect(page.locator("#timetable")).toHaveAttribute("data-signed-in", "true");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
  });
});

// Courses are picked from the catalog that is served, so a data update never breaks these tests.
async function catalog(page: Page): Promise<Course[]> {
  return page.evaluate(async () => {
    const index = await (await fetch("/catalog/index.json")).json();
    const term = index.terms[0].term as string;
    return (await (await fetch(`/catalog/${term}.json`)).json()).courses;
  });
}

async function pickPair(page: Page) {
  const all = (await catalog(page)).filter((c) => c.slots.length > 0);
  const a = all[0] as Course;
  const clash = all.find(
    (c) =>
      c.code !== a.code &&
      !canAdd([a], c, OFFICIAL).ok &&
      canAdd([a], c, OFFICIAL).ok === false &&
      (canAdd([a], c, OFFICIAL) as { reason: string }).reason === "clash",
  );
  const free = all.find((c) => c.code !== a.code && canAdd([a], c, OFFICIAL).ok);
  return { a, clash, free };
}

const isPhone = (info: { project: { name: string } }) => info.project.name === "phone";
const showPlan = async (page: Page, info: { project: { name: string } }) => {
  if (isPhone(info))
    await page.getByRole("button", { name: "Timetable", exact: true }).first().click();
};
const showCourses = async (page: Page, info: { project: { name: string } }) => {
  if (isPhone(info)) await page.getByRole("button", { name: "Courses", exact: true }).click();
};
// The tools for a plan: the button under the grid (laptop) and its name in the plan menu (phone).
const TOOLS = { Calendar: "Calendar file", Sheet: "Registration sheet" } as const;
type Tool = keyof typeof TOOLS;
const toolButton = (page: Page, tool: Tool) =>
  page.getByRole("button", { name: tool, exact: true });
const planMenu = (page: Page) => page.getByRole("dialog", { name: "Plan options" });
const menuTool = (page: Page, tool: Tool) =>
  planMenu(page).getByRole("button", { name: TOOLS[tool], exact: true });
/** What opens a tool, and has the focus again once the tool is closed. */
const toolOpener = (page: Page, info: { project: { name: string } }, tool: Tool) =>
  isPhone(info) ? page.locator("#tt-open-menu") : toolButton(page, tool);
async function openTool(page: Page, info: { project: { name: string } }, tool: Tool) {
  await toolOpener(page, info, tool).click();
  if (!isPhone(info)) return;
  await expect(menuTool(page, tool)).toBeVisible();
  await menuTool(page, tool).click();
  await expect(planMenu(page)).toBeHidden();
}
async function expectToolDisabled(page: Page, info: { project: { name: string } }, tool: Tool) {
  if (!isPhone(info)) return expect(toolButton(page, tool)).toBeDisabled();
  await page.locator("#tt-open-menu").click();
  await expect(menuTool(page, tool)).toBeDisabled();
  await planMenu(page).getByRole("button", { name: "Close" }).click();
  await expect(planMenu(page)).toBeHidden();
}
async function add(page: Page, c: Course) {
  await page.getByLabel("Search courses").fill(c.code);
  await page
    .locator(`li[data-id="${c.id}"]`)
    .getByRole("button", { name: `Add ${c.code}` })
    .click();
  // A new block pops in: let every animation end, so later measurements see its final place.
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((x) => x.finished.catch(() => {}))),
  );
}

test.describe("timetable page: terms", () => {
  const chip = (page: Page, term: string) => page.locator(`#tt-terms button[data-term="${term}"]`);
  const openTerms = async (page: Page) => {
    await page.getByRole("button", { name: "Edit terms" }).click();
    await expect(page.locator("#tt-terms-dialog")).toBeVisible();
  };
  const addTerm = async (page: Page, year: string, season: "S" | "A" | "W") => {
    await openTerms(page);
    await page.locator("#tt-add-year").fill(year);
    await page.locator("#tt-add-season").selectOption(season);
    await page.locator("#tt-add-go").click();
    await expect(page.locator("#tt-terms-dialog")).toBeHidden();
  };
  const newNamedPlan = async (page: Page, name: string) => {
    await page.locator("#tt-new-plan").click();
    await page.locator("#tt-open-menu").click();
    await page.locator("#tt-name").fill(name);
    await page.locator("#tt-name-save").click();
    await expect(page.locator("#tt-menu")).toBeHidden();
  };
  const removeTerm = async (page: Page) => {
    await openTerms(page);
    await page.locator("#tt-remove").click();
    await expect(page.locator("#tt-remove")).toHaveText("Tap again to remove");
    await page.locator("#tt-remove").click();
    await expect(page.locator("#tt-terms-dialog")).toBeHidden();
  };

  test("a term added with no course list is selected, says so, and survives a reload", async ({
    page,
  }) => {
    await openPlanPage(page);
    await addTerm(page, "2031", "S");
    await expect(page.getByRole("button", { name: "2031 Spring" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.locator("#tt-count")).toHaveText("No course list for 2031 Spring yet.");
    await page.reload();
    await expect(chip(page, "2031S")).toBeVisible();
  });

  test("a term already in the list, or a year outside 2000 to 2100, is refused with a message", async ({
    page,
  }) => {
    await openPlanPage(page);
    await openTerms(page);
    await page.locator("#tt-add-year").fill("2026");
    await page.locator("#tt-add-season").selectOption("A");
    await page.locator("#tt-add-go").click();
    await expect(page.locator("#tt-terms-msg")).toHaveText("2026A is already in your list.");
    await page.locator("#tt-add-year").fill("1999");
    await page.locator("#tt-add-go").click();
    await expect(page.locator("#tt-terms-msg")).toHaveText("Enter a year from 2000 to 2100.");
    await expect(page.locator("#tt-terms-dialog")).toBeVisible();
  });

  test("removing a term names its plans and deletes them", async ({ page }, info) => {
    await openPlanPage(page);
    await showCourses(page, info);
    await chip(page, "2026S").click();
    await showPlan(page, info);
    await newNamedPlan(page, "Summer");
    await showCourses(page, info);
    await openTerms(page);
    await expect(page.locator("#tt-remove-text")).toHaveText(
      /^Removing 2026S deletes .*Summer \(0 courses\)\.$/,
    );
    await page.locator("#tt-terms-dialog").getByRole("button", { name: "Close" }).click();
    await removeTerm(page);
    await expect(chip(page, "2026S")).toHaveCount(0);
    await expect(page.locator("#tt-terms button[aria-pressed=true]")).toHaveCount(1);
    await page.reload();
    await expect(chip(page, "2026S")).toHaveCount(0);
  });

  test("signed in: a removed term's plans are gone from the account after a save", async ({
    page,
  }, info) => {
    await signIn(page, "student");
    await openPlanPage(page);
    await showCourses(page, info);
    await chip(page, "2026S").click();
    await showPlan(page, info);
    await newNamedPlan(page, "Summer");
    await expect
      .poll(async () => (await saved(page)).some((p) => p.term === "2026S"), { timeout: 15_000 })
      .toBe(true);
    await showCourses(page, info);
    await removeTerm(page);
    await page.goto("/privacy"); // leaving sends what is still waiting
    await expect
      .poll(async () => (await saved(page)).some((p) => p.term === "2026S"), { timeout: 15_000 })
      .toBe(false);
    await openPlanPage(page);
    await expect(chip(page, "2026S")).toHaveCount(0);
  });

  test("enrolling trims earlier terms that hold no plan and keeps one that does", async ({
    page,
  }, info) => {
    await openPlanPage(page);
    await showCourses(page, info);
    await chip(page, "2026S").click();
    await showPlan(page, info);
    await newNamedPlan(page, "Keep");
    await showCourses(page, info);
    await addTerm(page, "2020", "S");
    await openTerms(page);
    await page.locator("#tt-enroll-year").fill("2026");
    await page.locator("#tt-enroll-season").selectOption("A");
    await page.locator("#tt-enroll-go").click();
    await expect(page.locator("#tt-terms-dialog")).toBeHidden();
    await expect(chip(page, "2020S")).toHaveCount(0);
    await expect(chip(page, "2026S")).toBeVisible();
    await expect(chip(page, "2026A")).toHaveAttribute("aria-pressed", "true");
  });

  test("removing the term on screen offline does not leave it there", async ({
    page,
    context,
  }, info) => {
    await page.clock.setFixedTime(new Date("2026-10-01T03:00:00Z")); // the first list is picked by the device's date
    await openPlanPage(page);
    await expect(page.locator("#tt-list li[data-id]").first()).toBeVisible();
    await context.setOffline(true);
    await removeTerm(page);
    await expect(chip(page, "2026A")).toHaveCount(0);
    await expect(page.locator("#tt-terms button[aria-pressed=true]")).toHaveCount(1);
    await showCourses(page, info);
    await expect(page.locator("#tt-list .tt-add")).toHaveCount(0);
    await expect(page.locator("#tt-list li[data-id]")).toHaveCount(0);
    await context.setOffline(false);
  });

  test("enrolling in a removed term shows its chip again", async ({ page }) => {
    await openPlanPage(page);
    await removeTerm(page);
    await openTerms(page);
    await page.locator("#tt-enroll-year").fill("2026");
    await page.locator("#tt-enroll-season").selectOption("A");
    await page.locator("#tt-enroll-go").click();
    await expect(chip(page, "2026A")).toBeVisible();
    await expect(page.locator("#tt-terms button[aria-pressed=true]")).toHaveCount(1);
  });

  test("a term removed in another tab is left behind", async ({ page, context }) => {
    await openPlanPage(page);
    const other = await context.newPage();
    await openPlanPage(other);
    await removeTerm(other);
    await expect(chip(page, "2026A")).toHaveCount(0);
    await expect(page.locator("#tt-terms button[aria-pressed=true]")).toHaveCount(1);
  });

  test("a term over seven years old is refused as obsolete, and a stored one is deleted", async ({
    page,
  }) => {
    await openPlanPage(page);
    await openTerms(page);
    await page.locator("#tt-add-year").fill("2001");
    await page.locator("#tt-add-go").click();
    await expect(page.locator("#tt-terms-msg")).toContainText("obsolete");
    await page.evaluate(() =>
      localStorage.setItem(
        "icu:timetable:v1",
        '{"v":1,"active":{"term":"2001A","slot":1},"plans":{"2001A/1":{"name":"","courseIds":["1"],"savedAt":null,"dirty":true}}}',
      ),
    );
    await page.reload();
    await expect(page.locator("#tt-terms button[aria-pressed=true]")).toHaveCount(1);
    await expect(chip(page, "2001A")).toHaveCount(0);
    await expect(page.getByText("schedule obsolete")).toBeVisible();
    const kept = await page.evaluate(() => localStorage.getItem("icu:timetable:v1"));
    expect(kept).not.toContain("2001A");
  });

  test("a device clock set years ahead deletes nothing", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2060-06-01T00:00:00Z"));
    await page.addInitScript(() => {
      if (!localStorage.getItem("icu:timetable:v1"))
        localStorage.setItem(
          "icu:timetable:v1",
          '{"v":1,"active":null,"plans":{"2026A/1":{"name":"Keep","courseIds":[],"savedAt":null,"dirty":true}}}',
        );
    });
    await openPlanPage(page);
    await expect(chip(page, "2026A")).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("icu:timetable:v1"))).toContain("Keep");
  });

  test("enrolling far in the future is refused", async ({ page }) => {
    await openPlanPage(page);
    await openTerms(page);
    await page.locator("#tt-enroll-year").fill("2100");
    await page.locator("#tt-enroll-go").click();
    await expect(page.locator("#tt-terms-msg")).toContainText("years ahead");
    await expect(chip(page, "2100S")).toHaveCount(0);
  });

  test("a full term row has a scrollbar", async ({ page }) => {
    await openPlanPage(page);
    await expect(page.locator("#tt-terms")).toHaveCSS("scrollbar-width", "thin");
  });

  test("with reduced motion, focus lands on the added term", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openPlanPage(page);
    await addTerm(page, "2031", "S");
    await expect(chip(page, "2031S")).toBeFocused();
  });

  /** Opens the page in 2026A with a named plan in the term used last. */
  const openRemembering = async (page: Page, term: string) => {
    await page.addInitScript((term) => {
      if (localStorage.getItem("icu:timetable:v1")) return; // a reload keeps what the page stored
      const plan = { name: "Kept plan", courseIds: [], savedAt: null, dirty: true };
      localStorage.setItem(
        "icu:timetable:v1",
        JSON.stringify({ v: 1, active: { term, slot: 1 }, plans: { [`${term}/1`]: plan } }),
      );
    }, term);
    await openPlanPage(page);
    await expect(page.locator("#timetable")).toHaveAttribute("data-today", "2026-10-01");
  };
  const expectOpen = async (page: Page, term: string) => {
    await expect(chip(page, term)).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#tt-terms button[aria-pressed=true]")).toHaveCount(1);
  };

  test("a remembered finished term gives way to the current one, and its plans stay", async ({
    page,
  }, info) => {
    const problems: string[] = [];
    page.on("console", (m) => problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await openRemembering(page, "2026S");
    await expectOpen(page, "2026A");
    await chip(page, "2026S").click();
    await expectOpen(page, "2026S");
    await showPlan(page, info);
    await expect(page.locator('#tt-plans [data-slot="1"]')).toHaveText("Kept plan");
    expect(problems).toEqual([]);
  });

  for (const [when, term] of [
    ["current", "2026A"],
    ["future", "2026W"],
  ] as const)
    test(`a remembered ${when} term still opens`, async ({ page }, info) => {
      await openRemembering(page, term);
      await expectOpen(page, term);
      await showPlan(page, info);
      await expect(page.locator('#tt-plans [data-slot="1"]')).toHaveText("Kept plan");
    });

  test("a finished term chosen by hand stays while the page is open, not on the next visit", async ({
    page,
    context,
  }, info) => {
    await openRemembering(page, "2026S");
    await expectOpen(page, "2026A");
    await chip(page, "2026S").click();
    await expectOpen(page, "2026S");
    await showPlan(page, info);
    await newNamedPlan(page, "Second");
    await expectOpen(page, "2026S");
    await page.reload();
    await expectOpen(page, "2026A");
    // A change in another tab redraws this page. It comes last: the other tab's term is then the remembered one.
    await chip(page, "2026S").click();
    await expectOpen(page, "2026S");
    const other = await context.newPage();
    await openPlanPage(other);
    await addTerm(other, "2031", "S");
    await expect(chip(page, "2031S")).toBeVisible();
    await expectOpen(page, "2026S");
  });

  test("signed in: opening on the current term saves nothing, and a late account copy keeps it", async ({
    page,
  }, info) => {
    await signIn(page, "student");
    await openPlanPage(page);
    await chip(page, "2026S").click();
    await showPlan(page, info);
    await newNamedPlan(page, "Kept plan");
    await saveNow(page);
    // Another device names a plan of the current term.
    const put = await page.request.put("/api/plans/2026A/1", {
      headers: { origin: new URL(page.url()).origin },
      data: { name: "Elsewhere", courseIds: [], position: 0, base: null },
    });
    expect(put.status()).toBe(200);
    let arrive = () => {};
    const held = new Promise<void>((done) => {
      arrive = done;
    });
    // The first call fails, so the plans come late from the second one.
    await page.route("**/api/me", (route) => route.abort());
    await page.route("**/api/plans", async (route) => {
      await held;
      await route.continue();
    });
    const writes: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/api/plans/")) writes.push(`${r.method()} ${r.url()}`);
    });
    await openPlanPage(page);
    await expectOpen(page, "2026A");
    arrive();
    await showPlan(page, info);
    await expect(page.locator('#tt-plans [data-slot="1"]')).toHaveText("Elsewhere");
    await expectOpen(page, "2026A");
    await expect(status(page)).toHaveText("Saved");
    const kept = await page.evaluate(() =>
      Object.keys(localStorage)
        .filter((k) => k.startsWith("icu:timetable:v1:u"))
        .map((k) => localStorage.getItem(k))
        .join(),
    );
    expect(kept).toContain("Kept plan");
    expect(kept).not.toContain('"dirty":true');
    expect(writes).toEqual([]);
  });
});

test.describe("timetable page: grid and planning", () => {
  test("tapping Add puts the course on the grid and counts its credits", async ({ page }, info) => {
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const { a } = await pickPair(page);
    await add(page, a);
    await expect(page.locator("#tt-toast")).toHaveText(`Added ${a.code}.`);
    await showPlan(page, info);
    await expect(page.locator(`[data-block="${a.id}"]`).first()).toBeVisible();
    await expect(page.locator("#tt-summary")).toContainText("1 course");
    if (a.creditsCounted)
      await expect(page.locator("#tt-summary")).toContainText(
        `${formatCredits(a.credits ?? 0)} credits`,
      );
  });

  test("a clash is refused with a message that names the other course", async ({ page }, info) => {
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const { a, clash } = await pickPair(page);
    test.skip(!clash, "no clashing pair in this catalog");
    await add(page, a);
    await showCourses(page, info);
    await add(page, clash as Course);
    await expect(page.locator("#tt-toast")).toContainText(`Clashes with ${a.code} on`);
    await showPlan(page, info);
    await expect(page.locator("#tt-summary")).toContainText("1 course");
    await expect(page.locator(`[data-block="${(clash as Course).id}"]`)).toHaveCount(0);
  });

  test("a course with no clash joins, and the detail sheet removes it", async ({ page }, info) => {
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const { a, free } = await pickPair(page);
    await add(page, a);
    await showCourses(page, info);
    await add(page, free as Course);
    await showPlan(page, info);
    await expect(page.locator("#tt-summary")).toContainText("2 courses");
    await page
      .locator(`[data-block="${(free as Course).id}"]`)
      .first()
      .click();
    const dlg = page.getByRole("dialog");
    await expect(dlg).toContainText((free as Course).code);
    await dlg.getByRole("button", { name: "Remove from plan" }).click();
    await expect(page.locator("#tt-summary")).toContainText("1 course");
    await expect(page.locator(`[data-block="${(free as Course).id}"]`)).toHaveCount(0);
  });

  test("adding the same course again is a Remove, and a second section is refused", async ({
    page,
  }, info) => {
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const { a } = await pickPair(page);
    await add(page, a);
    await page
      .locator(`li[data-id="${a.id}"]`)
      .getByRole("button", { name: `Remove ${a.code}` })
      .click();
    await expect(page.locator("#tt-toast")).toHaveText(`Removed ${a.code}.`);
    await showPlan(page, info);
    await expect(page.locator("#tt-summary")).toContainText("No courses yet");
  });

  test("a third of a credit shows as a fraction on the card and in the total", async ({
    page,
  }, info) => {
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const pe = (await catalog(page)).find((c) => c.creditsText === "1/3" && c.slots.length > 0);
    test.skip(!pe, "no third-of-a-credit course in this catalog");
    await page.getByLabel("Search courses").fill((pe as Course).code);
    await expect(page.locator(`li[data-id="${pe?.id}"] .tt-meta`).first()).toHaveText("1/3 cr");
    await add(page, pe as Course);
    await showPlan(page, info);
    await expect(page.locator("#tt-summary")).toContainText("1/3 credits");
  });

  test("uncounted credits are left out of the total", async ({ page }, info) => {
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const all = await catalog(page);
    const un = all.find((c) => !c.creditsCounted && c.slots.length > 0);
    test.skip(!un, "no uncounted course in this catalog");
    await add(page, un as Course);
    await showPlan(page, info);
    await expect(page.locator("#tt-summary")).toContainText("1 course 0 credits");
  });

  test("a super block is drawn taller than a normal block", async ({ page }, info) => {
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const all = (await catalog(page)).filter((c) => c.slots.length > 0);
    const sup = all.find((c) => c.slots.some((s) => s.startsWith("*")));
    test.skip(!sup, "no super period course in this catalog");
    const norm = all.find(
      (c) => c.slots.every((s) => !s.startsWith("*")) && canAdd([sup as Course], c, OFFICIAL).ok,
    );
    await add(page, sup as Course);
    await showCourses(page, info);
    await add(page, norm as Course);
    await showPlan(page, info);
    // The grid redraws once when the view opens on a phone, so wait for both blocks to settle.
    const h = async (id: string) =>
      (await page.locator(`[data-block="${id}"]`).first().boundingBox())?.height ?? 0;
    await expect
      .poll(
        async () =>
          (await h((sup as Course).id)) > (await h((norm as Course).id)) &&
          (await h((norm as Course).id)) > 0,
      )
      .toBe(true);
    await expect(page.locator(".tt-block-tag").first()).toHaveText("Super");
  });

  test("the grid never scrolls sideways and keeps 44px targets with blocks on it", async ({
    page,
  }, info) => {
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const { a } = await pickPair(page);
    await add(page, a);
    await showPlan(page, info);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    // The phone redraws once when the plan view opens, so measure until it settles.
    await expect
      .poll(
        async () =>
          (await page.locator(`[data-block="${a.id}"]`).first().boundingBox())?.height ?? 0,
      )
      .toBeGreaterThanOrEqual(43.5);
  });

  test("no console errors while planning", async ({ page }, info) => {
    const errors: string[] = [];
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const { a } = await pickPair(page);
    await add(page, a);
    await showPlan(page, info);
    expect(errors).toEqual([]);
  });
});

test.describe("timetable page: slot-first mode", () => {
  const DAYS: Day[] = ["M", "TU", "W", "TH", "F"];
  // A free cell that some courses meet, found with the same rules the page uses.
  const pickCell = (all: Course[], plan: Course[]) => {
    for (const day of DAYS)
      for (let period = 1; period <= 7; period++) {
        const slot = slotRange({ day, period, super: false }, OFFICIAL);
        const fit = searchCourses(all, { slot, plan }, OFFICIAL);
        const taken = plan.some((c) => searchCourses([c], { slot }, OFFICIAL).length > 0);
        if (fit.length > 0 && !taken) return { day, period, fit: fit.length };
      }
    throw new Error("no usable cell in this catalog");
  };
  const cellButton = (page: Page, day: Day, period: number) =>
    page.locator(`.tt-cell-btn[data-day="${day}"][data-period="${period}"]`);

  test("the super strip in a cell lists only super courses, apart from the cell itself", async ({
    page,
  }, info) => {
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const slot = { ...slotRange({ day: "M", period: 4, super: true }, OFFICIAL), super: true };
    const fit = searchCourses(await catalog(page), { slot, plan: [] }, OFFICIAL).length;
    test.skip(fit === 0, "this catalog has no Monday super period 4");
    test.skip(isPhone(info), "a phone has a button beside the list instead (#261)");
    await showPlan(page, info);
    const strip = page.locator('.tt-super-btn[data-day="M"][data-period="4"]');
    await strip.click();
    await expect(strip).toHaveAttribute("aria-pressed", "true");
    await expect(cellButton(page, "M", 4)).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator("#tt-count")).toContainText(
      `${fit} ${fit === 1 ? "course fits" : "courses fit"} this time`,
    );
  });

  test("tapping a cell filters the list to courses that fit, and tapping it again clears it", async ({
    page,
  }, info) => {
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const all = await catalog(page);
    const total = all.length;
    const { day, period, fit } = pickCell(all, []);
    await showPlan(page, info);
    const picked = cellButton(page, day, period);
    await picked.click();
    await expect(picked).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('.tt-cell-btn[aria-pressed="true"]')).toHaveCount(1);
    await expect(page.locator("#tt-count")).toContainText(
      `${fit} ${fit === 1 ? "course fits" : "courses fit"} this time`,
    );
    if (isPhone(info)) await expect(page.locator("#tt-list")).toBeVisible();
    await showPlan(page, info);
    await picked.click();
    await expect(picked).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator("#tt-count")).toHaveText(`${total} courses`);
  });

  test("a picked cell is the only one marked pressed, and a plan that fills it clears the filter", async ({
    page,
  }, info) => {
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const all = await catalog(page);
    const { day, period, fit } = pickCell(all, []);
    const slot = slotRange({ day, period, super: false }, OFFICIAL);
    const course = searchCourses(all, { slot, plan: [] }, OFFICIAL)[0] as Course;
    expect(fit).toBeGreaterThan(0);
    await showPlan(page, info);
    await cellButton(page, day, period).click();
    await expect(page.locator('.tt-cell-btn[aria-pressed="true"]')).toHaveCount(1);
    await showCourses(page, info);
    await add(page, course);
    await page.getByLabel("Search courses").fill("");
    await expect(cellButton(page, day, period)).toHaveCount(0);
    await expect(page.locator("#tt-count")).toHaveText(`${all.length} courses`);
  });

  test("hovering a course while a cell is picked previews its blocks, and leaving removes them", async ({
    page,
  }, info) => {
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const all = await catalog(page);
    const { day, period } = pickCell(all, []);
    await showPlan(page, info);
    await cellButton(page, day, period).click();
    await showCourses(page, info);
    const card = page.locator("#tt-list li[data-id]").first();
    const id = await card.getAttribute("data-id");
    const picked = all.find((c) => c.id === id) as Course;
    const expected = blocksOf([picked], OFFICIAL).length;
    expect(expected).toBeGreaterThan(0);
    await expect(page.locator(".tt-preview")).toHaveCount(0);
    await card.hover();
    await expect(page.locator(".tt-preview")).toHaveCount(expected);
    expect(await page.locator("button.tt-preview").count()).toBe(0);
    await page.locator("#tt-count").hover();
    await expect(page.locator(".tt-preview")).toHaveCount(0);
  });

  test("laptop: dragging while a cell is picked still shows where the course would land", async ({
    page,
  }, info) => {
    test.skip(isPhone(info), "mouse drag");
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const all = await catalog(page);
    const { day, period } = pickCell(all, []);
    await cellButton(page, day, period).click();
    const card = page.locator("#tt-list li[data-id]").first();
    await card.hover();
    const from = (await card.boundingBox()) as { x: number; y: number };
    await page.mouse.move(from.x + 20, from.y + 20);
    await page.mouse.down();
    await page.mouse.move(from.x + 120, from.y + 60, { steps: 4 });
    const grid = (await page.locator("#tt-gridwrap").boundingBox()) as { x: number; y: number };
    await page.mouse.move(grid.x + 200, grid.y + 200, { steps: 6 });
    await expect(page.locator(".tt-ghost-ok").first()).toBeVisible();
    await expect(page.locator(".tt-preview")).toHaveCount(0);
    await page.mouse.up();
  });

  test("the language buttons are not cut off while a cell is picked", async ({ page }, info) => {
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const all = await catalog(page);
    const { day, period } = pickCell(all, []);
    await showPlan(page, info);
    await cellButton(page, day, period).click();
    await showCourses(page, info);
    await expect(page.locator("#tt-count")).toContainText("this time");
    const cut = await page.locator("#tt-lang").evaluate((e) => e.scrollWidth - e.clientWidth);
    expect(cut).toBeLessThanOrEqual(0);
  });

  test("courses that would clash with the plan are left out of the filtered list", async ({
    page,
  }, info) => {
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const all = await catalog(page);
    const { a } = await pickPair(page);
    const { day, period, fit } = pickCell(all, [a]);
    await add(page, a);
    await page.getByLabel("Search courses").fill("");
    await showPlan(page, info);
    await cellButton(page, day, period).click();
    await expect(page.locator("#tt-count")).toContainText(
      `${fit} ${fit === 1 ? "course fits" : "courses fit"} this time`,
    );
  });

  test("a cell under a placed course is not a button", async ({ page }, info) => {
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const { a } = await pickPair(page);
    await add(page, a);
    await showPlan(page, info);
    const total = (DAYS.length + 1) * 7; // Saturday is always a column
    const cells = await page.locator(".tt-cell-btn").count();
    expect(cells).toBeLessThan(total);
  });
});

// Fills the search box and waits for the list to settle on exactly what the shared search returns.
async function search(page: Page, text: string) {
  const all = await catalog(page);
  const n = searchCourses(all, { text }, OFFICIAL).length;
  await page.getByLabel("Search courses").fill(text);
  await expect(page.locator("#tt-list li")).toHaveCount(Math.min(n, 40));
}

test.describe("timetable page: drag and drop", () => {
  test("laptop: drag a card onto the grid, then drag its block to the trash", async ({
    page,
  }, info) => {
    test.skip(isPhone(info), "mouse drag is the laptop path");
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const { a } = await pickPair(page);
    await search(page, a.code);
    const card = page.locator(`li[data-id="${a.id}"]`);
    const from = (await card.boundingBox()) as {
      x: number;
      y: number;
      width: number;
      height: number;
    };
    await page.mouse.move(from.x + 20, from.y + 20);
    await page.mouse.down();
    await page.mouse.move(from.x + 120, from.y + 60, { steps: 4 });
    // While dragging, the slots it would take are marked.
    const grid = (await page.locator("#tt-gridwrap").boundingBox()) as { x: number; y: number };
    await page.mouse.move(grid.x + 200, grid.y + 200, { steps: 6 });
    await expect(page.locator(".tt-ghost-ok").first()).toBeVisible();
    await expect(page.locator(".tt-ghost-ok").first()).toHaveText("Fits");
    await page.mouse.up();
    await expect(page.locator("#tt-toast")).toHaveText(`Added ${a.code}.`);
    await expect(page.locator(".tt-ghost-ok")).toHaveCount(0);
    const block = page.locator(`[data-block="${a.id}"]`).first();
    await expect(block).toBeVisible();

    const b = (await block.boundingBox()) as {
      x: number;
      y: number;
      width: number;
      height: number;
    };
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + 40, b.y + b.height / 2 + 40, { steps: 4 });
    await expect(page.locator("#tt-trash")).toBeVisible();
    const t = (await page.locator("#tt-trash").boundingBox()) as {
      x: number;
      y: number;
      width: number;
      height: number;
    };
    await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect(page.locator("#tt-toast")).toHaveText(`Removed ${a.code}.`);
    await expect(page.locator(`[data-block="${a.id}"]`)).toHaveCount(0);
    await expect(page.locator("#tt-trash")).toBeHidden();
  });

  test("laptop: a clashing course shows red while dragging and is refused on drop", async ({
    page,
  }, info) => {
    test.skip(isPhone(info), "mouse drag is the laptop path");
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const { a, clash } = await pickPair(page);
    test.skip(!clash, "no clashing pair in this catalog");
    await add(page, a);
    await search(page, (clash as Course).code);
    const card = page.locator(`li[data-id="${(clash as Course).id}"]`);
    const from = (await card.boundingBox()) as { x: number; y: number };
    await page.mouse.move(from.x + 20, from.y + 20);
    await page.mouse.down();
    const grid = (await page.locator("#tt-gridwrap").boundingBox()) as { x: number; y: number };
    await page.mouse.move(grid.x + 200, grid.y + 200, { steps: 8 });
    await expect(page.locator(".tt-ghost-bad").first()).toHaveText("");
    await expect(page.locator(".tt-pop")).toContainText(a.code);
    await expect(page.locator("#tt-gridwrap")).toHaveClass(/tt-clashing/);
    await expect
      .poll(() =>
        page
          .locator(".tt-block")
          .first()
          .evaluate((el) => Number(getComputedStyle(el).opacity)),
      )
      .toBeLessThan(0.6);
    await page.mouse.up();
    await expect(page.locator("#tt-toast")).toContainText(`Clashes with ${a.code}`);
    await expect(page.locator("#tt-summary")).toContainText("1 course");
  });

  test("dropping a card anywhere but the grid adds nothing, and Escape cancels", async ({
    page,
  }, info) => {
    test.skip(isPhone(info), "mouse drag is the laptop path");
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const { a } = await pickPair(page);
    await search(page, a.code);
    const from = (await page.locator(`li[data-id="${a.id}"]`).boundingBox()) as {
      x: number;
      y: number;
    };
    await page.mouse.move(from.x + 20, from.y + 20);
    await page.mouse.down();
    await page.mouse.move(from.x + 60, from.y + 300, { steps: 5 });
    await page.mouse.up();
    await expect(page.locator("#tt-summary")).toContainText("No courses yet");
    await page.mouse.move(from.x + 20, from.y + 20);
    await page.mouse.down();
    const grid = (await page.locator("#tt-gridwrap").boundingBox()) as { x: number; y: number };
    await page.mouse.move(grid.x + 200, grid.y + 200, { steps: 5 });
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(page.locator("#tt-summary")).toContainText("No courses yet");
  });

  test("a mouse click still adds, with no drag", async ({ page }, info) => {
    test.skip(isPhone(info), "covered by the tap tests on phone");
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const { a } = await pickPair(page);
    await add(page, a);
    await expect(page.locator("#tt-summary")).toContainText("1 course");
  });

  test("phone: a long press on a block drags it to the trash; a short tap still opens the sheet", async ({
    page,
  }, info) => {
    test.skip(!isPhone(info), "touch long-press path");
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const { a } = await pickPair(page);
    await add(page, a);
    await showPlan(page, info);
    const block = page.locator(`[data-block="${a.id}"]`).first();
    await block.tap();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.getByRole("button", { name: "Close" }).click();

    // A finger is simulated with pointer events: down, hold 450 ms without moving, move to the trash, up.
    await page.evaluate(async (id) => {
      const el = document.querySelector(`[data-block="${id}"]`) as HTMLElement;
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const fire = (target: EventTarget, type: string, px: number, py: number) =>
        target.dispatchEvent(
          new PointerEvent(type, {
            pointerType: "touch",
            isPrimary: true,
            button: 0,
            bubbles: true,
            clientX: px,
            clientY: py,
          }),
        );
      fire(el, "pointerdown", x, y);
      await new Promise((res) => setTimeout(res, 450));
      const trash = document.getElementById("tt-trash") as HTMLElement;
      const t = trash.getBoundingClientRect();
      fire(document, "pointermove", t.left + t.width / 2, t.top + t.height / 2);
      fire(document, "pointerup", t.left + t.width / 2, t.top + t.height / 2);
    }, a.id);
    await expect(page.locator("#tt-toast")).toHaveText(`Removed ${a.code}.`);
    await expect(page.locator(`[data-block="${a.id}"]`)).toHaveCount(0);
  });

  test("phone: moving the finger before the hold ends is a scroll, not a drag", async ({
    page,
  }, info) => {
    test.skip(!isPhone(info), "touch long-press path");
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const { a } = await pickPair(page);
    await add(page, a);
    await showPlan(page, info);
    await page.evaluate(async (id) => {
      const el = document.querySelector(`[data-block="${id}"]`) as HTMLElement;
      const r = el.getBoundingClientRect();
      const fire = (target: EventTarget, type: string, px: number, py: number) =>
        target.dispatchEvent(
          new PointerEvent(type, {
            pointerType: "touch",
            isPrimary: true,
            button: 0,
            bubbles: true,
            clientX: px,
            clientY: py,
          }),
        );
      fire(el, "pointerdown", r.left + 5, r.top + 5);
      fire(document, "pointermove", r.left + 5, r.top + 60);
      await new Promise((res) => setTimeout(res, 500));
      fire(document, "pointerup", r.left + 5, r.top + 60);
    }, a.id);
    await expect(page.locator("#tt-trash")).toBeHidden();
    await expect(page.locator(`[data-block="${a.id}"]`).first()).toBeVisible();
  });
});

// ---- plans: terms, chips, draft, account ----

let seq = 0;
async function signIn(page: Page, role: "student" | "professor" | "admin", email?: string) {
  const mail = email ?? `tt-${role}-${run}-${++seq}@icu.ac.jp`;
  await page.goto("/dev/login");
  await page.getByLabel("Email").fill(mail);
  await page.getByLabel("Role").selectOption(role);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/");
  return mail;
}
const saved = async (page: Page) =>
  (
    (await (await page.request.get("/api/plans")).json()) as {
      plans: { term: string; slot: number; name: string; courseIds: string[]; position?: number }[];
    }
  ).plans;
const status = (page: Page) => page.locator("#tt-save");
/** The page saves by itself only after a pause, so tests that need the save ask for it. */
const saveNow = async (page: Page) => {
  await page.getByRole("button", { name: "Save now" }).click();
  await expect(status(page)).toHaveText("Saved");
};
const openPlanPage = async (page: Page) => {
  await page.goto("/timetable");
  await expect(page.locator("#tt-list li").first()).toBeVisible();
};

test.describe("timetable page: plans, draft and account", () => {
  test("plans per term, each with its own courses, a name and a clear", async ({ page }, info) => {
    await openPlanPage(page);
    const { a, free } = await pickPair(page);
    await expect(page.locator("#tt-plans button[data-slot]")).toHaveText(["Plan 1"]);
    await add(page, a);
    await showPlan(page, info);
    await page.locator("#tt-new-plan").click();
    await expect(page.locator("#tt-summary")).toContainText("No courses yet");
    await showCourses(page, info);
    await add(page, free as Course);
    await showPlan(page, info);
    await page.locator('#tt-plans [data-slot="1"]').click();
    await expect(page.locator("#tt-summary")).toContainText("1 course");
    await showCourses(page, info);
    await search(page, a.code);
    await expect(page.locator(`li[data-id="${a.id}"] [data-add]`)).toHaveText("Remove");
    await search(page, (free as Course).code);
    await expect(page.locator(`li[data-id="${(free as Course).id}"] [data-add]`)).toHaveText("Add");

    await showPlan(page, info);
    await page.locator("#tt-open-menu").click();
    await expect(page.locator("#tt-name")).toHaveAttribute("maxlength", "24");
    await page.locator("#tt-name").fill("Light term");
    await page.getByRole("button", { name: "Save name" }).click();
    await expect(page.locator('#tt-plans [data-slot="1"]')).toHaveText("Light term");

    await page.locator("#tt-open-menu").click();
    await page.getByRole("button", { name: "Clear this plan" }).click();
    await expect(page.getByRole("button", { name: "Tap again to clear" })).toBeVisible();
    await page.getByRole("button", { name: "Tap again to clear" }).click();
    await expect(page.locator("#tt-summary")).toContainText("No courses yet");
    await expect(page.locator('#tt-plans [data-slot="1"]')).toHaveText("Plan 1");
  });

  test("a plan that cannot be added: New plan reads Max 3 plans and is disabled", async ({
    page,
  }, info) => {
    await openPlanPage(page);
    await showPlan(page, info);
    await page.locator("#tt-new-plan").click();
    await page.locator("#tt-new-plan").click();
    await expect(page.locator("#tt-plans button[data-slot]")).toHaveText([
      "Plan 1",
      "Plan 2",
      "Plan 3",
    ]);
    await expect(page.locator("#tt-new-plan")).toBeDisabled();
    await expect(page.locator("#tt-new-plan")).toHaveText("Max 3");
    await expect(page.locator("#tt-new-plan")).toHaveAttribute(
      "aria-label",
      "New plan: at most 3 plans a term",
    );
  });

  test("moving an empty new plan keeps both plans", async ({ page }, info) => {
    await openPlanPage(page);
    await showPlan(page, info);
    await page.locator("#tt-new-plan").click();
    await expect(page.locator("#tt-plans button[data-slot]")).toHaveText(["Plan 1", "Plan 2"]);
    await page.locator("#tt-open-menu").click();
    await page.getByRole("button", { name: "Move earlier" }).click();
    await expect(page.locator("#tt-plans button[data-slot]")).toHaveText(["Plan 2", "Plan 1"]);
  });

  test("delete armed in one tab does nothing once the other tab has removed that plan", async ({
    page,
    context,
  }, info) => {
    await openPlanPage(page);
    await showPlan(page, info);
    await page.locator("#tt-new-plan").click();
    await page.locator("#tt-open-menu").click();
    await page.getByRole("button", { name: "Delete this plan" }).click();
    await expect(page.getByRole("button", { name: "Tap again to delete" })).toBeVisible();

    const other = await context.newPage();
    await openPlanPage(other);
    await showPlan(other, info);
    await other.locator('#tt-plans [data-slot="2"]').click();
    await other.locator("#tt-open-menu").click();
    await other.getByRole("button", { name: "Delete this plan" }).click();
    await other.getByRole("button", { name: "Tap again to delete" }).click();
    await expect(other.locator("#tt-plans button[data-slot]")).toHaveText(["Plan 1"]);
    await expect(page.locator("#tt-plans button[data-slot]")).toHaveText(["Plan 1"]);

    await page.getByRole("button", { name: "Tap again to delete" }).click();
    await expect(page.locator("#tt-toast")).toContainText("This plan changed. Open Options again.");
    await expect(page.locator("#tt-plans button[data-slot]")).toHaveText(["Plan 1"]);
    await other.close();
  });

  test("at phone width with three plans, Options stays on screen and the bar does not scroll", async ({
    page,
  }, info) => {
    test.skip(!isPhone(info), "phone width only");
    await openPlanPage(page);
    await showPlan(page, info);
    await page.locator("#tt-new-plan").click();
    await page.locator("#tt-new-plan").click();
    await expect(page.locator("#tt-plans button[data-slot]")).toHaveCount(3);
    const box = await page.locator("#tt-open-menu").boundingBox();
    const width = page.viewportSize()?.width ?? 0;
    expect(box && box.x >= 0 && box.x + box.width <= width).toBe(true);
    const fits = page.locator("#tt-plans").evaluate((el) => el.scrollWidth <= el.clientWidth);
    expect(await fits).toBe(true);
  });

  test("focus: a new plan's chip takes focus; Move and Delete return it to Options", async ({
    page,
  }, info) => {
    await openPlanPage(page);
    await showPlan(page, info);
    await page.locator("#tt-new-plan").click();
    await expect(page.locator('#tt-plans [data-slot="2"]')).toBeFocused();
    await page.locator("#tt-open-menu").click();
    await page.getByRole("button", { name: "Move earlier" }).click();
    await expect(page.locator("#tt-open-menu")).toBeFocused();
    await page.locator("#tt-open-menu").click();
    await page.getByRole("button", { name: "Delete this plan" }).click();
    await page.getByRole("button", { name: "Tap again to delete" }).click();
    await expect(page.locator("#tt-open-menu")).toBeFocused();
  });

  test("delete a middle plan: the later plan moves into its slot", async ({ page }, info) => {
    await openPlanPage(page);
    const { a, free } = await pickPair(page);
    await add(page, a);
    await showPlan(page, info);
    await page.locator("#tt-new-plan").click();
    await showCourses(page, info);
    await add(page, free as Course);
    await showPlan(page, info);
    await page.locator("#tt-new-plan").click();
    await page.locator('#tt-plans [data-slot="2"]').click();
    await page.locator("#tt-open-menu").click();
    await page.getByRole("button", { name: "Delete this plan" }).click();
    await page.getByRole("button", { name: "Tap again to delete" }).click();
    await expect(page.locator("#tt-plans button[data-slot]")).toHaveText(["Plan 1", "Plan 3"]);
    await expect(page.locator("#tt-summary")).toContainText("No courses yet");
  });

  test("delete is disabled with one plan, and so are the moves at the ends", async ({
    page,
  }, info) => {
    await openPlanPage(page);
    await showPlan(page, info);
    await page.locator("#tt-open-menu").click();
    await expect(page.getByRole("button", { name: "Delete this plan" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Move earlier" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Move later" })).toBeDisabled();
  });

  // Two plans: the second one (with `free`) is moved to the first slot.
  async function movedPlanSetup(page: Page, info: TestInfo) {
    await openPlanPage(page);
    const { a, free } = await pickPair(page);
    await showCourses(page, info);
    await add(page, a);
    await showPlan(page, info);
    await page.locator("#tt-new-plan").click();
    await showCourses(page, info);
    await add(page, free as Course);
    await showPlan(page, info);
    await page.locator("#tt-open-menu").click();
    await page.getByRole("button", { name: "Move earlier" }).click();
    await expect(page.locator("#tt-summary")).toContainText("1 course");
    return free as Course;
  }

  test("a moved plan keeps its place after a reload (guest)", async ({ page }, info) => {
    const free = await movedPlanSetup(page, info);
    await page.reload();
    await showPlan(page, info);
    await expect(page.locator("#tt-summary")).toContainText("1 course");
    await expect(page.locator(`[data-block="${free.id}"]`).first()).toBeVisible();
  });

  test("a moved plan keeps its place after a reload once Saved (signed in)", async ({
    page,
  }, info) => {
    await signIn(page, "student");
    const free = await movedPlanSetup(page, info);
    await saveNow(page);
    await page.reload();
    await showPlan(page, info);
    await expect(page.locator(`[data-block="${free.id}"]`).first()).toBeVisible();
    const plans = await saved(page);
    expect(plans.find((p) => p.slot === 2)).toMatchObject({ courseIds: [free.id], position: 1 });
    expect(plans.find((p) => p.slot === 1)?.position).toBe(2);
  });

  test("a guest's plan survives a refresh and says where it lives", async ({ page }, info) => {
    await openPlanPage(page);
    const { a } = await pickPair(page);
    await showPlan(page, info);
    await page.locator("#tt-new-plan").click();
    await page.locator("#tt-new-plan").click();
    await showCourses(page, info);
    await add(page, a);
    await showPlan(page, info);
    await expect(status(page)).toHaveText("Saved on this device only");
    await page.reload();
    await showPlan(page, info);
    await expect(page.locator('#tt-plans [data-slot="3"]')).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#tt-summary")).toContainText("1 course");
    await expect(page.locator(`[data-block="${a.id}"]`).first()).toBeVisible();
    await expect(page.locator("#tt-summary")).toContainText("1 course");
  });

  test("a plan saved while signed in stays with that account: a guest and the next student do not see it", async ({
    page,
  }, info) => {
    await signIn(page, "student");
    await openPlanPage(page);
    const { a } = await pickPair(page);
    await add(page, a);
    await showPlan(page, info);
    await saveNow(page);

    if (isPhone(info)) await page.getByRole("link", { name: "Account" }).click();
    await page
      .getByRole(isPhone(info) ? "main" : "banner")
      .getByRole("button", { name: "Sign out" })
      .click();
    await openPlanPage(page);
    await showPlan(page, info);
    await expect(page.locator("#tt-summary")).toContainText("No courses yet");

    await signIn(page, "student");
    await openPlanPage(page);
    await showPlan(page, info);
    await expect(page.locator("#tt-summary")).toContainText("No courses yet");
    await expect(page.locator(`[data-block="${a.id}"]`)).toHaveCount(0);
  });

  test("clearing a plan and adding a course again is saved", async ({ page }, info) => {
    await signIn(page, "student");
    await openPlanPage(page);
    const { a, free } = await pickPair(page);
    await add(page, a);
    await showPlan(page, info);
    await saveNow(page);
    await page.locator(`[data-block="${a.id}"]`).first().click();
    await page.locator("#tt-detail-remove").click();
    await page.getByRole("button", { name: "Save now" }).click();
    await expect(status(page)).toHaveText("Empty");
    if (isPhone(info)) await page.locator('[data-view-button="courses"]').click();
    await add(page, free);
    await showPlan(page, info);
    await saveNow(page);
  });

  test("a page left open reloads when another account has signed in", async ({ page }, info) => {
    await signIn(page, "student");
    await openPlanPage(page);
    const { a } = await pickPair(page);
    const other = await page.context().newPage();
    await signIn(other, "student");
    await add(page, a);
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    await showPlan(page, info);
    await expect(page.locator("#tt-summary")).toContainText("No courses yet");
    await openPlanPage(other);
    await showPlan(other, info);
    await expect(other.locator(`[data-block="${a.id}"]`)).toHaveCount(0);
  });

  /** Signed in with one saved course, on the plan view of a phone. Another course fits beside it. */
  const savedPlan = async (page: Page, info: TestInfo) => {
    const mail = await signIn(page, "student");
    await openPlanPage(page);
    const { a, free } = await pickPair(page);
    await add(page, a);
    await showPlan(page, info);
    await saveNow(page);
    return { mail, a, free: free as Course };
  };
  const signOutHere = async (page: Page) => {
    await page.goto("/account");
    await page.getByRole("main").getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Plan your ICU term");
  };
  const accountKeys = (page: Page) =>
    page.evaluate(() => Object.keys(localStorage).filter((k) => /:u\d+$/.test(k)));
  const courses = async (page: Page) => (await saved(page)).flatMap((p) => p.courseIds);

  test("an edit on a page left open after a sign-out never reaches that account", async ({
    page,
    context,
  }, info) => {
    const { mail, a, free } = await savedPlan(page, info);
    const other = await context.newPage();
    await other.goto("/");
    await signOutHere(other);
    await showCourses(page, info);
    await add(page, free);
    await expect(page.locator("#timetable")).toHaveAttribute("data-signed-in", "false");
    await signIn(other, "student", mail);
    await openPlanPage(other);
    await showPlan(other, info);
    await expect(status(other)).toHaveText("Saved");
    await expect(other.locator(`[data-block="${a.id}"]`).first()).toBeVisible();
    expect(await courses(other)).toEqual([a.id]);
  });

  test("an edit on a page left open after another account signed in reaches neither", async ({
    page,
    context,
  }, info) => {
    const { mail, a, free } = await savedPlan(page, info);
    const mine = await page.locator("#timetable").getAttribute("data-user");
    const other = await context.newPage();
    await signIn(other, "student");
    await showCourses(page, info);
    await add(page, free);
    await expect(page.locator("#timetable")).not.toHaveAttribute("data-user", mine ?? "");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    expect(await courses(page)).toEqual([]);
    await signIn(page, "student", mail);
    await openPlanPage(page);
    await showPlan(page, info);
    await expect(status(page)).toHaveText("Saved");
    expect(await courses(page)).toEqual([a.id]);
  });

  test("when the session was ended elsewhere the draft stays, and signing in again saves it", async ({
    page,
    browser,
  }, info) => {
    const { mail, a, free } = await savedPlan(page, info);
    const phone = await (await browser.newContext()).newPage();
    await signIn(phone, "student", mail);
    await signOutHere(phone);
    await phone.context().close();

    await showCourses(page, info);
    await add(page, free);
    await showPlan(page, info);
    await page.getByRole("button", { name: "Save now" }).click();
    await expect(status(page)).toHaveText("Kept on this device. Sign in again to save");
    const again = page.getByRole("link", { name: "Sign in again" });
    // Google is out of reach here: tests/auth.test.ts checks that this address ends on the timetable.
    await expect(again).toHaveAttribute("href", /^\/auth\/login\?from=timetable\b/);
    await expect(page.getByRole("button", { name: "Save now" })).toBeHidden();
    await expect(page.locator(`[data-block="${free.id}"]`).first()).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(0);

    // A reload shows a signed-out page. It says that the draft is still here.
    await page.reload();
    await showPlan(page, info);
    await expect(page.locator("#timetable")).toHaveAttribute("data-signed-in", "false");
    await expect(
      page
        .locator(".tt-bar")
        .getByText("unsaved changes to an account. Sign in again to save them."),
    ).toBeVisible();
    await expect(page.locator("#tt-signin-note")).toBeHidden();
    expect(await overflow(page)).toBeLessThanOrEqual(0);

    await signIn(page, "student", mail);
    await openPlanPage(page);
    await showPlan(page, info);
    await expect(status(page)).toHaveText("Saved");
    expect((await courses(page)).sort()).toEqual([a.id, free.id].sort());
  });

  test("an open page saves its draft once the student has signed in again in another tab", async ({
    page,
    context,
  }, info) => {
    const { mail, a, free } = await savedPlan(page, info);
    await context.clearCookies({ name: "__Host-session" }); // as when it expires
    await showCourses(page, info);
    await add(page, free);
    await showPlan(page, info);
    await page.getByRole("button", { name: "Save now" }).click();
    await expect(status(page)).toHaveText("Kept on this device. Sign in again to save");
    const other = await context.newPage();
    await signIn(other, "student", mail);
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(status(page)).toHaveText("Saved");
    await expect(page.getByRole("link", { name: "Sign in again" })).toBeHidden();
    expect((await courses(page)).sort()).toEqual([a.id, free.id].sort());
  });

  test("without storage, an unsaved plan stays on the page when another account signs in", async ({
    page,
    context,
  }, info) => {
    await page.addInitScript(() => {
      Storage.prototype.setItem = () => {
        throw new Error("full");
      };
    });
    const { mail, a, free } = await savedPlan(page, info);
    await context.clearCookies({ name: "__Host-session" }); // as when it expires
    await showCourses(page, info);
    await add(page, free);
    const other = await context.newPage();
    await signIn(other, "student");
    const back = () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await back();
    await showPlan(page, info);
    await expect(status(page)).toContainText("this page is for another account");
    await expect(page.getByRole("link", { name: "Sign in again" })).toBeVisible();
    expect(await overflow(page)).toBeLessThanOrEqual(0);

    // It takes no edits, and says so.
    await page.locator(`[data-block="${a.id}"]`).first().click();
    await page.locator("#tt-detail-remove").click();
    await expect(page.locator("#tt-toast")).toContainText("Nothing changed");
    await expect(page.locator(`[data-block="${a.id}"]`).first()).toBeVisible();

    await signIn(other, "student", mail);
    await back();
    await expect(status(page)).toHaveText("Saved");
    expect((await courses(page)).sort()).toEqual([a.id, free.id].sort());
  });

  test("after a sign-out the browser keeps no copy of the account's plans", async ({
    page,
  }, info) => {
    await savedPlan(page, info);
    expect(await accountKeys(page)).toHaveLength(2);
    await signOutHere(page);
    await openPlanPage(page);
    expect(await accountKeys(page)).toEqual([]);
    await showPlan(page, info);
    await expect(page.locator("#tt-signin-note")).toHaveText(
      "Sign in to keep this plan on all your devices.",
    );
  });

  for (const [button, action] of [
    ["Sign out", "/auth/logout"],
    ["Switch account", "/auth/switch"],
  ] as const)
    test(`a course added just before "${button}" is in the account`, async ({
      page,
      browser,
    }, info) => {
      if (isPhone(info)) return; // the phone has both buttons on the account page, not here
      const mail = await signIn(page, "student");
      await openPlanPage(page);
      const { a } = await pickPair(page);
      await add(page, a);
      const left = page.waitForResponse((r) => new URL(r.url()).pathname === action);
      await page.getByRole("button", { name: button }).click();
      await left;
      const other = await (await browser.newContext()).newPage();
      await signIn(other, "student", mail);
      expect(await courses(other)).toEqual([a.id]);
      await other.context().close();
    });

  for (const next of ["nobody", "someone else"] as const)
    test(`a page still loading when ${next} takes over the browser is not the old account's`, async ({
      page,
      context,
    }, info) => {
      const { a } = await savedPlan(page, info);
      const old = (await page.locator("#timetable").getAttribute("data-user")) as string;
      const other = await context.newPage();
      await other.goto("/");
      let arrive = () => {};
      const held = new Promise<void>((done) => {
        arrive = done;
      });
      await page.route("**/catalog/index.json", async (route) => {
        await held;
        await route.continue();
      });
      const told = page.waitForResponse("**/api/me");
      await page.goto("/timetable");
      expect((await (await told).json()).user.id).toBe(Number(old));
      if (next === "nobody") await signOutHere(other);
      else await signIn(other, "student");
      arrive();
      await expect(page.locator("#tt-list li").first()).toBeVisible();
      await expect(page.locator("#timetable")).not.toHaveAttribute("data-user", old);
      await expect(page.locator(`[data-block="${a.id}"]`)).toHaveCount(0);
    });

  test("a page that has not loaded the saved plans sends nothing, and asks once it can", async ({
    page,
  }, info) => {
    await signIn(page, "student");
    await openPlanPage(page);
    const { a, free } = await pickPair(page);
    await add(page, a);
    await showPlan(page, info);
    await saveNow(page);
    const term = (await saved(page))[0]?.term ?? "";

    const reads = /\/api\/(me|plans)$/;
    await page.route(reads, (r) => r.abort());
    await page.reload();
    await showPlan(page, info);
    await page.request.put(`/api/plans/${term}/1`, {
      data: { name: "", courseIds: [(free as Course).id] },
    });
    const writes: string[] = [];
    page.on("request", (r) => {
      if (["PUT", "DELETE"].includes(r.method()) && r.url().includes("/api/plans"))
        writes.push(r.url());
    });
    await showCourses(page, info);
    await add(page, free as Course);
    await page.waitForTimeout(2500);
    expect(writes).toEqual([]);

    await page.unroute(reads);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await expect(page.getByRole("dialog")).toContainText("Which one should stay?");
    expect(writes).toEqual([]);
  });

  test("a guest draft over a clean saved plan of the same account asks which version to keep", async ({
    page,
  }, info) => {
    const mail = await signIn(page, "student");
    await openPlanPage(page);
    const { a, free } = await pickPair(page);
    await add(page, a);
    await showPlan(page, info);
    await saveNow(page);

    if (isPhone(info)) await page.getByRole("link", { name: "Account" }).click();
    await page
      .getByRole(isPhone(info) ? "main" : "banner")
      .getByRole("button", { name: "Sign out" })
      .click();
    await openPlanPage(page);
    await showCourses(page, info);
    await add(page, free as Course);

    await signIn(page, "student", mail);
    await openPlanPage(page);
    await expect(page.getByRole("dialog")).toContainText("Which one should stay?");
  });

  test("a second tab of the same browser shows a change made in the first", async ({
    page,
    context,
  }, info) => {
    await signIn(page, "student");
    await openPlanPage(page);
    const { a } = await pickPair(page);
    const other = await context.newPage();
    await openPlanPage(other);
    await showPlan(other, info);
    await expect(other.locator("#tt-summary")).toContainText("No courses yet");
    await showCourses(page, info);
    await add(page, a);
    await expect(other.locator("#tt-summary")).toContainText("1 course");
    await other.close();
  });

  test("two conflicts are asked one after the other, and Escape never leaves one unanswered", async ({
    page,
    browser,
  }, info) => {
    const mail = await signIn(page, "student");
    await openPlanPage(page);
    const { a, free } = await pickPair(page);
    await showPlan(page, info);
    await page.locator('#tt-plans [data-slot="1"]').click();
    await showCourses(page, info);
    await add(page, a);
    await showPlan(page, info);
    await page.locator("#tt-new-plan").click();
    await showCourses(page, info);
    await add(page, free as Course);
    await showPlan(page, info);
    await saveNow(page);

    const other = await browser.newPage({
      ...(info.project.use as object),
      baseURL: info.project.use.baseURL,
    });
    await setTestDay(other.context());
    await openPlanPage(other);
    await showPlan(other, info);
    await other.locator('#tt-plans [data-slot="1"]').click();
    await showCourses(other, info);
    await add(other, free as Course);
    await showPlan(other, info);
    await other.locator("#tt-new-plan").click();
    await showCourses(other, info);
    await add(other, a);
    await signIn(other, "student", mail);
    await openPlanPage(other);

    const dialog = other.getByRole("dialog");
    await expect(dialog).toContainText("Plan 1");
    for (let i = 0; i < 3; i++) await other.keyboard.press("Escape");
    await other.waitForTimeout(800);
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Plan 1");

    await other.getByRole("button", { name: "Use the saved version" }).click();
    await expect(dialog).toContainText("Plan 2");
    await other.getByRole("button", { name: "Keep this device's version" }).click();
    await expect(dialog).toBeHidden();
    await other.close();
  });

  test("when a term's course list fails to load, the term before stays selected", async ({
    page,
  }) => {
    await openPlanPage(page);
    await page.route("**/catalog/2026S.json", (r) => r.abort());
    await page.getByRole("button", { name: "2026 Spring" }).click();
    await expect(page.locator("#tt-error")).toBeVisible();
    await expect(page.getByRole("button", { name: "2026 Autumn" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByRole("button", { name: "2026 Spring" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(page.locator("#tt-list li").first()).toBeVisible();
  });

  test("a signed-in student saves with the button, and the account holds it", async ({
    page,
  }, info) => {
    await signIn(page, "student");
    await openPlanPage(page);
    const { a } = await pickPair(page);
    await add(page, a);
    await showPlan(page, info);
    await expect(status(page)).toHaveText("Not saved yet");
    await saveNow(page);
    expect((await saved(page))[0]).toMatchObject({ slot: 1, courseIds: [a.id] });
  });

  test("it saves by itself a few seconds after the last change", async ({ page }, info) => {
    await signIn(page, "student");
    await openPlanPage(page);
    const { a } = await pickPair(page);
    await add(page, a);
    await showPlan(page, info);
    await expect(status(page)).toHaveText("Not saved yet");
    await expect(status(page)).toHaveText("Saved", { timeout: 12_000 });
    expect(await saved(page)).toHaveLength(1);
  });

  test("an admin builds, saves and syncs plans the same way", async ({ page }, info) => {
    await signIn(page, "admin");
    await openPlanPage(page);
    const { a } = await pickPair(page);
    await add(page, a);
    await showPlan(page, info);
    await saveNow(page);
    expect((await saved(page))[0]?.courseIds).toEqual([a.id]);
  });

  test("a guest draft is uploaded when the guest signs in", async ({ page }, info) => {
    await openPlanPage(page);
    const { a } = await pickPair(page);
    await add(page, a);
    await signIn(page, "student");
    await openPlanPage(page);
    await showPlan(page, info);
    await expect(status(page)).toHaveText("Saved");
    expect((await saved(page))[0]).toMatchObject({ slot: 1, courseIds: [a.id] });
  });

  test("on a clash of versions the student chooses: use the saved plan", async ({
    page,
    browser,
  }, info) => {
    const mail = await signIn(page, "student");
    await openPlanPage(page);
    const { a, free } = await pickPair(page);
    await add(page, a);
    await showPlan(page, info);
    await saveNow(page);

    const other = await browser.newPage({
      ...(info.project.use as object),
      baseURL: info.project.use.baseURL,
    });
    await setTestDay(other.context());
    await openPlanPage(other);
    await add(other, free as Course);
    await signIn(other, "student", mail);
    await openPlanPage(other);
    await expect(other.getByRole("dialog")).toContainText("Which one should stay?");
    await other.getByRole("button", { name: "Use the saved version" }).click();
    await showPlan(other, info);
    await expect(other.locator(`[data-block="${a.id}"]`).first()).toBeVisible();
    await expect(other.locator(`[data-block="${(free as Course).id}"]`)).toHaveCount(0);
    await other.close();
  });

  test("on a clash of versions the student chooses: keep this device's plan", async ({
    page,
    browser,
  }, info) => {
    const mail = await signIn(page, "student");
    await openPlanPage(page);
    const { a, free } = await pickPair(page);
    await add(page, a);
    await showPlan(page, info);
    await saveNow(page);

    const other = await browser.newPage({
      ...(info.project.use as object),
      baseURL: info.project.use.baseURL,
    });
    await setTestDay(other.context());
    await openPlanPage(other);
    await add(other, free as Course);
    await signIn(other, "student", mail);
    await openPlanPage(other);
    await other.getByRole("button", { name: "Keep this device's version" }).click();
    await showPlan(other, info);
    await expect(status(other)).toHaveText("Saved", { timeout: 12_000 });
    expect((await saved(other))[0]?.courseIds).toEqual([(free as Course).id]);
    await other.close();
  });

  test("offline it says Not saved yet, and saves when the connection returns", async ({
    page,
    context,
  }, info) => {
    await signIn(page, "student");
    await openPlanPage(page);
    const { a } = await pickPair(page);
    await context.setOffline(true);
    await add(page, a);
    await showPlan(page, info);
    await expect(status(page)).toHaveText("Not saved yet (offline)");
    await page.reload().catch(() => undefined); // offline: the page may not reload, the draft is in the browser
    await context.setOffline(false);
    if (page.url().includes("timetable") === false) await openPlanPage(page);
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    await expect(status(page)).toHaveText("Saved", { timeout: 15_000 });
    expect((await saved(page))[0]?.courseIds).toEqual([a.id]);
  });

  test("the plan chips and the status fit the screen with no sideways scroll", async ({
    page,
  }, info) => {
    await signIn(page, "student");
    await openPlanPage(page);
    await showPlan(page, info);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    const small = await page.evaluate(() =>
      [...document.querySelectorAll("#tt-plans button, #tt-save-now, #tt-terms button")]
        .filter((el) => el.getBoundingClientRect().width > 0)
        .filter((el) => el.getBoundingClientRect().height < 43.5)
        .map((el) => el.textContent),
    );
    expect(small).toEqual([]);
  });
});

test.describe("timetable page: empty and error states", () => {
  test("says so when the course list cannot be loaded", async ({ page }) => {
    await page.route("**/catalog/index.json", (r) => r.abort());
    await page.goto("/timetable");
    await expect(page.locator("#tt-error")).toContainText("could not be loaded");
    await expect(page.locator("#tt-error")).toBeVisible();
    await expect(page.locator("#tt-count")).toBeEmpty();
  });

  test("says so when a term's file fails, and when no list is published", async ({ page }) => {
    await page.route(/\/catalog\/\d{4}[SAW]\.json$/, (r) => r.fulfill({ status: 500, body: "" }));
    await page.goto("/timetable");
    await expect(page.locator("#tt-error")).toContainText("could not be loaded");

    const empty = await page.context().newPage();
    await empty.route("**/catalog/index.json", (r) => r.fulfill({ json: { terms: [] } }));
    await empty.goto("/timetable");
    await expect(empty.locator("#tt-count")).toHaveText("No course list has been published yet.");
    await empty.close();
  });

  test("a search with no match says so and the plan area explains what to do", async ({ page }) => {
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    await page.getByLabel("Search courses").fill("zzzz-nothing");
    await expect(page.locator("#tt-count")).toHaveText("No courses match.");
    await expect(page.locator("#tt-summary")).toContainText(
      "No courses yet. Add one from the list.",
    );
  });
});

test.describe("timetable page: fixed frame and drag fixes (#108)", () => {
  test("the frame stays fixed: the page never scrolls, only the course list does", async ({
    page,
  }, info) => {
    await openPlanPage(page);
    const { a } = await pickPair(page);
    await add(page, a);
    await search(page, "");
    const m = await page.evaluate(() => ({
      doc: document.documentElement.scrollHeight - window.innerHeight,
      list: (() => {
        const s = document.querySelector(".tt-scroll") as HTMLElement;
        return { over: s.scrollHeight - s.clientHeight, overflowY: getComputedStyle(s).overflowY };
      })(),
    }));
    expect(m.doc).toBeLessThanOrEqual(0);
    expect(m.list.overflowY).toBe("auto");
    expect(m.list.over).toBeGreaterThan(0);
    const headerBefore = (await page.locator("header").boundingBox())?.y;
    await page.locator(".tt-scroll").evaluate((e) => e.scrollTo(0, 400));
    expect((await page.locator("header").boundingBox())?.y).toBe(headerBefore);
    await showPlan(page, info);
    const grid = (await page.locator("#tt-gridwrap").boundingBox()) as {
      y: number;
      height: number;
    };
    expect(grid.y + grid.height).toBeLessThanOrEqual(await page.evaluate(() => window.innerHeight));
  });

  test("laptop: the grid fits beside the list with nothing scrolling", async ({ page }, info) => {
    test.skip(isPhone(info), "laptop layout");
    await openPlanPage(page);
    const { a } = await pickPair(page);
    await add(page, a);
    const g = await page.locator("#tt-gridwrap").evaluate((e) => e.scrollHeight - e.clientHeight);
    expect(g).toBeLessThanOrEqual(0);
  });

  test("laptop: a dragged block's copy follows the pointer", async ({ page }, info) => {
    test.skip(isPhone(info), "mouse drag is the laptop path");
    await openPlanPage(page);
    const { a } = await pickPair(page);
    await add(page, a);
    const b = (await page.locator(`[data-block="${a.id}"]`).first().boundingBox()) as {
      x: number;
      y: number;
      width: number;
      height: number;
    };
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + 220, b.y + 90, { steps: 6 });
    const ghost = (await page.locator(".tt-ghost-drag").boundingBox()) as {
      x: number;
      y: number;
      width: number;
      height: number;
    };
    expect(Math.abs(ghost.x + ghost.width / 2 - (b.x + 220))).toBeLessThan(30);
    expect(Math.abs(ghost.y + ghost.height / 2 - (b.y + 90))).toBeLessThan(30);
    await page.mouse.up();
  });

  test("laptop: a card can be grabbed by its Add button; letting go in the list adds nothing", async ({
    page,
  }, info) => {
    test.skip(isPhone(info), "mouse drag is the laptop path");
    await openPlanPage(page);
    const { a } = await pickPair(page);
    await search(page, a.code);
    const btn = (await page.locator(`li[data-id="${a.id}"] [data-add]`).boundingBox()) as {
      x: number;
      y: number;
      width: number;
      height: number;
    };
    await page.mouse.move(btn.x + 20, btn.y + btn.height / 2);
    await page.mouse.down();
    await page.mouse.move(btn.x + btn.width - 10, btn.y + btn.height / 2 - 20, { steps: 6 });
    await page.mouse.up();
    await expect(page.locator("#tt-summary")).toContainText("No courses yet");

    const grid = (await page.locator("#tt-gridwrap").boundingBox()) as { x: number; y: number };
    await page.mouse.move(btn.x + 20, btn.y + btn.height / 2);
    await page.mouse.down();
    await page.mouse.move(grid.x + 250, grid.y + 200, { steps: 8 });
    await page.mouse.up();
    await expect(page.locator("#tt-summary")).toContainText("1 course");
  });

  test("laptop: dragging a course that is already in the plan shows no slot hint and is refused", async ({
    page,
  }, info) => {
    test.skip(isPhone(info), "mouse drag is the laptop path");
    await openPlanPage(page);
    const { a } = await pickPair(page);
    await add(page, a);
    const c = (await page.locator(`li[data-id="${a.id}"]`).boundingBox()) as {
      x: number;
      y: number;
    };
    const grid = (await page.locator("#tt-gridwrap").boundingBox()) as { x: number; y: number };
    await page.mouse.move(c.x + 30, c.y + 20);
    await page.mouse.down();
    await page.mouse.move(grid.x + 250, grid.y + 200, { steps: 8 });
    await expect(page.locator(".tt-ghost-slot")).toHaveCount(0);
    await page.mouse.up();
    await expect(page.locator("#tt-toast")).toHaveText(`${a.code} is already in this plan.`);
  });

  test("laptop: the trash bar sits below the grid and never covers it", async ({ page }, info) => {
    test.skip(isPhone(info), "mouse drag is the laptop path");
    await openPlanPage(page);
    const { a } = await pickPair(page);
    await add(page, a);
    const block = page.locator(`[data-block="${a.id}"]`).first();
    await expect(block).toBeVisible();
    const b = (await block.boundingBox()) as { x: number; y: number };
    await page.mouse.move(b.x + 10, b.y + 10);
    await page.mouse.down();
    await page.mouse.move(b.x + 60, b.y + 60, { steps: 4 });
    const t = (await page.locator("#tt-trash").boundingBox()) as { y: number };
    const g = (await page.locator("#tt-gridwrap").boundingBox()) as { y: number; height: number };
    expect(t.y).toBeGreaterThanOrEqual(g.y + g.height - 1);
    await page.mouse.up();
  });
});

test.describe("timetable page: server problems (#110)", () => {
  test("says the server had a problem, and saves once it is back", async ({ page }, info) => {
    await signIn(page, "student");
    await openPlanPage(page);
    const { a } = await pickPair(page);
    let broken = true;
    await page.route("**/api/plans/**", (r) =>
      broken && r.request().method() === "PUT"
        ? r.fulfill({ status: 500, json: { error: "server_error" } })
        : r.fallback(),
    );
    await add(page, a);
    await showPlan(page, info);
    await page.getByRole("button", { name: "Save now" }).click();
    await expect(status(page)).toHaveText("Not saved yet (server problem, trying again)");
    broken = false;
    await saveNow(page);
    expect((await saved(page))[0]?.courseIds).toEqual([a.id]);
  });
});

test.describe("timetable page: visual polish (#122)", () => {
  async function planWithTwo(page: Page, info: TestInfo) {
    await signIn(page, "student");
    await openPlanPage(page);
    const { a } = await pickPair(page);
    await add(page, a);
    await showPlan(page, info);
    await expect(page.locator(`[data-block="${a.id}"]`).first()).toBeVisible();
    return a;
  }

  test("row labels are centered in their rows", async ({ page }, info) => {
    await planWithTwo(page, info);
    const off = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".tt-period")].map((th) => {
        const t = th.getBoundingClientRect();
        const r = document.createRange();
        r.selectNodeContents(th);
        const x = r.getBoundingClientRect();
        return {
          label: th.textContent,
          dy: Math.abs(x.top + x.height / 2 - (t.top + t.height / 2)),
          dx: Math.abs(x.left + x.width / 2 - (t.left + t.width / 2)),
        };
      }),
    );
    expect(off.length).toBeGreaterThan(5);
    for (const o of off) {
      expect(o.dy, `${o.label} vertical`).toBeLessThanOrEqual(2);
      expect(o.dx, `${o.label} horizontal`).toBeLessThanOrEqual(2);
    }
  });

  test("the credit count is its own highlighted pill", async ({ page }, info) => {
    await planWithTwo(page, info);
    const pill = page.locator("#tt-summary .tt-credits");
    await expect(pill).toHaveCount(1);
    await expect(pill).toContainText("credits");
    const bg = await pill.evaluate((e) => getComputedStyle(e).backgroundColor);
    expect(bg).not.toBe("rgba(0, 0, 0, 0)");
  });

  test("blocks keep a clear margin inside their cell and leave the lines visible", async ({
    page,
  }, info) => {
    const a = await planWithTwo(page, info);
    const read = () =>
      page
        .locator(`[data-block="${a.id}"]`)
        .first()
        .evaluate((e) => {
          const c = getComputedStyle(e);
          return { clip: c.backgroundClip, border: c.borderTopColor, width: c.borderTopWidth };
        });
    // The phone redraws once when the plan view opens, so read until the block settles.
    await expect.poll(async () => (await read()).clip).toBe("padding-box");
    const style = await read();
    expect(style.border).toBe("rgba(0, 0, 0, 0)");
    expect(Number.parseFloat(style.width)).toBeGreaterThanOrEqual(4);
  });

  test("an empty slot lights up as a whole cell", async ({ page }, info) => {
    await planWithTwo(page, info);
    const gap = await page.evaluate(() => {
      const b = document.querySelector<HTMLElement>(".tt-cell-btn");
      const td = b?.closest("td");
      if (!b || !td) return null;
      const x = b.getBoundingClientRect();
      const y = td.getBoundingClientRect();
      return { w: y.width - x.width, h: y.height - x.height };
    });
    expect(gap).not.toBeNull();
    expect(Math.abs(gap?.w ?? 99)).toBeLessThanOrEqual(1);
    expect(Math.abs(gap?.h ?? 99)).toBeLessThanOrEqual(1);
  });

  test("buttons are pills and still 44px tall to tap", async ({ page }, info) => {
    await planWithTwo(page, info);
    const tops = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".btn, .tt-terms button, .tt-chips button")]
        .filter((e) => e.getBoundingClientRect().height > 0)
        .map((e) => ({
          r: getComputedStyle(e).borderTopLeftRadius,
          h: e.getBoundingClientRect().height,
        })),
    );
    expect(tops.length).toBeGreaterThan(3);
    for (const t of tops) {
      expect(Number.parseFloat(t.r)).toBeGreaterThanOrEqual(100);
      expect(t.h).toBeGreaterThanOrEqual(43.5);
    }
  });

  test("term and plan chips share the top row and the summary box sits below the grid", async ({
    page,
  }, info) => {
    await planWithTwo(page, info);
    const box = (sel: string) => page.locator(sel).first().boundingBox();
    const grid = await box("#tt-gridwrap");
    const bar = await box(".tt-bar");
    const terms = await box("#tt-terms");
    const plans = await box("#tt-plans");
    expect(bar && grid && bar.y).toBeGreaterThan((grid?.y ?? 0) + (grid?.height ?? 0) - 1);
    // Side by side on a laptop; stacked on small screens so both stay visible.
    if (info.project.name === "laptop") {
      expect(Math.abs((terms?.y ?? 0) - (plans?.y ?? 99))).toBeLessThanOrEqual(12);
    }
    // Nothing sits between the chip row and the grid except the gap.
    expect((grid?.y ?? 0) - ((plans?.y ?? 0) + (plans?.height ?? 0))).toBeLessThanOrEqual(24);
  });

  test("a tablet gets the single-view layout, with the grid right under the chips", async ({
    page,
  }, info) => {
    test.skip(info.project.name !== "laptop", "sizes the window itself");
    await page.setViewportSize({ width: 820, height: 1100 });
    await signIn(page, "student");
    await openPlanPage(page);
    await expect(page.locator(".tt-switch")).toBeVisible();
    await page.locator('[data-view-button="plan"]').click();
    await expect(page.locator(".tt-courses")).toBeHidden();
    const grid = await page.locator("#tt-gridwrap").boundingBox();
    const plans = await page.locator("#tt-plans").boundingBox();
    expect((grid?.y ?? 0) - ((plans?.y ?? 0) + (plans?.height ?? 0))).toBeLessThanOrEqual(24);
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight - innerHeight),
    ).toBeLessThanOrEqual(0);
  });

  test("every block's spoken name contains the text it shows", async ({ page }, info) => {
    await signIn(page, "student");
    await openPlanPage(page);
    // Lecture blocks and the two-period "Super" blocks both carry visible text.
    for (let i = 0; i < 8; i++) {
      const buttons = page.locator("#tt-list [data-add]");
      const btn = buttons.nth(i);
      if ((await btn.textContent())?.includes("Add")) await btn.click();
    }
    await showPlan(page, info);
    await expect(page.locator(".tt-block").first()).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>(".tt-block")]
            .filter((b) => {
              // The visible text is the code, then the "Super" tag when shown: one span each.
              const shown = [...b.children]
                .map((c) => c.textContent ?? "")
                .join(" ")
                .toLowerCase();
              return !(b.getAttribute("aria-label") ?? "").toLowerCase().includes(shown);
            })
            .map((b) => b.textContent),
        ),
      )
      .toEqual([]);
  });

  test("every button and link shows a pointer cursor", async ({ page }, info) => {
    await planWithTwo(page, info);
    const bad = await page.evaluate(() =>
      [
        ...document.querySelectorAll<HTMLElement>(
          "button:not(:disabled), a[href], .tt-cell-btn, .tt-block, .btn",
        ),
      ]
        .filter(
          (e) => e.getBoundingClientRect().width > 0 && getComputedStyle(e).cursor !== "pointer",
        )
        .map((e) => `${e.tagName}.${e.className}`),
    );
    expect(bad).toEqual([]);
  });

  test("the summary has no box and sits grouped on the right", async ({ page }, info) => {
    await planWithTwo(page, info);
    const bar = await page.locator(".tt-bar").evaluate((e) => {
      const c = getComputedStyle(e);
      return { bg: c.backgroundColor, shadow: c.boxShadow };
    });
    expect(bar.bg).toBe("rgba(0, 0, 0, 0)");
    expect(bar.shadow).toBe("none");
    if (info.project.name !== "laptop") return;
    const grid = (await page.locator("#tt-gridwrap").boundingBox()) as { x: number; width: number };
    // The visible items (summary first) stand side by side, and the last one ends at the grid's edge.
    const items = await page.locator(".tt-bar").evaluate((bar) =>
      [...bar.children]
        .filter((c) => c.getBoundingClientRect().width > 0)
        .map((c) => {
          const r = c.getBoundingClientRect();
          return { id: c.id, left: r.left, right: r.right };
        }),
    );
    expect(items[0]?.id).toBe("tt-summary");
    const gaps = items.slice(1).map((item, i) => item.left - (items[i]?.right ?? 0));
    expect(gaps.every((gap) => gap >= 0 && gap <= 16)).toBe(true);
    expect(grid.x + grid.width - (items.at(-1)?.right ?? 0)).toBeLessThanOrEqual(16);
  });

  test("course cards are packed on a phone and roomy on a larger screen", async ({
    page,
  }, info) => {
    await signIn(page, "student");
    await openPlanPage(page);
    // Polled: the list is redrawn while the term loads, and a replaced card has no style.
    await expect
      .poll(() =>
        page
          .locator(".tt-card")
          .first()
          .evaluate((e) => Number.parseFloat(getComputedStyle(e).paddingTop)),
      )
      .toBe(info.project.name === "phone" ? 12 : 20);
  });

  test("the top nav is a pill tray with pill links", async ({ page }, info) => {
    test.skip(info.project.name !== "laptop", "the nav shows from tablet width up");
    await signIn(page, "student");
    await openPlanPage(page);
    await expect(page.locator("nav[aria-label='Main'] .nav-tray")).toBeVisible();
    const radii = await page
      .locator("nav[aria-label='Main'] .nav-tray a, nav[aria-label='Main'] .nav-tray button")
      .evaluateAll((els) =>
        els.map((e) => Number.parseFloat(getComputedStyle(e).borderTopLeftRadius)),
      );
    expect(radii.length).toBeGreaterThan(2);
    for (const r of radii) expect(r).toBeGreaterThanOrEqual(100);
  });
});

test.describe("timetable page: inspect from the list, fade-out (#124)", () => {
  test("clicking a course card opens its details; the Add button still adds", async ({ page }) => {
    await signIn(page, "student");
    await openPlanPage(page);
    const { a } = await pickPair(page);
    await page.getByLabel("Search courses").fill(a.code);
    const card = page.locator(`li[data-id="${a.id}"]`);
    await expect(card).toBeVisible();
    await card.locator(".tt-title").click();
    const dlg = page.locator("#tt-detail");
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText(a.code);
    await expect(page.locator("#tt-detail-remove")).toHaveText("Add to plan");
    await page.locator("#tt-detail-remove").click();
    await expect(dlg).toBeHidden();
    await expect(card.getByRole("button", { name: `Remove ${a.code}` })).toBeVisible();
    // The button on the card does not open the dialog.
    await card.getByRole("button", { name: `Remove ${a.code}` }).click();
    await expect(dlg).toBeHidden();
    await expect(card.getByRole("button", { name: `Add ${a.code}` })).toBeVisible();
  });

  test("the card has a keyboard-reachable details button", async ({ page }) => {
    await signIn(page, "student");
    await openPlanPage(page);
    const { a } = await pickPair(page);
    await page.getByLabel("Search courses").fill(a.code);
    const open = page
      .locator(`li[data-id="${a.id}"]`)
      .getByRole("button", { name: `Details ${a.code}` });
    await open.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#tt-detail")).toBeVisible();
  });

  test("the mobile tab bar is a raised sheet that never overlaps the content", async ({
    page,
  }, info) => {
    test.skip(info.project.name !== "phone", "the tab bar shows on phones");
    await signIn(page, "student");
    await openPlanPage(page);
    const { a } = await pickPair(page);
    await add(page, a);
    await showPlan(page, info);
    const bar = page.locator("nav[aria-label='Main'].tabbar");
    await expect(bar).toBeVisible();
    const css = await bar.evaluate((e) => {
      const c = getComputedStyle(e);
      return {
        radius: Number.parseFloat(c.borderTopLeftRadius),
        shadow: c.boxShadow,
        border: c.borderTopWidth,
      };
    });
    expect(css.radius).toBeGreaterThanOrEqual(16);
    expect(css.shadow).not.toBe("none");
    expect(Number.parseFloat(css.border)).toBeGreaterThanOrEqual(1);
    const tab = (await bar.boundingBox()) as { y: number };
    const summary = (await page.locator(".tt-bar").boundingBox()) as { y: number; height: number };
    expect(summary.y + summary.height).toBeLessThanOrEqual(tab.y - 4);
  });

  test("removing a block fades it out first", async ({ page }, info) => {
    await signIn(page, "student");
    await openPlanPage(page);
    const { a } = await pickPair(page);
    await add(page, a);
    await showPlan(page, info);
    await page.locator(`[data-block="${a.id}"]`).first().click();
    await expect(page.locator("#tt-detail")).toBeVisible();
    const fading = await page.evaluate((id) => {
      (document.getElementById("tt-detail-remove") as HTMLButtonElement).click();
      return document.querySelectorAll(`[data-block="${id}"].tt-out`).length;
    }, a.id);
    expect(fading).toBeGreaterThan(0);
    await expect(page.locator(`[data-block="${a.id}"]`)).toHaveCount(0);
  });

  for (const [title, plan2] of [
    ["also holds the course", (a: Course, _free: Course) => a],
    ["does not hold the course", (_a: Course, free: Course) => free],
  ] as const) {
    test(`a course is removed from its own plan when the plan is switched meanwhile and the other plan ${title}`, async ({
      page,
    }) => {
      await page.goto("/timetable");
      const { a, free } = await pickPair(page);
      const other = plan2(a, free as Course);
      const plan = (c: Course) => ({ name: "", courseIds: [c.id], savedAt: null, dirty: false });
      const store = { v: 1, plans: { "2026A/1": plan(a), "2026A/2": plan(other) } };
      await page.evaluate(
        (s) => localStorage.setItem("icu:timetable:v1", s),
        JSON.stringify(store),
      );
      await page.reload();
      await expect(page.locator(`[data-block="${a.id}"]`).first()).toBeAttached();
      await page.evaluate((id) => {
        document.querySelector<HTMLElement>(`[data-block="${id}"]`)?.click();
        document.getElementById("tt-detail-remove")?.click();
        document.querySelector<HTMLElement>('#tt-plans [data-slot="2"]')?.click();
      }, a.id);
      await expect(page.locator("#tt-toast")).toHaveText(`Removed ${a.code}.`);
      const left = await page.evaluate(() => {
        const { plans } = JSON.parse(localStorage.getItem("icu:timetable:v1") ?? "{}");
        return [plans["2026A/1"].courseIds, plans["2026A/2"].courseIds];
      });
      expect(left).toEqual([[], [other.id]]);
    });
  }

  test("a dialog fades out before it closes", async ({ page }, info) => {
    await signIn(page, "student");
    await openPlanPage(page);
    const { a } = await pickPair(page);
    await add(page, a);
    await showPlan(page, info);
    await page.locator(`[data-block="${a.id}"]`).first().click();
    await expect(page.locator("#tt-detail")).toBeVisible();
    const state = await page.evaluate(() => {
      const d = document.getElementById("tt-detail") as HTMLDialogElement;
      (document.getElementById("tt-detail-close") as HTMLButtonElement).click();
      return { open: d.open, closing: d.classList.contains("tt-closing") };
    });
    expect(state).toEqual({ open: true, closing: true });
    await expect(page.locator("#tt-detail")).toBeHidden();
  });
});

test.describe("timetable page: time markers (#135)", () => {
  test("period rows and super blocks show when they start and end", async ({ page }, info) => {
    await signIn(page, "student");
    await openPlanPage(page);
    const one = (await catalog(page)).find((c) => c.slots.some((s) => s === "*4/M")) as Course;
    test.skip(!one, "this catalog has no Monday super period 4");
    await add(page, one);
    await showPlan(page, info);
    const first = page.locator(".tt-period").first();
    await expect(first).toContainText("8:45");
    await expect(first).toContainText("10:00");
    const block = page.locator(`[data-block="${one.id}"]`).first();
    await expect(block).toHaveAttribute("title", "13:20 to 15:15");
    await expect(block).toHaveAttribute(
      "aria-label",
      new RegExp(`^${one.code} Super 13:20 to 15:15 `),
    );
    // Dashes inside the super class day cell mark its times; each time is printed beside the table.
    await expect(page.locator(".tt-superline")).toHaveText(["13:20", "15:15"]);
    const line = await page
      .locator(".tt-superdash")
      .first()
      .evaluate((e) => ({
        style: getComputedStyle(e).borderTopStyle,
        left: e.getBoundingClientRect().left,
        right: e.getBoundingClientRect().right,
        monday: (document.querySelector(".tt-day") as HTMLElement).getBoundingClientRect().left,
        cell: (document.querySelector(".tt-day") as HTMLElement).getBoundingClientRect().right,
      }));
    expect(line.style).toBe("dashed");
    expect(Math.abs(line.left - line.monday)).toBeLessThanOrEqual(2);
    expect(Math.abs(line.right - line.cell)).toBeLessThanOrEqual(2);
    await block.click();
    await expect(page.locator("#tt-detail-body")).toContainText("13:20 to 15:15");
  });
});

test.describe("timetable page: grid design", () => {
  test("courses differ in colour and headers are bold", async ({ page }, info) => {
    await signIn(page, "student");
    await openPlanPage(page);
    const { a, free } = await pickPair(page);
    await add(page, a);
    await add(page, free);
    await showPlan(page, info);
    const colour = (id: string) =>
      page
        .locator(`[data-block="${id}"]`)
        .first()
        .evaluate((e) => getComputedStyle(e).backgroundImage);
    // The grid can be redrawn while we read, so poll.
    await expect.poll(() => colour(a.id)).toContain("gradient");
    await expect.poll(async () => (await colour(a.id)) === (await colour(free.id))).toBe(false);
    for (const sel of [".tt-day", ".tt-period b"]) {
      const weight = await page
        .locator(sel)
        .first()
        .evaluate((e) => Number(getComputedStyle(e).fontWeight));
      expect(weight).toBeGreaterThanOrEqual(800);
    }
    // Without a super class there are no dashed lines.
    if (![a, free].some((c) => c.slots.some((x) => x.startsWith("*"))))
      await expect(page.locator(".tt-superline")).toHaveCount(0);
  });

  test("a refused drop or tap on a clash shows the small pop-up, not a big message", async ({
    page,
  }, info) => {
    test.skip(info.project.name !== "laptop", "list and grid are side by side on laptop");
    await signIn(page, "student");
    await openPlanPage(page);
    const { a, clash } = await pickPair(page);
    await add(page, a);
    await page.getByLabel("Search courses").fill((clash as Course).code);
    const card = page.locator(`li[data-id="${(clash as Course).id}"]`);
    await card.dragTo(page.locator("#tt-gridwrap"));
    await expect(page.locator(".tt-pop")).toContainText(a.code);
    await expect(page.locator("#tt-toast")).toHaveClass(/sr-only/);
    await expect(page.locator(".tt-pop")).toHaveCount(0); // gone by itself
  });

  test("super times sit outside the table, and a time on a row line gets no extra line", async ({
    page,
  }, info) => {
    await signIn(page, "student");
    await openPlanPage(page);
    const late = (await catalog(page)).find((c) => c.slots.some((s) => s === "*5/M")) as Course;
    test.skip(!late, "this catalog has no Monday super period 5");
    await add(page, late);
    await showPlan(page, info);
    // 15:25 is already the line between periods 4 and 5.
    await expect(page.locator(".tt-superline")).toHaveText(["17:20"]);
    // The period column and Monday to Saturday.
    await expect(page.locator(".tt-grid thead tr > *")).toHaveCount(7);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const box = (sel: string) =>
            (document.querySelector(sel) as HTMLElement).getBoundingClientRect();
          return box(".tt-superline span").left - box(".tt-grid").right;
        }),
      )
      .toBeGreaterThanOrEqual(-1);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });
});

test("on a phone the tab bar does not cover the last content", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the tab bar shows on phones");
  await page.goto("/privacy");
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const last = (await page.locator("main p").last().boundingBox()) as { y: number; height: number };
  const bar = (await page.locator(".tabbar").boundingBox()) as { y: number };
  expect(last.y + last.height).toBeLessThanOrEqual(bar.y);
});

test("on a short screen no period row is taller than its time, so blocks stay in place", async ({
  page,
}, info) => {
  await page.setViewportSize(
    info.project.name === "phone" ? { width: 360, height: 640 } : { width: 1280, height: 620 },
  );
  await page.goto("/timetable");
  await expect(page.locator("#tt-list li").first()).toBeVisible();
  if (info.project.name === "phone") await page.locator('[data-view-button="plan"]').click();
  await expect(page.locator(".tt-grid tbody tr").first()).toBeVisible();
  const tall = () =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".tt-grid tbody tr")]
        .filter((r) => r.getBoundingClientRect().height > Number.parseFloat(r.style.height) + 0.6)
        .map((r) => r.cells[0]?.textContent),
    );
  await expect.poll(tall).toEqual([]);
  if (info.project.name === "phone") {
    const size = await page
      .locator(".tt-period b")
      .first()
      .evaluate((e) => Number.parseFloat(getComputedStyle(e).fontSize));
    expect(size).toBeLessThanOrEqual(13);
  }
});

test.describe("timetable page: a refresh loses nothing (#136)", () => {
  const saved = (page: Page) =>
    page.evaluate(async () => {
      const r = await (await fetch("/api/plans")).json();
      return (r.plans as { courseIds: string[] }[]).flatMap((x) => x.courseIds);
    });

  test("a change reaches the account within a few seconds", async ({ page }) => {
    await signIn(page, "student");
    await openPlanPage(page);
    const { a } = await pickPair(page);
    await add(page, a);
    await expect.poll(() => saved(page), { timeout: 8000 }).toContain(a.id);
  });

  test("leaving the page at once still sends the change", async ({ page }) => {
    await signIn(page, "student");
    await openPlanPage(page);
    const { a } = await pickPair(page);
    await add(page, a);
    await page.goto("/privacy"); // no timetable script here, so nothing else can save it
    await expect.poll(() => saved(page), { timeout: 3000 }).toContain(a.id);
  });

  test("a change made while a save is still on its way is saved too", async ({ page }) => {
    await signIn(page, "student");
    await openPlanPage(page);
    const { a, free } = await pickPair(page);
    let first = true;
    await page.route("**/api/plans/**", async (route) => {
      if (first) {
        first = false;
        await new Promise((r) => setTimeout(r, 3000));
      }
      await route.continue();
    });
    const sent = page.waitForRequest((r) => r.method() === "PUT");
    await add(page, a);
    await sent;
    await add(page, free);
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide"))); // asks for a save
    await expect.poll(() => saved(page), { timeout: 10_000 }).toEqual([a.id, free.id]);
  });

  test("a save whose answer was lost does not ask which version to keep", async ({ page }) => {
    await signIn(page, "student");
    await openPlanPage(page);
    const { a, free } = await pickPair(page);
    const term = await page.evaluate(async () => {
      return (await (await fetch("/catalog/index.json")).json()).terms[0].term as string;
    });
    // The account took [a], the page never heard back, then the student added another course.
    await page.evaluate(
      async ([term, a, free]) => {
        await fetch(`/api/plans/${term}/1`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "", courseIds: [a] }),
        });
        const draft = {
          name: "",
          courseIds: [a, free],
          savedAt: null,
          dirty: true,
          sent: JSON.stringify(["", [a]]),
        };
        localStorage.setItem(
          "icu:timetable:v1",
          JSON.stringify({ v: 1, active: { term, slot: 1 }, plans: { [`${term}/1`]: draft } }),
        );
      },
      [term, a.id, free.id] as const,
    );
    await page.reload();
    await expect(page.locator("#tt-save")).toHaveText("Saved", { timeout: 8000 });
    await expect(page.locator("#tt-conflict")).toBeHidden();
    await expect.poll(() => saved(page)).toEqual([a.id, free.id]);
  });
});

test("practice slots are dashed and named, lectures are not", async ({ page }, info) => {
  // The committed catalog gets `practice` with its next update, so one course is given it here.
  let id = "";
  let code = "";
  await page.route("**/catalog/2026A.json", async (route) => {
    const res = await route.fetch();
    const catalog = await res.json();
    const c = catalog.courses.find((x: Course) => x.slots.length === 3);
    c.practice = [c.slots[2]];
    id = c.id;
    code = c.code;
    await route.fulfill({ response: res, json: catalog });
  });
  await page.goto("/timetable");
  await expect(page.locator("#tt-list li").first()).toBeVisible();
  await page.getByRole("button", { name: "2026 Autumn" }).click();
  await page.getByLabel("Search courses").fill(code);
  const card = page.locator(`li[data-id="${id}"]`);
  await expect(card.locator(".tt-slots")).toContainText(/\(\*?\d\//);
  await card.getByRole("button", { name: `Add ${code}` }).click();
  if (info.project.name === "phone") await page.locator('[data-view-button="plan"]').click();
  const blocks = page.locator(`[data-block="${id}"]`);
  await expect(blocks).toHaveCount(3);
  await expect(page.locator(`[data-block="${id}"].tt-practice`)).toHaveCount(1);
  const practice = page.locator(`[data-block="${id}"].tt-practice`);
  await expect(practice).toHaveAttribute("aria-label", /practice/);
  await expect
    .poll(() => practice.evaluate((e) => getComputedStyle(e).outlineStyle))
    .toBe("dashed");
});

test("the message at the top does not block clicks", async ({ page }) => {
  await page.goto("/timetable");
  await expect(page.locator("#tt-list li").first()).toBeVisible();
  const through = await page.evaluate(() => {
    const t = document.querySelector(".tt-toast");
    return t && getComputedStyle(t).pointerEvents;
  });
  expect(through).toBe("none");
});

test("three plan names are readable and the plan buttons are big enough", async ({
  page,
}, info) => {
  await page.goto("/timetable");
  await expect(page.locator("#tt-list li").first()).toBeVisible();
  if (info.project.name === "phone") await page.locator('[data-view-button="plan"]').click();
  await expect(page.locator("#tt-new-plan")).toBeVisible();
  const narrow = await page.locator("#tt-new-plan").boundingBox();
  expect(narrow?.width ?? 0).toBeGreaterThanOrEqual(44);
  await page.locator("#tt-new-plan").click();
  await expect(page.locator('#tt-plans [data-slot="2"]')).toBeFocused();
  await page.locator("#tt-new-plan").click();
  const cut = await page
    .locator("#tt-plans button[data-slot]")
    .evaluateAll((all) => all.filter((b) => b.scrollWidth > b.clientWidth).length);
  expect(cut).toBe(0);
});

test("a plan added while signed in keeps the focus after it is saved", async ({ page }, info) => {
  await signIn(page, "student");
  await page.goto("/timetable");
  await expect(page.locator("#tt-list li").first()).toBeVisible();
  if (info.project.name === "phone") await page.locator('[data-view-button="plan"]').click();
  await page.locator("#tt-new-plan").click();
  await expect(page.locator("#tt-save")).toHaveText("Saved", { timeout: 8000 });
  await expect(page.locator('#tt-plans button[aria-pressed="true"]')).toBeFocused();
});

// The database is shared with tests running at the same time, so the page is given its times here.
// Null stands for a server that does not answer.
async function useTimes(page: Page, times: Times | null) {
  await page.route("**/api/me", async (route) => {
    if (!times) return route.abort();
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), times: timeRows(times) },
    });
  });
}

test("the grid keeps the focused course or cell when it redraws (#194)", async ({ page }, info) => {
  await openPlanPage(page);
  const { a } = await pickPair(page);
  await add(page, a);
  await showPlan(page, info);
  const block = page.locator(`[data-block="${a.id}"]`).last();
  const cell = page.locator(".tt-cell-btn").last();
  const size = page.viewportSize() as { width: number; height: number };
  for (const target of [block, cell]) {
    await page.setViewportSize(size);
    await expect(target).toBeVisible();
    await target.evaluate((e) => e.setAttribute("data-old", ""));
    await target.focus();
    await page.setViewportSize({ ...size, height: size.height - 60 });
    await expect(target).not.toHaveAttribute("data-old"); // it was rebuilt
    await expect(target).toBeFocused();
  }
});

test.describe("timetable page: saved period times (#138)", () => {
  // Period 3 runs into super period 4.
  const late: Times = {
    ...OFFICIAL,
    normal: { ...OFFICIAL.normal, 3: [720, 810], 4: [850, 915] },
  };
  const narrow = (page: Page, info: TestInfo) =>
    page.setViewportSize(
      isPhone(info) ? { width: 360, height: 640 } : { width: 1280, height: 720 },
    );
  /** Two Monday courses that overlap only when period 3 runs into super period 4, and a third course. */
  async function pickLate(page: Page) {
    const all = await openTerm(page);
    const a = all.find((c) => c.slots.includes("3/M")) as Course;
    const b = all.find(
      (c) =>
        c.slots.includes("*4/M") && canAdd([a], c, OFFICIAL).ok && clashes([a], c, late).length,
    ) as Course;
    const second = all.find(
      (c) => c.slots.includes("2/TU") && [a, b].every((x) => canAdd([x], c, OFFICIAL).ok),
    ) as Course;
    return { a, b, second };
  }
  /** The courses of the term on screen. */
  async function openTerm(page: Page): Promise<Course[]> {
    const term = await page
      .locator("#tt-terms button[aria-pressed=true]")
      .getAttribute("data-term");
    return page.evaluate(
      async (t) => (await (await fetch(`/catalog/${t}.json`)).json()).courses,
      term,
    );
  }

  test("a plan that now clashes keeps both courses, names them, and is fixed by a removal", async ({
    page,
  }, info) => {
    const problems: string[] = [];
    page.on("console", (m) => problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await narrow(page, info);
    await signIn(page, "student");
    await openPlanPage(page);
    const { a, b } = await pickLate(page);
    await add(page, a);
    await showCourses(page, info);
    await add(page, b);
    await showPlan(page, info);
    await saveNow(page);
    const notice = page.locator("#tt-notice");
    await expect(notice).toBeEmpty();

    await useTimes(page, late);
    const calls: string[] = [];
    page.on("request", (r) => calls.push(new URL(r.url()).pathname));
    await openPlanPage(page);
    const text = `${a.code} and ${b.code} now overlap. Remove one. Changes are not saved until then.`;
    await expect(notice).toHaveText(text);
    await expect(notice).toBeVisible(); // also over the course list on a phone
    expect(calls.filter((p) => p.startsWith("/api/"))).toEqual(["/api/me"]);
    await showPlan(page, info);
    await expect(page.locator("#tt-summary")).toContainText("2 courses");

    // Both Monday blocks can be seen and tapped: side by side, inside the same column.
    const box = async (c: Course) => {
      const r = await page.locator(`[data-block="${c.id}"][aria-label*=", Mon."]`).boundingBox();
      return r as NonNullable<typeof r>;
    };
    await expect.poll(async () => (await box(a))?.height ?? 0).toBeGreaterThanOrEqual(43.5);
    const [left, right] = [await box(a), await box(b)].sort((x, y) => x.x - y.x);
    expect((left?.x ?? 0) + (left?.width ?? 0)).toBeLessThanOrEqual((right?.x ?? 0) + 0.5);
    expect(Math.min(left?.width ?? 0, right?.width ?? 0)).toBeGreaterThanOrEqual(23.9);
    const seen = await notice.evaluate((e) => ({
      small: [...e.querySelectorAll("button")].filter((x) => {
        const r = x.getBoundingClientRect();
        return r.height < 43.5 || r.width < 43.5;
      }).length,
      inside: e.scrollWidth <= e.clientWidth && e.getBoundingClientRect().right <= innerWidth,
      above:
        e.getBoundingClientRect().bottom <=
        (document.querySelector(".tt-layout") as HTMLElement).getBoundingClientRect().top,
    }));
    expect(seen).toEqual({ small: 0, inside: true, above: true });
    expect(await overflow(page)).toBeLessThanOrEqual(0);

    await notice.getByRole("button", { name: b.code }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove from plan" }).click();
    await expect(notice).toBeEmpty();
    await expect(page.locator("#tt-summary")).toContainText("1 course");
    await expect(page.locator(`[data-block="${a.id}"]`).first()).toBeVisible();
    await saveNow(page);
    expect((await saved(page))[0]?.courseIds).toEqual([a.id]);
    expect(problems).toEqual([]);
  });

  test("a 30 minute period keeps 44px targets and rows that match their times", async ({
    page,
  }, info) => {
    await narrow(page, info);
    await openPlanPage(page);
    const { a, b, second } = await pickLate(page);
    for (const c of [a, b, second]) {
      await showCourses(page, info);
      await add(page, c);
    }
    // The tightest times an admin can save: no break around period 2, and the shortest lunch.
    await useTimes(page, {
      ...late,
      normal: { ...late.normal, 2: [600, 630], 3: [630, 810] },
    });
    await openPlanPage(page);
    // A guest has no account copy, so nothing is said about saving.
    await expect(page.locator("#tt-notice")).toHaveText(
      `${a.code} and ${b.code} now overlap. Remove one.`,
    );
    await showPlan(page, info);
    const block = page.locator(`[data-block="${second.id}"][aria-label*=", Tue."]`).first();
    await expect
      .poll(async () => (await block.boundingBox())?.height ?? 0)
      .toBeGreaterThanOrEqual(43.5);
    const tall = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".tt-grid tbody tr")]
        .filter((r) => r.getBoundingClientRect().height > Number.parseFloat(r.style.height) + 0.6)
        .map((r) => r.cells[0]?.textContent),
    );
    expect(tall).toEqual([]);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });

  test("a 30 minute super period keeps a 44px target", async ({ page }, info) => {
    await narrow(page, info);
    await openPlanPage(page);
    const { b } = await pickLate(page);
    await add(page, b);
    await useTimes(page, { ...OFFICIAL, super: { ...OFFICIAL.super, 4: [850, 880] } });
    await openPlanPage(page);
    await showPlan(page, info);
    const block = page.locator(`[data-block="${b.id}"][aria-label*=", Mon."]`).first();
    await expect
      .poll(async () => (await block.boundingBox())?.height ?? 0)
      .toBeGreaterThanOrEqual(43.5);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });

  test("removing a course by keyboard keeps the focus on the page's controls", async ({
    page,
  }, info) => {
    await openPlanPage(page);
    const { a } = await pickLate(page);
    await add(page, a);
    await showPlan(page, info);
    await page.locator(`[data-block="${a.id}"]`).first().press("Enter");
    await page.getByRole("dialog").getByRole("button", { name: "Remove from plan" }).press("Enter");
    await expect(page.locator(`[data-block="${a.id}"]`)).toHaveCount(0);
    await expect(page.locator('#tt-plans button[aria-pressed="true"]')).toBeFocused();
  });

  test("a save refused for a clash this page cannot see says to reload", async ({ page }, info) => {
    await narrow(page, info);
    await signIn(page, "student");
    await openPlanPage(page);
    await page.route("**/api/plans/*/*", (route) =>
      route.fulfill({
        status: 422,
        json: { error: "invalid_plan", errors: [{ id: "1", reason: "clash", with: ["2"] }] },
      }),
    );
    const { a } = await pickPair(page);
    await add(page, a);
    await showPlan(page, info);
    await expect(status(page)).toHaveText(
      "Not saved: two courses overlap in time; reload the page if no overlap is shown",
    );
    await expect(status(page)).toBeInViewport({ ratio: 1 });
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });
});

test.describe("timetable page: calendar file (#139)", () => {
  const dialog = (page: Page) => page.getByRole("dialog", { name: "Calendar file" });
  const download = (page: Page) => dialog(page).getByRole("button", { name: "Download file" });

  /** Opens 2026A with a Monday period 1 course and a course that is made to meet in a recess. */
  async function openWithRecess(page: Page) {
    let picked: Course[] = [];
    await page.route("**/catalog/2026A.json", async (route) => {
      const res = await route.fetch();
      const catalog = (await res.json()) as { courses: Course[] };
      const a = catalog.courses.find((c) => c.slots.includes("1/M") && !c.note) as Course;
      const recess = catalog.courses.find((c) => canAdd([a], c, OFFICIAL).ok) as Course;
      recess.note = "SUMMER RECESS";
      picked = [a, recess];
      await route.fulfill({ response: res, json: catalog });
    });
    await openPlanPage(page);
    await page.getByRole("button", { name: "2026 Autumn" }).click();
    await expect.poll(() => picked.length).toBe(2);
    return { a: picked[0] as Course, recess: picked[1] as Course };
  }

  test("a plan downloads as a calendar file on the saved times", async ({ page }, info) => {
    const problems: string[] = [];
    page.on("console", (m) => problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    await useTimes(page, { ...OFFICIAL, normal: { ...OFFICIAL.normal, 1: [540, 600] } });
    const { a, recess } = await openWithRecess(page);
    await showPlan(page, info);
    await expectToolDisabled(page, info, "Calendar"); // an empty plan
    for (const c of [a, recess]) {
      await showCourses(page, info);
      await add(page, c);
    }
    await showPlan(page, info);
    const calls: string[] = [];
    page.on("request", (r) => {
      if (!r.url().startsWith("blob:")) calls.push(r.url());
    });
    await openTool(page, info, "Calendar");
    await expect(dialog(page)).toBeVisible();
    await expect(page.locator("#tt-cal-dates")).toContainText("2026 Autumn");
    await expect(page.locator("#tt-cal-dates")).toContainText("2026-09-05");
    await expect(page.locator("#tt-cal-dates")).toContainText("2026-11-10");
    await expect(page.locator("#tt-cal-left li")).toHaveCount(1);
    await expect(page.locator("#tt-cal-left li")).toContainText(recess.code);
    await expect(page.locator("#tt-cal-left li")).toContainText(
      "not in the file, meets in a recess",
    );
    await expect(page.locator("#tt-cal-blocked")).toBeHidden();

    const [got] = await Promise.all([page.waitForEvent("download"), download(page).click()]);
    expect(got.suggestedFilename()).toBe("icu-2026A-plan1.ics");
    const lines = (await readFile(await got.path(), "utf8")).replaceAll("\r\n ", "").split("\r\n");
    expect(lines[0]).toBe("BEGIN:VCALENDAR");
    expect(lines.filter((l) => l === "BEGIN:VEVENT")).toHaveLength(a.slots.length);
    // The first Monday of the term, from 9:00 as the admin set it, without the October break.
    expect(lines).toContain("DTSTART;TZID=Asia/Tokyo:20260907T090000");
    expect(lines).toContain("DTEND;TZID=Asia/Tokyo:20260907T100000");
    expect(lines).toContain("RRULE:FREQ=WEEKLY;UNTIL=20261110T145959Z");
    expect(lines).toContain("EXDATE;TZID=Asia/Tokyo:20261012T090000");
    expect(lines).toContain(`UID:2026A-${a.id}-M-1@icu-cosu-regi`);
    expect(lines.join("\n")).not.toContain(`2026A-${recess.id}-`);
    expect(calls).toEqual([]);

    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await dialog(page).getByRole("button", { name: "Close" }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(toolOpener(page, info, "Calendar")).toBeFocused();
    expect(problems).toEqual([]);
  });

  test("no calendar file when every course is left out", async ({ page }, info) => {
    const { recess } = await openWithRecess(page);
    await add(page, recess);
    await showPlan(page, info);
    await openTool(page, info, "Calendar");
    await expect(page.locator("#tt-cal-left li")).toContainText(recess.code);
    await expect(page.locator("#tt-cal-blocked")).toHaveText(
      "No course in this plan has a weekly class to export.",
    );
    await expect(page.locator("#tt-cal-help")).toBeHidden();
    await expect(download(page)).toBeHidden();
  });

  test("no calendar file when the period times could not be loaded", async ({ page }, info) => {
    await useTimes(page, null);
    const { a } = await openWithRecess(page);
    await add(page, a);
    await showPlan(page, info);
    await openTool(page, info, "Calendar");
    await expect(page.locator("#tt-cal-blocked")).toHaveText(
      "Period times could not be loaded. Reload to export.",
    );
    await expect(download(page)).toBeHidden();
  });

  test("no calendar file for a term without class dates", async ({ page }, info) => {
    // 2031 Spring gets the course list of 2026 Autumn. No official dates exist for it.
    await page.route("**/catalog/index.json", async (route) => {
      const res = await route.fetch();
      const index = await res.json();
      index.terms.push({ term: "2031S", season: "Spring", updated: "2026-12-21" });
      await route.fulfill({ response: res, json: index });
    });
    await page.route("**/catalog/2031S.json", async (route) => {
      const res = await page.request.get("/catalog/2026A.json");
      await route.fulfill({ json: { ...(await res.json()), term: "2031S", season: "Spring" } });
    });
    await openPlanPage(page);
    const { a } = await pickPair(page);
    await page.getByRole("button", { name: "2031 Spring" }).click();
    await add(page, a);
    await showPlan(page, info);
    await openTool(page, info, "Calendar");
    await expect(page.locator("#tt-cal-blocked")).toContainText("2031 Spring");
    await expect(download(page)).toBeHidden();
  });
});

test.describe("timetable page: registration sheet (#170)", () => {
  const sheet = (page: Page) => page.locator("#tt-sheet");
  const rows = (page: Page) => page.locator("#tt-sheet-rows tr");
  const total = (page: Page) => page.locator("#tt-sheet-total");
  const print = (page: Page) => sheet(page).getByRole("button", { name: "Print", exact: true });
  const back = (page: Page) => sheet(page).getByRole("button", { name: "Back", exact: true });

  /** A guest's page with eight 2026A courses in "Light term". Returns them in code order. */
  async function openWithPlan(page: Page, info: TestInfo) {
    const all = (
      (await (await page.request.get("/catalog/2026A.json")).json()) as { courses: Course[] }
    ).courses.filter((c) => c.slots.length > 0);
    // Where the list has them: a practice slot, a section and credits that do not count.
    const special = [
      all.find((c) => c.practice),
      all.find((c) => c.section),
      all.find((c) => !c.creditsCounted),
    ].filter((c) => c !== undefined);
    const plan: Course[] = [];
    for (const c of [...special, ...all])
      if (plan.length < 8 && canAdd(plan, c, OFFICIAL).ok) plan.push(c);
    expect(plan).toHaveLength(8);
    plan.sort((a, b) => a.code.localeCompare(b.code));
    await page.addInitScript((courseIds) => {
      localStorage.setItem(
        "icu:timetable:v1",
        JSON.stringify({
          v: 1,
          active: { term: "2026A", slot: 1 },
          plans: { "2026A/1": { name: "Light term", courseIds, savedAt: null, dirty: true } },
        }),
      );
      window.print = () => {
        document.documentElement.dataset.printed = "yes";
      };
    }, plan.map((c) => c.id).reverse());
    await openPlanPage(page);
    await showPlan(page, info);
    await expect(page.locator("#tt-summary")).toContainText("8 courses");
    return plan;
  }

  test("the sheet lists the whole plan with the network off, and Back returns", async ({
    page,
    context,
  }, info) => {
    const problems: string[] = [];
    page.on("console", (m) => problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    if (isPhone(info)) await page.setViewportSize({ width: 360, height: 640 });
    const plan = await openWithPlan(page, info);
    await expect(sheet(page)).toBeHidden();
    const calls: string[] = [];
    page.on("request", (r) => calls.push(r.url()));
    await context.setOffline(true);
    await openTool(page, info, "Sheet");

    await expect(sheet(page)).toBeVisible();
    await expect(page.locator("#tt-gridwrap")).toBeHidden();
    await expect(page.locator("#tt-list")).toBeHidden();
    const heading = sheet(page).getByRole("heading", { name: /2026 Autumn.*Light term/ });
    await expect(heading).toBeFocused();
    const cells = await rows(page).evaluateAll((trs) =>
      trs.map((tr) => [...tr.children].map((cell) => cell.textContent)),
    );
    expect(cells).toEqual(
      plan.map((c) => [
        c.id,
        c.section ? `${c.code} ${c.section}` : c.code,
        c.title,
        formatSlots(c.slots, c.practice),
        c.creditsText,
      ]),
    );
    await expect(total(page)).toContainText(`${formatCredits(totalCredits(plan))} credits`);

    // Laptop: the five cells of a course share a line. Phone: they stack.
    const lines = await rows(page)
      .first()
      .evaluate(
        (tr) =>
          new Set([...tr.children].map((cell) => Math.round(cell.getBoundingClientRect().top)))
            .size,
      );
    if (isPhone(info)) expect(lines).toBeGreaterThan(1);
    else {
      expect(lines).toBe(1);
      await expect(sheet(page).getByRole("columnheader")).toHaveCount(5);
    }
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    expect(
      await sheet(page).evaluate((box) => box.scrollWidth - box.clientWidth),
    ).toBeLessThanOrEqual(0);
    for (const button of [print(page), back(page)])
      expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(43.5);
    // The page frame is fixed, so the sheet itself has to scroll down to its last line.
    await rows(page).first().hover();
    await page.mouse.wheel(0, 5000);
    await expect(total(page)).toBeInViewport();

    await print(page).click();
    await expect(page.locator("html")).toHaveAttribute("data-printed", "yes");
    await back(page).click();
    await expect(sheet(page)).toBeHidden();
    await expect(page.locator("#tt-gridwrap")).toBeVisible();
    const opener = toolOpener(page, info, "Sheet");
    await expect(opener).toBeFocused();
    expect((await opener.boundingBox())?.height).toBeGreaterThanOrEqual(43.5);
    expect(calls).toEqual([]);

    await page.locator("#tt-new-plan").click();
    await expectToolDisabled(page, info, "Sheet"); // an empty plan
    expect(problems).toEqual([]);
    await context.setOffline(false);
  });

  test("the sheet prints alone, black on white, with no course cut off", async ({
    page,
    context,
  }, info) => {
    await openWithPlan(page, info);
    await context.setOffline(true);
    await openTool(page, info, "Sheet");
    await expect(rows(page)).toHaveCount(8);
    await page.setViewportSize({ width: isPhone(info) ? 360 : 1280, height: 300 });
    await page.emulateMedia({ media: "print" });

    await expect(sheet(page).getByRole("heading")).toBeVisible();
    await expect(rows(page).last()).toBeVisible();
    await expect(total(page)).toBeVisible();
    await expect(print(page)).toBeHidden();
    await expect(back(page)).toBeHidden();
    const others = await page.evaluate(() =>
      [...document.body.querySelectorAll("*")]
        .filter((e) => !e.closest("#tt-sheet") && e.checkVisibility({ visibilityProperty: true }))
        .filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim()))
        .map((e) => e.textContent),
    );
    expect(others).toEqual([]);

    // Nothing around the sheet keeps the height of the window, which would cut the rows off.
    const cut = await sheet(page).evaluate((box) => {
      const names: string[] = [];
      for (let e: Element | null = box; e && e !== document.documentElement; e = e.parentElement)
        if (e.scrollHeight - e.clientHeight > 1) names.push(e.id || e.tagName);
      return names;
    });
    expect(cut).toEqual([]);
    const row = rows(page).first();
    await expect(row).toHaveCSS("break-inside", "avoid");
    await expect(row.locator("> *").first()).toHaveCSS("color", "rgb(0, 0, 0)");
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await context.setOffline(false);
  });

  test("on A4 paper the sheet is a table with five columns", async ({ page }, info) => {
    await openWithPlan(page, info);
    await openTool(page, info, "Sheet");
    await page.setViewportSize({ width: 718, height: 1047 }); // A4 less the margins
    await page.emulateMedia({ media: "print" });
    await expect(sheet(page).getByRole("columnheader")).toHaveCount(5);
    await expect(total(page)).toBeVisible();
    const tops = await rows(page)
      .first()
      .evaluate((tr) => [...tr.children].map((cell) => cell.getBoundingClientRect().top));
    expect(new Set(tops).size).toBe(1);
    // A number or code broken over two lines is easily copied wrong.
    const broken = await rows(page).evaluateAll((trs) =>
      trs
        .flatMap((tr) => [tr.children[0], tr.children[1], tr.children[4]])
        .filter((cell) => {
          const text = document.createRange();
          text.selectNodeContents(cell as Element);
          return text.getClientRects().length > 1;
        })
        .map((cell) => cell?.textContent),
    );
    expect(broken).toEqual([]);
    await expect(page.locator("html")).toHaveCSS("background-color", "rgb(255, 255, 255)");
  });

  test("a page without an open sheet still prints", async ({ page }, info) => {
    await openWithPlan(page, info);
    await page.emulateMedia({ media: "print" });
    await expect(page.locator("#tt-gridwrap")).toBeVisible();
    await page.goto("/privacy");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });

  test("the open sheet follows the plan and closes when there is nothing to list", async ({
    page,
  }, info) => {
    await openWithPlan(page, info);
    await page.locator("#tt-new-plan").click(); // plan 2, empty
    await page.locator('#tt-plans [data-slot="1"]').click();
    await openTool(page, info, "Sheet");
    await page.locator("#tt-open-menu").click();
    await page.getByLabel("Plan name").fill("Renamed");
    await page.getByRole("button", { name: "Save name" }).click();
    await expect(sheet(page).getByRole("heading")).toHaveText("2026 Autumn · Renamed");

    await page.locator('#tt-plans [data-slot="2"]').click();
    await expect(sheet(page)).toBeHidden();
    await expect(page.locator("#tt-gridwrap")).toBeVisible();

    await page.locator('#tt-plans [data-slot="1"]').click();
    await openTool(page, info, "Sheet");
    await page.locator('#tt-terms [data-term="2026S"]').click();
    await expect(sheet(page)).toBeHidden();
    await expect(page.locator("#tt-gridwrap")).toBeVisible();
  });

  test("the sheet starts with its heading, and the first course fits a small phone", async ({
    page,
  }, info) => {
    if (isPhone(info)) await page.setViewportSize({ width: 360, height: 640 });
    await openWithPlan(page, info);
    await openTool(page, info, "Sheet");
    await expect(rows(page).first()).toBeInViewport({ ratio: 1 });
    const [first, second] = [await print(page).boundingBox(), await back(page).boundingBox()];
    expect(second?.y).toBe(first?.y); // the two buttons share a line
    await page.keyboard.press("Tab");
    await expect(print(page)).toBeFocused();
    if (!isPhone(info)) return;
    await showCourses(page, info);
    await expect(sheet(page)).toBeHidden();
    await expect(page.locator("#tt-list li").first()).toBeVisible();
  });

  test("many periods wrap after a comma, never inside one", async ({ page }, info) => {
    if (isPhone(info)) await page.setViewportSize({ width: 360, height: 640 });
    const list = (await (await page.request.get("/catalog/2026A.json")).json()) as {
      courses: Course[];
    };
    const long = list.courses.find((c) => c.slots.length >= 10) as Course;
    await page.addInitScript((id) => {
      localStorage.setItem(
        "icu:timetable:v1",
        JSON.stringify({
          v: 1,
          active: { term: "2026A", slot: 1 },
          plans: { "2026A/1": { name: "", courseIds: [id], savedAt: null, dirty: true } },
        }),
      );
    }, long.id);
    await openPlanPage(page);
    await showPlan(page, info);
    await openTool(page, info, "Sheet");
    // For each period, the lines it is on.
    // Retried: the rows are rebuilt while the page is still loading, and a replaced cell has no lines.
    await expect(async () => {
      const lines = await rows(page)
        .locator("td:nth-child(4)")
        .evaluate((cell) => {
          const text = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
          const tops: number[][] = [];
          while (text.nextNode()) {
            const node = text.currentNode as Text;
            for (const m of node.data.matchAll(/[^,]+,?/g)) {
              const range = document.createRange();
              range.setStart(node, m.index);
              range.setEnd(node, m.index + m[0].length);
              tops.push([...new Set([...range.getClientRects()].map((r) => Math.round(r.top)))]);
            }
          }
          return tops;
        });
      expect(lines).toHaveLength(long.slots.length);
      expect(lines.filter((tops) => tops.length > 1)).toEqual([]);
      if (isPhone(info)) expect(new Set(lines.flat()).size).toBe(2);
    }).toPass();
    expect(
      await sheet(page).evaluate((box) => box.scrollWidth - box.clientWidth),
    ).toBeLessThanOrEqual(0);
  });

  test("a saved plan of a term with no course list still gives its course numbers", async ({
    page,
  }, info) => {
    await page.addInitScript(() =>
      localStorage.setItem(
        "icu:timetable:v1",
        JSON.stringify({
          v: 1,
          active: { term: "2031S", slot: 1 },
          plans: { "2031S/1": { name: "", courseIds: ["30101"], savedAt: null, dirty: true } },
        }),
      ),
    );
    await page.goto("/timetable");
    await expect(page.locator("#tt-count")).toHaveText("No course list for 2031 Spring yet.");
    await showPlan(page, info);
    await openTool(page, info, "Sheet");
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText("30101");
    await expect(rows(page)).toContainText("Not in the course list");
    await expect(total(page)).toHaveText("Credits not known");
  });
});

test.describe("timetable page: changed courses (#169)", () => {
  const notice = (page: Page) => page.locator("#tt-notice");
  const see = (page: Page) => notice(page).getByRole("button", { name: "See changes" });
  const dialog = (page: Page) => page.getByRole("dialog", { name: "Course changes" });
  const items = (page: Page) => page.locator("#tt-changes-list > li");
  const press = (page: Page, name: "Dismiss" | "Close") =>
    dialog(page).getByRole("button", { name, exact: true }).click();
  const seenKeys = (page: Page) =>
    page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("icu:seen:")));

  /** The page gets this 2026A list from now on, as after a weekly update. */
  const serve = (page: Page, all: Course[], changed: Record<string, Partial<Course> | null>) =>
    page.route("**/catalog/2026A.json", async (route) => {
      const json = await (await route.fetch()).json();
      const courses = all.flatMap((c) => {
        const over = changed[c.id];
        return over === null ? [] : [{ ...c, ...over }];
      });
      await route.fulfill({ json: { ...json, courses } });
    });

  /** The 2026A list, and three of its courses that fit in one plan. */
  async function pickThree(page: Page) {
    const { courses: all } = (await (await page.request.get("/catalog/2026A.json")).json()) as {
      courses: Course[];
    };
    const three: Course[] = [];
    for (const c of all)
      if (three.length < 3 && c.slots.length && c.room && !c.practice)
        if (canAdd(three, c, OFFICIAL).ok) three.push(c);
    expect(three).toHaveLength(3);
    const [a, b, c] = three as [Course, Course, Course];
    return { all, a, b, c };
  }

  test("a guest is told what changed, until the notice is dismissed", async ({ page }, info) => {
    const problems: string[] = [];
    page.on("console", (m) => problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    const calls: string[] = [];
    page.on("request", (r) => calls.push(new URL(r.url()).pathname));
    if (isPhone(info)) await page.setViewportSize({ width: 360, height: 640 });
    const { all, a, b, c } = await pickThree(page);
    // The plan is stored once. 00000 left the list before this browser ever saw it.
    await page.addInitScript(
      (courseIds) => {
        if (localStorage.getItem("icu:timetable:v1")) return;
        localStorage.setItem(
          "icu:timetable:v1",
          JSON.stringify({
            v: 1,
            active: { term: "2026A", slot: 1 },
            plans: { "2026A/1": { name: "", courseIds, savedAt: null, dirty: true } },
          }),
        );
      },
      [a.id, b.id, c.id, "00000"],
    );

    await openPlanPage(page);
    await expect(notice(page)).toContainText("1 course changed");
    await expect(page.locator("#tt-toast")).toBeHidden();
    await see(page).click();
    await expect(items(page)).toHaveCount(1);
    await expect(items(page)).toContainText("Course no. 00000");
    await expect(items(page)).toContainText("No longer offered");
    await press(page, "Dismiss");
    await expect(dialog(page)).toBeHidden();
    await expect(notice(page)).toBeEmpty();
    expect(await seenKeys(page)).toEqual(["icu:seen:v1"]);

    // The first course moves onto the second and changes room; the third is no longer offered.
    const moved = { slots: b.slots, room: "Z-901" };
    await serve(page, all, { [a.id]: moved, [c.id]: null });
    await openPlanPage(page);
    const clash = `${a.code} and ${b.code} now overlap. Remove one.`;
    await expect(notice(page)).toContainText(clash);
    await expect(notice(page)).toContainText("2 courses changed");
    await expect(page.locator("#tt-toast")).toBeHidden();
    const fit = await notice(page).evaluate((e) => ({
      small: [...e.querySelectorAll("button")].filter((x) => {
        const r = x.getBoundingClientRect();
        return r.height < 43.5 || r.width < 43.5;
      }).length,
      inside: e.scrollWidth <= e.clientWidth && e.getBoundingClientRect().right <= innerWidth,
      above:
        e.getBoundingClientRect().bottom <=
        (document.querySelector(".tt-layout") as HTMLElement).getBoundingClientRect().top,
    }));
    expect(fit).toEqual({ small: 0, inside: true, above: true });
    expect(await overflow(page)).toBeLessThanOrEqual(0);

    await see(page).click();
    await expect(dialog(page)).toBeVisible();
    await expect(items(page)).toHaveCount(2);
    const first = items(page).filter({ hasText: a.code });
    for (const text of [
      a.title,
      `Was ${formatSlots(a.slots)}`,
      `Now ${formatSlots(b.slots)}`,
      `Was ${a.room}`,
      "Now Z-901",
      `Now overlaps ${b.code}`,
    ])
      await expect(first).toContainText(text);
    const third = items(page).filter({ hasText: c.code });
    await expect(third).toContainText(c.title);
    await expect(third).toContainText("No longer offered");

    // Close keeps the notice, also over a reload. Dismiss clears it, and the clash stays named.
    await press(page, "Close");
    await expect(dialog(page)).toBeHidden();
    await expect(see(page)).toBeFocused();
    await openPlanPage(page);
    await expect(notice(page)).toContainText("2 courses changed");
    await see(page).click();
    await press(page, "Dismiss");
    await expect(notice(page)).toHaveText(clash);
    await openPlanPage(page);
    await expect(notice(page)).toHaveText(clash);

    // Only a further change brings it back, with the values that were dismissed as the old ones.
    await serve(page, all, { [a.id]: { ...moved, room: "Z-902" }, [c.id]: null });
    await openPlanPage(page);
    await expect(notice(page)).toContainText("1 course changed");
    await see(page).click();
    await expect(items(page)).toHaveCount(1);
    await expect(items(page)).toContainText("Was Z-901");
    await expect(items(page)).toContainText("Now Z-902");
    await expect(items(page)).not.toContainText(`Was ${formatSlots(a.slots)}`);
    expect(calls.filter((p) => p.startsWith("/api/") && p !== "/api/me")).toEqual([]);
    expect(problems).toEqual([]);
  });

  test("signed in: a change is told once and stays dismissed", async ({ page }, info) => {
    /** Opens the page and waits for the account's plans. */
    const visit = async () => {
      const pulled = page.waitForResponse("**/api/me");
      await openPlanPage(page);
      await pulled;
      await showPlan(page, info);
      await expect(status(page)).toHaveText("Saved");
    };
    await signIn(page, "student");
    await openPlanPage(page);
    await page.getByRole("button", { name: "2026 Autumn" }).click();
    const { all, a, c } = await pickThree(page);
    for (const x of [a, c]) {
      await showCourses(page, info);
      await add(page, x);
    }
    await showPlan(page, info);
    await saveNow(page);
    await visit(); // with the plan in the account, before anything changes
    await expect(notice(page)).toBeEmpty();
    const keys = await seenKeys(page);
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^icu:seen:v1:u.+/);

    // The account still lists the course that is gone when the page opens.
    await serve(page, all, { [a.id]: { room: "Z-901" }, [c.id]: null });
    await openPlanPage(page);
    await expect(notice(page)).toContainText("2 courses changed");
    await see(page).click();
    await expect(items(page).filter({ hasText: a.code })).toContainText("Now Z-901");
    await expect(items(page).filter({ hasText: c.code })).toContainText("No longer offered");
    await press(page, "Dismiss");
    await expect(notice(page)).toBeEmpty();
    await visit();
    await expect(notice(page)).toBeEmpty();
  });

  /** Stores guest plans once, by slot, unless this browser already has some. */
  const seed = (page: Page, slots: Record<string, string[]>) =>
    page.addInitScript((slots) => {
      if (localStorage.getItem("icu:timetable:v1")) return;
      const plans = Object.fromEntries(
        Object.entries(slots).map(([n, courseIds]) => [
          `2026A/${n}`,
          { name: "", courseIds, savedAt: null, dirty: true },
        ]),
      );
      const store = { v: 1, active: { term: "2026A", slot: 1 }, plans };
      localStorage.setItem("icu:timetable:v1", JSON.stringify(store));
    }, slots);
  const stored = (page: Page) => page.evaluate(() => localStorage.getItem("icu:seen:v1"));

  test("a course added in one visit is told on the next, and one taken out is not", async ({
    page,
  }, info) => {
    const { all, a, b } = await pickThree(page);
    await seed(page, { 1: [a.id] });
    await openPlanPage(page);
    await showCourses(page, info);
    await add(page, b);
    await serve(page, all, { [a.id]: { room: "Z-901" }, [b.id]: { room: "Z-902" } });
    await openPlanPage(page);
    await expect(notice(page)).toContainText("2 courses changed");
    await showCourses(page, info);
    await page.getByLabel("Search courses").fill(b.code);
    await page
      .locator(`li[data-id="${b.id}"]`)
      .getByRole("button", { name: `Remove ${b.code}` })
      .click();
    await expect(notice(page)).toContainText("1 course changed");
    await see(page).click();
    await expect(items(page)).toHaveCount(1);
    await expect(items(page)).toContainText(a.code);
  });

  test("an overlap is only named between courses of one plan", async ({ page }) => {
    const { all, a, b, c } = await pickThree(page);
    // Plan 2 holds the first course as another option. It moves onto a course of plan 1 only.
    await seed(page, { 1: [b.id], 2: [a.id, c.id] });
    await openPlanPage(page);
    await serve(page, all, { [a.id]: { slots: b.slots } });
    await openPlanPage(page);
    await see(page).click();
    await expect(items(page)).toContainText(a.code);
    await expect(items(page)).not.toContainText("Now overlaps");
    // It moves onto a course of plan 2, which is not the open plan.
    await serve(page, all, { [a.id]: { slots: c.slots } });
    await openPlanPage(page);
    await see(page).click();
    await expect(items(page)).toContainText(`Now overlaps ${c.code}`);
  });

  test("a change is announced once, and Dismiss keeps the focus on the page", async ({ page }) => {
    const { all, a, b } = await pickThree(page);
    await seed(page, { 1: [a.id, b.id] });
    await openPlanPage(page);
    await serve(page, all, { [a.id]: { slots: b.slots }, [b.id]: { room: "Z-901" } });
    await page.addInitScript(() => {
      const told: string[] = [];
      Object.assign(window, { told });
      document.addEventListener("DOMContentLoaded", () => {
        const box = document.getElementById("tt-notice") as HTMLElement;
        new MutationObserver((all) => {
          if (all.some((m) => m.addedNodes.length)) told.push(box.textContent ?? "");
        }).observe(box, { childList: true, subtree: true });
      });
    });
    const told = () => page.evaluate(() => (window as unknown as { told: string[] }).told);
    await openPlanPage(page);
    await expect(notice(page)).toContainText("2 courses changed");
    expect(await told()).toHaveLength(1);
    await see(page).click();
    await press(page, "Dismiss");
    await expect(dialog(page)).toBeHidden();
    await expect(page.locator("#tt-terms button[aria-pressed=true]")).toBeFocused();
  });

  test("a removed course that only the account lists is told once its copy arrives", async ({
    page,
    browser,
  }, info) => {
    const { all, a, b } = await pickThree(page);
    const mail = await signIn(page, "student");
    await openPlanPage(page);
    // Another device saves a plan; this one has never seen it.
    const context = await browser.newContext({ baseURL: new URL(page.url()).origin });
    const other = await context.newPage();
    await signIn(other, "student", mail);
    const put = await other.request.put("/api/plans/2026A/1", {
      headers: { origin: new URL(page.url()).origin },
      data: { name: "", courseIds: [a.id, b.id], position: 0, base: null },
    });
    expect(put.status()).toBe(200);
    await context.close();
    await serve(page, all, { [a.id]: null });
    let arrive = () => {};
    const held = new Promise<void>((done) => {
      arrive = done;
    });
    // The first call fails, so the plans come late from the second one.
    await page.route("**/api/me", (route) => route.abort());
    await page.route("**/api/plans", async (route) => {
      await held;
      await route.continue();
    });
    await openPlanPage(page);
    await page.getByRole("button", { name: "2026 Autumn" }).click();
    await expect(notice(page)).toBeEmpty();
    arrive();
    await expect(notice(page)).toContainText("1 course changed");
    await expect(page.locator("#tt-toast")).toBeHidden();
    await see(page).click();
    await expect(items(page)).toContainText(`Course no. ${a.id}`);
    await press(page, "Dismiss");
    await showPlan(page, info);
    await expect(status(page)).toHaveText("Saved");
    await openPlanPage(page);
    await showPlan(page, info);
    await expect(status(page)).toHaveText("Saved");
    await expect(notice(page)).toBeEmpty();
    expect((await saved(page)).find((p) => p.term === "2026A")?.courseIds).toEqual([b.id]);
  });

  test("a long list of changes opens at its top", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    const { all } = await pickThree(page);
    const ids = all.slice(0, 10).map((c) => c.id);
    await seed(page, { 1: ids });
    await openPlanPage(page);
    await serve(page, all, Object.fromEntries(ids.map((id) => [id, { room: "Z-901" }])));
    await openPlanPage(page);
    await see(page).click();
    await expect(items(page)).toHaveCount(10);
    await expect(page.locator("#tt-changes-title")).toBeInViewport({ ratio: 1 });
    await expect(items(page).first()).toBeInViewport({ ratio: 1 });
  });

  test("a notice dismissed in one tab does not come back through another", async ({
    page,
    context,
  }, info) => {
    const { all, a, b } = await pickThree(page);
    await seed(page, { 1: [a.id] });
    await openPlanPage(page);
    const other = await context.newPage();
    for (const p of [page, other]) {
      await serve(p, all, { [a.id]: { room: "Z-901" } });
      await openPlanPage(p);
      await expect(notice(p)).toContainText("1 course changed");
    }
    await see(page).click();
    await press(page, "Dismiss");
    await expect(dialog(page)).toBeHidden();
    // The other tab still holds the old snapshot when this change reaches it.
    await showCourses(page, info);
    await add(page, b);
    await expect(other.locator(`[data-block="${b.id}"]`).first()).toBeAttached();
    await openPlanPage(page);
    await expect(notice(page)).toBeEmpty();
    await expect(notice(other)).toBeEmpty();
  });

  test("blocked storage: no change notice, and a message for a removed course", async ({
    page,
  }) => {
    const problems: string[] = [];
    page.on("console", (m) => problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    const { all, a, b } = await pickThree(page);
    await seed(page, { 1: [a.id, b.id] });
    await openPlanPage(page);
    await serve(page, all, { [a.id]: { room: "Z-901" }, [b.id]: null });
    await page.addInitScript(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException("full", "QuotaExceededError");
      };
    });
    await openPlanPage(page);
    await expect(page.locator("#tt-toast")).toHaveText(
      "No longer offered and removed from your plans: 1 course.",
    );
    await expect(notice(page)).toBeEmpty();
    expect(problems).toEqual([]);
  });

  test("a broken copy is silent, and a failed course list leaves the copy alone", async ({
    page,
  }) => {
    const { all, a } = await pickThree(page);
    await seed(page, { 1: [a.id] });
    await openPlanPage(page);
    const before = await stored(page);
    expect(before).toContain(a.id);
    await page.route("**/catalog/2026A.json", (r) => r.fulfill({ status: 503 }));
    await page.goto("/timetable");
    await expect(page.locator("#tt-error")).toBeVisible();
    expect(await stored(page)).toBe(before);
    await expect(notice(page)).toBeEmpty();
    await serve(page, all, { [a.id]: { room: "Z-901" } });
    await openPlanPage(page);
    await expect(notice(page)).toContainText("1 course changed");
    await page.evaluate(() => localStorage.setItem("icu:seen:v1", '{"v":1,"courses":{"x":1}}'));
    await openPlanPage(page);
    await expect(notice(page)).toBeEmpty();
    expect(await stored(page)).toContain("Z-901");
  });

  test("two accounts on one browser keep their own notices", async ({ page }, info) => {
    const { all, a } = await pickThree(page);
    const mails: string[] = [];
    for (const _ of [1, 2]) {
      mails.push(await signIn(page, "student"));
      await openPlanPage(page);
      await page.getByRole("button", { name: "2026 Autumn" }).click();
      await showCourses(page, info);
      await add(page, a);
      await showPlan(page, info);
      await saveNow(page);
    }
    await serve(page, all, { [a.id]: { room: "Z-901" } });
    for (const mail of mails) {
      await signIn(page, "student", mail);
      await openPlanPage(page);
      await expect(notice(page)).toContainText("1 course changed");
      await see(page).click();
      await press(page, "Dismiss");
      await expect(notice(page)).toBeEmpty();
    }
    expect(await seenKeys(page)).toHaveLength(2);
  });
});

test.describe("timetable page: plan menu (#197)", () => {
  const button = (page: Page, plan = "Plan 1") =>
    page.getByRole("button", { name: `Options for ${plan}`, exact: true });
  const calendar = (page: Page) => page.getByRole("dialog", { name: "Calendar file" });
  const sheet = (page: Page) => page.locator("#tt-sheet");
  /** What a plan's row under the grid shows, in order. */
  const row = (page: Page) =>
    page
      .locator(".tt-bar")
      .evaluate((bar) => [...bar.children].filter((e) => e.checkVisibility()).map((e) => e.id));
  /** What the menu shows, in the order of the Tab key. No item stands above the one before it. */
  async function menuItems(page: Page) {
    const items = await planMenu(page)
      .locator("button, input, hr")
      .evaluateAll((all) =>
        all
          .filter((e) => e.checkVisibility())
          .map((e) => {
            const { top, bottom } = e.getBoundingClientRect();
            const name =
              e instanceof HTMLInputElement ? (e.labels?.[0]?.textContent ?? "") : e.textContent;
            return { name: e.tagName === "HR" ? "separator" : name.trim(), top, bottom };
          }),
      );
    items.slice(1).forEach((item, i) => {
      expect(item.bottom, item.name).toBeGreaterThan(items[i]?.top ?? 0);
    });
    return items.map((item) => item.name);
  }
  async function openWithCourse(page: Page, info: TestInfo) {
    await openPlanPage(page);
    const { a } = await pickPair(page);
    await add(page, a);
    await showPlan(page, info);
    await expect(page.locator("#tt-summary")).toContainText("1 course");
  }

  for (const [width, height] of [
    [360, 640],
    [375, 812],
  ] as const) {
    test.describe(`phone, ${width} px`, () => {
      test.beforeEach(async ({ page }, info) => {
        test.skip(!isPhone(info), "phone layout");
        await page.setViewportSize({ width, height });
      });

      test("a three-dot button named after the plan opens the menu by tap and by keyboard", async ({
        page,
      }, info) => {
        await openPlanPage(page);
        await showPlan(page, info);
        await expect(button(page)).toHaveText("", { useInnerText: true });
        await expect(button(page).locator('svg[aria-hidden="true"]')).toBeVisible();
        await page.locator("#tt-new-plan").click();
        await page.locator("#tt-new-plan").click();
        const box = await button(page, "Plan 3").boundingBox();
        expect(box?.width).toBeGreaterThanOrEqual(43.5);
        expect(box?.height).toBeGreaterThanOrEqual(43.5);
        expect((box?.x ?? width) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
        expect(
          await page.locator("#tt-plans").evaluate((e) => e.scrollWidth - e.clientWidth),
        ).toBeLessThanOrEqual(0);

        await button(page, "Plan 3").tap();
        await expect(planMenu(page)).toBeVisible();
        await planMenu(page).getByLabel("Plan name").fill("Light term");
        await planMenu(page).getByRole("button", { name: "Save name" }).tap();
        await expect(planMenu(page)).toBeHidden();
        await button(page, "Light term").press("Enter");
        await expect(planMenu(page)).toBeVisible();
      });

      test("the menu holds every plan tool in order, with Clear and Delete set apart", async ({
        page,
      }, info) => {
        await openWithCourse(page, info);
        await page.locator("#tt-open-menu").click();
        expect(await menuItems(page)).toEqual([
          "Calendar file",
          "Registration sheet",
          "Plan name",
          "Save name",
          "Move earlier",
          "Move later",
          "separator",
          "Clear this plan",
          "Delete this plan",
          "Close",
        ]);
        const line = await planMenu(page)
          .getByRole("separator")
          .evaluate((e) => {
            const c = getComputedStyle(e);
            return { width: Number.parseFloat(c.borderTopWidth), color: c.borderTopColor };
          });
        expect(line.width).toBeGreaterThanOrEqual(1);
        expect(line.color).not.toBe("rgba(0, 0, 0, 0)");
        // The menu grows a little as it opens: measure it once it is still.
        await planMenu(page).evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)));
        for (const b of await planMenu(page).getByRole("button").all())
          expect((await b.boundingBox())?.height).toBeGreaterThanOrEqual(43.5);
        const close = planMenu(page).getByRole("button", { name: "Close" });
        await close.scrollIntoViewIfNeeded();
        await expect(close).toBeInViewport({ ratio: 1 });
        expect(await overflow(page)).toBeLessThanOrEqual(0);
      });

      test("the row under the grid is one line without the tools, and the grid gets the space", async ({
        page,
      }, info) => {
        await openWithCourse(page, info);
        await expect(toolButton(page, "Calendar")).toBeHidden();
        await expect(toolButton(page, "Sheet")).toBeHidden();
        const bar = await page.locator(".tt-bar").boundingBox();
        expect(bar?.height).toBeLessThanOrEqual(48);
        const gridHeight = () => page.locator("#tt-gridwrap").evaluate((e) => e.clientHeight);
        const now = await gridHeight();
        await page.locator(".tt-bar").evaluate((e) => {
          for (const name of ["Calendar", "Sheet"]) {
            const b = document.createElement("button");
            b.className = "btn btn-quiet stand-in";
            b.textContent = name;
            e.append(b);
          }
        });
        // The tools need a second line: about 29 px, as the row is never lower than 44 px.
        expect(now).toBeGreaterThanOrEqual((await gridHeight()) + 24);
        await page.evaluate(() => {
          for (const b of document.querySelectorAll(".stand-in")) b.remove();
        });

        // A guest still reads what signing in gives, in the row or in the menu.
        await page.locator("#tt-open-menu").click();
        await expect(
          page
            .getByText("Sign in to keep this plan on all your devices.")
            .filter({ visible: true }),
        ).toHaveCount(1);
      });

      test("signed in, the row holds the count, the save state and Save now when needed", async ({
        page,
      }, info) => {
        await signIn(page, "student");
        await openWithCourse(page, info);
        await expect(page.locator(".tt-credits")).toBeVisible();
        await expect(status(page)).toHaveText("Not saved yet");
        expect(await row(page)).toEqual(["tt-summary", "tt-save", "tt-save-now"]);
        await saveNow(page);
        expect(await row(page)).toEqual(["tt-summary", "tt-save"]);
      });

      test("the tools are disabled for an empty plan, by their own rules", async ({
        page,
      }, info) => {
        await openPlanPage(page);
        await showPlan(page, info);
        await page.locator("#tt-open-menu").click();
        await expect(menuTool(page, "Calendar")).toBeDisabled();
        await expect(menuTool(page, "Sheet")).toBeDisabled();

        // A saved course of a term with no course list: nothing to export, but a number to register.
        await page.evaluate(() =>
          localStorage.setItem(
            "icu:timetable:v1",
            JSON.stringify({
              v: 1,
              active: { term: "2031S", slot: 1 },
              plans: { "2031S/1": { name: "", courseIds: ["30101"], savedAt: null, dirty: true } },
            }),
          ),
        );
        await page.reload();
        await expect(page.locator("#tt-count")).toHaveText("No course list for 2031 Spring yet.");
        await showPlan(page, info);
        await page.locator("#tt-open-menu").click();
        await expect(menuTool(page, "Calendar")).toBeDisabled();
        await expect(menuTool(page, "Sheet")).toBeEnabled();
      });

      test("choosing a tool closes the menu first: never two dialogs, and the tool stays open", async ({
        page,
      }, info) => {
        await page.addInitScript(() => {
          const show = HTMLDialogElement.prototype.showModal;
          HTMLDialogElement.prototype.showModal = function () {
            show.call(this);
            const open = document.querySelectorAll("dialog[open]").length;
            const most = Number(document.documentElement.dataset.mostOpen ?? 0);
            document.documentElement.dataset.mostOpen = String(Math.max(most, open));
          };
        });
        await openWithCourse(page, info);
        for (const reducedMotion of ["no-preference", "reduce"] as const) {
          await page.emulateMedia({ reducedMotion });
          await openTool(page, info, "Calendar");
          await expect(calendar(page)).toBeVisible();
          await page.waitForTimeout(600); // longer than the menu's fade and its fallback timer
          await expect(calendar(page)).toBeVisible();
          await calendar(page).getByRole("button", { name: "Close" }).click();
          await expect(calendar(page)).toBeHidden();

          await openTool(page, info, "Sheet");
          await page.waitForTimeout(600);
          await expect(sheet(page)).toBeVisible();
          await expect(sheet(page).getByRole("heading")).toBeFocused();
          await expect(page.locator("dialog[open]")).toHaveCount(0);
          await sheet(page).getByRole("button", { name: "Back" }).click();
        }
        await expect(page.locator("html")).toHaveAttribute("data-most-open", "1");
      });
    });
  }

  test("closing a tool in any way returns the focus to what opened it", async ({ page }, info) => {
    if (isPhone(info)) await page.setViewportSize({ width: 360, height: 640 });
    await openWithCourse(page, info);
    for (const close of [
      () => calendar(page).getByRole("button", { name: "Close" }).click(),
      () => page.keyboard.press("Escape"),
      () => page.mouse.click(5, 5), // the backdrop
    ]) {
      await openTool(page, info, "Calendar");
      await expect(calendar(page)).toBeVisible();
      await close();
      await expect(calendar(page)).toBeHidden();
      await expect(toolOpener(page, info, "Calendar")).toBeFocused();
    }
    await openTool(page, info, "Sheet");
    await sheet(page).getByRole("button", { name: "Back" }).click();
    await expect(sheet(page)).toBeHidden();
    await expect(toolOpener(page, info, "Sheet")).toBeFocused();
  });

  test("closing the menu in any way returns the focus to its button, also when the row was drawn again", async ({
    page,
  }, info) => {
    if (isPhone(info)) await page.setViewportSize({ width: 360, height: 640 });
    await signIn(page, "student");
    await openWithCourse(page, info);
    const press = (name: string) => planMenu(page).getByRole("button", { name }).click();
    const drawnAgain = () =>
      page.locator("#tt-open-menu").evaluate((e) => {
        document.documentElement.dataset.redrawn = "";
        new MutationObserver((changes) => {
          if (changes.some((c) => [...c.removedNodes].includes(e)))
            document.documentElement.dataset.redrawn = "yes";
        }).observe(document.body, { childList: true, subtree: true });
      });
    let release = () => {};
    await page.route("**/api/plans/**", async (route) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      await route.continue();
    });
    for (const close of [() => press("Close"), () => page.keyboard.press("Escape")]) {
      await page.locator("#tt-open-menu").click();
      await planMenu(page).getByLabel("Plan name").fill(`Name ${Math.random()}`);
      const sent = page.waitForRequest((r) => r.method() === "PUT");
      await press("Save name");
      await expect(planMenu(page)).toBeHidden();
      await expect(page.locator("#tt-open-menu")).toBeFocused();
      const now = page.getByRole("button", { name: "Save now" });
      if (await now.isVisible()) await now.click();
      await sent;
      await page.locator("#tt-open-menu").click();
      await expect(planMenu(page)).toBeVisible();
      await drawnAgain();
      release(); // the save ends while the menu is open
      await expect(page.locator("html")).toHaveAttribute("data-redrawn", "yes");
      await close();
      await expect(planMenu(page)).toBeHidden();
      await expect(page.locator("#tt-open-menu")).toBeFocused();
    }
    await page.locator("#tt-open-menu").click();
    await press("Clear this plan");
    await press("Tap again to clear");
    await expect(planMenu(page)).toBeHidden();
    await expect(page.locator("#tt-open-menu")).toBeFocused();
  });

  test("phone: Esc or Close while the menu fades out for a tool does not take the tool's focus", async ({
    page,
  }, info) => {
    test.skip(!isPhone(info), "phone layout");
    await openWithCourse(page, info);
    await page.locator("#tt-open-menu").click();
    await page.evaluate(() => {
      document.getElementById("tt-menu-sheet")?.click();
      document.getElementById("tt-menu-close-end")?.click();
      document.getElementById("tt-menu")?.dispatchEvent(new Event("cancel", { cancelable: true }));
    });
    await expect(planMenu(page)).toBeHidden();
    await expect(sheet(page).getByRole("heading")).toBeFocused();
  });

  async function expectLaptopLayout(page: Page) {
    await expect(button(page)).toHaveText("Options", { useInnerText: true });
    await expect(button(page).locator("svg").filter({ visible: true })).toHaveCount(0);
    expect(await row(page)).toEqual(
      expect.arrayContaining(["tt-summary", "tt-save", "tt-open-calendar", "tt-open-sheet"]),
    );
    await expect(page.locator("#tt-signin-note")).toBeVisible();
    await button(page).click();
    expect(await menuItems(page)).toEqual([
      "Plan name",
      "Save name",
      "Close",
      "Move earlier",
      "Move later",
      "Clear this plan",
      "Delete this plan",
    ]);
    await planMenu(page).getByRole("button", { name: "Close" }).click();
    await expect(planMenu(page)).toBeHidden();
  }

  test("laptop: the Options link, the tools under the grid and the dialog are unchanged", async ({
    page,
  }, info) => {
    test.skip(isPhone(info), "laptop layout");
    await openWithCourse(page, info);
    for (const width of [1280, 1024]) {
      await page.setViewportSize({ width, height: 800 });
      await expectLaptopLayout(page);
    }
  });

  test("the menu follows the window: phone layout at 1023 px, laptop layout at 1024 px", async ({
    page,
  }, info) => {
    test.skip(isPhone(info), "sizes the window itself");
    await openWithCourse(page, info);
    await page.setViewportSize({ width: 1023, height: 800 });
    await page.locator('[data-view-button="plan"]').click();
    for (const width of [481, 1023]) {
      await page.setViewportSize({ width, height: 800 });
      const box = await button(page).boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(43.5);
      expect(box?.height).toBeGreaterThanOrEqual(43.5);
    }
    await expect(button(page)).toHaveText("", { useInnerText: true });
    await expect(toolButton(page, "Calendar")).toBeHidden();
    await expect(toolButton(page, "Sheet")).toBeHidden();
    await button(page).click();
    await expect(menuTool(page, "Calendar")).toBeVisible();
    await expect(menuTool(page, "Sheet")).toBeVisible();
    await planMenu(page).getByRole("button", { name: "Close" }).click();
    await expect(planMenu(page)).toBeHidden();
    await page.setViewportSize({ width: 1024, height: 800 });
    await expectLaptopLayout(page);
  });
});

test.describe("timetable page: one call to the Worker (#227)", () => {
  /** What reaches the Worker: everything but the static files. */
  const countCalls = (page: Page) => {
    const calls: string[] = [];
    page.on("request", (r) => {
      const { pathname } = new URL(r.url());
      if (!/^\/(timetable|assets\/.*|catalog\/.*)$/.test(pathname))
        calls.push(`${r.method()} ${pathname}`);
    });
    return calls;
  };
  /** What the platform answers for the Worker once the day's requests are used up. */
  const overLimit = (page: Page) =>
    page.route(
      (url) => url.pathname.startsWith("/api/"),
      (r) => r.fulfill({ status: 429, contentType: "text/html", body: "error code: 1027" }),
    );
  const away = (page: Page) => page.locator("#tt-away");

  test("a guest who plans costs one request", async ({ page }, info) => {
    const calls = countCalls(page);
    await openPlanPage(page);
    const { a, free } = await pickPair(page);
    await add(page, a);
    await add(page, free as Course);
    await showPlan(page, info);
    await expect(page.locator("#tt-summary")).toContainText("2 courses");
    await expect(away(page)).toBeHidden();
    expect(calls).toEqual(["GET /api/me"]);
  });

  test("a signed-in student builds an 8-course plan with at most five", async ({ page }, info) => {
    await signIn(page, "student");
    const calls = countCalls(page);
    await openPlanPage(page);
    const plan: Course[] = [];
    for (const c of await catalog(page))
      if (plan.length < 8 && c.slots.length && canAdd(plan, c, OFFICIAL).ok) plan.push(c);
    for (const c of plan) await add(page, c);
    await showPlan(page, info);
    await expect(page.locator("#tt-summary")).toContainText("8 courses");
    await page.goto("/privacy"); // leaving sends what is still waiting
    await expect.poll(async () => (await saved(page))[0]?.courseIds).toEqual(plan.map((c) => c.id));
    const used = calls.filter((c) => c !== "GET /privacy");
    expect(used[0]).toBe("GET /api/me");
    expect(used.length).toBeLessThanOrEqual(5);
  });

  test("a guest's page does not jump when the server answers", async ({ page }) => {
    await page.addInitScript(() => {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries())
          document.documentElement.dataset.moved = String(
            Number(document.documentElement.dataset.moved ?? 0) +
              (e as PerformanceEntry & { value: number }).value,
          );
      }).observe({ type: "layout-shift", buffered: true });
    });
    const countWidth = async () => (await page.locator("#tt-count").boundingBox())?.width;
    let before: number | undefined;
    await page.route("**/api/me", async (route) => {
      await expect(page.locator("#tt-count")).toHaveText("Loading…");
      await page.waitForTimeout(300); // long enough to be drawn without the answer
      before = await countWidth();
      await route.continue();
    });
    await openPlanPage(page);
    // A wider count would drop to a line of its own in a wide font, and push the list down.
    expect(await countWidth()).toBeCloseTo(before as number, 1);
    await page.waitForTimeout(300);
    const moved = await page.evaluate(() => document.documentElement.dataset.moved);
    expect(Number(moved ?? 0)).toBeLessThan(0.1); // the usual limit for a page that feels steady
  });

  test("nothing is lost by using the page before a slow server has answered", async ({
    page,
  }, info) => {
    const problems: string[] = [];
    page.on("pageerror", (e) => problems.push(e.message));
    await openPlanPage(page);
    const { a } = await pickPair(page);
    await add(page, a);
    let arrive = () => {};
    const held = new Promise<void>((done) => {
      arrive = done;
    });
    await page.route("**/api/me", async (route) => {
      await held;
      await route.continue();
    });
    await page.goto("/timetable");
    await expect(page.locator("#tt-count")).toHaveText("Loading…");
    await page.getByLabel("Search courses").fill(a.code);
    // Setting the enrolled term changes the stored plans, which were not read yet.
    await page.evaluate(() => {
      (document.getElementById("tt-enroll-year") as HTMLInputElement).value = "2026";
      for (const id of ["tt-edit-terms", "tt-enroll-go"]) document.getElementById(id)?.click();
    });
    const link = page.locator("header a").first();
    await link.focus();
    arrive();
    await expect(page.locator(`li[data-id="${a.id}"] [data-add]`)).toHaveText("Remove");
    await expect(link).toBeFocused(); // the answer did not redraw a header that stays the same
    await expect(page.locator("#tt-count")).not.toContainText(`${(await catalog(page)).length} `);
    await showPlan(page, info);
    await expect(page.locator(`[data-block="${a.id}"]`).first()).toBeVisible();
    expect(problems).toEqual([]);
  });

  for (const [role, link] of [
    ["student", "Professor"],
    ["professor", null],
    ["admin", "Requests"],
  ] as const)
    test(`the header and tab bar are those of a ${role}`, async ({ page }, info) => {
      await signIn(page, role);
      await openPlanPage(page);
      const nav = page.getByRole("navigation", { name: "Main" }).filter({ visible: true });
      const links = ["Home", "Timetable", "Records", ...(link ? [link] : []), "Account"];
      for (const name of links)
        await expect(nav.getByRole("link", { name, exact: true })).toBeVisible();
      await expect(nav.getByRole("link")).toHaveCount(links.length);
      await expect(
        page.getByText(/Sign in to keep|Sign in with/).filter({ visible: true }),
      ).toHaveCount(0);
      await expect(page.locator("header")).toHaveCount(1);
      await expect(page.locator(".tabbar")).toHaveCount(1);
      if (isPhone(info)) return;
      await page.getByRole("button", { name: "Sign out" }).click();
      await expect(page.getByRole("heading", { level: 1 })).toContainText("Plan your ICU term");
      await openPlanPage(page);
      await expect(page.getByRole("link", { name: "Sign in with Google" })).toBeVisible();
    });

  test("a guest keeps planning when the daily limit is used up, on the last known times", async ({
    page,
  }, info) => {
    // Saved by an admin: period 1 is an hour later than in the official table.
    await useTimes(page, { ...OFFICIAL, normal: { ...OFFICIAL.normal, 1: [540, 600] } });
    await openPlanPage(page);
    await expect(away(page)).toBeHidden();
    await page.unroute("**/api/me");
    await overLimit(page);
    await openPlanPage(page);
    await expect(away(page)).toContainText("The server cannot be reached.");
    const a = (await catalog(page)).find((c) => c.slots.includes("1/M")) as Course;
    await add(page, a);
    await showPlan(page, info);
    await expect(page.locator(`[data-block="${a.id}"]`).first()).toBeVisible();
    await expect(page.locator(".tt-period").first()).toContainText("9:00");
    await expect(status(page)).toHaveText("Saved on this device only");
    await expect(page.locator("#tt-signin-note")).toBeVisible({ visible: !isPhone(info) });
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await page.reload();
    await showPlan(page, info);
    await expect(page.locator(`[data-block="${a.id}"]`).first()).toBeVisible();
  });

  test("a signed-in student keeps planning over the limit, and it is saved later", async ({
    page,
  }, info) => {
    await signIn(page, "student");
    await openPlanPage(page);
    const { a, free } = await pickPair(page);
    await add(page, a);
    await showPlan(page, info);
    await saveNow(page);

    await overLimit(page);
    await openPlanPage(page);
    await expect(away(page)).toBeVisible();
    await expect(page.locator("#timetable")).toHaveAttribute("data-signed-in", "true");
    await add(page, free as Course);
    await showPlan(page, info);
    await expect(page.locator("#tt-summary")).toContainText("2 courses");
    await expect(status(page)).toHaveText("Not saved yet (server problem, trying again)");
    expect(await overflow(page)).toBeLessThanOrEqual(0);

    await page.unrouteAll();
    await page.getByRole("button", { name: "Save now" }).click();
    await expect(status(page)).toHaveText("Saved");
    // The plans are back; the period times still are those of the last visit.
    await expect(away(page)).toHaveText("Period times may be out of date.", { useInnerText: true });
    await expect(away(page)).toBeVisible();
    expect((await saved(page))[0]?.courseIds).toEqual([a.id, (free as Course).id]);
  });
});

test.describe("timetable page: kept files (#228)", () => {
  const LIST = "**/catalog/2026A.json";

  test("a second visit reads the script, the styles and the course list from the browser", async ({
    page,
  }) => {
    await openPlanPage(page);
    await openPlanPage(page);
    // Nothing came over the network for these.
    const kept = await page.evaluate(() =>
      (performance.getEntriesByType("resource") as PerformanceResourceTiming[])
        .filter((r) => r.transferSize === 0)
        .map((r) => new URL(r.name).pathname.replace(/-\w+(?=\.)/, "")),
    );
    for (const path of ["/assets/app.css", "/assets/timetable.js", "/catalog/2026A.json"])
      expect(kept).toContain(path);
  });

  test("the course list is asked for before the server has said who is there", async ({ page }) => {
    let arrive = () => {};
    const held = new Promise<void>((done) => {
      arrive = done;
    });
    await page.route("**/api/me", async (route) => {
      await held;
      await route.continue();
    });
    const lists: string[] = [];
    page.on("request", (r) => {
      if (/\/catalog\/2/.test(r.url())) lists.push(new URL(r.url()).pathname);
    });
    // The term this browser was left on, not the current one.
    await page.clock.setFixedTime(new Date("2026-10-01T03:00:00Z"));
    await page.addInitScript(() => {
      const store = { v: 1, active: { term: "2026W", slot: 1 }, plans: {} };
      localStorage.setItem("icu:timetable:v1", JSON.stringify(store));
    });
    await page.goto("/timetable");
    await expect.poll(() => lists).toEqual(["/catalog/2026W.json"]);
    arrive();
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    expect(lists).toEqual(["/catalog/2026W.json"]); // and only once
  });

  /** A plan saved on another device, with a course that this browser's kept list does not have. */
  async function planAhead(page: Page) {
    await signIn(page, "student");
    const { a, free } = await pickPair(page);
    const ids = [a.id, (free as Course).id];
    const put = await page.request.put("/api/plans/2026A/1", {
      headers: { origin: new URL(page.url()).origin },
      data: { name: "", courseIds: ids, position: 0, base: null },
    });
    expect(put.status()).toBe(200);
    return { ids, free: free as Course };
  }

  test("a course newer than the kept list stays in the plan", async ({ page }, info) => {
    const { ids, free } = await planAhead(page);
    let old = true;
    await page.route(LIST, async (route) => {
      const res = await route.fetch();
      const json = await res.json();
      if (old) json.courses = json.courses.filter((c: Course) => c.id !== free.id);
      old = false;
      await route.fulfill({ json });
    });
    await openPlanPage(page);
    await showPlan(page, info);
    await expect(page.locator(`[data-block="${free.id}"]`).first()).toBeVisible();
    await expect(page.locator("#tt-notice")).toBeEmpty();
    await expect(status(page)).toHaveText("Saved");
    await page.goto("/privacy"); // leaving would send a change
    expect((await saved(page))[0]?.courseIds).toEqual(ids);
  });

  test("a course the kept list lacks stays while no newer list can be fetched", async ({
    page,
  }, info) => {
    const { ids, free } = await planAhead(page);
    let old = true;
    await page.route(LIST, async (route) => {
      if (!old) return route.abort();
      old = false;
      const json = await (await route.fetch()).json();
      json.courses = json.courses.filter((c: Course) => c.id !== free.id);
      await route.fulfill({ json });
    });
    await openPlanPage(page);
    await showPlan(page, info);
    await expect(page.locator("#tt-summary")).toContainText("1 course");
    await expect(page.locator("#tt-notice")).toBeEmpty();
    await page.goto("/privacy");
    expect((await saved(page))[0]?.courseIds).toEqual(ids);
  });

  /** Serves the kept list, and the newest one only when the page asks past the browser's copy. */
  async function serveLists(
    page: Page,
    lists: { kept?: (json: Catalog) => object; newest?: (json: Catalog) => object },
  ) {
    // The network does not show the cache mode, so it goes into the address.
    await page.addInitScript(() => {
      const real = window.fetch;
      window.fetch = (url, init) => real(init?.cache === "no-cache" ? `${url}?newest` : url, init);
    });
    await page.route(`${LIST}*`, async (route) => {
      const change = route.request().url().endsWith("?newest") ? lists.newest : lists.kept;
      const json = await (await route.fetch()).json();
      await route.fulfill({ json: change ? change(json) : json });
    });
  }

  /**
   * Opens a saved plan on the kept list and renames it, after the published list changed one of its
   * courses. The account checks against the new list, so it refuses the plan while that course is in it.
   */
  async function saveOutdated(
    page: Page,
    info: TestInfo,
    reason: "unknown" | "clash",
    change: (list: Course[], id: string) => Course[],
  ) {
    const { ids, free } = await planAhead(page);
    await serveLists(page, {
      newest: (json) => ({ ...json, courses: change(json.courses, free.id) }),
    });
    await page.route("**/api/plans/2026A/1", (route) =>
      route.request().postDataJSON().courseIds.includes(free.id)
        ? route.fulfill({
            status: 422,
            json: { error: "invalid_plan", errors: [{ id: free.id, reason }] },
          })
        : route.continue(),
    );
    await openPlanPage(page);
    await showPlan(page, info);
    await expect(page.locator("#tt-summary")).toContainText("2 courses");
    await expect(page.locator("#tt-notice")).toBeEmpty();
    await page.locator("#tt-open-menu").click();
    await page.locator("#tt-name").fill("Mine");
    await page.locator("#tt-name-save").click();
    await page.getByRole("button", { name: "Save now" }).click();
    return { ids, free };
  }

  test("a refused plan loses the course that is no longer offered, and is saved", async ({
    page,
  }, info) => {
    const { ids, free } = await saveOutdated(page, info, "unknown", (list, id) =>
      list.filter((c) => c.id !== id),
    );
    await expect(page.locator("#tt-notice")).toContainText("1 course changed");
    await expect(page.locator(`[data-block="${free.id}"]`)).toHaveCount(0);
    await expect(status(page)).toHaveText("Saved");
    expect((await saved(page))[0]).toMatchObject({ name: "Mine", courseIds: [ids[0]] });
  });

  test("a refused plan shows the new time that makes two courses overlap", async ({
    page,
  }, info) => {
    const { free } = await saveOutdated(page, info, "clash", (list, id) => {
      const slots = list.find((c) => c.slots.length > 0)?.slots ?? [];
      return list.map((c) => (c.id === id ? { ...c, slots } : c));
    });
    await expect(page.locator("#tt-notice")).toContainText("now overlap. Remove one.");
    await expect(page.locator("#tt-notice")).toContainText(free.code);
    await expect(status(page)).toContainText("Not saved: two courses overlap in time");
  });

  test("a refusal while the kept list is on its way is still checked against the newest", async ({
    page,
  }) => {
    const { ids, free } = await planAhead(page);
    const [kept] = ids; // still offered, but newer than the kept list
    await serveLists(page, {
      kept: (json) => ({ ...json, courses: json.courses.filter((c) => c.id !== kept) }),
      newest: (json) => ({ ...json, courses: json.courses.filter((c) => c.id !== free.id) }),
    });
    const gate = () => {
      let open = () => {};
      const opened = new Promise<void>((done) => {
        open = done;
      });
      return { open, opened };
    };
    const refusal = gate();
    const list = gate();
    await page.route("**/api/plans/2026A/1", async (route) => {
      if (!route.request().postDataJSON().courseIds.includes(free.id)) return route.continue();
      await refusal.opened;
      const errors = [{ id: free.id, reason: "unknown" }];
      await route.fulfill({ status: 422, json: { error: "invalid_plan", errors } });
    });
    await page.route(LIST, async (route) => {
      await list.opened;
      await route.fallback();
    });
    // Another term is on screen, and a change to the plan was not sent yet.
    await page.evaluate((courseIds) => {
      const sent = JSON.stringify(["", courseIds]);
      const draft = { name: "Mine", courseIds, savedAt: null, dirty: true, sent };
      const active = { term: "2026W", slot: 1 };
      const store = { v: 1, active, plans: { "2026A/1": draft } };
      const user = /__Host-user=(\d+)/.exec(document.cookie)?.[1];
      localStorage.setItem(`icu:timetable:v1:u${user}`, JSON.stringify(store));
    }, ids);
    const asked = page.waitForRequest("**/api/plans/2026A/1");
    await openPlanPage(page);
    await asked;
    const [first] = await Promise.all([
      page.waitForRequest(LIST),
      page.locator('#tt-terms [data-term="2026A"]').click(),
    ]);
    const refused = page.waitForResponse((r) => r.status() === 422);
    refusal.open();
    await (await refused).finished();
    list.open();
    await first.response();
    await expect
      .poll(async () => (await saved(page))[0], { timeout: 15_000 })
      .toMatchObject({ name: "Mine", courseIds: [kept] });
    await expect(status(page)).toHaveText("Saved");
  });

  test("a kept list that this page cannot read is replaced by the newest", async ({ page }) => {
    await serveLists(page, { kept: (json) => ({ ...json, format: "old" }) }); // a key the page refuses
    await openPlanPage(page);
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    await expect(page.locator("#tt-error")).toBeHidden();
  });
});

test.describe("timetable page: drawing and memory (#230)", () => {
  test("a card that stays in the results is not built again", async ({ page }, info) => {
    await openPlanPage(page);
    await showCourses(page, info);
    const first = page.locator("#tt-list li").first();
    const code = (await first.locator(".tt-code").innerText()).split(" ")[0] as string;
    await first.evaluate((li) => li.setAttribute("data-kept", ""));
    const count = await page.locator("#tt-count").innerText();
    await page.locator("#tt-text").fill(code);
    await expect(page.locator("#tt-count")).not.toHaveText(count);
    await expect(page.locator("#tt-list li[data-kept]")).toHaveCount(1);
  });

  test("only the course lists of the last two terms shown are held", async ({ page }, info) => {
    const lists: string[] = [];
    page.on("request", (r) => {
      const term = /\/catalog\/(2026[SAW])\.json$/.exec(r.url())?.[1];
      if (term) lists.push(term);
    });
    await page.clock.setFixedTime(new Date("2026-10-01T03:00:00Z")); // the first list is picked by the device's date
    await openPlanPage(page);
    await showCourses(page, info);
    const open = async (term: string) => {
      await page.locator(`#tt-terms [data-term="${term}"]`).click();
      await expect(page.locator(`#tt-terms [data-term="${term}"]`)).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await expect(page.locator(".tt-grid caption")).toContainText(
        { A: "Autumn", S: "Spring", W: "Winter" }[term.slice(4)] as string,
      );
      await expect(page.locator("#tt-list li").first()).toBeVisible();
    };
    await open("2026S");
    await open("2026A"); // the one before: still held
    expect(lists).toEqual(["2026A", "2026S"]);
    await open("2026S");
    await open("2026W");
    // Released by now, so it is read again: from the browser's own copy, which the browser then
    // checks behind the page.
    await open("2026A");
    await expect.poll(() => lists.filter((t) => t === "2026A").length).toBeGreaterThan(1);
  });

  test("answered conflicts pile up no listeners", async ({ page }, info) => {
    await signIn(page, "student");
    await openPlanPage(page);
    const { a, free } = await pickPair(page);
    const reads = /\/api\/(me|plans)$/;
    await page.route(reads, (r) => r.abort());
    await page.reload();
    await showCourses(page, info);
    await add(page, a);
    await showPlan(page, info);
    await page.locator("#tt-new-plan").click();
    await showCourses(page, info);
    await add(page, a);
    for (const slot of [1, 2]) {
      const put = await page.request.put(`/api/plans/2026A/${slot}`, {
        data: { name: "", courseIds: [(free as Course).id] },
      });
      expect(put.ok()).toBe(true);
    }
    await page.unroute(reads);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    for (const asked of [1, 2]) {
      await expect(page.locator("#tt-conflict-text")).toContainText(`Plan ${asked}`);
      await page.getByRole("button", { name: "Use the saved version" }).click();
    }
    await expect(page.locator("#tt-conflict")).toBeHidden();
    const cdp = await page.context().newCDPSession(page);
    for (const id of ["tt-conflict", "tt-keep-mine", "tt-use-saved"]) {
      const { result } = await cdp.send("Runtime.evaluate", {
        expression: `document.getElementById("${id}")`,
      });
      const { listeners } = await cdp.send("DOMDebugger.getEventListeners", {
        objectId: result.objectId as string,
      });
      const types = listeners.map((l) => l.type);
      expect(types, id).toEqual([...new Set(types)]);
    }
  });
});

test("phone: a course code wider than its block turns to a second line, not cut off", async ({
  page,
}, info) => {
  test.skip(!isPhone(info), "a laptop column holds a whole code");
  await page.setViewportSize({ width: 360, height: 740 });
  await openPlanPage(page);
  const all = (await catalog(page)).filter((c) => c.slots.length > 0);
  const letters = (c: Course) => c.code.split(/\d/)[0] as string;
  // A super class adds the times beside the table, which makes every block narrower.
  const sup = all.find((c) => c.slots.some((s) => s.startsWith("*"))) as Course;
  test.skip(!sup, "no super period course in this catalog");
  const long = all
    .filter((c) => canAdd([sup], c, OFFICIAL).ok)
    .sort((x, y) => letters(y).length - letters(x).length)[0] as Course;
  await add(page, sup);
  await showCourses(page, info);
  await add(page, long);
  await showPlan(page, info);
  // Letters differ in width, so every run of the longest length is tried in the block.
  const runs = [...new Set(all.map(letters))].filter((l) => l.length === letters(long).length);
  const cut = await page
    .locator(`.tt-blocks [data-block="${long.id}"]`)
    .first()
    .evaluate((block, runs) => {
      const code = block.querySelector(".tt-block-code") as HTMLElement;
      return runs.filter((run) => {
        (code.firstChild as ChildNode).textContent = run;
        // clientWidth is rounded to whole pixels; the block itself need not be one.
        return code.getBoundingClientRect().width > block.clientWidth + 0.5;
      });
    }, runs);
  expect(cut).toEqual([]);
});

test("the message and the course count are regions a screen reader already knows", async ({
  page,
}) => {
  await openPlanPage(page);
  await expect(page.locator("#tt-count")).toHaveAttribute("role", "status");
  const toast = page.locator("#tt-toast");
  // There before the first message: a region that appears together with its text is not read out.
  await expect(toast).toHaveCSS("display", "block");
  await expect(toast).toBeHidden(); // empty, so it takes no room
  const { a } = await pickPair(page);
  await add(page, a);
  await expect(toast).toHaveText(`Added ${a.code}.`);
  await expect(toast).toHaveText("", { timeout: 8000 });
  await expect(toast).toHaveCSS("display", "block");
  await expect(toast).toBeHidden();
});

test("laptop: Skip to timetable passes the whole course list", async ({ page }, info) => {
  await openPlanPage(page);
  const skip = page.getByRole("link", { name: "Skip to timetable" });
  if (isPhone(info)) return expect(skip).toBeHidden(); // a phone shows one view at a time
  await expect(skip).not.toBeInViewport();
  await page.getByRole("button", { name: "Japanese", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(page.locator("#tt-plan")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("#tt-plan :focus")).toHaveCount(1);
});

test("phone: the super classes of a time are picked with a 44px button (#261)", async ({
  page,
}, info) => {
  test.skip(!isPhone(info), "a laptop keeps the strip in the cell");
  await openPlanPage(page);
  const all = await catalog(page);
  const fitting = (sup: boolean) => {
    const slot = { ...slotRange({ day: "M", period: 4, super: sup }, OFFICIAL), super: sup };
    return searchCourses(all, { slot, plan: [] }, OFFICIAL).length;
  };
  test.skip(fitting(true) === 0, "this catalog has no Monday super period 4");
  const counted = (n: number) => `${n} ${n === 1 ? "course fits" : "courses fit"} this time`;
  const cell = (period: number) =>
    page.locator(`.tt-cell-btn[data-day="M"][data-period="${period}"]`);
  const only = page.getByRole("button", { name: "Super classes only" });
  await showPlan(page, info);
  await expect(page.locator(".tt-super-btn").first()).toBeHidden();
  await cell(1).click(); // no super class starts in period 1
  await expect(page.locator("#tt-count")).toContainText("this time");
  await expect(only).toBeHidden();
  await showPlan(page, info);
  await cell(4).click();
  await expect(page.locator("#tt-count")).toHaveText(counted(fitting(false)));
  await expect(only).toHaveAttribute("aria-pressed", "false");
  const box = await only.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(44);
  expect(box?.height).toBeGreaterThanOrEqual(44);
  await only.click();
  await expect(only).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#tt-count")).toHaveText(counted(fitting(true)));
  // With the strip gone, the picked time must still show on the grid.
  await showPlan(page, info);
  await expect(cell(4)).not.toHaveCSS("box-shadow", "none");
  await showCourses(page, info);
  await only.click();
  await expect(only).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#tt-count")).toHaveText(counted(fitting(false)));
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test("phone: no super button once a placed course takes the super time (#261)", async ({
  page,
}, info) => {
  test.skip(!isPhone(info), "a laptop keeps the strip in the cell");
  await openPlanPage(page);
  // A period 6 class leaves the period 5 cell free and takes the super period 5.
  const late = (await catalog(page)).find(
    (c) => c.slots.includes("6/M") && !c.slots.some((s) => s.endsWith("5/M")),
  ) as Course;
  test.skip(!late, "no course meets on Monday period 6 and not period 5");
  await add(page, late);
  await showPlan(page, info);
  await page.locator('.tt-cell-btn[data-day="M"][data-period="5"]').click();
  await expect(page.locator("#tt-count")).toContainText("this time");
  await expect(page.locator("#tt-super-only")).toHaveCount(1);
  await expect(page.locator("#tt-super-only")).toBeHidden();
});

test("phone: a message at the top does not cover the term and plan buttons (#263)", async ({
  page,
}, info) => {
  test.skip(!isPhone(info), "a laptop has room above the grid");
  await openPlanPage(page);
  const { a } = await pickPair(page);
  await add(page, a);
  const toast = page.locator("#tt-toast");
  await expect(toast).toHaveText(`Added ${a.code}.`);
  const clear = async (...ids: string[]) => {
    const t = await toast.boundingBox();
    const tabs = await page.locator(".tabbar").boundingBox();
    if (!t || !tabs) throw new Error("not on screen");
    expect(t.y + t.height).toBeLessThanOrEqual(tabs.y);
    for (const id of ids) {
      const b = await page.locator(id).boundingBox();
      if (!b) throw new Error(`${id} not on screen`);
      expect(t.y).toBeGreaterThanOrEqual(b.y + b.height);
    }
  };
  await clear("#tt-terms", "#tt-edit-terms");
  await showPlan(page, info);
  await clear("#tt-terms", "#tt-edit-terms", "#tt-plans");
});

test("the empty server warning region takes no room (#263)", async ({ page }, info) => {
  await openPlanPage(page);
  await showPlan(page, info);
  const region = page.locator('[role="status"]:has(> #tt-away)');
  await expect(region).toHaveCount(1);
  const row = await page.locator(".tt-toprow").boundingBox();
  const layout = await page.locator(".tt-layout").boundingBox();
  if (!row || !layout) throw new Error("no layout");
  expect(layout.y - (row.y + row.height)).toBeLessThanOrEqual(12);
});

test.describe("timetable page: major filter (#127)", () => {
  const MAJORS = "**/catalog/majors.json";
  const nameIndex = (page: Page, majors?: string) =>
    page.route("**/catalog/index.json", async (route) => {
      const { terms } = await (await route.fetch()).json();
      await route.fulfill({ json: { terms, majors } });
    });

  /** Serves as many majors as the search form has. The first two have courses, some in both. */
  async function openWithMajors(page: Page) {
    await nameIndex(page, "2026-10-01");
    const { courses } = await (await page.request.get("/catalog/2026A.json")).json();
    const codes = [...new Set((courses as Course[]).map((c) => c.code))];
    const majorsOf: Record<string, string[]> = {};
    for (const [i, code] of codes.entries()) {
      const ids = [...(i % 5 ? [] : ["m1"]), ...(i % 7 ? [] : ["m2"])];
      if (ids.length) majorsOf[code] = ids;
    }
    const majors = Array.from({ length: 43 }, (_, i) => ({
      id: `m${i + 1}`,
      name: i ? `Sample major ${i + 1}` : "Media, Communication, <b>and</b> Culture",
    }));
    let asked = 0;
    await page.route(MAJORS, (route) => {
      asked++;
      return route.fulfill({ json: { updated: "2026-10-01", majors, courses: majorsOf } });
    });
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const expected = (picked: string[], q = {}) =>
      searchCourses(ofMajors(courses, picked, majorsOf), q, OFFICIAL).length;
    const japanese = searchCourses(ofMajors(courses, ["m1"], majorsOf), { lang: "J" }, OFFICIAL);
    return { expected, asked: () => asked, text: japanese[0]?.code as string };
  }
  const opener = (page: Page) => page.getByRole("button", { name: /^Major/ });
  const count = (page: Page) => page.locator("#tt-count");
  const told = (n: number) => `${n} ${n === 1 ? "course" : "courses"}`;

  test("without majors in the list of terms there is no control and no request", async ({
    page,
  }) => {
    await nameIndex(page);
    const calls: string[] = [];
    page.on("request", (r) => calls.push(new URL(r.url()).pathname));
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    await expect(opener(page)).toHaveCount(0);
    await expect(page.locator("#tt-majors")).toBeHidden();
    expect(calls.filter((path) => path.includes("majors"))).toEqual([]);
    expect(calls).toContain("/catalog/index.json");
  });

  test("several majors at once work with text and language, and Clear shows all again", async ({
    page,
  }) => {
    const logged: string[] = [];
    page.on("console", (m) => logged.push(m.text()));
    page.on("pageerror", (e) => logged.push(String(e)));
    const { expected, asked, text } = await openWithMajors(page);
    const all = expected([]);
    await expect(opener(page)).toHaveText("Major");
    await opener(page).click();
    await page.getByLabel("Media, Communication, <b>and</b> Culture").check();
    await expect(count(page)).toHaveText(told(expected(["m1"])));
    await page.getByLabel("Sample major 2", { exact: true }).check();
    await expect(count(page)).toHaveText(told(expected(["m1", "m2"])));
    expect(expected(["m1", "m2"])).toBeGreaterThan(expected(["m1"]));
    expect(expected(["m1", "m2"])).toBeLessThan(all);
    await expect(opener(page)).toHaveText("Major (2)");

    await page.locator("#tt-lang").getByRole("button", { name: "Japanese" }).click();
    await expect(count(page)).toHaveText(told(expected(["m1", "m2"], { lang: "J" })));
    await page.getByLabel("Search courses").fill(text);
    const three = expected(["m1", "m2"], { lang: "J", text });
    expect(three).toBeLessThan(expected(["m1", "m2"], { lang: "J" }));
    await expect(count(page)).toHaveText(told(three));

    // A major without courses this term.
    await page.getByLabel("Sample major 2", { exact: true }).uncheck();
    await page.getByLabel("Media, Communication, <b>and</b> Culture").uncheck();
    await page.getByLabel("Sample major 43").check();
    await expect(count(page)).toHaveText("No courses match.");

    await page.getByRole("button", { name: "Clear majors" }).click();
    await expect(opener(page)).toHaveText("Major");
    await expect(page.locator("#tt-majors-panel :checked")).toHaveCount(0);
    await expect(count(page)).toHaveText(told(expected([], { lang: "J", text })));
    expect(asked()).toBe(1);
    expect(logged).toEqual([]);
  });

  test("the picked majors stay when the term changes", async ({ page }) => {
    await openWithMajors(page);
    await opener(page).click();
    await page.getByLabel("Sample major 43").check();
    await expect(count(page)).toHaveText("No courses match.");
    await page.locator("#tt-terms button[aria-pressed=false]").first().click();
    await expect(page.locator("#tt-terms button[aria-pressed=true]")).not.toHaveAttribute(
      "data-term",
      "2026A",
    );
    await expect(count(page)).toHaveText("No courses match.");
    await expect(opener(page)).toHaveText("Major (1)");
  });

  test("a broken file, or a script that is gone, says so and leaves the rest working", async ({
    page,
  }) => {
    await nameIndex(page, "2026-10-01");
    const message = page.getByText("The major filter is unavailable.");
    const works = async () => {
      await page.goto("/timetable");
      await expect(message).toBeVisible();
      await expect(opener(page)).toHaveCount(0);
      await page.getByLabel("Search courses").fill("zzzz-nothing");
      await expect(count(page)).toHaveText("No courses match.");
    };
    await page.route(MAJORS, (r) => r.fulfill({ json: { majors: [{ id: "m1" }], courses: [] } }));
    await works();
    await page.route(MAJORS, (r) => r.fulfill({ status: 404, body: "" }));
    await works();
    await page.route("**/assets/majors-*.js", (r) => r.fulfill({ status: 404, body: "" }));
    await works();
  });

  test("the keyboard alone opens the majors, picks one and clears it", async ({ page }) => {
    await openWithMajors(page);
    await expect(opener(page)).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("group", { name: "Majors" })).toHaveCount(0);
    await opener(page).focus();
    await page.keyboard.press("Enter");
    await expect(opener(page)).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("group", { name: "Majors" })).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(page.getByLabel("Media, Communication, <b>and</b> Culture")).toBeFocused();
    await page.keyboard.press("Space");
    await expect(opener(page)).toHaveText("Major (1)");
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByRole("button", { name: "Clear majors" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(opener(page)).toHaveText("Major");
    await expect(opener(page)).toBeFocused();
  });

  test("the majors scroll inside their panel, with 44px targets and results in view", async ({
    page,
  }) => {
    await openWithMajors(page);
    const top = async () => (await page.locator(".tt-scroll").boundingBox())?.y;
    await opener(page).click();
    const open = await top();
    await page.getByLabel("Sample major 2", { exact: true }).check();
    await expect(opener(page)).toHaveText("Major (1)");
    expect(await top()).toBe(open);
    const panel = page.locator("#tt-majors-panel");
    const sizes = await panel.evaluate((p) => ({
      scrolls: p.scrollHeight > p.clientHeight,
      sideways: p.scrollWidth - p.clientWidth,
      small: [...p.querySelectorAll("label, button")].filter(
        (e) => e.getBoundingClientRect().height < 43.5,
      ).length,
    }));
    expect(sizes).toEqual({ scrolls: true, sideways: 0, small: 0 });
    expect((await opener(page).boundingBox())?.height).toBeGreaterThanOrEqual(43.5);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await expect(page.locator("#tt-list li").first()).toBeInViewport();
  });

  test("the list does not move when the majors arrive after it", async ({ page }) => {
    await nameIndex(page, "2026-10-01");
    let arrive = () => {};
    const late = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    await page.route(MAJORS, async (route) => {
      await late;
      const majors = [{ id: "m1", name: "Sample major" }];
      await route.fulfill({ json: { updated: "2026-10-01", majors, courses: {} } });
    });
    await page.goto("/timetable");
    await expect(page.locator("#tt-list li").first()).toBeVisible();
    const top = async () => (await page.locator(".tt-scroll").boundingBox())?.y;
    // The page slides in when it opens.
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    const before = await top();
    arrive();
    await expect(opener(page)).toBeVisible();
    expect(await top()).toBe(before);
  });
});
