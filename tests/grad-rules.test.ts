import { describe, expect, it } from "vitest";
import { parseRules, type Rules } from "../src/grad/rules";

// Made up, apart from the numbers.
const RULES: Rules = {
  total: 130,
  required: ["GEX001"],
  thesis: ["STH391"],
  lines: [{ id: "pe", label: "Health", min: 2, match: { codes: ["SPT101"], prefixes: ["HPE"] } }],
  tracks: [
    {
      id: "ela3",
      name: "English",
      lines: [{ id: "ge", label: "General", min: 18, match: { codes: [], prefixes: ["GEN"] } }],
    },
    {
      id: "jlp35",
      name: "Japanese",
      lines: [{ id: "ge", label: "General", min: 12, match: { codes: [], prefixes: ["GEN"] } }],
    },
    { id: "other", name: "Another", lines: [] },
  ],
  foundation: { min: 18, codes: ["NSF101"] },
  patterns: {
    single: [{ foundation: 6, area: 21, thesis: 9 }],
    majorMinor: [
      { foundation: 6, area: 21, thesis: 9 },
      { foundation: 6, area: 15, thesis: 0 },
    ],
    double: [
      { foundation: 6, area: 21, thesis: 9 },
      { foundation: 6, area: 30, thesis: 0 },
    ],
  },
  majors: [
    { id: "bio", name: "Biology", foundation: ["BIO101"], area: ["BIO201"] },
    { id: "chem", name: "Chemistry", foundation: [], area: [] },
  ],
};

/** The rules as text with one value replaced, such as "lines.0.min". Undefined removes the key. */
function put(path: string, value: unknown): string {
  const rules: unknown = structuredClone(RULES);
  const keys = path.split(".");
  const last = keys.pop() ?? "";
  let at = rules as Record<string, unknown>;
  for (const k of keys) at = at[k] as Record<string, unknown>;
  at[last] = value;
  return JSON.stringify(rules);
}

function expectRefused(text: string) {
  const r = parseRules(text);
  expect(r.ok).toBe(false);
  if (r.ok) return;
  expect(r.errors.length).toBeGreaterThan(0);
  for (const e of r.errors) expect(e).toMatch(/\S/);
}
const expectAccepted = (text: string) =>
  expect(parseRules(text)).toEqual({ ok: true, rules: JSON.parse(text) });

const LINES = ["lines", "tracks.0.lines"];
const PARTS = ["single.0", "majorMinor.0", "majorMinor.1", "double.0", "double.1"].map(
  (p) => `patterns.${p}`,
);
/** Every object of the rules, with its keys. */
const OBJECTS: [string, string[]][] = [
  ["", ["total", "required", "thesis", "lines", "tracks", "foundation", "patterns", "majors"]],
  ...LINES.map((l): [string, string[]] => [`${l}.0`, ["id", "label", "min", "match"]]),
  ...LINES.map((l): [string, string[]] => [`${l}.0.match`, ["codes", "prefixes"]]),
  ["tracks.0", ["id", "name", "lines"]],
  ["foundation", ["min", "codes"]],
  ["patterns", ["single", "majorMinor", "double"]],
  ...PARTS.map((p): [string, string[]] => [p, ["foundation", "area", "thesis"]]),
  ["majors.0", ["id", "name", "foundation", "area"]],
];
const join = (parent: string, key: string) => (parent ? `${parent}.${key}` : key);
const KEYS = OBJECTS.flatMap(([parent, keys]) => keys.map((k) => join(parent, k)));

const NUMBERS = [
  ...LINES.map((l) => `${l}.0.min`),
  "foundation.min",
  ...PARTS.flatMap((p) => ["foundation", "area", "thesis"].map((k) => `${p}.${k}`)),
];
const CODE_LISTS = [
  "required",
  "thesis",
  ...LINES.map((l) => `${l}.0.match.codes`),
  "foundation.codes",
  "majors.0.foundation",
  "majors.0.area",
];

const times = <T>(n: number, make: (i: number) => T) =>
  Array.from({ length: n }, (_, i) => make(i));
const codes = (n: number) => times(n, (i) => `ABC${String(i).padStart(3, "0")}`);
const lines = (n: number) =>
  times(n, (i) => ({ id: `l${i}`, label: "Line", min: 1, match: { codes: [], prefixes: [] } }));
const tracks = (n: number) => times(n, (i) => ({ id: `t${i}`, name: "Track", lines: [] }));
const majors = (n: number) =>
  times(n, (i) => ({ id: `m${i}`, name: "Major", foundation: [], area: [] }));

