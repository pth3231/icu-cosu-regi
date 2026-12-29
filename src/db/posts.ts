import type { FlagReason } from "../ratings/rules";
import { randomId } from "./random-id";
import type { Group } from "./ratings";
import { countedWrite } from "./write-quota";

export const PAGE_SIZE = 20;
/** Removed ones count too: this bounds what a page reads. */
const MAX_REPLIES = 50;

// The same text as in the index posts_pairing, so that the index gives the order.
const MONTH = "strftime('%Y-%m', created_at, '+9 hours')";
const VISIBLE = "hidden_at IS NULL AND deleted_at IS NULL";
// A removed comment stays in the list while it has replies.
const LISTED = `depth = 0 AND (deleted_at IS NULL OR EXISTS
  (SELECT 1 FROM posts r WHERE r.parent_id = posts.id AND r.deleted_at IS NULL))`;
const TAKES_REPLIES = `posts.id = ? AND depth = 0 AND ${VISIBLE}
  AND (SELECT count(*) FROM posts r WHERE r.parent_id = posts.id) < ${MAX_REPLIES}`;
// Never the writer, the exact time, or the text and the name of a hidden post. ?1 is the viewer.
const COLUMNS = `id, parent_id AS parentId, ${MONTH} AS month, as_professor AS asProfessor,
  CASE WHEN hidden_at IS NULL THEN body ELSE '' END AS body,
  CASE WHEN hidden_at IS NULL THEN shown_name END AS shownName, author_id IS ?1 AS mine,
  EXISTS (SELECT 1 FROM post_flags WHERE post_id = posts.id AND user_id = ?1) AS reported,
  CASE WHEN deleted_at IS NOT NULL THEN 'removed' WHEN hidden_at IS NOT NULL THEN 'hidden'
    ELSE 'visible' END AS state`;

export type Post = {
  id: number;
  parentId: number | null;
  /** YYYY-MM, in Japan. */
  month: string;
  asProfessor: 0 | 1;
  /** The linked name of a professor who chose to show it. */
  shownName: string | null;
  body: string;
  /** Whether the viewer wrote it. */
  mine: 0 | 1;
  /** Whether the viewer reported it. */
  reported: 0 | 1;
  state: "visible" | "hidden" | "removed";
};
export type Comment = Post & { replies: Post[]; takesReplies: boolean };

/** One page of the comments on a pairing, by month (newest first) and then id, with their replies. */
export async function listComments(
  db: D1Database,
  viewerId: number,
  { code, name }: { code: string; name: string },
  page: number,
): Promise<{ comments: Comment[]; more: boolean }> {
  const { results } = await db
    .prepare(
      `SELECT ${COLUMNS} FROM posts WHERE course_code = ? AND instructor = ? AND ${LISTED}
       ORDER BY ${MONTH} DESC, id LIMIT ${PAGE_SIZE + 1} OFFSET ?`,
    )
    .bind(viewerId, code, name, (page - 1) * PAGE_SIZE)
    .all<Post>();
  const comments = results.slice(0, PAGE_SIZE);
  if (!comments.length) return { comments: [], more: false };
  const replies = await db
    .prepare(
      `SELECT ${COLUMNS} FROM posts WHERE parent_id IN (${comments.map(() => "?")})
       ORDER BY ${MONTH}, id`,
    )
    .bind(viewerId, ...comments.map((c) => c.id))
    .all<Post>();
  return {
    comments: comments.map((comment) => {
      const own = replies.results.filter((r) => r.parentId === comment.id);
      return {
        ...comment,
        replies: own.filter((r) => r.state !== "removed"),
        takesReplies: comment.state === "visible" && own.length < MAX_REPLIES,
      };
    }),
    more: results.length > PAGE_SIZE,
  };
}

