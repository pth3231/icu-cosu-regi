import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { guard, requireUserPage } from "../auth/session";
import { deleteRules, listRules, type RuleRow, saveRules } from "../db/grad-rules";
import type { Env } from "../env";
import { type Line, type Part, parseRules, type Rules } from "../grad/rules";
import { codesOfMajor, type Majors, validateMajors } from "../timetable/majors";
import { currentTerm, jstDate } from "../timetable/terms";
import { Layout } from "../views/layout";
import { SignInAgain } from "../views/sign-in-again";
import { adminOnly } from "./admin";

const MAX_BODY = 64 * 1024;
const MAX_FORM = 256 * 1024; // quotes and commas grow to three characters in a form
const MAX_SOURCE = 300;
const MAX_SHOWN = 20; // one wrong list can give thousands of errors
const LAST_YEAR = 2100;
const FORM = /^application\/x-www-form-urlencoded\b/i;
const FIELDS = ["intent", "body", "source", "major", "into", "confirm"];

const isYear = (text: string) => /^\d{4}$/.test(text) && +text >= 2008 && +text <= LAST_YEAR;
const savedOn = (row: RuleRow) => jstDate(Date.parse(`${row.updatedAt.replace(" ", "T")}Z`));
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const adminRules = new Hono<Env>();

/** A short page for a request that cannot be answered. */
const refuse = (c: Context<Env>, status: ContentfulStatusCode, title: string, text: string) =>
  c.html(
    <Layout title={title} user={c.get("user")} tab="role">
      <h1 class="text-2xl font-bold tracking-tight">{title}</h1>
      <p class="mt-2 text-ink-soft">{text}</p>
      <a href="/admin/rules" class="btn btn-primary mt-5">
        Back to graduation rules
      </a>
    </Layout>,
    status,
  );

const Done = ({ text }: { text: string }) => (
  <p role="status" class="mt-4 rounded-2xl bg-sunken px-4 py-3 font-medium">
    {text}
  </p>
);

