// Signs in to ICUMap through the single sign-on (a SAML handshake): fetch the page, answer the
// sign-in form once, follow the redirects and the posted forms. Nothing here logs, and errors carry
// only a code, because page addresses hold one-time session ids.

import { type Form, metaRefresh, readForms } from "./html.ts";

export type SignInFailure = "bad-credentials" | "extra-step" | "unexpected";

const MESSAGES: Record<SignInFailure, string> = {
  "bad-credentials": "The single sign-on did not accept the login. Stopped without retrying.",
  "extra-step":
    "The single sign-on asked for another step (for example a one-time password). Stopped.",
  unexpected: "The sign-in did not end where expected.",
};

export class SignInError extends Error {
  readonly code: SignInFailure;
  constructor(code: SignInFailure) {
    super(MESSAGES[code]);
    this.name = "SignInError";
    this.code = code;
  }
}

export type Page = { url: string; status: number; html: string };
export type Session = Page & {
  get(url: string): Promise<Page>;
  post(url: string, fields: Record<string, string>): Promise<Page>;
};
type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export type SignInOptions = {
  /** The ICUMap page to open. Its host is where the sign-in must end. */
  start: string;
  user: string;
  password: string;
  fetch?: Fetch;
  /** The only hosts that may receive the password. */
  loginHosts?: string[];
  userAgent?: string;
};

const DEFAULT_LOGIN_HOSTS = ["auth.gluegent.net"];
const DEFAULT_AGENT = "icu-cosu-regi-catalog-bot (+https://github.com/pth3231/icu-cosu-regi)";
const MAX_HOPS = 15;
const MAX_REDIRECTS = 10;

export async function signIn(opts: SignInOptions): Promise<Session> {
  const { start, user, password } = opts;
  if (!user || !password) throw new SignInError("unexpected");
  const doFetch: Fetch = opts.fetch ?? ((u, i) => fetch(u, i));
  const loginHosts = opts.loginHosts ?? DEFAULT_LOGIN_HOSTS;
  const agent = opts.userAgent ?? DEFAULT_AGENT;
  // shortcut: cookies are kept per host and ignore path and expiry, enough for one short run.
  const jar = new Map<string, Map<string, string>>();

  async function request(url: string, init: RequestInit = {}, redirects = 0): Promise<Page> {
    const host = new URL(url).host;
    const headers = new Headers(init.headers);
    headers.set("user-agent", agent);
    const cookies = [...(jar.get(host) ?? [])].map(([k, v]) => `${k}=${v}`).join("; ");
    if (cookies) headers.set("cookie", cookies);
    let res: Response;
    try {
      res = await doFetch(url, { ...init, headers, redirect: "manual" });
    } catch {
      throw new SignInError("unexpected");
    }
    for (const c of res.headers.getSetCookie()) {
      const [pair = "", ...attrs] = c.split(";");
      const eq = pair.indexOf("=");
      if (eq < 1) continue;
      const jarHost = jar.get(host) ?? new Map<string, string>();
      if (attrs.some((a) => /^\s*max-age=0\s*$/i.test(a))) jarHost.delete(pair.slice(0, eq).trim());
      else jarHost.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
      jar.set(host, jarHost);
    }
    if (res.status >= 300 && res.status < 400) {
      const to = res.headers.get("location");
      if (!to || redirects >= MAX_REDIRECTS) throw new SignInError("unexpected");
      const keep = res.status === 307 || res.status === 308;
      const target = new URL(to, url);
      // Only a 307 or 308 resends the body, so it may go only where a password may go.
      if (keep && init.body !== undefined && !bodyTargetOk(target))
        throw new SignInError("unexpected");
      return request(target.href, keep ? init : {}, redirects + 1);
    }
    return { url, status: res.status, html: await res.text() };
  }

  const get = (url: string) => request(url);
  const post = (url: string, fields: Record<string, string>) =>
    request(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields).toString(),
    });

  const startHost = new URL(start).host;
  const allowedForPost = (to: URL) => to.host === startHost || loginHosts.includes(to.hostname);
  const startHttps = new URL(start).protocol === "https:";
  const bodyTargetOk = (to: URL) => allowedForPost(to) && (to.protocol === "https:" || !startHttps);
  let page = await get(start);
  let answered = false;

  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const forms = readForms(page.html);
    const login: Form | undefined = forms.find((f) => "password" in f.fields);
    if (login) {
      if (answered) throw new SignInError("bad-credentials");
      const to = new URL(login.action || page.url, page.url);
      const here = new URL(page.url).hostname;
      if (!loginHosts.includes(to.hostname) || !loginHosts.includes(here) || !bodyTargetOk(to)) {
        throw new SignInError("unexpected");
      }
      answered = true;
      page = await post(to.href, { ...login.fields, username: user, password });
      continue;
    }
    const saml = forms.find((f) => "SAMLResponse" in f.fields || "SAMLRequest" in f.fields);
    if (saml) {
      const to = new URL(saml.action || page.url, page.url);
      if (!bodyTargetOk(to)) throw new SignInError("unexpected");
      page = await post(to.href, saml.fields);
      continue;
    }
    const next = metaRefresh(page.html);
    if (next) {
      page = await get(new URL(next, page.url).href);
      continue;
    }
    if (page.status === 200 && new URL(page.url).host === startHost) return { ...page, get, post };
    throw new SignInError(
      loginHosts.includes(new URL(page.url).hostname) ? "extra-step" : "unexpected",
    );
  }
  throw new SignInError("unexpected");
}
