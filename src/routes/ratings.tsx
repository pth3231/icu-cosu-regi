import type { Context } from "hono";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { requireUser, requireUserPage } from "../auth/session";
import { deleteRating, type PairingRatings, pairingRatings, saveRating } from "../db/ratings";
import type { Env } from "../env";
import {
  type Criterion,
  isKnownInCatalog,
  isPerson,
  MIN_RATINGS,
  parseScores,
} from "../ratings/rules";
import { loadCatalog } from "../timetable/load";
import { currentTerm, jstDate } from "../timetable/terms";
import { Layout } from "../views/layout";

const MAX_BODY = 16 * 1024;
const CODE = /^[A-Z0-9]{1,10}$/;
const TERM = /^\d{4}[SAW]$/;
const FORM = /^application\/x-www-form-urlencoded\b/i;
const LABEL: Record<Criterion, string> = {
  teaching: "Teaching",
  attitude: "Attitude",
  difficulty: "Difficulty",
};

type Pairing = { code: string; name: string; term?: string };
type Fields = Record<string, unknown>;

export const ratings = new Hono<Env>();

const pairingUrl = (pairing: Pairing) => `/ratings/pairing?${new URLSearchParams(pairing)}`;

/** A short page for a request that cannot be answered. */
const refuse = (
  c: Context<Env>,
  status: ContentfulStatusCode,
  title: string,
  text: string,
  back = { href: "/", text: "Back to home" },
) =>
  c.html(
    <Layout title={title} user={c.get("user")}>
      <h1 class="text-2xl font-bold tracking-tight">{title}</h1>
      <p class="mt-2 text-ink-soft">{text}</p>
      <a href={back.href} class="btn btn-primary mt-5">
        {back.text}
      </a>
    </Layout>,
    status,
  );

const badRequest = (c: Context<Env>) =>
  refuse(c, 400, "That did not work", "Open the page again and retry.");

function parsePairing({ code, name, term }: Fields): Pairing | null {
  if (typeof code !== "string" || !CODE.test(code)) return null;
  if (typeof name !== "string" || name.length < 1 || name.length > 100) return null;
  if (term === undefined) return { code, name };
  return typeof term === "string" && TERM.test(term) ? { code, name, term } : null;
}

/** The fields of a form post, or null when it is not a form or holds a field that is not allowed. */
async function formFields(c: Context<Env>, allowed: string[]): Promise<Fields | null> {
  if (!FORM.test(c.req.header("content-type") ?? "")) return null;
  // `all` turns a repeated field into a list, which no check accepts.
  const fields = await c.req.parseBody({ all: true });
  return Object.keys(fields).every((k) => allowed.includes(k)) ? fields : null;
}

/** The ratings of a pairing that exists for this viewer, else the refusal. Pages and writes ask here. */
async function findPairing(c: Context<Env>, pairing: Pairing): Promise<PairingRatings | Response> {
  const { code, name, term = currentTerm(jstDate(Date.now())) } = pairing;
  const found = await pairingRatings(c.env.DB, c.get("user").id, code, name);
  if (found.own || found.scores.difficulty) return found;
  const loaded = await loadCatalog(c.env.ASSETS, c.req.url, term);
  if (loaded.ok && isKnownInCatalog(loaded.catalog.courses, code, name)) return found;
  if (!loaded.ok && loaded.reason === "catalog_unavailable") {
    return refuse(c, 503, "Not available", "The course list cannot be read. Try again later.");
  }
  return refuse(c, 404, "Not found", "No course with this instructor is listed.");
}

const criteriaOf = (name: string): Criterion[] =>
  isPerson(name) ? ["teaching", "attitude", "difficulty"] : ["difficulty"];

const PublicScores = ({ name, scores }: { name: string; scores: PairingRatings["scores"] }) => (
  <section class="panel">
    <h2 class="text-lg font-semibold">Scores</h2>
    {scores.difficulty ? (
      <>
        <dl class="mt-2 grid gap-2">
          {criteriaOf(name).map((key) => (
            <div class="flex flex-wrap justify-between gap-x-4">
              <dt class="font-medium">{LABEL[key]}</dt>
              <dd>
                {scores[key]?.score} of 10, {scores[key]?.band}
              </dd>
            </div>
          ))}
        </dl>
        <p class="mt-3 text-sm text-ink-soft">{scores.difficulty.count} ratings</p>
      </>
    ) : (
      <p class="mt-1 text-ink-soft">Not enough ratings yet ({MIN_RATINGS} needed)</p>
    )}
  </section>
);

