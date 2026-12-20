import { Hono } from "hono";
import { Layout } from "./views/layout";

export type Bindings = { DB: D1Database; ICU_EMAIL_DOMAIN: string };

const app = new Hono<{ Bindings: Bindings }>();

app.get("/health", (c) => c.json({ ok: true }));

app.get("/", (c) =>
  c.html(
    <Layout title="ICU Course Registration">
      <h1 class="text-3xl font-semibold">ICU Course Registration</h1>
      <p class="mt-2 text-stone-600">Work in progress.</p>
    </Layout>,
  ),
);

export default app;
