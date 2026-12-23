import { type Browser, expect, type Page, test } from "@playwright/test";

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
            const inFooterText = el.closest("footer");
            return r.width > 0 && r.height > 0 && !inFooterText;
          })
          .filter((el) => el.getBoundingClientRect().height < 43.5)
          .map((el) => `${el.tagName} ${el.textContent?.trim().slice(0, 20)}`),
      );
      expect(small, path).toEqual([]);
    }
  });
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

async function newPage(browser: Browser) {
  const context = await browser.newContext({ baseURL: `http://localhost:8790` });
  return context.newPage();
}