/** The pairings of a group with a visible post. Reads about one row for each, however many posts it has. */
export async function discussedPairings(
  db: D1Database,
  { code, name }: Group,
): Promise<{ code: string; name: string }[]> {
  const by = code === undefined ? "instructor = ?1" : "course_code = ?1";
  const first = await db
    .prepare(
      `SELECT course_code AS code, instructor AS name FROM posts
       WHERE ${by}${code !== undefined && name !== undefined ? " AND instructor = ?2" : ""}
         AND ${VISIBLE} ORDER BY course_code, instructor LIMIT 1`,
    )
    .bind(...[code, name].filter((v) => v !== undefined))
    .first<{ code: string; name: string }>();
  if (!first || (code !== undefined && name !== undefined)) return first ? [first] : [];
  const other = code === undefined ? "course_code" : "instructor";
  // Jumps from one value to the next one in the index. DISTINCT would read every post.
  const { results } = await db
    .prepare(
      `WITH RECURSIVE found (value) AS (
         VALUES (?2)
         UNION ALL
         SELECT (SELECT min(${other}) FROM posts
           WHERE ${by} AND ${other} > found.value AND ${VISIBLE})
         FROM found WHERE value IS NOT NULL
       ) SELECT value FROM found WHERE value IS NOT NULL`,
    )
    .bind(code ?? name, code === undefined ? first.code : first.name)
    .all<{ value: string }>();
  return results.map(({ value }) =>
    code === undefined ? { ...first, code: value } : { ...first, name: value },
  );
}

/** The id of the new comment, or "limit" when the daily limit is reached. */
export async function addComment(
  db: D1Database,
  userId: number,
  { code, name }: { code: string; name: string },
  body: string,
): Promise<number | "limit"> {
  const id = randomId(); // ids give away neither the order of posts nor who wrote two in a row
  // The role comes from the table, so the database refuses a professor.
  const insert = db
    .prepare(
      `INSERT INTO posts (id, author_id, course_code, instructor, depth, body, as_professor)
       SELECT ?, id, ?, ?, 0, ?, role = 'professor' FROM users WHERE id = ?`,
    )
    .bind(id, code, name, body, userId);
  return (await countedWrite(db, userId, "posts", insert)) ? id : "limit";
}

/**
 * The id of the new reply. "missing" when no such comment takes replies. `showName` shows the name
 * the admin linked, and none when there is none.
 */
export async function addReply(
  db: D1Database,
  userId: number,
  parentId: number,
  body: string,
  showName: boolean,
): Promise<number | "missing" | "limit"> {
  const open = await db
    .prepare(`SELECT 1 FROM posts WHERE ${TAKES_REPLIES}`)
    .bind(parentId)
    .first();
  if (!open) return "missing"; // asked first, so that it does not count for the day
  const id = randomId();
  const insert = db
    .prepare(
      `INSERT INTO posts (id, author_id, course_code, instructor, depth, parent_id, parent_depth,
         body, as_professor, shown_name)
       SELECT ?, users.id, course_code, instructor, 1, posts.id, 0, ?, role = 'professor',
         CASE WHEN ? AND role = 'professor' THEN
           (SELECT names.instructor FROM professor_names names WHERE names.user_id = users.id) END
       FROM posts, users WHERE users.id = ? AND ${TAKES_REPLIES}`,
    )
    .bind(id, body, Number(showName), userId, parentId);
  // When the comment goes between the two steps nothing is written, and placeOf finds nothing.
  return (await countedWrite(db, userId, "posts", insert)) ? id : "limit";
}

/** Blanks the user's own post. False when it is not theirs. */
export async function deletePost(db: D1Database, userId: number, id: number): Promise<boolean> {
  const [, own] = await db.batch([
    db
      .prepare(
        `UPDATE posts SET body = '', shown_name = NULL, deleted_at = datetime('now')
         WHERE id = ? AND author_id = ? AND deleted_at IS NULL`,
      )
      .bind(id, userId),
    db.prepare("SELECT 1 FROM posts WHERE id = ? AND author_id = ?").bind(id, userId),
  ]);
  return own?.results.length === 1;
}

/** Where a post is shown: its pairing, the page, and the comment it is or belongs to. Null when there is no such post. */
export async function placeOf(db: D1Database, id: number) {
  const place = await db
    .prepare(
      `WITH top AS (
         SELECT id, course_code, instructor, ${MONTH} AS month FROM posts
         WHERE id = (SELECT coalesce(parent_id, id) FROM posts WHERE id = ?)
       )
       SELECT course_code AS code, instructor AS name, id AS commentId, (
         SELECT count(*) FROM posts
         WHERE course_code = top.course_code AND instructor = top.instructor AND ${LISTED}
           AND ${MONTH} >= top.month AND (${MONTH} > top.month OR posts.id < top.id)
       ) AS before
       FROM top`,
    )
    .bind(id)
    .first<{ code: string; name: string; commentId: number; before: number }>();
  return place && { ...place, page: Math.floor(place.before / PAGE_SIZE) + 1 };
}

