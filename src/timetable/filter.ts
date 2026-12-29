import type { Course, Lang } from "./catalog";
import { blocksOf } from "./grid";
import { canAdd } from "./plan";
import type { Range, Times } from "./schedule";

export type Query = {
  text?: string;
  lang?: Lang | "";
  /** A grid cell: keeps courses that meet it and can still join `plan`. */
  /** With `super`, only the super classes of that time count. */
  slot?: (Range & { super?: boolean }) | null;
  plan?: Course[];
};

const fold = (s: string) => s.normalize("NFKC").toLowerCase();

const meets = (c: Course, slot: NonNullable<Query["slot"]>, times: Times) =>
  blocksOf([c], times).some(
    (b) =>
      (!slot.super || b.super) && b.day === slot.day && b.start < slot.end && slot.start < b.end,
  );

/** Courses matching every word of the text (code, title, Japanese title, section, instructors), the language and the slot, in code order. */
export function searchCourses(courses: Course[], q: Query, times: Times): Course[] {
  const words = fold(q.text ?? "")
    .split(/\s+/)
    .filter(Boolean);
  return courses
    .filter((c) => {
      if (q.lang && c.lang !== q.lang) return false;
      if (q.slot && !(meets(c, q.slot, times) && canAdd(q.plan ?? [], c, times).ok)) return false;
      const hay = fold([c.code, c.section, c.title, c.titleJa, ...c.instructors].join(" "));
      return words.every((w) => hay.includes(w));
    })
    .sort(
      (a, b) =>
        a.code.localeCompare(b.code) ||
        a.section.localeCompare(b.section) ||
        a.id.localeCompare(b.id),
    );
}

/** With majors picked, keeps the courses that belong to any of them. */
// Apart from searchCourses so the page script, at its size limit, leaves it out until it is used.
export function ofMajors(
  courses: Course[],
  picked: string[],
  majorsOf: Record<string, string[]>,
): Course[] {
  if (!picked.length) return courses;
  return courses.filter((c) => majorsOf[c.code]?.some((m) => picked.includes(m)));
}