adminRules.get("/", requireUserPage, adminOnly, async (c) => {
  const rows = await listRules(c.env.DB);
  const last = rows.at(-1)?.entryYear;
  const next = last ? last + 1 : Number(currentTerm(jstDate(Date.now())).slice(0, 4));
  const deleted = c.req.query("deleted") ?? "";
  return c.html(
    <Layout title="Graduation rules" user={c.get("user")} tab="role">
      <h1 class="text-2xl font-bold tracking-tight">Graduation rules</h1>
      <p class="mt-1 text-ink-soft">Each entry year has its own rules.</p>
      {isYear(deleted) && !rows.some((r) => r.entryYear === Number(deleted)) && (
        <Done text={`Rules for ${deleted} deleted.`} />
      )}
      <div class="mt-6 grid items-start gap-6 lg:grid-cols-[1.6fr_1fr]">
        {rows.length === 0 ? (
          <p class="panel">No rules yet.</p>
        ) : (
          <ul class="flex min-w-0 flex-col gap-4">
            {rows.map((r) => (
              <li class="panel flex items-center justify-between gap-4">
                <div class="min-w-0">
                  <h2 class="font-semibold">{r.entryYear}</h2>
                  <p class="text-sm text-ink-soft">Saved on {savedOn(r)}</p>
                  <a href={r.sourceUrl} class="wrap-anywhere block py-3 text-sm underline">
                    <span class="sr-only">Source: </span>
                    {r.sourceUrl}
                  </a>
                </div>
                <a href={`/admin/rules/${r.entryYear}`} class="btn btn-quiet">
                  Edit <span class="sr-only">{r.entryYear}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
        <form action="/admin/rules/open" class="panel flex flex-col gap-4">
          <h2 class="text-lg font-semibold">Add a year</h2>
          <label class="font-medium">
            Entry year
            <input
              name="year"
              type="number"
              min="2008"
              max={LAST_YEAR}
              value={Math.min(next, LAST_YEAR)}
              required
              class="field mt-1 font-normal"
            />
          </label>
          <label class="font-medium">
            Copy from
            <select name="from" class="field mt-1 font-normal">
              {[...rows].reverse().map((r) => (
                <option value={String(r.entryYear)}>{r.entryYear}</option>
              ))}
              <option value="">Nothing, start empty</option>
            </select>
          </label>
          <button type="submit" class="btn btn-primary">
            Open
          </button>
        </form>
      </div>
    </Layout>,
  );
});

adminRules.get("/open", requireUserPage, adminOnly, (c) => {
  const year = c.req.query("year") ?? "";
  const from = c.req.query("from") ?? "";
  if (!isYear(year) || (from !== "" && !isYear(from))) {
    return refuse(c, 400, "Unknown year", `Choose a year from 2008 to ${LAST_YEAR}.`);
  }
  return c.redirect(`/admin/rules/${year}${from && `?from=${from}`}`, 303);
});

/** The imported course lists of the majors, or null when there is no usable file. */
async function loadMajors(c: Context<Env>): Promise<Majors | null> {
  const file = await c.env.ASSETS.fetch(new URL("/catalog/majors.json", c.req.url));
  if (file.status === 404) return null;
  const checked = validateMajors(await file.json().catch(() => null));
  if (checked.ok) return checked.data;
  console.error(`majors.json cannot be used: ${checked.errors[0]}`);
  return null;
}

const lineText = ({ label, min, match }: Line) => {
  const from = [
    ...(match.prefixes.length > 0 ? [`${match.prefixes.join(", ")} courses`] : []),
    ...(match.codes.length > 0 ? [plural(match.codes.length, "listed course")] : []),
  ];
  return `${label}: ${plural(min, "credit")} from ${from.join(" and ") || "no courses yet"}`;
};
const partText = (p: Part) => `${p.foundation} foundation, ${p.area} area, ${p.thesis} thesis`;

const Summary = ({ rules }: { rules: Rules }) => {
  const { single, majorMinor, double } = rules.patterns;
  const rows: [string, string[]][] = [
    ["Total", [plural(rules.total, "credit")]],
    ["Required", [rules.required.join(", ") || "No courses yet"]],
    ["Senior thesis", [rules.thesis.join(", ") || "No courses yet"]],
    ["Everyone", rules.lines.map(lineText)],
    ...rules.tracks.map((t): [string, string[]] => [t.name, t.lines.map(lineText)]),
    ["Foundation, all majors", [plural(rules.foundation.min, "credit")]],
    ["One major", single.map(partText)],
    ["Major and minor", majorMinor.map(partText)],
    ["Double major", double.map(partText)],
    ...rules.majors.map((m): [string, string[]] => [
      m.name,
      [`${m.foundation.length} foundation, ${plural(m.area.length, "area course")}`],
    ]),
  ];
  return (
    <table class="w-full text-left text-sm">
      <thead class="sr-only">
        <tr>
          <th scope="col">Part</th>
          <th scope="col">Rule</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([name, texts]) => (
          <tr class="border-t border-line align-top">
            <th scope="row" class="wrap-anywhere w-2/5 py-2 pr-4 font-semibold">
              {name}
            </th>
            <td class="wrap-anywhere py-2">
              {texts.length === 0 ? "Nothing to check" : texts.map((t) => <p>{t}</p>)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
};

type Problem = { field: "body" | "source" | "major" | "into"; text: string };
type Typed = { body: string; source: string; major?: string; into?: string };

const editor = (
  c: Context<Env>,
  year: number,
  /** The year's saved rules, when there are any. */
  saved: RuleRow | undefined,
  majors: Majors | null,
  { body, source, major, into }: Typed,
  {
    done,
    errors = [],
    signedOut = false,
    failed = false,
  }: { done?: string; errors?: Problem[]; signedOut?: boolean; failed?: boolean } = {},
) => {
  const savedRules = saved && parseRules(saved.body);
  const typedRules = majors && readRules(body); // only the add-major form needs them
  const targets = (
    typedRules && "rules" in typedRules ? typedRules : savedRules?.ok ? savedRules : null
  )?.rules.majors;
  const described = (field: Problem["field"]) => ({
    id: field,
    "aria-invalid": errors.some((e) => e.field === field) ? ("true" as const) : undefined,
    "aria-describedby": errors.some((e) => e.field === field) ? "errors" : undefined,
  });
  return c.html(
    <Layout title={`Rules for ${year}`} user={c.get("user")} tab="role">
      <a href="/admin/rules" class="inline-flex min-h-11 items-center underline underline-offset-4">
        All years
      </a>
      <h1 class="text-2xl font-bold tracking-tight">Rules for {year}</h1>
      {done && <Done text={done} />}
      {signedOut && <SignInAgain />}
      {failed && (
        <p role="alert" class="tt-error">
          Nothing was saved. The server had a problem. Your text is still here: try again in a
          moment.
        </p>
      )}
      {errors.length > 0 && (
        <div role="alert" id="errors" class="tt-error">
          <p>Nothing was saved. Correct this:</p>
          <ul>
            {errors.slice(0, MAX_SHOWN).map((e) => (
              <li>
                <a
                  href={`#${e.field}`}
                  class="wrap-anywhere inline-flex min-h-11 items-center underline underline-offset-4"
                >
                  {e.text}
                </a>
              </li>
            ))}
          </ul>
          {errors.length > MAX_SHOWN && <p>and {errors.length - MAX_SHOWN} more</p>}
        </div>
      )}
      <div class="mt-6 grid items-start gap-6 lg:grid-cols-[1.6fr_1fr]">
        {/* No autocomplete: on Back or reload the browser would put old text over the saved rules. */}
        <form
          method="post"
          action={`/admin/rules/${year}`}
          autocomplete="off"
          class="panel flex min-w-0 flex-col gap-4"
        >
          <label class="font-medium">
            Source (a link that starts with https://)
            <input
              name="source"
              value={source}
              inputmode="url"
              class="field mt-1 font-normal"
              {...described("source")}
            />
          </label>
          <label class="font-medium">
            Rules (JSON text, at most 64 KB)
            <textarea
              name="body"
              rows={24}
              maxlength={MAX_BODY}
              spellcheck={false}
              autocapitalize="off"
              class="field mt-1 block font-mono font-normal"
              {...described("body")}
            >
              {/* The browser drops one line break after the tag, so the text's own first one stays. */}
              {`\n${body}`}
            </textarea>
          </label>
          <button type="submit" name="intent" value="save" class="btn btn-primary">
            Save
          </button>
          {majors && targets && targets.length > 0 && (
            <fieldset class="mt-4 flex min-w-0 flex-col gap-4">
              <legend class="text-lg font-semibold">Add the courses of a major</legend>
              <p id="add-hint" class="text-ink-soft">
                Adds 100-level courses to foundation, and 200 and 300-level courses to area, in the
                text above. Nothing is removed or saved. Course list of {majors.updated}.
              </p>
              <label class="font-medium">
                Courses of
                <select name="major" class="field mt-1 font-normal" {...described("major")}>
                  <option value="">Choose a major</option>
                  {majors.majors.map((m) => (
                    <option value={m.id} selected={m.id === major}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
              <label class="font-medium">
                Add to
                <select name="into" class="field mt-1 font-normal" {...described("into")}>
                  <option value="">Choose a major of these rules</option>
                  {targets.map((m) => (
                    <option value={m.id} selected={m.id === into}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="submit"
                name="intent"
                value="add-major"
                class="btn btn-quiet"
                aria-describedby="add-hint"
              >
                Add courses
              </button>
            </fieldset>
          )}
        </form>
        {saved && (
          <div class="flex min-w-0 flex-col gap-6">
            <section class="panel">
              <h2 class="text-lg font-semibold">Saved rules</h2>
              <p class="mb-3 text-sm text-ink-soft">Saved on {savedOn(saved)}</p>
              {savedRules?.ok ? (
                <Summary rules={savedRules.rules} />
              ) : (
                <p class="font-medium text-danger">
                  The saved rules cannot be read. Students see no result for this year.
                </p>
              )}
            </section>
            <form method="post" action={`/admin/rules/${year}`} class="panel">
              <h2 class="text-lg font-semibold">Delete</h2>
              <p class="mt-1 text-ink-soft">
                Students of this year then see no result. This cannot be undone.
              </p>
              <label class="flex min-h-11 items-center gap-3">
                <input
                  type="checkbox"
                  name="confirm"
                  value="yes"
                  required
                  class="size-5 flex-none"
                />
                Yes, delete the rules for {year}
              </label>
              <button type="submit" name="intent" value="delete" class="btn btn-quiet mt-2">
                Delete
              </button>
            </form>
          </div>
        )}
      </div>
    </Layout>,
    signedOut ? 401 : failed ? 500 : errors.length > 0 ? 422 : 200,
  );
};

adminRules.get("/:year", requireUserPage, adminOnly, async (c) => {
  const year = c.req.param("year");
  if (!isYear(year)) return c.notFound();
  const [rows, majors] = await Promise.all([listRules(c.env.DB), loadMajors(c)]);
  const find = (y: string) => rows.find((r) => r.entryYear === Number(y));
  const saved = find(year);
  const from = c.req.query("from");
  const copied = from === undefined ? undefined : find(from);
  if (from !== undefined && !copied) return c.notFound();
  // A saved year keeps its own rules, whatever the address says.
  const shown = saved ?? copied;
  const done =
    copied && saved
      ? `${year} already has rules. Nothing was copied.`
      : copied
        ? `Copied from ${copied.entryYear}. Not saved yet: check it, then press Save.`
        : c.req.query("done") === "saved" && saved
          ? "Rules saved."
          : undefined;
  const typed = { body: shown?.body ?? "", source: shown?.sourceUrl ?? "" };
  return editor(c, Number(year), saved, majors, typed, { done });
});

const checkSource = (source: string): Problem[] =>
  source.length <= MAX_SOURCE && /^https:\/\/[^\s\p{Cc}]+$/u.test(source) && URL.canParse(source)
    ? []
    : [
        {
          field: "source",
          text: `The source must be a link that starts with https:// and has at most ${MAX_SOURCE} characters.`,
        },
      ];

/** A name used twice in one object of valid JSON. The parser would keep the last and drop the rest. */
function repeatedName(json: string): string | undefined {
  const open: Set<string>[] = [];
  for (const [token, text, colon] of json.matchAll(/("[^"\\]*(?:\\.[^"\\]*)*")(\s*:)?|[{}]/g)) {
    if (token === "{") open.push(new Set());
    else if (token === "}") open.pop();
    else if (text && colon) {
      const name: string = JSON.parse(text); // the same name can be written with escapes
      if (open.at(-1)?.has(name)) return name;
      open.at(-1)?.add(name);
    }
  }
}

/** The rules in the text box. The size is counted in bytes; the table's own limit counts characters. */
function readRules(body: string): { rules: Rules } | { errors: Problem[] } {
  if (new TextEncoder().encode(body).length > MAX_BODY) {
    return { errors: [{ field: "body", text: "The rules can have at most 64 KB of text." }] };
  }
  const parsed = parseRules(body);
  const twice = parsed.ok ? repeatedName(body) : undefined;
  if (twice !== undefined) {
    const text = `"${twice}" is there twice in the same { }. Keep one.`;
    return { errors: [{ field: "body", text }] };
  }
  if (parsed.ok) return parsed;
  return { errors: parsed.errors.map((text) => ({ field: "body", text })) };
}

const saveProblems = ({ body, source }: Typed): Problem[] => {
  const read = readRules(body);
  return [...checkSource(source), ...("errors" in read ? read.errors : [])];
};

/** The typed rules with a major's courses added, or why that cannot be done. */
function addMajor(typed: Typed, majors: Majors | null) {
  const read = readRules(typed.body);
  if ("errors" in read) return read;
  if (!majors) {
    const text = "There are no imported course lists to add from.";
    return { errors: [{ field: "body", text }] satisfies Problem[] };
  }
  const target = read.rules.majors.find((m) => m.id === typed.into);
  const errors: Problem[] = [];
  if (!majors.majors.some((m) => m.id === typed.major))
    errors.push({ field: "major", text: "Choose the major to take courses from." });
  if (!target) errors.push({ field: "into", text: "Choose the major to add the courses to." });
  if (!target || errors.length > 0) return { errors };

  const codes = codesOfMajor(majors, typed.major ?? "");
  const foundation = codes.foundation.filter((code) => !target.foundation.includes(code));
  const area = codes.area.filter((code) => !target.area.includes(code));
  target.foundation.push(...foundation);
  target.area.push(...area);
  // One line per code list. A line break in the output is never inside a text, so none is changed.
  const body = JSON.stringify(read.rules, null, 1).replace(/\[[^[\]{}]*\]/g, (list) =>
    list.replace(/\n\s*/g, ""),
  );
  return {
    body,
    done: `Added ${plural(foundation.length + area.length, "course")} to ${target.name}. Not saved yet.`,
  };
}

type Post = { intent: "delete" } | { intent: "save" | "add-major"; typed: Typed };

/** The posted form, or null when it is not one of this page's three. */
async function readPost(c: Context<Env>): Promise<Post | null> {
  const isForm = FORM.test(c.req.header("content-type") ?? "");
  const form = new URLSearchParams(isForm ? await c.req.text() : "");
  const names = [...form.keys()];
  if (!names.every((n, i) => FIELDS.includes(n) && names.indexOf(n) === i)) return null;
  const intent = form.get("intent");
  if (intent === "delete") return form.get("confirm") === "yes" ? { intent } : null;
  const body = form.get("body");
  const source = form.get("source");
  if ((intent !== "save" && intent !== "add-major") || body === null || source === null)
    return null;
  return {
    intent,
    typed: {
      body: body.replaceAll("\r\n", "\n"), // a browser sends every line break as two characters
      source: source.trim(),
      major: form.get("major") ?? "",
      into: form.get("into") ?? "",
    },
  };
}

const formLimit = bodyLimit({
  maxSize: MAX_FORM,
  onError: (c) => refuse(c, 413, "Too much text", "Nothing was saved. Shorten the rules."),
});
const requireUserKeepTyped = guard(async (c) => {
  const year = c.req.param("year") ?? "";
  if (!isYear(year)) return c.notFound();
  const post = await readPost(c);
  return post && post.intent !== "delete"
    ? editor(c, Number(year), undefined, null, post.typed, { signedOut: true })
    : c.text("Sign in required", 401);
});

adminRules.post("/:year", formLimit, requireUserKeepTyped, adminOnly, async (c) => {
  const param = c.req.param("year");
  if (!isYear(param)) return c.notFound();
  const year = Number(param);
  const post = await readPost(c);
  if (!post) return refuse(c, 400, "Nothing was changed", "Open the year again and retry.");
  if (post.intent === "delete") {
    const deleted = await deleteRules(c.env.DB, year);
    return deleted ? c.redirect(`/admin/rules?deleted=${year}`, 303) : c.notFound();
  }
  const { intent, typed } = post;
  const errors = intent === "save" ? saveProblems(typed) : [];
  try {
    if (intent === "save" && errors.length === 0) {
      // shortcut: the last save wins, compare the saved date first when there is a second admin.
      await saveRules(c.env.DB, year, typed.body, typed.source);
      return c.redirect(`/admin/rules/${year}?done=saved`, 303);
    }
    const [rows, majors] = await Promise.all([listRules(c.env.DB), loadMajors(c)]);
    const result = intent === "save" ? { errors } : addMajor(typed, majors);
    const saved = rows.find((r) => r.entryYear === year);
    return editor(c, year, saved, majors, { ...typed, ...result }, result);
  } catch (err) {
    // The app's error page would lose the typed text.
    const cause = err instanceof Error ? err.message : String(err);
    console.error(`${c.req.method} ${c.req.path}: rules not saved: ${cause.slice(0, 300)}`);
    return editor(c, year, undefined, null, typed, { failed: true });
  }
});