/** Reports a post to the admin. A second report by the same user changes nothing and is not counted. */
export async function flagPost(
  db: D1Database,
  userId: number,
  id: number,
  reason: FlagReason,
): Promise<"done" | "missing" | "limit"> {
  const post = await db
    .prepare(
      `SELECT EXISTS (SELECT 1 FROM post_flags WHERE post_id = posts.id AND user_id = ?) AS reported
       FROM posts WHERE id = ? AND ${VISIBLE}`,
    )
    .bind(userId, id)
    .first<{ reported: 0 | 1 }>();
  if (!post) return "missing";
  if (post.reported) return "done";
  const insert = db
    .prepare(
      `INSERT INTO post_flags (post_id, user_id, reason)
       SELECT id, ?, ? FROM posts WHERE id = ? AND ${VISIBLE} ON CONFLICT DO NOTHING`,
    )
    .bind(userId, reason, id);
  return (await countedWrite(db, userId, "flags", insert)) ? "done" : "limit";
}

/** For the admin only: it names the writer. */
export type ReviewPost = {
  id: number;
  kind: "comment" | "reply";
  code: string;
  name: string;
  body: string;
  email: string;
  reports: number;
  /** Each reason once, with commas between. Null when nobody reported it. */
  reasons: string | null;
};

/** Up to 50 posts with open reports (most reports first), and the 50 that were hidden last. */
export async function listForReview(
  db: D1Database,
): Promise<{ reported: ReviewPost[]; hidden: ReviewPost[] }> {
  const columns = `posts.id, CASE depth WHEN 0 THEN 'comment' ELSE 'reply' END AS kind,
    course_code AS code, posts.instructor AS name, body, email, count(post_id) AS reports,
    group_concat(DISTINCT reason) AS reasons`;
  const [reported, hidden] = await db.batch<ReviewPost>([
    db.prepare(
      `SELECT ${columns} FROM post_flags JOIN posts ON posts.id = post_id
         JOIN users ON users.id = author_id
       WHERE resolved_at IS NULL AND ${VISIBLE}
       GROUP BY post_id ORDER BY reports DESC, post_id LIMIT 50`,
    ),
    db.prepare(
      `SELECT ${columns} FROM posts JOIN users ON users.id = author_id
         LEFT JOIN post_flags ON post_id = posts.id
       WHERE hidden_at IS NOT NULL AND deleted_at IS NULL
       GROUP BY posts.id ORDER BY hidden_at DESC, posts.id LIMIT 50`,
    ),
  ]);
  return { reported: reported?.results ?? [], hidden: hidden?.results ?? [] };
}

/** How much waits for the admin, by the rules of each review page but without its limit of 50. */
export const countWaiting = async (db: D1Database) =>
  (await db
    .prepare(
      `SELECT
         (SELECT count(*) FROM professor_requests WHERE status = 'pending') AS requests,
         (SELECT count(*) FROM posts WHERE ${VISIBLE}
            AND id IN (SELECT post_id FROM post_flags WHERE resolved_at IS NULL)) AS comments,
         (SELECT count(*) FROM course_reports WHERE status = 'open') AS reports`,
    )
    .first<{ requests: number; comments: number; reports: number }>()) ?? {
    requests: 0,
    comments: 0,
    reports: 0,
  };

const SETTLE = `UPDATE post_flags SET resolved_at = datetime('now')
  WHERE post_id = ? AND resolved_at IS NULL`;
const REVIEW = {
  hide: [
    "UPDATE posts SET hidden_at = datetime('now') WHERE id = ? AND deleted_at IS NULL",
    SETTLE,
  ],
  unhide: ["UPDATE posts SET hidden_at = NULL WHERE id = ? AND deleted_at IS NULL"],
  dismiss: [SETTLE],
};
export type ReviewAction = keyof typeof REVIEW;

/** False when there is no such post or its author removed it. */
export async function reviewPost(
  db: D1Database,
  id: number,
  action: ReviewAction,
): Promise<boolean> {
  const exists = "SELECT 1 FROM posts WHERE id = ? AND deleted_at IS NULL";
  const [found] = await db.batch(
    [exists, ...REVIEW[action]].map((sql) => db.prepare(sql).bind(id)),
  );
  return found?.results.length === 1;
}
