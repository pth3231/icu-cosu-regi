import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { sessionMiddleware } from "./auth/session";
import type { Env } from "./env";
import { admin } from "./routes/admin";
import { auth } from "./routes/auth";
import { dev } from "./routes/dev";
import { privacy } from "./routes/privacy";
import { professor } from "./routes/professor";
import { Layout } from "./views/layout";

const app = new Hono<Env>();

// Rejects form posts whose Origin is another site.
app.use(csrf());
app.use(sessionMiddleware);
app.route("/admin", admin);
app.route("/auth", auth);
app.route("/dev", dev);
app.route("/privacy", privacy);
app.route("/professor", professor);

app.get("/health", (c) => c.json({ ok: true }));

app.get("/", (c) =>
  c.html(
    <Layout title="ICU Course Registration" signedIn={c.get("session") !== null}>
      <h1 class="text-3xl font-semibold">ICU Course Registration</h1>
      <p class="mt-2 text-stone-600">Work in progress.</p>
    </Layout>,
  ),
);

export default app;
