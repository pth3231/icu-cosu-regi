import type { Context } from "hono";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Child } from "hono/jsx";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { guard, requireUser, requireUserPage } from "../auth/session";
import {
  addComment,
  addReply,
  type Comment,
  deletePost,
  discussedPairings,
  flagPost,
  listComments,
  type Post,
  placeOf,
} from "../db/posts";
import { linkedName } from "../db/professor-names";
import {
  deleteRating,
  type Group,
  groupRatings,
  ownRatings,
  type PairingRatings,
  saveRating,
} from "../db/ratings";
import type { User } from "../db/users";
import type { Env } from "../env";
import {
  type Criterion,
  cleanBody,
  FLAG_REASONS,
  type FlagReason,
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
import { HOME, MessagePage } from "../views/message";
import { SignInAgain } from "../views/sign-in-again";

const MAX_BODY = 16 * 1024;
const CODE = /^[A-Z0-9]{1,10}$/;
const TERM = /^\d{4}[SAW]$/;
const POST_ID = /^\d{1,16}$/;
const PAGE = /^([1-9]\d{0,2}|1000)$/;
const MAX_POST = 1000;
const FORM = /^application\/x-www-form-urlencoded\b/i;
const LABEL: Record<Criterion, string> = {
  teaching: "Teaching",
  attitude: "Attitude",
  difficulty: "Difficulty",
};

type Pairing = { code: string; name: string; term?: string };
type Fields = Record<string, unknown>;

export const ratings = new Hono<Env>();

const pairingUrl = (pairing: Pairing, page = 1) =>
  `/ratings/pairing?${new URLSearchParams({ ...pairing, ...(page > 1 && { page: String(page) }) })}`;
/** Keeps the chosen term in a link, when there is one. */
const inTerm = (term?: string): Record<string, string> => (term ? { term } : {});

const refuse = (
  c: Context<Env>,
  status: ContentfulStatusCode,
  title: string,
  text: string,
  back = HOME,
) => c.html(<MessagePage title={title} text={text} user={c.get("user")} link={back} />, status);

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
  // One pairing that is found already needs no other source.
  if (group.code !== undefined && group.name !== undefined && rated.length) return known;
  const [discussed, loaded] = await Promise.all([
    discussedPairings(c.env.DB, group),
    loadCatalog(c.env.ASSETS, c.req.url, term),
  ]);
  const inCatalog = loaded.ok ? listed(loaded.catalog.courses, group) : [];
  const key = (p: { code: string; name: string }) => `${p.code} ${p.name}`;
  const have = new Set(rated.map(key));
  const unrated = [...new Map([...inCatalog, ...discussed].map((p) => [key(p), p])).values()]
    .filter((p) => !have.has(key(p)))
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

/** The account a form is made for. A string is what a refused form sent. */
type Owner = number | string;
const UserField = ({ user }: { user: Owner }) => (
  <input type="hidden" name="user" value={String(user)} />
);

const PairingFields = ({ pairing, user }: { pairing: Pairing; user: Owner }) => (
  <>
    <UserField user={user} />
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

const PostForm = ({
  action,
  label,
  submit,
  user,
  pairing,
  text = "",
  badge = false,
  name,
  showName = false,
}: {
  action: string;
  label: string;
  submit: string;
  user: Owner;
  pairing?: Pairing;
  text?: string;
  /** Whether the post will show the Professor badge. */
  badge?: boolean;
  /** The name that the writer may show, set by the admin. */
  name?: string | null;
  /** Whether a refused form asked for the name. */
  showName?: boolean;
}) => (
  <form method="post" action={action} class="grid gap-3">
    <p class="text-sm text-ink-soft">
      Your instructor can read this. Do not include details that identify you. The way you write can
      also give you away.
      {badge &&
        ` Your reply shows a Professor badge and no name${name ? ", unless you choose to show it" : ""}. Few professors have an account here, so readers may guess who you are.`}
    </p>
    {pairing ? <PairingFields pairing={pairing} user={user} /> : <UserField user={user} />}
    <label class="font-medium">
      {label}
      <textarea name="body" required maxlength={MAX_POST} rows={4} class="field mt-1 font-normal">
        {text}
      </textarea>
    </label>
    {(name || showName) && (
      // No autocomplete: a browser that restores a form must not tick this for another reply.
      <label class="flex min-h-11 items-center gap-3">
        <input
          type="checkbox"
          name="showName"
          value="yes"
          checked={showName}
          autocomplete="off"
          class="size-5 flex-none accent-ink"
        />
        <span class="min-w-0 wrap-anywhere">Show my name on this reply{name && `: ${name}`}</span>
      </label>
    )}
    <button type="submit" class="btn btn-primary">
      {submit}
    </button>
  </form>
);

type CommentFormProps = { user: Owner; pairing: Pairing; text?: string };
const CommentForm = ({ user, pairing, text }: CommentFormProps) => (
  <PostForm
    action="/ratings/comments"
    label="Your comment"
    submit="Post your comment"
    user={user}
    pairing={pairing}
    text={text}
  />
);

type ReplyFormProps = {
  user: Owner;
  id: number;
  text?: string;
  badge?: boolean;
  name?: string | null;
  showName?: boolean;
};
const ReplyForm = ({ id, ...rest }: ReplyFormProps) => (
  <PostForm
    action={`/ratings/posts/${id}/reply`}
    label="Your reply"
    submit="Post your reply"
    {...rest}
  />
);

const monthText = (month: string) =>
  new Date(`${month}-01`).toLocaleDateString("en", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

const Report = ({ post, kind }: { post: Post; kind: string }) =>
  post.reported ? (
    <p class="py-3 text-sm text-ink-soft">You reported this {kind}</p>
  ) : (
    <details>
      <summary class="w-fit py-3 font-medium">Report this {kind}</summary>
      <form method="post" action={`/ratings/posts/${post.id}/flag`} class="grid gap-3">
        <p class="text-ink-soft">
          The admin decides whether to hide it. No one is told who reported it.
        </p>
        <label class="font-medium">
          Reason
          <select name="reason" required class="field mt-1 font-normal">
            <option value="">Choose a reason</option>
            {Object.entries(FLAG_REASONS).map(([value, text]) => (
              <option value={value}>{text}</option>
            ))}
          </select>
        </label>
        <button type="submit" class="btn btn-quiet">
          Report this {kind} now
        </button>
      </form>
    </details>
  );

const PostText = ({ post, user }: { post: Post; user: number }) => {
  const kind = post.parentId === null ? "comment" : "reply";
  if (post.state === "removed") return <p class="text-ink-soft">Removed by its author</p>;
  return (
    <>
      <p class="text-sm text-ink-soft">
        {post.asProfessor === 1 && (
          <span class="rounded-full bg-sunken px-2 py-1 font-medium text-ink">Professor</span>
        )}{" "}
        {post.shownName && (
          <>
            <span class="font-medium text-ink wrap-anywhere">{post.shownName}</span>,{" "}
          </>
        )}
        {monthText(post.month)}
        {post.mine === 1 && `, your ${kind}`}
      </p>
      {post.state === "hidden" ? (
        <p class="mt-1 text-ink-soft">Hidden by the admin</p>
      ) : (
        <p class="mt-1 whitespace-pre-wrap wrap-anywhere">{post.body}</p>
      )}
      {post.mine === 1 && (
        <details>
          <summary class="w-fit py-3 font-medium">Delete your {kind}</summary>
          <form method="post" action={`/ratings/posts/${post.id}/delete`}>
            <UserField user={user} />
            <p class="text-ink-soft">This cannot be undone.</p>
            <button type="submit" class="btn btn-quiet mt-2">
              Delete your {kind} now
            </button>
          </form>
        </details>
      )}
      {post.mine === 0 && post.state === "visible" && <Report post={post} kind={kind} />}
    </>
  );
};

type CommentItemProps = { comment: Comment; user: User; name: string | null };
const CommentItem = ({ comment, user, name }: CommentItemProps) => (
  <li id={`p${comment.id}`} class="panel scroll-mt-20">
    <PostText post={comment} user={user.id} />
    {comment.replies.length > 0 && (
      <ul class="mt-3 grid gap-4 pl-5" aria-label="Replies">
        {comment.replies.map((reply) => (
          <li>
            <PostText post={reply} user={user.id} />
          </li>
        ))}
      </ul>
    )}
    {comment.takesReplies && (
      <details>
        <summary class="w-fit py-3 font-medium">Reply to this comment</summary>
        <ReplyForm user={user.id} id={comment.id} badge={user.role === "professor"} name={name} />
      </details>
    )}
  </li>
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
  const query = c.req.query();
  const pairing = parsePairing(query);
  if (!pairing || !PAGE.test(query.page ?? "1")) return badRequest(c);
  const found = await findPairing(c, pairing);
  if (found instanceof Response) return found;
  const page = Number(query.page ?? 1);
  const { comments, more } = await listComments(c.env.DB, user.id, pairing, page);
  const { code, name, term } = pairing;
  const canRate = user.role !== "professor";
  const linked = canRate ? null : await linkedName(c.env.DB, user.id);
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
        <div class="grid gap-6">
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
        <section id="comments" class="scroll-mt-20">
          <h2 class="text-lg font-bold">Comments</h2>
          <p class="mt-1 text-ink-soft">
            Students and professors can reply. Names are not shown, unless a professor chooses to
            show theirs. The Professor badge does not mean the instructor of this class.
          </p>
          {canRate ? (
            <div class="panel mt-3">
              <CommentForm user={user.id} pairing={pairing} />
            </div>
          ) : (
            <p class="mt-3">Professors can reply, but cannot start a comment.</p>
          )}
          {comments.length === 0 ? (
            <p class="panel mt-4">{page === 1 ? "No comments yet" : "No more comments"}</p>
          ) : (
            <ul class="mt-4 grid gap-4">
              {comments.map((comment) => (
                <CommentItem comment={comment} user={user} name={linked} />
              ))}
            </ul>
          )}
          <div class="mt-4 flex flex-wrap gap-2">
            {page > 1 && (
              <a href={`${pairingUrl(pairing, page - 1)}#comments`} class="btn btn-quiet">
                Newer comments
              </a>
            )}
            {more && page < 1000 && (
              <a href={`${pairingUrl(pairing, page + 1)}#comments`} class="btn btn-quiet">
                Older comments
              </a>
            )}
          </div>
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

/** A post that was not saved: why, and its form again with the typed text. */
const keepTyped = (c: Context<Env>, status: ContentfulStatusCode, why: Child, form: Child) =>
  c.html(
    <Layout title="Nothing was saved" user={c.get("user")}>
      <h1 class="text-2xl font-bold tracking-tight">Nothing was saved</h1>
      <div class="mt-2 grid max-w-prose gap-4">
        {why}
        {form}
      </div>
    </Layout>,
    status,
  );
const BAD_TEXT = (
  <p>Write 1 to {MAX_POST} characters, without control characters. Correct the text and send it.</p>
);
const DAILY_LIMIT = (
  <p>You have reached the daily limit for comments and replies. Copy your text for tomorrow.</p>
);
/** The account and the text of a comment or a reply. */
const typed = ({ user, body }: Fields) =>
  typeof user === "string" && typeof body === "string" ? { user, text: body } : null;

async function commentFields(c: Context<Env>) {
  const fields = await formFields(c, ["user", "code", "name", "term", "body"]);
  const pairing = fields && parsePairing(fields);
  const sent = fields && typed(fields);
  return pairing && sent ? { ...sent, pairing } : null;
}
const requireUserComment = guard(async (c) => {
  const sent = await commentFields(c);
  if (!sent) return c.text("Sign in required", 401);
  return keepTyped(c, 401, <SignInAgain />, <CommentForm {...sent} />);
});

ratings.post("/comments", limitBody, requireUserComment, async (c) => {
  const user = c.get("user");
  const sent = await commentFields(c);
  if (!sent) return badRequest(c);
  const form = <CommentForm {...sent} />;
  if (sent.user !== String(user.id)) return keepTyped(c, 403, <SignInAgain otherAccount />, form);
  if (user.role === "professor") {
    return refuse(c, 403, "Nothing was saved", "Professors can reply, but cannot start a comment.");
  }
  const { pairing } = sent;
  const body = cleanBody(sent.text, MAX_POST);
  if (body === null) return keepTyped(c, 400, BAD_TEXT, form);
  const found = await findPairing(c, pairing);
  if (found instanceof Response) {
    const why = (
      <p>This class is not listed, or the course list cannot be read. Try again later.</p>
    );
    return keepTyped(c, found.status as ContentfulStatusCode, why, form);
  }
  const id = await addComment(c.env.DB, user.id, pairing, body);
  if (id === "limit") return keepTyped(c, 429, DAILY_LIMIT, form);
  const place = await placeOf(c.env.DB, id);
  return c.redirect(`${pairingUrl(pairing, place?.page)}#p${id}`, 303);
});

/** The id in the address, or null. */
const postId = (c: Context<Env>) => {
  const id = c.req.param("id") ?? "";
  return POST_ID.test(id) ? Number(id) : null;
};
async function replyFields(c: Context<Env>) {
  const id = postId(c);
  const fields = await formFields(c, ["user", "body", "showName"]);
  const sent = fields && typed(fields);
  const showName = fields?.showName === "yes";
  if (id === null || !sent || (fields?.showName !== undefined && !showName)) return null;
  return { ...sent, id, showName };
}
const requireUserReply = guard(async (c) => {
  const sent = await replyFields(c);
  if (!sent) return c.text("Sign in required", 401);
  return keepTyped(c, 401, <SignInAgain />, <ReplyForm {...sent} />);
});

ratings.post("/posts/:id/reply", limitBody, requireUserReply, async (c) => {
  const user = c.get("user");
  const sent = await replyFields(c);
  if (!sent) return badRequest(c);
  if (sent.user !== String(user.id)) {
    return keepTyped(c, 403, <SignInAgain otherAccount />, <ReplyForm {...sent} />);
  }
  const badge = user.role === "professor";
  const linked = badge ? await linkedName(c.env.DB, user.id) : null;
  if (sent.showName && !linked) {
    const why = <p>Your account has no name to show. You can send the reply without a name.</p>;
    return keepTyped(c, 400, why, <ReplyForm {...sent} badge={badge} showName={false} />);
  }
  const form = <ReplyForm {...sent} badge={badge} name={linked} />;
  const body = cleanBody(sent.text, MAX_POST);
  if (body === null) return keepTyped(c, 400, BAD_TEXT, form);
  const id = await addReply(c.env.DB, user.id, sent.id, body, sent.showName);
  if (id === "limit") return keepTyped(c, 429, DAILY_LIMIT, form);
  const place = id === "missing" ? null : await placeOf(c.env.DB, id);
  if (!place) {
    const why = <p>The comment is gone or takes no more replies. Your text is below.</p>;
    return keepTyped(c, 404, why, form);
  }
  const { code, name, page, commentId } = place;
  return c.redirect(`${pairingUrl({ code, name }, page)}#p${commentId}`, 303);
});

ratings.post("/posts/:id/delete", requireUser, limitBody, async (c) => {
  const fields = await formFields(c, ["user"]);
  if (fields && fields.user !== String(c.get("user").id)) return otherAccount(c);
  const id = postId(c);
  if (id === null || !fields) return badRequest(c);
  const place = (await deletePost(c.env.DB, c.get("user").id, id)) && (await placeOf(c.env.DB, id));
  if (!place) return refuse(c, 404, "Not found", "You have no such comment or reply.");
  const { code, name, page, commentId } = place;
  // Without this post an old pairing may be gone, and its page with it.
  const gone = (await findPairing(c, { code, name })) instanceof Response;
  return c.redirect(gone ? "/ratings" : `${pairingUrl({ code, name }, page)}#p${commentId}`, 303);
});

const isReason = (v: unknown): v is FlagReason =>
  typeof v === "string" && Object.hasOwn(FLAG_REASONS, v);

ratings.post("/posts/:id/flag", requireUser, limitBody, async (c) => {
  const fields = await formFields(c, ["reason"]);
  const id = postId(c);
  if (id === null || !isReason(fields?.reason)) return badRequest(c);
  const done = await flagPost(c.env.DB, c.get("user").id, id, fields.reason);
  const place = await placeOf(c.env.DB, id);
  if (done === "missing" || !place) {
    return refuse(c, 404, "Not found", "This comment or reply is no longer shown.");
  }
  const { code, name, page, commentId } = place;
  const href = `${pairingUrl({ code, name }, page)}#p${commentId}`;
  if (done === "limit") {
    const text = "You have reached the daily limit for reports. Try again tomorrow.";
    return refuse(c, 429, "Nothing was sent", text, { href, text: `Back to ${code}` });
  }
  return c.redirect(href, 303);
});
