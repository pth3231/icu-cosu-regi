import type { Context } from "hono";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Child } from "hono/jsx";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { requireUser, requireUserPage } from "../auth/session";
import {
  deleteRating,
  type Group,
  groupRatings,
  ownRatings,
  type PairingRatings,
  saveRating,
} from "../db/ratings";
import type { Env } from "../env";
import {
  type Criterion,
  instructorsOf,
  isKnownInCatalog,
  isPerson,
  MIN_RATINGS,
  parseScores,
} from "../ratings/rules";
import type { Course } from "../timetable/catalog";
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
/** Keeps the chosen term in a link, when there is one. */
const inTerm = (term?: string): Record<string, string> => (term ? { term } : {});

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

/** An open form must not count for whoever has signed in since. */
const otherAccount = (c: Context<Env>) =>
  refuse(
    c,
    403,
    "Nothing was changed",
    "This form was opened by another account. Open the page again and retry.",
  );

const isCode = (v: unknown): v is string => typeof v === "string" && CODE.test(v);
const isName = (v: unknown): v is string =>
  typeof v === "string" && v.length >= 1 && v.length <= 100;
const isTerm = (v: unknown): v is string | undefined =>
  v === undefined || (typeof v === "string" && TERM.test(v));

function parsePairing({ code, name, term }: Fields): Pairing | null {
  if (!isCode(code) || !isName(name) || !isTerm(term)) return null;
  return { code, name, ...inTerm(term) };
}

/** The fields of a form post, or null when it is not a form or holds a field that is not allowed. */
async function formFields(c: Context<Env>, allowed: string[]): Promise<Fields | null> {
  if (!FORM.test(c.req.header("content-type") ?? "")) return null;
  // `all` turns a repeated field into a list, which no check accepts.
  const fields = await c.req.parseBody({ all: true });
  return Object.keys(fields).every((k) => allowed.includes(k)) ? fields : null;
}

/** The pairings of a group that the catalog lists. */
function listed(courses: Course[], { code, name }: Group): { code: string; name: string }[] {
  if (code === undefined) {
    const taught = courses.filter((course) => course.instructors.includes(name));
    return [...new Set(taught.map((course) => course.code))].map((each) => ({ code: each, name }));
  }
  if (name === undefined) return instructorsOf(courses, code).map((each) => ({ code, name: each }));
  return isKnownInCatalog(courses, code, name) ? [{ code, name }] : [];
}

const missing = ({ code, name }: Group) =>
  code === undefined
    ? "No professor with this name is listed."
    : `No course with this ${name === undefined ? "code" : "instructor"} is listed.`;

/**
 * The pairings of a group that exist for this viewer, and their combined scores, else the refusal.
 * Pages, lists and writes ask here.
 */
async function findPairings(
  c: Context<Env>,
  group: Group,
  term = currentTerm(jstDate(Date.now())),
): Promise<Awaited<ReturnType<typeof groupRatings>> | Response> {
  const known = await groupRatings(c.env.DB, c.get("user").id, group);
  const rated = known.pairings;
  // One pairing that is found already needs no catalog.
  if (group.code !== undefined && group.name !== undefined && rated.length) return known;
  const loaded = await loadCatalog(c.env.ASSETS, c.req.url, term);
  const unrated = (loaded.ok ? listed(loaded.catalog.courses, group) : [])
    .filter((p) => !rated.some((r) => r.code === p.code && r.name === p.name))
    .map((p) => ({
      ...p,
      scores: { teaching: null, attitude: null, difficulty: null },
      own: null,
    }));
  if (!rated.length && !unrated.length) {
    if (!loaded.ok && loaded.reason === "catalog_unavailable") {
      return refuse(c, 503, "Not available", "The course list cannot be read. Try again later.");
    }
    return refuse(c, 404, "Not found", missing(group));
  }
  const key = (p: PairingRatings) => `${p.code} ${p.name}`;
  const pairings = [...rated, ...unrated].sort((a, b) => (key(a) < key(b) ? -1 : 1));
  return { ...known, pairings };
}

async function findPairing(c: Context<Env>, { term, ...pairing }: Pairing) {
  const found = await findPairings(c, pairing, term);
  return found instanceof Response ? found : (found.pairings[0] as PairingRatings);
}