const PairingFields = ({ pairing }: { pairing: Pairing }) => (
  <>
    {Object.entries(pairing).map(([name, value]) => (
      <input type="hidden" name={name} value={value} />
    ))}
  </>
);

const RatingForm = ({ pairing, own }: { pairing: Pairing; own: PairingRatings["own"] }) => (
  // No autocomplete: on Back the browser would put old scores into the form of today.
  <form method="post" action="/ratings/pairing" autocomplete="off" class="mt-3 grid gap-4">
    <PairingFields pairing={pairing} />
    {criteriaOf(pairing.name).map((key) => (
      <label class="font-medium">
        {LABEL[key]}
        <select name={key} required aria-describedby="scale" class="field mt-1 font-normal">
          <option value="">Choose a score</option>
          {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
            <option value={String(n)} selected={own?.[key] === n}>
              {n}
            </option>
          ))}
        </select>
      </label>
    ))}
    <button type="submit" class="btn btn-primary">
      {own ? "Change your rating" : "Save your rating"}
    </button>
  </form>
);

ratings.get("/pairing", requireUserPage, async (c) => {
  const user = c.get("user");
  const pairing = parsePairing(c.req.query());
  if (!pairing) return badRequest(c);
  const found = await findPairing(c, pairing);
  if (found instanceof Response) return found;
  const { code, name } = pairing;
  const canRate = user.role !== "professor";
  return c.html(
    <Layout title={`${code}, ${name}`} user={user}>
      <h1 class="text-2xl font-bold tracking-tight wrap-anywhere">{code}</h1>
      <p class="mt-1 text-ink-soft wrap-anywhere">
        {isPerson(name) ? `Taught by ${name}` : `Instructor not named (${name})`}
      </p>
      <div class="mt-6 grid items-start gap-6 lg:grid-cols-2">
        <PublicScores name={name} scores={found.scores} />
        <section class="panel">
          <h2 class="text-lg font-semibold">Your rating</h2>
          {canRate ? (
            <>
              <p id="scale" class="mt-1 text-ink-soft">
                From 1 (lowest) to 10 (highest). For difficulty, 10 is the hardest.
              </p>
              <RatingForm pairing={pairing} own={found.own} />
              <p class="mt-3 text-sm text-ink-soft">
                Other students and professors cannot see who rated. The scores you see leave out
                your own rating.
              </p>
            </>
          ) : (
            <p class="mt-1 text-ink-soft">Professors cannot rate courses.</p>
          )}
          {found.own && (
            <details class="mt-4">
              <summary class="w-fit py-3 font-medium">Delete your rating</summary>
              <form method="post" action="/ratings/pairing/delete">
                <PairingFields pairing={pairing} />
                <p class="text-ink-soft">This cannot be undone. You can rate again later.</p>
                <button type="submit" class="btn btn-quiet mt-2">
                  Delete your rating of {code}
                </button>
              </form>
            </details>
          )}
        </section>
      </div>
    </Layout>,
  );
});

const limitBody = bodyLimit({
  maxSize: MAX_BODY,
  onError: (c) => refuse(c, 413, "Too much text", "Nothing was saved."),
});

ratings.post("/pairing", requireUser, limitBody, async (c) => {
  const user = c.get("user");
  if (user.role === "professor") {
    return refuse(c, 403, "Nothing was saved", "Professors cannot rate courses.");
  }
  const fields = await formFields(c, [
    "code",
    "name",
    "term",
    "teaching",
    "attitude",
    "difficulty",
  ]);
  const pairing = fields && parsePairing(fields);
  const scores = pairing && parseScores(pairing.name, fields);
  if (!scores) return badRequest(c);
  const found = await findPairing(c, pairing);
  if (found instanceof Response) return found;
  if (!(await saveRating(c.env.DB, user.id, pairing.code, pairing.name, scores))) {
    const back = { href: pairingUrl(pairing), text: `Back to ${pairing.code}` };
    const text = "You have reached the daily limit for ratings. Try again tomorrow.";
    return refuse(c, 429, "Nothing was saved", text, back);
  }
  return c.redirect(pairingUrl(pairing), 303);
});

ratings.post("/pairing/delete", requireUser, limitBody, async (c) => {
  const fields = await formFields(c, ["code", "name", "term"]);
  const pairing = fields && parsePairing(fields);
  if (!pairing) return badRequest(c);
  await deleteRating(c.env.DB, c.get("user").id, pairing.code, pairing.name);
  // Without the viewer's rating an old pairing may be gone, and its page with it.
  const gone = (await findPairing(c, pairing)) instanceof Response;
  return c.redirect(gone ? "/" : pairingUrl(pairing), 303);
});
