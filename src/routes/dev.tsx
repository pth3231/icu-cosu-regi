import { Hono } from "hono";
import { startSession } from "../auth/session";
import { findOrCreateUser, type Role } from "../db/users";
import type { Env } from "../env";
import { Layout } from "../views/layout";

const ROLES: Role[] = ["student", "professor", "admin"];

// Local development only: lets tests and manual runs sign in without Google.
// Gated by ENVIRONMENT=dev, which lives in .dev.vars and never in wrangler.jsonc.
export const dev = new Hono<Env>();

dev.use(async (c, next) => (c.env.ENVIRONMENT === "dev" ? next() : c.notFound()));

dev.get("/login", (c) =>
  c.html(
    <Layout title="Dev login">
      <h1 class="text-2xl font-semibold">Dev login</h1>
      <p class="mt-1 text-sm text-stone-600">Local development only.</p>
      <form method="post" action="/dev/login" class="mt-4 flex flex-col gap-3">
        <label>
          Email
          <input name="email" type="email" required class="ml-2 border px-2 py-1" />
        </label>
        <label>
          Role
          <select name="role" class="ml-2 border px-2 py-1">
            {ROLES.map((r) => (
              <option value={r}>{r}</option>
            ))}
          </select>
        </label>
        <button type="submit" class="w-fit rounded bg-stone-900 px-3 py-1 text-white">
          Sign in
        </button>
      </form>
    </Layout>,
  ),
);

dev.post("/login", async (c) => {
  const body = await c.req.parseBody();
  const email = String(body.email ?? "")
    .trim()
    .toLowerCase();
  const role = String(body.role ?? "") as Role;
  if (!/^[^@\s]+@[^@\s]+$/.test(email) || !ROLES.includes(role)) {
    return c.text("Bad email or role", 400);
  }
  const found = await findOrCreateUser(c.env.DB, { email, googleSub: `dev:${email}` });
  if ("error" in found) return c.text("Email taken", 409);
  if (found.user.role !== role) {
    await c.env.DB.prepare("UPDATE users SET role = ? WHERE id = ?")
      .bind(role, found.user.id)
      .run();
  }
  await startSession(c, { ...found.user, role });
  return c.redirect("/", 303);
});