const criteriaOf = (name: string): Criterion[] =>
  isPerson(name) ? ["teaching", "attitude", "difficulty"] : ["difficulty"];

const instructorText = (name: string) => (isPerson(name) ? name : `Instructor not named (${name})`);

type ScoresProps = { criteria: Criterion[]; scores: PairingRatings["scores"] };

const ScoreList = ({ criteria, scores }: ScoresProps) => {
  const count = criteria.map((key) => scores[key]?.count)[0];
  if (!count) {
    return <p class="mt-1 text-ink-soft">Not enough ratings yet ({MIN_RATINGS} needed)</p>;
  }
  return (
    <>
      <dl class="mt-2 grid gap-2">
        {criteria.map((key) => (
          <div class="flex flex-wrap justify-between gap-x-4">
            <dt class="font-medium">{LABEL[key]}</dt>
            <dd>
              {scores[key]?.score} of 10, {scores[key]?.band}
            </dd>
          </div>
        ))}
      </dl>
      <p class="mt-3 text-sm text-ink-soft">Rated by {count} students</p>
    </>
  );
};

const PublicScores = (props: ScoresProps) => (
  <section class="panel">
    <h2 class="text-lg font-bold">Scores</h2>
    <ScoreList {...props} />
  </section>
);

/** A pairing in a list: a link to its page, and its scores. */
const PairingCard = ({
  href,
  text,
  children,
}: {
  href: string;
  text: string;
  children?: Child;
}) => (
  <li class="panel">
    <h3 class="font-semibold">
      <a href={href} class="flex min-h-11 items-center underline underline-offset-4 wrap-anywhere">
        {text}
      </a>
    </h3>
    {children}
  </li>
);

const COMBINED = `A student counts once. Your own ratings and classes with fewer than ${MIN_RATINGS} other ratings are left out.`;
const CARDS = "mt-3 grid gap-4 md:grid-cols-2";

const PairingFields = ({ pairing, user }: { pairing: Pairing; user: number }) => (
  <>
    <input type="hidden" name="user" value={String(user)} />
    {Object.entries(pairing).map(([name, value]) => (
      <input type="hidden" name={name} value={value} />
    ))}
  </>
);

