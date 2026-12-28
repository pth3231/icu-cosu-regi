import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { findOrCreateUser, replaceSessionKey } from "../src/db/users";
import { createTestDb } from "./helpers/db";

let db: D1Database;
let dispose: () => Promise<void>;

beforeAll(async () => {
  ({ db, dispose } = await createTestDb());
});
afterAll(() => dispose());
beforeEach(async () => {
  await db.batch([db.prepare("DELETE FROM professor_requests"), db.prepare("DELETE FROM users")]);
});

const count = async () =>
  (await db.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>())?.n ?? -1;

describe("findOrCreateUser", () => {
  it("creates a student the first time", async () => {
    const res = await findOrCreateUser(db, { email: "  Ann@ICU.ac.jp ", googleSub: "sub-1" });
    expect(res).toMatchObject({
      user: { email: "ann@icu.ac.jp", googleSub: "sub-1", role: "student" },
    });
  });

  it("returns the same user for the same sub and email", async () => {
    const a = await findOrCreateUser(db, { email: "ann@icu.ac.jp", googleSub: "sub-1" });
    const b = await findOrCreateUser(db, { email: "ann@icu.ac.jp", googleSub: "sub-1" });
    expect("user" in a && "user" in b && a.user.id === b.user.id).toBe(true);
    expect(await count()).toBe(1);
  });

  it("creates one account when the same sign-in happens twice at once", async () => {
    const input = { email: "ann@icu.ac.jp", googleSub: "sub-1" };
    const results = await Promise.all([findOrCreateUser(db, input), findOrCreateUser(db, input)]);
    expect(results.every((r) => "user" in r)).toBe(true);
    expect(await count()).toBe(1);
  });

  it("rejects an email already linked to a different sub", async () => {
    await findOrCreateUser(db, { email: "ann@icu.ac.jp", googleSub: "sub-1" });
    const res = await findOrCreateUser(db, { email: "ann@icu.ac.jp", googleSub: "sub-2" });
    expect(res).toEqual({ error: "email_taken" });
    expect(await count()).toBe(1);
  });

  it("compares emails case-insensitively", async () => {
    await findOrCreateUser(db, { email: "ann@icu.ac.jp", googleSub: "sub-1" });
    const res = await findOrCreateUser(db, { email: "ANN@icu.ac.jp", googleSub: "sub-2" });
    expect(res).toEqual({ error: "email_taken" });
  });
});

describe("session key", () => {
  const keyIn = async () =>
    (await db.prepare("SELECT session_key AS k FROM users").first<{ k: string }>())?.k;
  const input = { email: "ann@icu.ac.jp", googleSub: "sub-1" };
  const signIn = async () => {
    const res = await findOrCreateUser(db, input);
    if (!("user" in res)) throw new Error("sign-in failed");
    return res.user;
  };

  it("is random for each account and stays the same on the next sign-in", async () => {
    const first = await signIn();
    expect(first.sessionKey.length).toBeGreaterThan(30);
    expect(await keyIn()).toBe(first.sessionKey);
    expect((await signIn()).sessionKey).toBe(first.sessionKey);
    await db.prepare("DELETE FROM users").run();
    expect((await signIn()).sessionKey).not.toBe(first.sessionKey);
  });

  it("is made at sign-in for a row that has none, once even when two sign-ins race", async () => {
    // What the code live during the release inserts.
    await db
      .prepare("INSERT INTO users (email, google_sub) VALUES ('ann@icu.ac.jp', 'sub-1')")
      .run();
    expect(await keyIn()).toBe("");
    const [a, b] = await Promise.all([signIn(), signIn()]);
    expect(a.sessionKey).not.toBe("");
    expect(b.sessionKey).toBe(a.sessionKey);
    expect(await keyIn()).toBe(a.sessionKey);
  });

  it("is replaced only by a session that holds the current one", async () => {
    const { id, sessionKey } = await signIn();
    await replaceSessionKey(db, id, "old");
    expect(await keyIn()).toBe(sessionKey);
    await replaceSessionKey(db, id, sessionKey);
    expect(await keyIn()).not.toBe(sessionKey);
    expect(await keyIn()).not.toBe("");
  });
});

describe("users table constraints", () => {
  it("requires google_sub", async () => {
    await expect(
      db.prepare("INSERT INTO users (email) VALUES ('x@icu.ac.jp')").run(),
    ).rejects.toThrow();
  });

  it("keeps google_sub unique", async () => {
    await db.prepare("INSERT INTO users (email, google_sub) VALUES ('a@icu.ac.jp', 's')").run();
    await expect(
      db.prepare("INSERT INTO users (email, google_sub) VALUES ('b@icu.ac.jp', 's')").run(),
    ).rejects.toThrow();
  });
});
