import type { Course } from "../src/timetable/catalog";
import { formatCredits } from "../src/timetable/plan";
import { currentTerm, jstDate, termLabel, termOrder } from "../src/timetable/terms";
import { expect, type Page, test } from "./test";

const run = Math.random().toString(36).slice(2, 8);

async function devLogin(page: Page, email: string) {
  await page.goto("/dev/login");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/");
}

/** No sideways scroll, and every control (a check box with its label) is at least 44px tall. */
async function expectGoodLayout(page: Page) {
  // A heading can be found before the stylesheet has arrived, and unstyled controls are small.
  await page.waitForLoadState();
  const found = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    small: [...document.querySelectorAll("main :is(a, button, input, select, summary)")]
      .map((el) => (el.matches("[type=checkbox]") ? (el.closest("label") ?? el) : el))
      .filter((el) => {
        const { width, height } = el.getBoundingClientRect();
        return width > 0 && (height < 43.5 || width < 43.5);
      })
      .map((el) => `${el.tagName} ${el.textContent?.trim().slice(0, 20)}`),
  }));
  expect(found).toEqual({ overflow: 0, small: [] });
}

test("a student records a past term by hand, edits a result and deletes it", async ({
  page,
}, info) => {
  const messages: string[] = [];
  page.on("console", (m) => messages.push(m.text()));
  page.on("pageerror", (e) => messages.push(e.message));

  await devLogin(page, `rec-${run}-${info.project.name}@icu.ac.jp`);
  await page.getByRole("link", { name: "Records: the courses you have taken" }).click();
  await expect(page.getByRole("heading", { name: "No records yet" })).toBeVisible();
  await expectGoodLayout(page);

  await page.getByLabel("Academic year").fill("2020");
  await page.getByLabel("Season").selectOption("Autumn");
  await page.getByRole("button", { name: "Open" }).click();
  await expect(page.getByRole("heading", { name: "2020 Autumn" })).toBeVisible();
  await expectGoodLayout(page);

  const first = page.getByRole("group", { name: "Course 1" });
  await first.getByLabel("Code").fill("ela 030");
  await first.getByLabel("Title").fill("A sample course with a rather long title for a phone");
  await first.getByLabel("Credits").fill("1/3");
  const second = page.getByRole("group", { name: "Course 2" });
  await second.getByLabel("Code").fill("GEX002");
  await second.getByLabel("Title").fill("Second course");
  await second.getByLabel("Credits").fill("3");
  await page.getByRole("button", { name: "Save" }).click();

  await expect(page.getByRole("status")).toHaveText("2020 Autumn saved.");
  await expect(page.getByText("3 1/3 credits passed").first()).toBeVisible();
  await expect(page.getByRole("row", { name: /ELA030/ })).toContainText("Passed");
  await expectGoodLayout(page);

  await page.getByRole("link", { name: "Edit 2020 Autumn" }).click();
  await page
    .getByRole("group", { name: "Course 2" })
    .getByLabel("Result")
    .selectOption("Not passed");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("row", { name: /GEX002/ })).toContainText("Not passed");
  await expect(page.getByText("1/3 credits passed").first()).toBeVisible();

  await page.getByRole("link", { name: "Edit 2020 Autumn" }).click();
  const remove = page.getByRole("button", { name: "Delete 2020 Autumn" });
  await expect(remove).toBeHidden();
  await page.getByText("Delete this term").click();
  await remove.click();
  await expect(page.getByRole("status")).toHaveText("2020 Autumn deleted.");
  await expect(page.getByRole("heading", { name: "No records yet" })).toBeVisible();
  expect(messages).toEqual([]);
});

test("a refused save leads to the field and keeps what was typed", async ({ page }, info) => {
  await devLogin(page, `bad-${run}-${info.project.name}@icu.ac.jp`);
  await page.goto("/records/other");
  const first = page.getByRole("group", { name: "Course 1" });
  await first.getByLabel("Code").fill("TRANSFER-1");
  await first.getByLabel("Title").fill("Exchange credits");
  await first.getByLabel("Credits").fill("many");
  await first.getByLabel("Credits").press("Enter");

  // A screen reader starts at what went wrong.
  await expect(page.getByRole("alert")).toBeFocused();
  await page
    .getByRole("alert")
    .getByRole("link", { name: /Course 1, credits/ })
    .click();
  await expect(first.getByLabel("Credits")).toBeFocused();
  await expect(first.getByLabel("Credits")).toHaveValue("many");
  await expect(first.getByLabel("Credits")).toHaveAccessibleDescription(/Use a number/);
  await expectGoodLayout(page);
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("12");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status")).toHaveText("Transfer and other credits saved.");
});