const RatingForm = ({
  pairing,
  user,
  own,
}: {
  pairing: Pairing;
  user: number;
  own: PairingRatings["own"];
}) => (
  // No autocomplete: on Back the browser would put old scores into the form of today.
  <form method="post" action="/ratings/pairing" autocomplete="off" class="mt-3 grid gap-4">
    <PairingFields pairing={pairing} user={user} />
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

ratings.get("/", requireUserPage, async (c) => {
  const user = c.get("user");
  const own = await ownRatings(c.env.DB, user.id);
  return c.html(
    <Layout title="Ratings" user={user}>
      <h1 class="text-2xl font-bold tracking-tight">Ratings</h1>
      <p class="mt-1 text-ink-soft">
        To find a course, open its details in the timetable and choose Ratings.
      </p>
      <a href="/timetable" class="btn btn-primary mt-4">
        Open the timetable
      </a>
      <h2 class="mt-8 text-lg font-bold">Your ratings</h2>
      <p class="mt-1 text-ink-soft">Other students and professors cannot see this list.</p>
      {own.length === 0 ? (
        <p class="panel mt-3">You have not rated a course yet.</p>
      ) : (
        <ul class={CARDS}>
          {own.map(({ code, name, ...scores }) => (
            <PairingCard
              href={pairingUrl({ code, name })}
              text={`${code}, ${instructorText(name)}`}
            >
              <p>
                {criteriaOf(name)
                  .map((key) => `${LABEL[key]} ${scores[key]}`)
                  .join(", ")}
              </p>
            </PairingCard>
          ))}
        </ul>
      )}
    </Layout>,
  );
});

ratings.get("/course/:code", requireUserPage, async (c) => {
  const code = c.req.param("code");
  const term = c.req.query("term");
  if (!isCode(code) || !isTerm(term)) return badRequest(c);
  const found = await findPairings(c, { code }, term);
  if (found instanceof Response) return found;
  return c.html(
    <Layout title={`${code} ratings`} user={c.get("user")}>
      <h1 class="text-2xl font-bold tracking-tight wrap-anywhere">{code}</h1>
      <p class="mt-1 text-ink-soft">{COMBINED}</p>
      <div class="mt-6">
        <PublicScores criteria={["difficulty"]} scores={found.combined} />
      </div>
      <h2 class="mt-8 text-lg font-bold">Instructors</h2>
      <ul class={CARDS}>
        {found.pairings.map(({ name, scores }) => (
          <PairingCard
            href={pairingUrl({ code, name, ...inTerm(term) })}
            text={instructorText(name)}
          >
            <ScoreList criteria={criteriaOf(name)} scores={scores} />
          </PairingCard>
        ))}
      </ul>
    </Layout>,
  );
});

ratings.get("/professor", requireUserPage, async (c) => {
  const { name, term } = c.req.query();
  if (!isName(name) || !isTerm(term)) return badRequest(c);
  if (!isPerson(name)) return refuse(c, 404, "Not found", missing({ name }));
  const found = await findPairings(c, { name }, term);
  if (found instanceof Response) return found;
  return c.html(
    <Layout title={`${name} ratings`} user={c.get("user")}>
      <h1 class="text-2xl font-bold tracking-tight wrap-anywhere">{name}</h1>
      <p class="mt-1 text-ink-soft">{COMBINED}</p>
      <div class="mt-6">
        <PublicScores criteria={["teaching", "attitude"]} scores={found.combined} />
      </div>
      <h2 class="mt-8 text-lg font-bold">Courses</h2>
      <ul class={CARDS}>
        {found.pairings.map(({ code, scores }) => (
          <PairingCard href={pairingUrl({ code, name, ...inTerm(term) })} text={code}>
            <ScoreList criteria={criteriaOf(name)} scores={scores} />
          </PairingCard>
        ))}
      </ul>
    </Layout>,
  );
});

ratings.get("/pairing", requireUserPage, async (c) => {
  const user = c.get("user");
  const pairing = parsePairing(c.req.query());
  if (!pairing) return badRequest(c);
  const found = await findPairing(c, pairing);
  if (found instanceof Response) return found;
  const { code, name, term } = pairing;
  const canRate = user.role !== "professor";
  return c.html(
    <Layout title={`${code}, ${name}`} user={user}>
      <h1 class="text-2xl font-bold tracking-tight wrap-anywhere">{code}</h1>
      <p class="mt-1 text-ink-soft wrap-anywhere">
        {isPerson(name) ? `Taught by ${name}` : instructorText(name)}
      </p>
      <div class="mt-3 flex flex-wrap gap-2">
        <a href={`/ratings/course/${code}${term ? `?term=${term}` : ""}`} class="btn btn-quiet">
          All ratings of {code}
        </a>
        {isPerson(name) && (
          <a
            href={`/ratings/professor?${new URLSearchParams({ name, ...inTerm(term) })}`}
            class="btn btn-quiet"
          >
            All ratings of this professor
          </a>
        )}
      </div>
      <div class="mt-6 grid items-start gap-6 lg:grid-cols-2">
        <PublicScores criteria={criteriaOf(name)} scores={found.scores} />
        <section class="panel">
          <h2 class="text-lg font-bold">Your rating</h2>
          {canRate ? (
            <>
              <p id="scale" class="mt-1 text-ink-soft">
                From 1 (lowest) to 10 (highest). For difficulty, 10 is the hardest.
              </p>
              <RatingForm pairing={pairing} user={user.id} own={found.own} />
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
                <PairingFields pairing={pairing} user={user.id} />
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
    "user",
    "code",
    "name",
    "term",
    "teaching",
    "attitude",
    "difficulty",
  ]);
  if (fields && fields.user !== String(user.id)) return otherAccount(c);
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
  const fields = await formFields(c, ["user", "code", "name", "term"]);
  if (fields && fields.user !== String(c.get("user").id)) return otherAccount(c);
  const pairing = fields && parsePairing(fields);
  if (!pairing) return badRequest(c);
  await deleteRating(c.env.DB, c.get("user").id, pairing.code, pairing.name);
  // Without the viewer's rating an old pairing may be gone, and its page with it.
  const gone = (await findPairing(c, pairing)) instanceof Response;
  return c.redirect(gone ? "/ratings" : pairingUrl(pairing), 303);
});