describe("parseRules", () => {
  it("accepts good rules and gives them back, with one line id used in two tracks", () => {
    expectAccepted(JSON.stringify(RULES));
  });

  it.each(["", "{", "null", "[]", "5", '"rules"'])("refuses the text %j", expectRefused);

  it.each(KEYS)("refuses rules without %s, or with null there", (path) => {
    expectRefused(put(path, undefined));
    expectRefused(put(path, null));
  });

  it.each(OBJECTS.map(([parent]) => join(parent, "extra")))(
    "refuses the unknown key %s",
    (path) => {
      expectRefused(put(path, 1));
    },
  );

  it.each([
    ["an object for a list of lines", "lines", {}],
    ["a line that is null", "lines.0", null],
    ["a track that is a string", "tracks.0", "ela3"],
    ["a list for the foundation", "foundation", []],
    ["a string for a list of codes", "required", "GEX001"],
    ["an object for the parts of a pattern", "patterns.single", {}],
    ["a major that is a list", "majors.0", []],
    ["an id that is a number", "majors.0.id", 1],
  ])("refuses %s", (_n, path, value) => {
    expectRefused(put(path, value));
  });

  it.each(NUMBERS)("keeps %s within 0 to 300", (path) => {
    expectAccepted(put(path, 0));
    expectAccepted(put(path, 300));
    expectRefused(put(path, -1));
    expectRefused(put(path, 301));
    expectRefused(put(path, "6"));
  });

  it("keeps the total within 1 to 300", () => {
    expectAccepted(put("total", 1));
    expectAccepted(put("total", 300));
    expectRefused(put("total", 0));
    expectRefused(put("total", 301));
    expectRefused(put("total", "130"));
    // JSON reads 1e999 as infinity.
    expectRefused(JSON.stringify(RULES).replace('"total":130', '"total":1e999'));
  });

  it.each(CODE_LISTS)("checks the codes in %s", (path) => {
    expectAccepted(put(path, ["AB101", "ABCDE101"]));
    for (const bad of ["", "bio101", "B101", "ABCDEF101", "BIO10", "BIO1011", " BIO101", 101, null])
      expectRefused(put(path, ["BIO101", bad]));
  });

  it.each(CODE_LISTS)("takes 500 codes in %s, not 501", (path) => {
    expectAccepted(put(path, codes(500)));
    expectRefused(put(path, codes(501)));
  });

  it.each(LINES)("checks the prefixes in %s", (path) => {
    expectAccepted(put(`${path}.0.match.prefixes`, ["AB", "ABCDE"]));
    for (const bad of ["", "A", "ABCDEF", "hpe", "HPE1", " HPE", 1, null])
      expectRefused(put(`${path}.0.match.prefixes`, ["HPE", bad]));
  });

  it.each([
    ["common lines", "lines", lines(1)],
    ["lines of one track", "tracks.0.lines", lines(1)],
    ["tracks", "tracks", tracks(1)],
    ["majors", "majors", majors(1)],
  ])("refuses a repeated id among the %s", (_n, path, one) => {
    expectAccepted(put(path, one));
    expectRefused(put(path, [...one, ...one]));
  });

  it("takes 50 lines, 10 tracks and 80 majors, not one more", () => {
    // The tracks hold no lines here, so 50 is the count per list and overall.
    const most = { ...RULES, lines: lines(50), tracks: tracks(10), majors: majors(80) };
    expectAccepted(JSON.stringify(most));
    expectRefused(put("lines", lines(51)));
    expectRefused(put("tracks.0.lines", lines(51)));
    expectRefused(put("tracks", tracks(11)));
    expectRefused(put("majors", majors(81)));
  });

  it.each([...LINES.map((l) => `${l}.0.label`), "tracks.0.name", "majors.0.name"])(
    "keeps %s within 1 to 80 characters",
    (path) => {
      expectAccepted(put(path, "L"));
      expectAccepted(put(path, "L".repeat(80)));
      expectRefused(put(path, ""));
      expectRefused(put(path, "L".repeat(81)));
      expectRefused(put(path, 5));
    },
  );

  it.each([
    ["single", 1],
    ["majorMinor", 2],
    ["double", 2],
  ])("wants the pattern %s to have exactly %i part(s)", (pattern, n) => {
    const parts = (count: number) => times(count, () => ({ foundation: 6, area: 21, thesis: 0 }));
    expectAccepted(put(`patterns.${pattern}`, parts(n)));
    expectRefused(put(`patterns.${pattern}`, parts(n - 1)));
    expectRefused(put(`patterns.${pattern}`, parts(n + 1)));
  });

  it.each([
    ["total", 0, "total must be a number from 1 to 300"],
    ["lines.0.label", "", "lines.0.label must be text of 1 to 80 characters"],
    ["thesis", ["sth391"], "thesis.0 must be a course code such as BIO101"],
    ["foundation", [], "foundation must be an object"],
    ["majors.1.id", "bio", "majors repeats the id bio"],
    ["majors.0.area", undefined, "majors.0.area is missing"],
    ["majors.0.note", "x", "majors.0.note is not a known key"],
  ])("says where and why %s is refused", (path, value, reason) => {
    expect(parseRules(put(path, value))).toEqual({ ok: false, errors: [reason] });
  });

  it("does not call missing ids repeated", () => {
    const noIds = majors(2).map(({ id: _, ...m }) => m);
    expect(parseRules(put("majors", noIds))).toEqual({
      ok: false,
      errors: ["majors.0.id is missing", "majors.1.id is missing"],
    });
  });
});
