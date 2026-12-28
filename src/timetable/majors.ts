import { isObject } from "./catalog.ts";

export type Majors = {
  updated: string;
  majors: { id: string; name: string }[];
  courses: Record<string, string[]>;
};

export type MajorsValidation = { ok: true; data: Majors } | { ok: false; errors: string[] };

const TOP = ["updated", "majors", "courses"];

/** Checks the major list. Unknown keys are refused; every problem is reported, not just the first. */
export function validateMajors(input: unknown): MajorsValidation {
  if (!isObject(input)) return { ok: false, errors: ["the file must be an object"] };
  const errors = Object.keys(input)
    .filter((k) => !TOP.includes(k))
    .map((k) => `unknown key ${k}`);
  const { updated, majors, courses } = input;
  if (typeof updated !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(updated))
    errors.push("updated must be a date as YYYY-MM-DD");
  const ids = new Set<unknown>();
  if (!Array.isArray(majors) || majors.length > 80) {
    errors.push("majors must be a list of at most 80");
  } else {
    for (const m of majors) {
      if (!isObject(m) || Object.keys(m).some((k) => k !== "id" && k !== "name")) {
        errors.push("a major has only id and name");
        continue;
      }
      if (typeof m.id !== "string" || !/^[\w-]{1,32}$/.test(m.id))
        errors.push("a major id is 1 to 32 letters, digits, _ or -");
      else if (ids.has(m.id)) errors.push(`major id ${m.id} is repeated`);
      ids.add(m.id);
      if (typeof m.name !== "string" || m.name.length < 1 || m.name.length > 80)
        errors.push("a major needs a name of 1 to 80 characters");
    }
  }
  if (!isObject(courses)) {
    errors.push("courses must be an object");
  } else {
    for (const [code, list] of Object.entries(courses)) {
      if (!/^[A-Z]{2,5}\d{3}$/.test(code)) {
        errors.push("a course code is 2 to 5 capital letters and 3 digits");
        continue; // the errors below name the code, which could be any scraped text
      }
      if (!Array.isArray(list) || list.length === 0) {
        errors.push(`course ${code} needs a list of major ids`);
        continue;
      }
      if (new Set(list).size !== list.length) errors.push(`course ${code} repeats a major id`);
      for (const id of list)
        if (!ids.has(id)) errors.push(`course ${code} has an unknown major id`);
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true, data: input as Majors };
}

/** The courses of a major by level: the first digit 1 is foundation, 2 and 3 are area. */
export function codesOfMajor(data: Majors, id: string): { foundation: string[]; area: string[] } {
  const codes = Object.entries(data.courses)
    .filter(([, ids]) => ids.includes(id))
    .map(([code]) => code);
  const level = (c: string) => c.slice(-3, -2);
  return {
    foundation: codes.filter((c) => level(c) === "1"),
    area: codes.filter((c) => level(c) === "2" || level(c) === "3"),
  };
}
