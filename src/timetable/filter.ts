import type { Course, Lang } from "./catalog";
import { blocksOf } from "./grid";
import { canAdd } from "./plan";
import type { Range } from "./schedule";

export type Query = {
  text?: string;
  lang?: Lang | "";
  /** A grid cell: keeps courses that meet it and can still join `plan`. */
  slot?: Range | null;
  plan?: Course[];
};

const fold = (s: string) => s.normalize("NFKC").toLowerCase();

const meets = (c: Course, slot: Range) =>
  blocksOf([c]).some((b) => b.day === slot.day && b.start < slot.end && slot.start < b.end);

/** Courses matching every word of the text (code, title, Japanese title, section, instructors), the language and the slot, in code order. */
export function searchCourses(courses: Course[], q: Query): Course[] {
  const words = fold(q.text ?? "")
    .split(/\s+/)
    .filter(Boolean);
  return courses
    .filter((c) => {
      if (q.lang && c.lang !== q.lang) return false;
      if (q.slot && !(meets(c, q.slot) && canAdd(q.plan ?? [], c).ok)) return false;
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
