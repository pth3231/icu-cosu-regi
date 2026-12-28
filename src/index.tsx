import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { sessionMiddleware } from "./auth/session";
import type { Env } from "./env";
import { admin } from "./routes/admin";
import { auth } from "./routes/auth";
import { dev } from "./routes/dev";
import { account, home } from "./routes/home";
import { plans } from "./routes/plans";
import { privacy } from "./routes/privacy";
import { professor } from "./routes/professor";
import { ratings } from "./routes/ratings";
import { records } from "./routes/records";
import { timetable } from "./routes/timetable";
import { Layout } from "./views/layout";

const MAX_BODY = 64 * 1024; // a record term of 30 long titles fits; the other routes allow less

const app = new Hono<Env>();

// The address of the sign-in answer holds sign-in values, so its links must not pass it on.
// Registered before secureHeaders, which writes its own value on the way out. Only its error page
// can show forms (the header of a signed-in student); csrf() accepts those by Sec-Fetch-Site.
app.use("/auth/callback", async (c, next) => {
  await next();
  c.header("Referrer-Policy", "no-referrer");
});
// Before the rest, so refusals and errors carry them too. Static files never reach the Worker: they
// get the same headers from public/_headers, and a test keeps the two equal.
app.use(
  secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'none'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'"],
      imgSrc: ["'self'", "data:"],
      connectSrc: ["'self'"],
      baseUri: ["'none'"],
      frameAncestors: ["'none'"],
      // Browsers check the redirects of a form too, and "Switch account" goes on to Google.
      formAction: ["'self'", "https://accounts.google.com"],
      requireTrustedTypesFor: ["'script'"],
    },
    xFrameOptions: "DENY",
    // Not "no-referrer": that blanks the Origin header of our own forms, which csrf() reads.
    referrerPolicy: "same-origin",
    permissionsPolicy: { camera: [], geolocation: [], microphone: [], payment: [], usb: [] },
  }),
);
// Personal pages and answers are never cached.
for (const path of [
  "/account/*",
  "/admin/*",
  "/api/*",
  "/professor/*",
  "/ratings/*",
  "/records/*",
]) {
  app.use(path, async (c, next) => {
    await next();
    c.header("Cache-Control", "private, no-store");
  });
}
// Rejects form posts whose Origin is another site.
app.use(csrf());
app.use(sessionMiddleware);
// A larger body is refused before it is read whole, on every route.
app.use(
  bodyLimit({
    maxSize: MAX_BODY,
    onError: (c) => {
      if (c.req.path.startsWith("/api/")) return c.json({ error: "too_large" }, 413);
      const session = c.get("session");
      return c.html(
        <Layout title="Too much text" user={session && { role: session.role }}>
          <h1 class="text-2xl font-bold tracking-tight">Too much text</h1>
          <p class="mt-2 text-ink-soft">Nothing was saved. Go back, shorten the text and retry.</p>
        </Layout>,
        413,
      );
    },
  }),
);
app.route("/admin", admin);
app.route("/auth", auth);
app.route("/dev", dev);
app.route("/api/plans", plans);
app.route("/privacy", privacy);
app.route("/professor", professor);
app.route("/ratings", ratings);
app.route("/records", records);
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

// Anything not handled above (for example a database that is behind on migrations). One clear log
// line with the cause, a JSON body for the API and a page for everything else. Never the stack.
app.onError((err, c) => {
  if (err instanceof HTTPException) return err.getResponse();
  const path = new URL(c.req.url).pathname;
  console.error(`${c.req.method} ${path} failed: ${err.message.slice(0, 300)}`);
  if (path.startsWith("/api/")) return c.json({ error: "server_error" }, 500);
  const session = c.get("session");
  return c.html(
    <Layout title="Something went wrong" user={session && { role: session.role }}>
      <h1 class="text-2xl font-bold tracking-tight">Something went wrong</h1>
      <p class="mt-2 text-ink-soft">The server had a problem. Please try again in a moment.</p>
      <a href="/" class="btn btn-primary mt-5">
        Back to home
      </a>
    </Layout>,
    500,
  );
});

export default app;
