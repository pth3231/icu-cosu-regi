import type { Completed } from "../src/grad/check";
import type { Rules } from "../src/grad/rules";
import { type Browser, expect, type Page, test } from "./test";

const run = Math.random().toString(36).slice(2, 8);

async function devLogin(page: Page, email: string, role: "student" | "professor" | "admin") {
  await page.goto("/dev/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Role").selectOption(role);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/");
}

const signOut = async (page: Page, isPhone: boolean) => {
  if (isPhone) await page.getByRole("link", { name: "Account" }).click();
  await page
    .getByRole(isPhone ? "main" : "banner")
    .getByRole("button", { name: "Sign out" })
    .click();
};

test.describe("layout", () => {
  test("signed-out home invites sign-in and never scrolls sideways", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Plan your ICU term");
    await expect(page.getByRole("link", { name: "Sign in with Google" }).first()).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("shows the bottom tabs on a phone and the top nav on a laptop", async ({ page }, info) => {
    await page.goto("/");
    const phone = info.project.name === "phone";
    await expect(page.locator('nav[aria-label="Main"]:visible')).toHaveCount(1);
    const box = await page.locator('nav[aria-label="Main"]:visible').boundingBox();
    if (phone) expect(box?.y ?? 0).toBeGreaterThan(600);
    else expect(box?.y ?? 999).toBeLessThan(100);
  });

  test("every visible tap target is at least 44px tall", async ({ page }) => {
    await devLogin(page, `tap-${run}@icu.ac.jp`, "student");
    for (const path of ["/", "/professor", "/account", "/privacy"]) {
      await page.goto(path);
      const small = await page.evaluate(() =>
        [...document.querySelectorAll("a, button, input, select, textarea")]
          .filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          })
          .filter((el) => el.getBoundingClientRect().height < 43.5)
          .map((el) => `${el.tagName} ${el.textContent?.trim().slice(0, 20)}`),
      );
      expect(small, path).toEqual([]);
    }
  });
});

test.describe("Records in the main navigation", () => {
  const mainNav = 'nav[aria-label="Main"]:visible';

  test("a guest sees no Records link", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(mainNav)).toBeVisible();
    await expect(page.locator(mainNav).getByRole("link", { name: "Records" })).toHaveCount(0);
  });

  for (const [role, tabs] of [
    ["student", 5],
    ["professor", 4],
    ["admin", 5],
  ] as const) {
    test(`opens Records as ${role}`, async ({ page }, info) => {
      await devLogin(page, `nav-${role}-${run}-${info.project.name}@icu.ac.jp`, role);
      // Until the stylesheet applies, both navigations are visible.
      await page.waitForLoadState();
      await page.locator(mainNav).getByRole("link", { name: "Records", exact: true }).click();
      await expect(page).toHaveURL("/records");
    });

    test(`the ${role} header stays on one line on a tablet`, async ({ page }, info) => {
      test.skip(info.project.name !== "laptop", "the header navigation shows from 768 px");
      await devLogin(page, `head-${role}-${run}@icu.ac.jp`, role);
      for (const width of [768, 820, 1024]) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto("/records");
        const wrapped = await page
          .locator("header :is(a, button)")
          .evaluateAll((all) =>
            all.filter((el) => el.getBoundingClientRect().height > 45).map((el) => el.textContent),
          );
        expect(wrapped, `${width} px`).toEqual([]);
      }
    });

    test(`the ${role} tab bar fits at 360 px and 375 px`, async ({ page }, info) => {
      test.skip(info.project.name !== "phone", "the tab bar shows on phones");
      await devLogin(page, `bar-${role}-${run}@icu.ac.jp`, role);
      for (const width of [360, 375]) {
        await page.setViewportSize({ width, height: 812 });
        await page.goto("/records");
        const found = await page.locator(mainNav).evaluate((bar, width) => {
          const links = [...bar.querySelectorAll("a")];
          const inside = (r: DOMRect, box: DOMRect) =>
            r.left >= box.left - 0.5 &&
            r.right <= box.right + 0.5 &&
            r.top >= box.top - 0.5 &&
            r.bottom <= box.bottom + 0.5;
          // The text itself is measured, so a label that wraps, or is clipped by its tab, is found.
          const cutOff = (tab: Element) => {
            const walker = document.createTreeWalker(tab, NodeFilter.SHOW_TEXT);
            const lines: DOMRect[] = [];
            while (walker.nextNode()) {
              if (walker.currentNode.parentElement?.closest("svg")) continue;
              const range = document.createRange();
              range.selectNodeContents(walker.currentNode);
              lines.push(...range.getClientRects());
            }
            const box = tab.getBoundingClientRect();
            return lines.length !== 1 || !lines.every((line) => inside(line, box));
          };
          return {
            tabs: links.length,
            sideways: Math.max(document.documentElement.scrollWidth, bar.scrollWidth) > width,
            small: links
              .filter((a) => {
                const r = a.getBoundingClientRect();
                return r.width < 44 || r.height < 44;
              })
              .map((a) => a.textContent),
            outside: links
              .filter((a) => !inside(a.getBoundingClientRect(), bar.getBoundingClientRect()))
              .map((a) => a.textContent),
            cutOff: links.filter(cutOff).map((a) => a.textContent),
          };
        }, width);
        expect(found, `${width} px`).toEqual({
          tabs,
          sideways: false,
          small: [],
          outside: [],
          cutOff: [],
        });
      }
    });
  }
});

