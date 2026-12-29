import type { Bindings } from "../../src/env";
import app from "../../src/index";

export type Account = { cookie: string; id: number };

const ORIGIN = "http://localhost:8787";

/** Signs in on the page for development, which makes the account when it is new. */
export async function devSignIn(env: Bindings, email: string, role = "student"): Promise<Account> {
  const res = await app.request(
    `${ORIGIN}/dev/login`,
    { method: "POST", headers: { origin: ORIGIN }, body: new URLSearchParams({ email, role }) },
    env,
  );
  const session = res.headers.getSetCookie().find((c) => c.startsWith("__Host-session="));
  if (!session) throw new Error(`no session for ${email}: status ${res.status}`);
  const id = await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first("id");
  return { cookie: session.split(";")[0] ?? "", id: Number(id) };
}
