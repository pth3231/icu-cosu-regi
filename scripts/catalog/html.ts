// Just enough HTML reading for the sign-in pages and the course page: forms, meta refresh, entities.

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, e: string) => {
    if (e.startsWith("#")) {
      const n =
        e[1]?.toLowerCase() === "x"
          ? Number.parseInt(e.slice(2), 16)
          : Number.parseInt(e.slice(1), 10);
      return n <= 0x10ffff ? String.fromCodePoint(n) : whole;
    }
    return NAMED[e.toLowerCase()] ?? whole;
  });
}

const TAG_BODY = `((?:"[^"]*"|'[^']*'|[^>"'])*)`;

function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    out[(m[1] ?? "").toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return out;
}

export type Form = { action: string; method: string; fields: Record<string, string> };

/** Every form with its named inputs and their values. */
export function readForms(html: string): Form[] {
  const forms: Form[] = [];
  for (const f of html.matchAll(new RegExp(`<form\\b${TAG_BODY}>([\\s\\S]*?)</form>`, "gi"))) {
    const a = attributes(f[1] ?? "");
    const fields: Record<string, string> = {};
    for (const i of (f[2] ?? "").matchAll(new RegExp(`<input\\b${TAG_BODY}>`, "gi"))) {
      const ia = attributes(i[1] ?? "");
      const type = (ia.type ?? "text").toLowerCase();
      // Send what a browser would: no buttons or images, and boxes only when ticked.
      if (!ia.name || ["submit", "button", "image", "reset", "file"].includes(type)) continue;
      if (type === "checkbox" || type === "radio") {
        const ticked = /\bchecked\b/i.test((i[1] ?? "").replace(/"[^"]*"|'[^']*'/g, ""));
        if (!ticked) continue;
        fields[ia.name] = ia.value ?? "on";
      } else fields[ia.name] = ia.value ?? "";
    }
    forms.push({ action: a.action ?? "", method: (a.method ?? "get").toLowerCase(), fields });
  }
  return forms;
}

export type Select = { name: string; options: { value: string; label: string }[] };

/** Every named dropdown with its options. An option without a value sends its text, as in a browser. */
export function readSelects(html: string): Select[] {
  const selects = html.matchAll(new RegExp(`<select\\b${TAG_BODY}>([\\s\\S]*?)</select>`, "gi"));
  return [...selects].map((s) => ({
    name: attributes(s[1] ?? "").name ?? "",
    options: [
      ...(s[2] ?? "").matchAll(new RegExp(`<option\\b${TAG_BODY}>([\\s\\S]*?)(?=</?opt|$)`, "gi")),
    ].map((o) => {
      const label = plainText(o[2] ?? "");
      return { value: attributes(o[1] ?? "").value ?? label, label };
    }),
  }));
}

/** The names of the page's form controls, never their values. */
export const controlNames = (html: string): string[] => [
  ...new Set(
    [...html.matchAll(new RegExp(`<(?:input|select|textarea)\\b${TAG_BODY}>`, "gi"))].map(
      (m) => attributes(m[1] ?? "").name ?? "",
    ),
  ),
];

/** The address of a `<meta http-equiv="refresh">` redirect, if the page has one. */
export function metaRefresh(html: string): string | null {
  for (const m of html.matchAll(new RegExp(`<meta\\b${TAG_BODY}>`, "gi"))) {
    const a = attributes(m[1] ?? "");
    if (a["http-equiv"]?.toLowerCase() === "refresh") {
      const u = /url\s*=\s*(.+)$/i.exec(a.content ?? "");
      if (u?.[1]) return u[1].trim();
    }
  }
  return null;
}

/** The text of an HTML fragment: tags dropped, entities decoded, spaces collapsed. */
export const plainText = (html: string): string =>
  decodeEntities(html.replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();

/** Page text as a Markdown code span, which it cannot break out of. */
export const code = (s: string) => `\`${s.replace(/`/g, "'").replace(/\s+/g, " ")}\``;

/** ASP.NET labels in a row: `<span id="..._lbl_name">value</span>` gives { name: value }. First one wins. */
export function labels(row: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of row.matchAll(/<span\b[^>]*\bid="[^"]*_lbl_(\w+)"[^>]*>([\s\S]*?)<\/span>/g)) {
    const key = m[1] ?? "";
    if (!(key in out)) out[key] = plainText(m[2] ?? "");
  }
  return out;
}
