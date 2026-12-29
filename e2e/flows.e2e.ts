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
            // A closed disclosure still gives its content a size.
            return r.width > 0 && r.height > 0 && el.checkVisibility();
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

  test("the admin finds every tool and what waits on one page", async ({ page }, info) => {
    const messages: string[] = [];
    page.on("console", (m) => messages.push(m.text()));
    page.on("pageerror", (e) => messages.push(e.message));
    await devLogin(page, `h-${run}-${info.project.name}@icu.ac.jp`, "admin");
    await page
      .locator('nav[aria-label="Main"]:visible')
      .getByRole("link", { name: "Admin", exact: true })
      .click();
    await expect(page.getByRole("heading", { level: 1, name: "Admin tools" })).toBeVisible();
    for (const name of ["Professor requests", "Reported comments", "Course reports"]) {
      const link = page.getByRole("main").getByRole("link", { name });
      await expect(link).toHaveAccessibleName(new RegExp(`^${name} \\d+ waiting$`));
    }
    const links = page.getByRole("main").getByRole("link");
    await expect(links).toHaveCount(5);
    for (const box of await Promise.all((await links.all()).map((l) => l.boundingBox())))
      expect(box?.height).toBeGreaterThanOrEqual(43.5);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
    await page.getByRole("link", { name: "Period times" }).click();
    await page.getByRole("main").getByRole("link", { name: "Admin tools" }).click();
    await expect(page).toHaveURL("/admin");
    expect(messages).toEqual([]);
  });

  test("a student cannot open the admin page", async ({ page }, info) => {
    await devLogin(page, `n-${run}-${info.project.name}@icu.ac.jp`, "student");
    for (const path of ["/admin", "/admin/requests"])
      expect((await page.goto(path))?.status(), path).toBe(403);
  });
});

test.describe("admin period times", () => {
  // The database is shared with tests running at the same time, so only unchanged times are saved.
  test("the admin fixes a wrong time, saves and resets", async ({ page }, info) => {
    const problems: string[] = [];
    page.on("pageerror", (e) => problems.push(e.message));
    await devLogin(page, `t-${run}-${info.project.name}@icu.ac.jp`, "admin");
    await page.goto("/admin");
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

  test("a student deletes the account by keyboard, and signs in to an empty one", async ({
    page,
  }, info) => {
    const messages: string[] = [];
    page.on("console", (m) => messages.push(m.text()));
    page.on("pageerror", (e) => messages.push(e.message));
    const email = `gone-${run}-${info.project.name}@icu.ac.jp`;
    await devLogin(page, email, "student");
    await page.goto("/account");
    const remove = page.getByRole("button", { name: "Delete your account now" });
    await expect(remove).toBeHidden();
    await page.getByText("Delete your account", { exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(remove).toBeVisible();
    const user = await page.locator('form[action="/account/delete"] [name="user"]').inputValue();
    const sizes = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      small: [...document.querySelectorAll("details :is(summary, label, button)")].filter(
        (el) => el.getBoundingClientRect().height < 43.5,
      ).length,
    }));
    expect(sizes).toEqual({ overflow: 0, small: 0 });

    await remove.click(); // not confirmed: the browser asks for the tick and sends nothing
    await expect(page.getByLabel("Delete my account and its data")).toBeFocused();
    await expect(page).toHaveURL("/account");
    await page.keyboard.press("Space");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("status")).toContainText("Your account is deleted.");
    await expect(page.getByRole("link", { name: "Sign in with Google" }).first()).toBeVisible();

    await devLogin(page, email, "student");
    await page.goto("/account");
    await expect(page.getByText(email)).toBeVisible();
    await expect(page.locator('form[action="/account/delete"] [name="user"]')).not.toHaveValue(
      user,
    );
    expect(messages).toEqual([]);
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
