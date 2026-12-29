// Plays one registration hour against a local server and compares what it used with the free limits of
// one day. Run it with `npm run measure:hour`. It uses its own port and database, and made-up accounts.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Course } from "../src/timetable/catalog";
import { canAdd } from "../src/timetable/plan";
import { OFFICIAL } from "../src/timetable/schedule";
import type { Use } from "./helpers/rows";

const STUDENTS = Number(process.env.STUDENTS ?? 4000);
/** Times each student comes back in the hour to swap one course, after building an 8-course plan. */
const RETURNS = { expected: 2, heavy: 5 };
// Workers and D1, free plan, per day (checked 2026-12-29). They start again at 00:00 UTC, 09:00 in Japan.
const LIMITS: Use = { requests: 100_000, read: 5_000_000, written: 100_000 };

const TERM = "2026A";
const PORT = 8830;
const ORIGIN = `http://localhost:${PORT}`;
const { courses } = JSON.parse(readFileSync(`public/catalog/${TERM}.json`, "utf8")) as {
  courses: Course[];
};
const timed = courses.filter((c) => c.slots.length > 0);

// Always the same "random" numbers (mulberry32), so two runs can be compared.
let seed = 1;
function random() {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
}
const between = (min: number, max: number) => min + random() * (max - min);

type Student = { cookie: string; base: string | null };
/** One request, at a second of the hour. */
type Step = { at: number; who: Student; send: () => Promise<unknown> };

async function call(path: string, who: Student, init: RequestInit = {}) {
  const res = await fetch(ORIGIN + path, {
    redirect: "manual",
    ...init,
    headers: { cookie: who.cookie, origin: ORIGIN, "content-type": "application/json" },
  });
  // A refused request would look cheap, so it stops the run.
  if (res.status >= 400) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res;
}

/** The real sign-in: /auth/login, then /auth/callback with a code that counting-worker.ts understands. */
function signIn(who: Student, email: string, at: number): Step[] {
  let asked = new URLSearchParams();
  const keep = (res: Response) => {
    who.cookie = res.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
  };
  const login = async () => {
    const res = await call("/auth/login", who);
    asked = new URL(res.headers.get("location") ?? "").searchParams;
    keep(res);
  };
  const callback = async () => {
    const claims = {
      iss: "https://accounts.google.com",
      aud: "client-1",
      exp: Math.floor(Date.now() / 1000) + 300,
      nonce: asked.get("nonce"),
      email,
      email_verified: true,
      hd: "icu.ac.jp",
      sub: `google:${email}`,
    };
    const code = Buffer.from(JSON.stringify(claims)).toString("base64url");
    keep(await call(`/auth/callback?code=${code}&state=${asked.get("state")}`, who));
  };
  return [
    { at, who, send: login },
    { at: at + 15, who, send: callback },
  ];
}

function addOne(plan: Course[]): Course[] {
  for (;;) {
    const c = timed[Math.floor(random() * timed.length)] as Course;
    if (canAdd(plan, c, OFFICIAL).ok) return [...plan, c];
  }
}

/** One new student: home page, sign-in, an 8-course plan, then `returns` visits that each swap a course. */
function student(n: number, returns: number): Step[] {
  const who: Student = { cookie: "", base: null };
  const steps: Step[] = [];
  let at = between(0, 600); // everyone arrives in the first 10 minutes
  let plan: Course[] = [];
  const open = (path: string) => steps.push({ at, who, send: () => call(path, who) });
  const save = (when: number) => {
    const ids = plan.map((c) => c.id);
    const send = async () => {
      const body = JSON.stringify({ name: "", courseIds: ids, position: 0, base: who.base });
      const res = await call(`/api/plans/${TERM}/1`, who, { method: "PUT", body });
      who.base = ((await res.json()) as { updatedAt: string }).updatedAt;
    };
    steps.push({ at: when, who, send });
  };
  /** Opens the timetable, makes the changes and leaves. Saves when src/client/plans.ts would. */
  const visit = (changes: (() => Course[])[], gap: [number, number]) => {
    open("/api/me"); // the page, script and course list are static files
    let saves = 0;
    let next = between(...gap);
    changes.forEach((change, i) => {
      at += next;
      plan = change();
      const last = i === changes.length - 1;
      next = between(...gap);
      const pause = 5 * 4 ** Math.min(saves, 3);
      // Leaving sends what waits. So does looking at another tab, half of the time, for the first 3 saves.
      const now = last || (saves < 3 && random() < 0.5);
      if (now || next > pause) {
        save(at + (now ? 1 : pause));
        saves++;
      }
    });
  };

  open("/");
  at += between(5, 30);
  steps.push(...signIn(who, `s${n}@icu.ac.jp`, at));
  at += 16;
  open("/"); // where the sign-in ends
  at += between(3, 20);
  visit(
    Array.from({ length: 8 }, () => () => addOne(plan)),
    [10, 90],
  );
  for (let i = 0; i < returns; i++) {
    at += between(60, 420);
    const drop = Math.floor(random() * 8);
    visit([() => plan.filter((_, k) => k !== drop), () => addOne(plan)], [3, 20]);
  }
  return steps;
}

