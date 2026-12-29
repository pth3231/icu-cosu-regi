// The home page in a real browser (#180).
import { expect, test } from "./test";

test("shows a guest the timetable and takes them there without signing in", async ({ page }) => {
  const messages: string[] = [];
  const dynamic: string[] = [];
  page.on("console", (m) => messages.push(m.text()));
  page.on("pageerror", (e) => messages.push(e.message));
  page.on("request", (r) => {
    const { pathname } = new URL(r.url());
    if (!pathname.startsWith("/assets/")) dynamic.push(pathname);
  });
  await page.goto("/");

  const week = page.getByRole("img", { name: "An example week in the timetable" });
  await expect(week).toBeInViewport({ ratio: 1 });
  const box = await week.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(260);
  expect(box?.height).toBeCloseTo(((box?.width ?? 0) * 186) / 300, 0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
  expect(dynamic).toEqual(["/"]);
  expect(messages).toEqual([]);

  await page.getByRole("link", { name: "Try the timetable" }).click();
  await expect(page).toHaveURL("/timetable");
});

// The slow phone profile of the usual page audit: 562 ms a request, 1.5 Mbps down, a CPU 4 times slower.
test("paints its largest content in under 2.5 s on a slow phone", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "a phone profile");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 562.5,
    downloadThroughput: 184_320,
    uploadThroughput: 86_400,
  });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.goto("/");
  const lcp = await page.evaluate(
    () =>
      new Promise<number>((done) => {
        new PerformanceObserver((list) => done(list.getEntries().at(-1)?.startTime ?? 0)).observe({
          type: "largest-contentful-paint",
          buffered: true,
        });
      }),
  );
  expect(lcp).toBeGreaterThan(0);
  expect(lcp).toBeLessThan(2500);
});
