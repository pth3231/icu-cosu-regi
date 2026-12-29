import type { Course } from "../src/timetable/catalog";
import { expect, type Page, setTestDay, test } from "./test";

const run = Math.random().toString(36).slice(2, 8);

async function devLogin(page: Page, email: string, role = "student") {
  await page.goto("/dev/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Role").selectOption(role);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/");
}

/** No sideways scroll, and every control is at least 44px tall and wide. */
async function expectGoodLayout(page: Page) {
  // A heading can be found before the stylesheet has arrived, and unstyled controls are small.
  await page.waitForLoadState();
  const found = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    small: [...document.querySelectorAll("main :is(a, button, select, summary)")]
      .filter((el) => {
        const { width, height } = el.getBoundingClientRect();
        return width > 0 && (height < 43.5 || width < 43.5);
      })
      .map((el) => `${el.tagName} ${el.textContent?.trim().slice(0, 20)}`),
  }));
  expect(found).toEqual({ overflow: 0, small: [] });
}

test("a student rates a course, changes the rating and deletes it", async ({ page }, info) => {
  const messages: string[] = [];
  page.on("console", (m) => messages.push(m.text()));
  page.on("pageerror", (e) => messages.push(e.message));

  await devLogin(page, `rate-${run}-${info.project.name}@icu.ac.jp`);
  const { terms } = await (await page.request.get("/catalog/index.json")).json();
  const term: string = terms[0].term;
  const { courses } = await (await page.request.get(`/catalog/${term}.json`)).json();
  const pairs = courses.flatMap((c: Course) =>
    c.instructors.map((name) => ({ code: c.code, name })),
  );
  // The longest name, to check that it fits a phone.
  const { code, name } = pairs
    .filter((p: { name: string }) => p.name !== "STAFF" && p.name !== "TBA")
    .sort((a: { name: string }, b: { name: string }) => b.name.length - a.name.length)[0];
  await page.goto(`/ratings/pairing?${new URLSearchParams({ code, name, term })}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(code);
  await expect(page.getByText("Not enough ratings yet (5 needed)")).toBeVisible();
  await expectGoodLayout(page);

  await page.getByLabel("Teaching").selectOption("9");
  await page.getByLabel("Attitude").selectOption("7");
  await page.getByLabel("Difficulty").selectOption("10");
  await page.getByRole("button", { name: "Save your rating" }).click();
  await expect(page.getByLabel("Difficulty")).toHaveValue("10");
  await page.getByLabel("Teaching").selectOption("2");
  await page.getByRole("button", { name: "Change your rating" }).click();
  await expect(page.getByLabel("Teaching")).toHaveValue("2");

  await page.getByText("Delete your rating", { exact: true }).click();
  await expectGoodLayout(page);
  await page.getByRole("button", { name: `Delete your rating of ${code}` }).click();
  await expect(page.getByRole("button", { name: "Save your rating" })).toBeVisible();
  await expect(page.getByLabel("Teaching")).toHaveValue("");
  expect(messages).toEqual([]);
});

test("the header and the tab bar never cover the focused field when a student rates a course by keyboard", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await devLogin(page, `keys-${run}-${info.project.name}@icu.ac.jp`);
  const { terms } = await (await page.request.get("/catalog/index.json")).json();
  const term: string = terms[0].term;
  const { courses } = await (await page.request.get(`/catalog/${term}.json`)).json();
  const course = courses.find((c: Course) => c.instructors[0] && c.instructors[0] !== "STAFF");
  const pairing = { code: course.code, name: course.instructors[0], term };
  await page.goto(`/ratings/pairing?${new URLSearchParams(pairing)}`);
  await page.evaluate(() => {
    document.addEventListener("focusin", () =>
      requestAnimationFrame(() => {
        const field = document.activeElement?.closest("main select, main button");
        if (!field) return;
        const { top, bottom } = field.getBoundingClientRect();
        const header = document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;
        const bar = document.querySelector(".tabbar")?.getBoundingClientRect().top ?? 0;
        const seen = top >= header && bottom <= bar ? "seen" : "covered";
        document.body.dataset.focus = `${document.body.dataset.focus ?? ""} ${seen}`;
      }),
    );
  });
  await page.getByLabel("Teaching").focus();
  for (const key of ["Tab", "Tab", "Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab"]) {
    await page.keyboard.press(key);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => done(null))));
  }
  await expect(page.locator("body")).toHaveAttribute("data-focus", " seen".repeat(7));
});

test("a student goes from a course to its professor and finds the rating in the own list", async ({
  page,
}, info) => {
  const messages: string[] = [];
  page.on("console", (m) => messages.push(m.text()));
  page.on("pageerror", (e) => messages.push(e.message));

  await devLogin(page, `pages-${run}-${info.project.name}@icu.ac.jp`);
  await page.goto("/ratings");
  await expect(page.getByText("You have not rated a course yet.")).toBeVisible();
  await expectGoodLayout(page);

  const { terms } = await (await page.request.get("/catalog/index.json")).json();
  const term: string = terms[0].term;
  const { courses } = await (await page.request.get(`/catalog/${term}.json`)).json();
  // The course with the most instructors, for the longest list.
  const names = (code: string) =>
    [
      ...new Set(
        courses.filter((c: Course) => c.code === code).flatMap((c: Course) => c.instructors),
      ),
    ] as string[];
  const code: string = [...courses].sort(
    (a: Course, b: Course) => names(b.code).length - names(a.code).length,
  )[0].code;
  const name = names(code).find((n) => n !== "STAFF" && n !== "TBA") ?? "";

  await page.goto(`/ratings/course/${code}?term=${term}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(code);
  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(names(code).length);
  await expectGoodLayout(page);
  await page.getByRole("link", { name, exact: true }).click();
  await page.getByRole("link", { name: "All ratings of this professor" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
  await expectGoodLayout(page);
  await page.getByRole("link", { name: code, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`term=${term}`));

  await page.getByLabel("Teaching").selectOption("9");
  await page.getByLabel("Attitude").selectOption("7");
  await page.getByLabel("Difficulty").selectOption("10");
  await page.getByRole("button", { name: "Save your rating" }).click();
  await expect(page.getByRole("button", { name: "Change your rating" })).toBeVisible();
  await page.goto("/ratings");
  await expect(page.getByText("Teaching 9, Attitude 7, Difficulty 10")).toBeVisible();
  await expectGoodLayout(page);
  await page.getByRole("link", { name: `${code}, ${name}` }).click();
  await expect(page.getByLabel("Difficulty")).toHaveValue("10");
  expect(messages).toEqual([]);
});

test("a student comments, a professor replies, and each deletes only their own post", async ({
  browser,
}, info) => {
  const messages: string[] = [];
  const open = async (email: string, role: string) => {
    const page = await (await browser.newContext()).newPage();
    page.on("console", (m) => messages.push(m.text()));
    page.on("pageerror", (e) => messages.push(e.message));
    await devLogin(page, `${email}-${run}-${info.project.name}@icu.ac.jp`, role);
    return page;
  };
  const student = await open("writer", "student");
  const professor = await open("teacher", "professor");
  const { terms } = await (await student.request.get("/catalog/index.json")).json();
  const term: string = terms[0].term;
  const { courses } = await (await student.request.get(`/catalog/${term}.json`)).json();
  const course = courses.find((c: Course) => c.instructors[0] && c.instructors[0] !== "STAFF");
  const url = `/ratings/pairing?${new URLSearchParams({ code: course.code, name: course.instructors[0], term })}`;

  // Markup, a line break and a word wider than a phone.
  const text = `<b>${info.project.name}</b> ${run}\nsecond line\n${"wide".repeat(60)}`;
  await student.goto(url);
  await student.getByLabel("Your comment").fill(text);
  await student.getByRole("button", { name: "Post your comment" }).click();
  await expect(student).toHaveURL(/#p\d+$/);
  const mine = student.locator(`[id="${new URL(student.url()).hash.slice(1)}"]`);
  await expect(mine).toBeInViewport();
  expect(await mine.getByText("second line").innerText()).toBe(text);
  await expectGoodLayout(student);

  await professor.goto(url);
  await expect(professor.getByLabel("Your comment")).toHaveCount(0);
  const seen = professor.getByRole("listitem").filter({ hasText: `${run}` });
  await expect(seen.getByText("Delete your comment", { exact: true })).toHaveCount(0);
  await seen.getByText("Reply to this comment").click();
  await expectGoodLayout(professor);
  await seen.getByLabel("Your reply").fill("Thank you, I will look at it.");
  await seen.getByRole("button", { name: "Post your reply" }).click();
  await expect(professor.getByText("Thank you, I will look at it.")).toBeVisible();

  await student.reload();
  await expect(mine.getByText("Professor", { exact: true })).toBeVisible();
  await mine.getByText("Delete your comment", { exact: true }).click();
  await expectGoodLayout(student);
  await mine.getByRole("button", { name: "Delete your comment now" }).click();
  await expect(mine.getByText("Removed by its author")).toBeVisible();
  await expect(mine.getByText("Thank you, I will look at it.")).toBeVisible();
  await expect(student.getByText("second line")).toHaveCount(0);

  await professor.reload();
  await professor.getByText("Delete your reply", { exact: true }).click();
  await professor.getByRole("button", { name: "Delete your reply now" }).click();
  await expect(professor.getByText("Thank you, I will look at it.")).toHaveCount(0);
  await expect(professor.getByText("Removed by its author")).toHaveCount(0);
  expect(messages).toEqual([]);
});

test("the admin links a professor to a name, who shows it on one reply until it is removed", async ({
  browser,
}, info) => {
  const messages: string[] = [];
  const open = async (email: string, role: string) => {
    const page = await (await browser.newContext()).newPage();
    page.on("console", (m) => messages.push(m.text()));
    page.on("pageerror", (e) => messages.push(e.message));
    await devLogin(page, `${email}-${run}-${info.project.name}@icu.ac.jp`, role);
    return page;
  };
  const student = await open("asks", "student");
  const professor = await open("named", "professor");
  const admin = await open("root", "admin");
  const { terms } = await (await student.request.get("/catalog/index.json")).json();
  const term: string = terms[0].term;
  const { courses } = await (await student.request.get(`/catalog/${term}.json`)).json();
  const course = courses.find((c: Course) => c.instructors[0] && c.instructors[0] !== "STAFF");
  const url = `/ratings/pairing?${new URLSearchParams({ code: course.code, name: course.instructors[0], term })}`;
  // A name can be linked once, and the viewports and earlier runs share the database. Long names, for the layout.
  const names: string[] = [
    ...new Set<string>(courses.flatMap((c: Course) => c.instructors)),
  ].filter((n) => !["STAFF", "TBA", course.instructors[0]].includes(n));
  const longest = names.sort((a, b) => b.length - a.length);
  const pick = (Number.parseInt(run, 36) % 50) * 2 + (info.project.name === "phone" ? 0 : 1);
  const name = longest[pick] ?? "";

  const question = `Question ${run} ${info.project.name}`;
  await student.goto(url);
  await student.getByLabel("Your comment").fill(question);
  await student.getByRole("button", { name: "Post your comment" }).click();
  await expect(student).toHaveURL(/#p\d+$/);
  const thread = `[id="${new URL(student.url()).hash.slice(1)}"]`;

  await admin.goto("/admin/requests");
  await admin.getByRole("link", { name: "Professor names" }).click();
  const card = admin
    .getByRole("listitem")
    .filter({ hasText: `named-${run}-${info.project.name}@icu.ac.jp` });
  await expectGoodLayout(admin);
  await card.getByLabel("Name in the course list").fill(name);
  await card.getByLabel("Term that lists the name").fill(term);
  await card.getByRole("button", { name: "Link the name" }).click();
  await expect(card.getByText(`Name: ${name}`)).toBeVisible();

  const reply = async (text: string, showName: boolean) => {
    await professor.goto(url);
    await professor.locator(thread).getByText("Reply to this comment").click();
    const choice = professor.locator(thread).getByRole("checkbox", { name: `reply: ${name}` });
    await expect(choice).not.toBeChecked();
    if (showName) await choice.check();
    await expectGoodLayout(professor);
    await professor.locator(thread).getByLabel("Your reply").fill(text);
    await professor.locator(thread).getByRole("button", { name: "Post your reply" }).click();
    await expect(professor.locator(thread).getByText(text)).toBeVisible();
  };
  await reply("With my name", true);
  await reply("Without my name", false);
  const replies = student.locator(thread).getByRole("listitem");
  await student.reload();
  await expect(replies.filter({ hasText: "With my name" })).toContainText(name);
  await expect(replies.filter({ hasText: "Without my name" })).not.toContainText(name);
  await expectGoodLayout(student);

  await card.getByText("Remove the name", { exact: true }).click();
  await expectGoodLayout(admin);
  await card.getByRole("button", { name: "Remove the name now" }).click();
  await expect(card.getByRole("button", { name: "Link the name" })).toBeVisible();
  await student.reload();
  await expect(replies).toHaveCount(2);
  await expect(student.locator(thread)).not.toContainText(name);
  expect(messages).toEqual([]);
});

test("a student reports a comment, and the admin hides it, shows it again and dismisses a report", async ({
  browser,
}, info) => {
  const messages: string[] = [];
  const open = async (email: string, role: string) => {
    const page = await (await browser.newContext()).newPage();
    page.on("console", (m) => messages.push(m.text()));
    page.on("pageerror", (e) => messages.push(e.message));
    await devLogin(page, `${email}-${run}-${info.project.name}@icu.ac.jp`, role);
    return page;
  };
  const writer = await open("rude", "student");
  const student = await open("reports", "student");
  const professor = await open("agrees", "professor");
  const admin = await open("judge", "admin");
  const { terms } = await (await writer.request.get("/catalog/index.json")).json();
  const term: string = terms[0].term;
  const { courses } = await (await writer.request.get(`/catalog/${term}.json`)).json();
  const course = courses.find((c: Course) => c.instructors[0] && c.instructors[0] !== "STAFF");
  const url = `/ratings/pairing?${new URLSearchParams({ code: course.code, name: course.instructors[0], term })}`;

  const text = `Rude ${run} ${info.project.name}\n${"wide".repeat(60)}`;
  await writer.goto(url);
  await writer.getByLabel("Your comment").fill(text);
  await writer.getByRole("button", { name: "Post your comment" }).click();
  await expect(writer).toHaveURL(/#p\d+$/);
  const thread = `[id="${new URL(writer.url()).hash.slice(1)}"]`;
  await expect(writer.locator(thread).getByText("Report this comment")).toHaveCount(0);

  const report = async (page: Page) => {
    await page.goto(url);
    const post = page.locator(thread);
    await post.getByText("Report this comment", { exact: true }).click();
    await post.getByLabel("Reason").selectOption("Insult or abuse");
    await expectGoodLayout(page);
    await post.getByRole("button", { name: "Report this comment now" }).click();
    await expect(post.getByText("You reported this comment")).toBeInViewport();
  };
  await report(student);

  await admin.goto("/admin/requests");
  await admin.getByRole("link", { name: "Reported comments" }).click();
  const card = admin.getByRole("listitem").filter({ hasText: `Rude ${run} ${info.project.name}` });
  await expect(card).toContainText(`rude-${run}-${info.project.name}@icu.ac.jp`);
  await expect(card).toContainText("1 report: Insult or abuse");
  await expectGoodLayout(admin);
  await card.getByRole("button", { name: "Hide" }).click();
  await expect(card.getByRole("button", { name: "Show again" })).toBeVisible();
  await expectGoodLayout(admin);
  await student.reload();
  await expect(student.locator(thread)).toContainText("Hidden by the admin");
  await expect(student.getByText(`Rude ${run}`)).toHaveCount(0);

  await card.getByRole("button", { name: "Show again" }).click();
  await expect(card).toHaveCount(0);
  await report(professor);
  await admin.reload();
  await card.getByRole("button", { name: "Dismiss" }).click();
  await expect(card).toHaveCount(0);
  await student.reload();
  await expect(student.locator(thread)).toContainText(`Rude ${run} ${info.project.name}`);
  expect(messages).toEqual([]);
});

test("a student opens ratings from the home page and from the details of a course", async ({
  page,
  context,
}, info) => {
  const messages: string[] = [];
  const requests: string[] = [];
  page.on("console", (m) => messages.push(m.text()));
  page.on("pageerror", (e) => messages.push(e.message));
  page.on("request", (r) => requests.push(new URL(r.url()).pathname));
  const press = info.project.name === "phone" ? "tap" : "click";

  await setTestDay(context);
  await devLogin(page, `entry-${run}-${info.project.name}@icu.ac.jp`);
  await expectGoodLayout(page);
  expect(requests.filter((path) => path.startsWith("/ratings"))).toEqual([]);
  await page.getByRole("link", { name: /^Ratings/ })[press]();
  await expect(page).toHaveURL("/ratings");

  await page.goto("/timetable");
  // Not the term the page opens on: the link is for whichever term is open.
  const term = page.getByRole("button", { name: "2026 Winter" });
  await term[press]();
  await expect(term).toHaveAttribute("aria-pressed", "true");
  const details = page
    .locator("#tt-list li")
    .first()
    .getByRole("button", { name: /^Details/ });
  await expect(details).toBeVisible();
  const code = (await details.getAttribute("aria-label"))?.split(" ")[1] ?? "";
  await page.waitForLoadState("networkidle");
  const before = requests.length;

  await details.focus();
  await page.keyboard.press("Enter");
  const link = page.getByRole("link", { name: "Ratings of this course" });
  await expect(link).toHaveAttribute("href", `/ratings/course/${code}?term=2026W`);
  // Polled: the dialog scales up as it opens.
  await expect.poll(async () => (await link.boundingBox())?.height).toBeGreaterThanOrEqual(43.5);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(link).toBeFocused();
  expect(requests.slice(before)).toEqual([]);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(code);
  await expect(page).toHaveURL(`/ratings/course/${code}?term=2026W`);

  // The dialog of another course gets that course's link, whatever its code holds.
  await page.route("**/catalog/2026W.json", async (route) => {
    const response = await route.fetch();
    const list = await response.json();
    list.courses[2].code = "A/B?#%";
    await route.fulfill({ response, json: list });
  });
  await page.goto("/timetable");
  await page.getByRole("button", { name: "Details A/B?#%" })[press]();
  await expect(link).toHaveAttribute("href", "/ratings/course/A%2FB%3F%23%25?term=2026W");
  await page.keyboard.press("Escape");
  await expect(link).toBeHidden();
  const next = page
    .locator("#tt-list li")
    .nth(1)
    .getByRole("button", { name: /^Details/ });
  await next[press]();
  const other = (await next.getAttribute("aria-label"))?.split(" ")[1] ?? "";
  await link[press]();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(other);
  expect(messages).toEqual([]);
});

test("a student reports a change in a course and the admin accepts it", async ({
  page,
  browser,
  context,
}, info) => {
  const messages: string[] = [];
  const listen = (p: Page) => {
    p.on("console", (m) => messages.push(m.text()));
    p.on("pageerror", (e) => messages.push(e.message));
  };
  listen(page);
  const press = info.project.name === "phone" ? "tap" : "click";
  const detail = `Moved to another room ${run} ${info.project.name}`;

  await setTestDay(context);
  await devLogin(page, `report-${run}-${info.project.name}@icu.ac.jp`);
  await page.goto("/timetable");
  const details = page
    .locator("#tt-list li")
    .first()
    .getByRole("button", { name: /^Details/ });
  const code = (await details.getAttribute("aria-label"))?.split(" ")[1] ?? "";
  await details[press]();
  const link = page.getByRole("link", { name: "Report a change" });
  // Polled: the dialog scales up as it opens.
  await expect.poll(async () => (await link.boundingBox())?.height).toBeGreaterThanOrEqual(43.5);
  await link[press]();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Report a change");
  await expectGoodLayout(page);
  await page.getByLabel("What is wrong or has changed").selectOption("room");
  await page.getByLabel("Details").fill(detail);
  await page.getByRole("button", { name: "Send report" })[press]();
  await expect(page.getByText("waiting for the admin")).toBeVisible();
  await expectGoodLayout(page);

  const adminContext = await browser.newContext(info.project.use);
  const admin = await adminContext.newPage();
  listen(admin);
  await devLogin(admin, `boss-${run}-${info.project.name}@icu.ac.jp`, "admin");
  await admin.goto("/admin/requests");
  await admin.getByRole("link", { name: "Course reports" })[press]();
  const card = admin.getByRole("listitem").filter({ hasText: detail });
  await expect(card).toContainText(code);
  await expectGoodLayout(admin);
  await card.getByRole("button", { name: /^Accept/ })[press]();
  await expect(admin.getByRole("status")).toContainText("catalog update job");
  await expect(card).toHaveCount(0);
  await adminContext.close();
  expect(messages).toEqual([]);
});