/** Sends the steps in the order of the hour, but as fast as the server answers. Any error ends the run. */
async function play(steps: Step[]) {
  steps.sort((a, b) => a.at - b.at);
  const busy = new Map<Student, Promise<unknown>>(); // one student's requests never overlap
  let next = 0;
  const lane = async () => {
    for (let step = steps[next++]; step; step = steps[next++]) {
      const { who, send } = step;
      const run = (busy.get(who) ?? Promise.resolve()).then(send);
      busy.set(who, run);
      await run;
    }
  };
  await Promise.all(Array.from({ length: 20 }, lane));
}

async function hour(returns: number) {
  const dir = mkdtempSync(join(tmpdir(), "registration-hour-"));
  const wrangler = (...args: string[]) => [
    "node_modules/wrangler/bin/wrangler.js",
    ...args,
    "--persist-to",
    dir,
  ];
  execFileSync("node", wrangler("d1", "migrations", "apply", "DB", "--local"), { stdio: "pipe" });
  const vars = {
    SESSION_SECRET: "test-secret-test-secret-test-secret",
    GOOGLE_CLIENT_ID: "client-1",
    GOOGLE_CLIENT_SECRET: "client-secret-1",
    ADMIN_EMAIL: "admin@icu.ac.jp",
  };
  const server = spawn(
    "node",
    [
      ...wrangler("dev", "tests/helpers/counting-worker.ts", "--port", `${PORT}`),
      ...["--inspector-port", "9365", "--log-level", "error"],
      ...Object.entries(vars).flatMap(([k, v]) => ["--var", `${k}:${v}`]),
    ],
    { stdio: ["ignore", "ignore", "inherit"], detached: true },
  );
  // The server has its own process group, so Ctrl-C does not reach it.
  const stop = () => {
    if (server.pid && server.exitCode === null) process.kill(-server.pid, "SIGKILL");
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    process.exit(130);
  };
  process.once("SIGINT", stop);
  try {
    const used = async () => (await (await fetch(`${ORIGIN}/used`)).json()) as Use;
    for (let tries = 0; ; tries++) {
      if (server.exitCode !== null || tries > 120)
        throw new Error("the local server did not start");
      if (await used().catch(() => null)) break;
      await new Promise((done) => setTimeout(done, 500));
    }
    const steps = Array.from({ length: STUDENTS }, (_, n) => student(n, returns)).flat();
    await play(steps);
    const use = await used();
    // Fewer: the server restarted and forgot its counts. More: Wrangler sends a GET again when its own
    // connection to the app drops, which only makes the totals higher.
    if (use.requests < steps.length)
      throw new Error(`only ${use.requests} of ${steps.length} requests were counted`);
    if (use.requests > steps.length)
      console.log(`${use.requests - steps.length} more requests counted than sent`);

    const perSecond = new Map<number, number>();
    for (const s of steps)
      perSecond.set(Math.floor(s.at), (perSecond.get(Math.floor(s.at)) ?? 0) + 1);
    console.table(
      Object.fromEntries(
        (["requests", "read", "written"] as const).map((k) => [
          k,
          {
            total: use[k],
            "per student": Number((use[k] / STUDENTS).toFixed(1)),
            "free per day": LIMITS[k],
            "% used": Number(((use[k] / LIMITS[k]) * 100).toFixed(1)),
          },
        ]),
      ),
    );
    console.log(
      `Last request after ${Math.round((steps.at(-1)?.at ?? 0) / 60)} minutes, at most ${Math.max(...perSecond.values())} in one second.`,
    );
    return (Object.keys(LIMITS) as (keyof Use)[]).every((k) => use[k] <= LIMITS[k]);
  } finally {
    process.off("SIGINT", stop);
    if (server.pid && server.exitCode === null) process.kill(-server.pid); // with its children
    await new Promise((done) => (server.exitCode === null ? server.once("exit", done) : done(0)));
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const [name, returns] of Object.entries(RETURNS)) {
  console.log(
    `\n${name}: ${STUDENTS} new students, each builds a plan and comes back ${returns} times`,
  );
  if (!(await hour(returns))) process.exitCode = 1;
}