test.describe("flows", () => {
  test("a student signs in and out", async ({ page }, info) => {
    await devLogin(page, `s1-${run}-${info.project.name}@icu.ac.jp`, "student");
    await expect(page.getByRole("heading", { name: "Your timetable" })).toBeVisible();
    await signOut(page, info.project.name === "phone");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Plan your ICU term");
  });

  test("a student asks to be a professor and the admin approves", async ({
    page,
    browser,
  }, info) => {
    const tag = `${run}-${info.project.name}`;
    const student = `p-${tag}@icu.ac.jp`;
    await devLogin(page, student, "student");
    await page.goto("/professor");
    await page.getByLabel(/Note for the admin/).fill("Faculty page: example");
    await page.getByRole("button", { name: "Request the professor role" }).click();
    await expect(page.getByText("Your request is pending")).toBeVisible();

    const admin = await newPage(browser);
    await devLogin(admin, `a-${tag}@icu.ac.jp`, "admin");
    await admin.goto("/admin/requests");
    const card = admin.locator("li", { hasText: student });
    await expect(card).toContainText("Faculty page: example");
    await card.getByRole("button", { name: "Approve" }).click();
    await expect(admin.locator("li", { hasText: student })).toHaveCount(0);

    await page.goto("/professor");
    await expect(page.getByText("You are signed in as professor")).toBeVisible();
  });

  test("a student cannot open the admin page", async ({ page }, info) => {
    await devLogin(page, `n-${run}-${info.project.name}@icu.ac.jp`, "student");
    const res = await page.goto("/admin/requests");
    expect(res?.status()).toBe(403);
  });
});

test.describe("admin period times", () => {
  // The database is shared with tests running at the same time, so only unchanged times are saved.
  test("the admin fixes a wrong time, saves and resets", async ({ page }, info) => {
    const problems: string[] = [];
    page.on("pageerror", (e) => problems.push(e.message));
    await devLogin(page, `t-${run}-${info.project.name}@icu.ac.jp`, "admin");
    await page.goto("/admin/requests");
    await page.getByRole("link", { name: "Period times" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Period times" })).toBeVisible();

    const end = page.getByRole("group", { name: "Super 4" }).getByLabel("End");
    await expect(end).toHaveValue("15:15");
    await end.fill("13:30");
    await page.getByRole("button", { name: "Save times" }).click();
    const summary = page.getByRole("alert");
    await expect(summary).toContainText("Nothing was saved");
    await expect(summary).toBeFocused();
    await expect(end).toHaveValue("13:30");
    await expect(end).toHaveAccessibleDescription(/at least 30 minutes after the start/);
    await summary.getByRole("link", { name: /^Super 4/ }).click();
    await expect(page.getByRole("group", { name: "Super 4" })).toBeInViewport();

    const layout = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      small: [...document.querySelectorAll("main a, main button, main input")]
        .map((e) => (e.matches("[type=checkbox]") ? (e.closest("label") as Element) : e))
        .filter((e) => e.getBoundingClientRect().height < 43.5)
        .map((e) => e.textContent),
    }));
    expect(layout).toEqual({ overflow: 0, small: [] });

    await end.fill("15:15");
    await page.getByRole("button", { name: "Save times" }).click();
    await expect(page.getByRole("status")).toHaveText("Times saved.");

    await page.getByLabel("I want the official times back").check();
    await page.getByRole("button", { name: "Reset times" }).click();
    await expect(page.getByRole("status")).toHaveText("The official times are back.");
    expect(problems).toEqual([]);
  });
});

