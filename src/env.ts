import type { Session } from "./auth/session";
import type { User } from "./db/users";

export type Bindings = {
  DB: D1Database;
  /** Static files (the catalog). Reading one costs no Worker request budget beyond the call itself. */
  ASSETS: Fetcher;
  /** Counts the plan and record changes of each account. */
  WRITES: RateLimit;
  SESSION_SECRET: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  ICU_EMAIL_DOMAIN: string;
  ADMIN_EMAIL: string;
  /** "dev" enables the fake login. Never set it in wrangler.jsonc. */
  ENVIRONMENT?: string;
};

export type Env = {
  Bindings: Bindings;
  Variables: { session: Session | null; user: User };
};
