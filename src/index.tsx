import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { sessionMiddleware } from "./auth/session";
import type { Env } from "./env";
import { admin } from "./routes/admin";
import { auth } from "./routes/auth";
import { dev } from "./routes/dev";
import { account, home } from "./routes/home";
import { plans } from "./routes/plans";
import { privacy } from "./routes/privacy";
import { professor } from "./routes/professor";
import { timetable } from "./routes/timetable";
import { Layout } from "./views/layout";

const app = new Hono<Env>();

// Rejects form posts whose Origin is another site.
app.use(csrf());
app.use(sessionMiddleware);
app.route("/admin", admin);
app.route("/auth", auth);
app.route("/dev", dev);
app.route("/api/plans", plans);
app.route("/privacy", privacy);
app.route("/professor", professor);
app.route("/timetable", timetable);
app.route("/account", account);
app.route("/", home);

app.get("/health", (c) => c.json({ ok: true }));

app.notFound((c) => {
  const session = c.get("session");
  return c.html(
    <Layout title="Page not found" user={session && { role: session.role }}>
      <h1 class="text-2xl font-bold tracking-tight">Page not found</h1>
      <p class="mt-2 text-ink-soft">That page does not exist.</p>
      <a href="/" class="btn btn-primary mt-5">
        Back to home
      </a>
    </Layout>,
    404,
  );
});

export default app;