test("static files carry the same security headers as pages, and how long to keep them", async ({
  request,
}) => {
  const page = (await request.get("/")).headers();
  const names = Object.keys(page).filter((n) => /^(content-security|cross|perm|ref|x-)/.test(n));
  expect(names.length).toBeGreaterThan(8);
  const html = await (await request.get("/timetable")).text();
  const built = html.match(/\/assets\/[^"]+/g) ?? [];
  expect(built).toHaveLength(3); // styles, script, and the script of the major filter
  const files: Record<string, string> = {
    "/timetable": "public, max-age=0, must-revalidate",
    "/catalog/index.json": "public, max-age=0, must-revalidate",
    "/catalog/2026A.json": "public, max-age=0, stale-while-revalidate=86400",
  };
  for (const path of built) files[path] = "public, max-age=31536000, immutable";
  for (const [path, kept] of Object.entries(files)) {
    const file = await request.get(path);
    expect(file.status(), path).toBe(200);
    expect(file.headers()["cache-control"], path).toBe(kept);
    for (const name of names) expect(file.headers()[name], `${path} ${name}`).toBe(page[name]);
  }
  // Of a file that is gone, only the answer that it is gone: nothing a browser would keep for a year.
  const gone = await request.get("/assets/timetable-00000000.js");
  expect(gone.status()).toBe(404);
  expect(gone.headers()["cache-control"]).toBeUndefined();
});

test.describe("leaving an account", () => {
  test("Switch account goes on to Google", async ({ page }, info) => {
    await devLogin(page, `sw-${run}-${info.project.name}@icu.ac.jp`, "student");
    await page.goto("/account");
    // Outside names do not resolve in these tests, so nothing reaches Google.
    const google = page.waitForRequest((r) => r.url().startsWith("https://accounts.google.com/"));
    await page.getByRole("main").getByRole("button", { name: "Switch account" }).click();
    await google;
  });

  test("Back after signing out shows nothing of the account", async ({ page }, info) => {
    const email = `back-${run}-${info.project.name}@icu.ac.jp`;
    await devLogin(page, email, "student");
    await page.goto("/timetable");
    await expect(page.locator("#timetable")).toHaveAttribute("data-signed-in", "true");
    await page.goto("/account");
    await expect(page.getByText(email)).toBeVisible();
    await page.getByRole("main").getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Plan your ICU term");

    // Later, so that the page answers before it goes: otherwise the call itself can fail.
    await page.evaluate(() => {
      setTimeout(() => history.go(-2));
    });
    await expect(page).toHaveURL("/timetable");
    await expect(page.locator("#timetable")).toHaveAttribute("data-signed-in", "false");
    // The account page now sends the visitor to sign-in, and Google does not resolve here.
    await page.goForward().catch(() => undefined);
    await expect(page).not.toHaveURL("/timetable");
    await expect(page.getByText(email)).toHaveCount(0);
  });
});

test.describe("admin graduation rules", () => {
  // The database is shared with tests running at the same time, so each project has its own year.
  test("the admin copies a year, fixes a mistake, saves and deletes", async ({ page }, info) => {
    const problems: string[] = [];
    page.on("console", (m) => problems.push(m.text()));
    page.on("pageerror", (e) => problems.push(e.message));
    const year = info.project.name === "phone" ? "2098" : "2097";
    await devLogin(page, `r-${run}-${info.project.name}@icu.ac.jp`, "admin");
    // A run that stopped halfway can have left the year behind.
    await page.request.post(`/admin/rules/${year}`, {
      headers: { origin: new URL(page.url()).origin },
      form: { intent: "delete", confirm: "yes" },
    });
    const expectGoodLayout = async () => {
      await page.waitForLoadState(); // the text can be there before the styles are
      const found = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        small: [...document.querySelectorAll("main :is(a, button, input, select, textarea)")]
          .map((e) => (e.matches("[type=checkbox]") ? (e.closest("label") as Element) : e))
          .filter((e) => e.getBoundingClientRect().height < 43.5)
          .map((e) => e.textContent),
      }));
      expect(found).toEqual({ overflow: 0, small: [] });
    };

    await page.getByRole("link", { name: "Edit graduation rules" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Graduation rules" })).toBeVisible();
    await expectGoodLayout();
    await page.getByLabel("Entry year").fill(year);
    await page.getByLabel("Copy from").selectOption("2025");
    await page.getByRole("button", { name: "Open" }).click();
    await expect(page.getByRole("status")).toContainText("Copied from 2025. Not saved yet");

    const text = page.getByLabel("Rules (JSON text, at most 64 KB)");
    const copied = await text.inputValue();
    const wrong = copied.replace('"total":130', '"total":"many"');
    await text.fill(wrong);
    await page.getByRole("button", { name: "Save" }).click();
    const alert = page.getByRole("alert");
    await expect(alert).toContainText("Nothing was saved");
    await expect(text).toHaveValue(wrong);
    await expect(text).toHaveAccessibleDescription(/total must be a number from 1 to 300/);
    await expectGoodLayout();
    await alert.getByRole("link", { name: /^total/ }).click();
    // Below the sticky header, with room for the label.
    await expect
      .poll(() =>
        text.evaluate(
          (e) =>
            (e.closest("label") as Element).getBoundingClientRect().top -
            (document.querySelector("header") as Element).getBoundingClientRect().bottom,
        ),
      )
      .toBeGreaterThanOrEqual(0);
    await expect(text).toBeInViewport();

    await text.fill(copied.replace('"total":130', '"total":131'));
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status")).toHaveText("Rules saved.");
    await expect(page.getByRole("row", { name: /^Total/ })).toContainText("131 credits");
    await expectGoodLayout();

    // The browser stops a delete without the tick.
    await page.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Rules for ${year}`);
    await page.getByLabel(`Yes, delete the rules for ${year}`).check();
    await page.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByRole("status")).toHaveText(`Rules for ${year} deleted.`);
    await expect(page.getByRole("link", { name: `Edit ${year}` })).toHaveCount(0);
    // The browser itself reports the refused save. Nothing else may be there.
    expect(problems).toEqual([expect.stringMatching(/status of 422/)]);
  });
});

test.describe("graduation check", () => {
  type Data = {
    rules: { entryYear: number; body: string; sourceUrl: string }[];
    passed: Completed[];
  };
  const DATA = /(<script type="application\/json" id="grad-data">)(.*?)(<\/script>)/s;
  const line = (page: Page, name: string) =>
    page.getByRole("listitem").filter({ has: page.locator("summary", { hasText: name }) });

  /** Signs in, saves the courses in the 2025 Spring record, and returns the user's id. */
  async function student(page: Page, name: string, courses: [string, string, string, string?][]) {
    await devLogin(page, `${name}@icu.ac.jp`, "student");
    await page.goto("/graduation");
    const user = (await page.locator("#graduation").getAttribute("data-user")) ?? "";
    if (courses.length > 0) {
      const rows = courses.map(([code, title, credits, counted = "on"], i) => [
        [`code.${i}`, code],
        [`title.${i}`, title],
        [`credits.${i}`, credits],
        [`result.${i}`, "passed"],
        ...(counted ? [[`counted.${i}`, counted]] : []),
      ]);
      const res = await page.request.post("/records/2025S", {
        headers: { origin: new URL(page.url()).origin },
        form: Object.fromEntries([
          ["user", user],
          ["base", ""],
          ["intent", "save"],
          ...rows.flat(),
        ]),
      });
      expect(res.status()).toBe(200);
    }
    return user;
  }

  /** Changes what the next pages carry. The database is shared with tests running at the same time. */
  const serve = (page: Page, edit: (data: Data) => void) =>
    page.route("**/graduation", async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace(DATA, (_, open, json, close) => {
        const data = JSON.parse(json) as Data;
        edit(data);
        return open + JSON.stringify(data).replaceAll("<", "\\u003c") + close;
      });
      await route.fulfill({ response: res, body });
    });
  const editRules = (data: Data, edit: (rules: Rules) => unknown) => {
    for (const row of data.rules) {
      const rules = JSON.parse(row.body) as Rules;
      edit(rules);
      row.body = JSON.stringify(rules);
    }
  };

  async function expectGoodLayout(page: Page) {
    const found = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      small: [...document.querySelectorAll("main :is(a, input, select, summary)")]
        .map((el) => (el.matches("[type=radio]") ? (el.closest("label") ?? el) : el))
        .filter((el) => {
          const { width, height } = el.getBoundingClientRect();
          return width > 0 && (height < 43.5 || width < 43.5);
        })
        .map((el) => el.textContent),
    }));
    expect(found).toEqual({ overflow: 0, small: [] });
  }

  test("choices give a result without a request and survive a reload", async ({ page }, info) => {
    const messages: string[] = [];
    page.on("console", (m) => messages.push(m.text()));
    page.on("pageerror", (e) => messages.push(e.message));
    await student(page, `g1-${run}-${info.project.name}`, [
      ["GEX001", "Introduction to Christianity", "3"],
      ["HPE101", "Sample sport", "2"],
      ["ELA030", "A long course over several terms", "9", ""],
    ]);
    await page.goto("/");
    await page.getByRole("link", { name: /^Graduation check/ }).click();
    const status = page.locator("#grad-status");
    await expect(page.getByText("Not an official check. Confirm with ICU")).toBeVisible();
    await expect(status).toHaveText("Choose your entry year.");
    await expect(page.getByLabel("Language program")).toBeHidden();
    await page.waitForLoadState("networkidle");

    const requests: string[] = [];
    page.on("request", (r) => requests.push(r.url()));
    await page.getByLabel("Entry year").selectOption("2025");
    await expect(status).toContainText("Not checked until you choose: language program, major.");
    await page.getByLabel("Language program").selectOption("English for Liberal Arts, Stream 3");
    // The keyboard alone changes the radios.
    await page.getByRole("radio", { name: "One major" }).focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("radio", { name: "Major and minor" })).toBeChecked();
    await page.getByRole("combobox", { name: "Major", exact: true }).selectOption("Biology");
    await page
      .getByRole("combobox", { name: "Minor", exact: true })
      .selectOption("Media, Communication, and Culture");

    const check = async () => {
      await expect(status).toContainText("5 of 130 credits");
      await expect(status).toContainText("Required courses: all passed.");
      await expect(line(page, "Total")).toContainText("125 more");
      await expect(line(page, "Health and Physical Education")).toContainText("2 of 2 creditsMet");
      await expect(line(page, "General Education")).toContainText("3 of 18 credits15 more");
      await expect(line(page, "Area, Biology")).toContainText("0 of 21 creditsNot checked");
      await expect(line(page, "Area, Media")).toContainText("0 of 15 creditsNot checked");
      await expect(page.locator("#grad-notes")).toContainText(
        "9 credits are marked not counted and are left out. For a course over several terms, tick Counts in total in its last term.",
      );
    };
    await check();
    await line(page, "General Education").locator("summary").press("Enter");
    await expect(
      line(page, "General Education").getByText("Introduction to Christianity"),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Source of the 2025 rules" })).toHaveAttribute(
      "href",
      /^https:\/\/www\.icu\.ac\.jp\//,
    );
    await expectGoodLayout(page);
    expect(requests).toEqual([]);

    await page.reload();
    await expect(page.getByLabel("Entry year")).toHaveValue("2025");
    await expect(page.getByRole("radio", { name: "Major and minor" })).toBeChecked();
    await expect(page.getByRole("combobox", { name: "Minor", exact: true })).toHaveValue(
      "media-communication-culture",
    );
    await check();
    await page.getByRole("radio", { name: "Double major" }).check();
    await expect(page.getByLabel("Second major")).toBeVisible();
    await expect(line(page, "Area, Media")).toContainText("0 of 30 credits");
    expect(messages).toEqual([]);
  });

  test("filled course lists: short lines, repeats and one major twice", async ({ page }, info) => {
    const title = "</script><b>Cells</b>";
    await student(page, `g2-${run}-${info.project.name}`, [
      ["BIO101", title, "2"],
      ["BIO201", "Area course", "1/3"],
    ]);
    await serve(page, (data) => {
      const again = (code: string, term = "2025A") =>
        data.passed.push({ code, title: "Again", term, credits: 3, counted: true });
      for (const code of ["STH391", "STH391"]) again(code);
      again("BIO201", "other");
      editRules(data, (rules) => {
        for (const m of rules.majors) {
          m.foundation = [m.id === "biology" ? "BIO101" : "CHM101"];
          m.area = [m.id === "biology" ? "BIO201" : "CHM201"];
        }
      });
    });
    await page.goto("/graduation");
    await page.getByLabel("Entry year").selectOption("2025");
    await page.getByRole("radio", { name: "Double major" }).check();
    await page.getByLabel("First major").selectOption("Biology");
    const second = page.getByLabel("Second major");
    await expect(second.locator("option", { hasText: /^Biology$/ })).toBeDisabled();
    await second.selectOption("Chemistry");

    await expect(line(page, "Area, Biology")).toContainText("3 1/3 of 21 credits17 2/3 more");
    await line(page, "Foundation, Biology").locator("summary").click();
    await expect(line(page, "Foundation, Biology")).toContainText(title);
    await line(page, "Area, Biology").locator("summary").click();
    await expect(line(page, "Area, Biology")).toContainText(
      "BIO201 Again, transfer and other credits, 3 credits",
    );
    const notes = page.locator("#grad-notes");
    await expect(notes).toContainText("Passed more than once and counted each time: BIO201.");
    await expect(notes).not.toContainText("STH391");
    await expect(page.locator("#grad-status")).toContainText(
      "Required and not in your passed courses: GEX001.",
    );
    await expect(notes).toContainText("because of how your courses were placed");
    await expectGoodLayout(page);

    // A major picked while the second list is hidden may be the one kept there.
    await page.getByRole("radio", { name: "One major" }).check();
    await expect(second).toBeHidden();
    await page.getByRole("combobox", { name: "Major", exact: true }).selectOption("Chemistry");
    await page.getByRole("radio", { name: "Double major" }).check();
    await expect(second).toHaveValue("");
  });

  test("the entry year follows the timetable, and every empty state speaks", async ({
    page,
  }, info) => {
    const user = await student(page, `g3-${run}-${info.project.name}`, []);
    const status = page.locator("#grad-status");
    const enrol = (enrolled: string) =>
      page.evaluate(
        ([key, enrolled]) =>
          localStorage.setItem(
            key as string,
            JSON.stringify({
              v: 1,
              active: null,
              plans: {},
              terms: { added: [], removed: [], enrolled },
            }),
          ),
        [`icu:timetable:v1:u${user}`, enrolled],
      );
    await enrol("2025A");
    await page.reload();
    await expect(page.getByLabel("Entry year")).toHaveValue("2025");
    await expect(status).toContainText("0 of 130 credits");
    await expect(page.locator("#grad-notes")).toContainText("No passed courses in your records");
    await page.getByLabel("Language program").selectOption("Another stream or level");
    await expect(status).toContainText(
      "Credits that depend on the language program are not checked for this choice.",
    );
    // Another choice must not freeze a year that was never picked here.
    await enrol("2024S");
    await page.reload();
    await expect(page.getByLabel("Entry year")).toHaveValue("2024");
    await expect(status).toContainText("No rules for your year yet.");
    await expect(status.getByRole("link")).toHaveAttribute("href", /\/requirements\/$/);
    await expect(line(page, "Total")).toBeHidden();
    await expectGoodLayout(page);

    await serve(page, (data) => {
      for (const row of data.rules) row.body = "{}";
    });
    await page.reload();
    await page.getByLabel("Entry year").selectOption("2025");
    await expect(status).toContainText("The rules for 2025 cannot be read");
    await expect(page.locator("#grad-result")).toBeHidden();
  });

  test("an empty list of required courses is not checked", async ({ page }, info) => {
    await student(page, `g4-${run}-${info.project.name}`, []);
    await serve(page, (data) => editRules(data, (rules) => rules.required.splice(0)));
    await page.goto("/graduation");
    await page.getByLabel("Entry year").selectOption("2025");
    await expect(page.locator("#grad-status")).toContainText("Required courses are not checked.");
  });

  test("the summary never reads as complete while something is open", async ({ page }, info) => {
    await student(page, `g7-${run}-${info.project.name}`, []);
    await serve(page, (data) => {
      const credits = 200;
      for (const code of ["HPE101", "STH391", "BIO101"])
        data.passed.push({ code, title: "Sample", term: "2025A", credits, counted: true });
      editRules(data, (rules) => {
        for (const m of rules.majors) m.foundation = ["BIO101"];
      });
    });
    await page.goto("/graduation");
    await page.getByLabel("Entry year").selectOption("2025");
    const status = page.getByRole("status");
    await expect(status).toContainText("3 met, 0 with credits to go, 0 not checked.");
    await expect(status).toContainText("Not checked until you choose: language program, major.");
    await expect(status).toContainText("Required and not in your passed courses: GEX001.");
  });

  test("another account in the same browser starts without these choices", async ({
    page,
  }, info) => {
    const first = await student(page, `g8-${run}-${info.project.name}`, []);
    await page.getByLabel("Entry year").selectOption("2025");
    const second = await student(page, `g9-${run}-${info.project.name}`, []);
    expect(second).not.toBe(first);
    await expect(page.locator("#grad-status")).toHaveText("Choose your entry year.");
  });

  test("works when the browser blocks storage", async ({ page }, info) => {
    const problems: string[] = [];
    page.on("pageerror", (e) => problems.push(e.message));
    await student(page, `g5-${run}-${info.project.name}`, []);
    await page.addInitScript(() => {
      Object.defineProperty(window, "localStorage", {
        get: () => {
          throw new DOMException("blocked", "SecurityError");
        },
      });
    });
    await page.goto("/graduation");
    await expect(page.getByText("This browser will not remember your choices.")).toBeVisible();
    await page.getByLabel("Entry year").selectOption("2025");
    await expect(page.locator("#grad-status")).toContainText("0 of 130 credits");
    expect(problems).toEqual([]);
  });

  test("says what is needed when scripts are off", async ({ browser }, info) => {
    const context = await browser.newContext({
      javaScriptEnabled: false,
      baseURL: info.project.use.baseURL,
    });
    const page = await context.newPage();
    await devLogin(page, `g6-${run}-${info.project.name}@icu.ac.jp`, "student");
    await page.goto("/graduation");
    // Text search skips a noscript element.
    await expect(page.locator("noscript p")).toHaveText("Turn on JavaScript to use this page.");
    await expect(page.locator("noscript p")).toBeVisible();
    await expect(page.getByLabel("Entry year")).toBeHidden();
    await context.close();
  });
});

async function newPage(browser: Browser) {
  const context = await browser.newContext();
  return context.newPage();
}

test("the laptop header leads to the profile, which names the app and links privacy", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "laptop", "the header navigation shows from 768 px");
  await devLogin(page, `acct-${run}@icu.ac.jp`, "student");
  await page.setViewportSize({ width: 768, height: 800 });
  const header = page.getByRole("banner");
  await header.getByRole("link", { name: "Account" }).click();
  await expect(page).toHaveURL("/account");
  const main = page.getByRole("main");
  await expect(main.getByText("ICU Course Registration")).toBeVisible();
  await expect(main.getByRole("link", { name: "Privacy" })).toBeVisible();
  await expect(header.getByRole("button", { name: "Switch account" })).toBeHidden();
  await expect(main.getByRole("button", { name: "Switch account" })).toBeVisible();
});