test("a form sent after the session ended keeps what was typed and saves after signing in", async ({
  page,
  context,
}, info) => {
  const mail = `ended-${run}-${info.project.name}@icu.ac.jp`;
  await devLogin(page, mail);
  await page.goto("/records/2020A");
  const first = page.getByRole("group", { name: "Course 1" });
  await first.getByLabel("Code").fill("GEX001");
  await first.getByLabel("Title").fill("Typed by hand");
  await first.getByLabel("Credits").fill("3");
  await context.clearCookies({ name: "__Host-session" }); // as when it was ended elsewhere
  await page.getByRole("button", { name: "Save" }).click();

  await expect(page.getByRole("alert")).toContainText("You were signed out");
  await expect(page.getByRole("alert")).toBeFocused();
  await expect(page.getByRole("alert").getByRole("link")).toHaveAttribute("target", "_blank");
  await expect(first.getByLabel("Title")).toHaveValue("Typed by hand");
  await expectGoodLayout(page);

  await devLogin(await context.newPage(), mail);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toHaveText("2020 Autumn saved.");
});

test("going Back never mixes old fields into a term that changed", async ({ page }, info) => {
  await devLogin(page, `back-${run}-${info.project.name}@icu.ac.jp`);
  await page.goto("/records/2020S");
  for (const [i, code] of ["GEX001", "GEX002"].entries()) {
    const course = page.getByRole("group", { name: `Course ${i + 1}` });
    await course.getByLabel("Code").fill(code);
    await course.getByLabel("Title").fill(`Course ${code}`);
    await course.getByLabel("Credits").fill("3");
  }
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("link", { name: "Edit 2020 Spring" }).click();
  const first = page.getByRole("group", { name: "Course 1" });
  await first.getByLabel("Remove").check();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toBeVisible();

  await page.goBack();
  await expect(first.getByLabel("Code")).toHaveValue("GEX002");
  await expect(first.getByLabel("Remove")).not.toBeChecked();
});

test("the longest code stays inside its panel at every width", async ({ page }, info) => {
  await devLogin(page, `wide-${run}-${info.project.name}@icu.ac.jp`);
  await page.goto("/records/2020S");
  const first = page.getByRole("group", { name: "Course 1" });
  await first.getByLabel("Code").fill("W".repeat(16));
  await first.getByLabel("Title").fill("A sample course");
  await first.getByLabel("Credits").fill("1/3");
  await first.getByLabel("Counts in total").uncheck();
  await first.getByLabel("Result").selectOption("Not passed");
  await page.getByRole("button", { name: "Save" }).click();
  const table = page.getByRole("table");
  await expect(table).toBeVisible();
  for (const width of [375, 768, 1024]) {
    await page.setViewportSize({ width, height: 800 });
    const past = await table.evaluate((t) => {
      const panel = t.closest(".panel") ?? t;
      return t.getBoundingClientRect().right - panel.getBoundingClientRect().right;
    });
    expect(past, `${width}px`).toBeLessThanOrEqual(0);
  }
});

test("a student records a term from its plan", async ({ page }, info) => {
  const messages: string[] = [];
  page.on("console", (m) => messages.push(m.text()));
  page.on("pageerror", (e) => messages.push(e.message));

  await devLogin(page, `plan-${run}-${info.project.name}@icu.ac.jp`);
  // Real catalog files: any term that has started, and any course that can be planned and counts.
  const { terms } = await (await page.request.get("/catalog/index.json")).json();
  const now = termOrder(currentTerm(jstDate(Date.now())));
  const term = terms.map((t: { term: string }) => t.term).find((t: string) => termOrder(t) <= now);
  const { courses } = await (await page.request.get(`/catalog/${term}.json`)).json();
  const course: Course = courses.find(
    (c: Course) => c.slots.length && c.creditsCounted && c.credits,
  );
  // The longest name a plan can have, without a space to break at.
  const name = "W".repeat(24);
  const put = await page.request.put(`/api/plans/${term}/1`, {
    headers: { origin: new URL(page.url()).origin },
    data: { name, courseIds: [course.id] },
  });
  expect(put.status()).toBe(200);

  await page.goto("/records");
  await expect(page.getByRole("heading", { name: "To record" })).toBeVisible();
  await expectGoodLayout(page);
  await page.getByRole("link", { name: `From ${name} ${termLabel(term)}` }).click();
  const first = page.getByRole("group", { name: "Course 1" });
  await expect(first.getByLabel("Code")).toHaveValue(course.code);
  await expect(first.getByLabel("Title")).toHaveValue(course.title);
  await expect(first.getByLabel("Result")).toHaveValue("passed");
  await expectGoodLayout(page);
  await page.getByRole("button", { name: "Save" }).click();

  await expect(page.getByRole("status")).toHaveText(`${termLabel(term)} saved.`);
  await expect(page.getByRole("heading", { name: "To record" })).toBeHidden();
  await expect(page.getByRole("heading", { name: "Recorded" })).toBeVisible();
  const credits = formatCredits(course.credits ?? 0);
  await expect(page.getByText(new RegExp(`^${credits} credits? passed$`)).first()).toBeVisible();
  await expect(page.getByRole("row", { name: new RegExp(course.code) })).toContainText("Passed");
  expect(messages).toEqual([]);
});
