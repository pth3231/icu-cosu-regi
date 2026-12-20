import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { sessionMiddleware } from "./auth/session";
import type { Env } from "./env";
import { admin } from "./routes/admin";
import { auth } from "./routes/auth";
import { dev } from "./routes/dev";
import { account, home } from "./routes/home";
import { privacy } from "./routes/privacy";
import { professor } from "./routes/professor";

const app = new Hono<Env>();

// Rejects form posts whose Origin is another site.
app.use(csrf());
app.use(sessionMiddleware);
app.route("/admin", admin);
app.route("/auth", auth);
app.route("/dev", dev);
app.route("/privacy", privacy);
app.route("/professor", professor);
app.route("/account", account);
app.route("/", home);

app.get("/health", (c) => c.json({ ok: true }));

export default app;
