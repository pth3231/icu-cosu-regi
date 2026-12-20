import type { Course, Lang } from "./catalog";

export type Query = { text?: string; lang?: Lang | "" };

const fold = (s: string) => s.normalize("NFKC").toLowerCase();

/** Courses matching every word of the text (code, title, Japanese title, section, instructors) and the language, in code order. */
export function searchCourses(courses: Course[], q: Query): Course[] {
  const words = fold(q.text ?? "")
    .split(/\s+/)
    .filter(Boolean);
  return courses
    .filter((c) => {
      if (q.lang && c.lang !== q.lang) return false;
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
