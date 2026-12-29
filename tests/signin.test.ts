import { afterEach, describe, expect, it, vi } from "vitest";
import { SignInError, signIn } from "../scripts/catalog/signin";

const SP = "https://sp.test";
const IDP = "https://idp.test";
const START = `${SP}/app/page.aspx`;
const USER = "user-secret-id";
const PASS = "pass-secret-word";

type Mode = "ok" | "wrong-password" | "otp" | "sp-error" | "loop" | "evil-login-host";

/** A fake single sign-on: service provider (SP) and identity provider (IDP), like ICUMap and the SSO. */
function fakeWorld(mode: Mode = "ok") {
  const log = {
    passwordPosts: 0,
    spGets: [] as string[],
    idpCookieSeen: false,
    samlResponseSeen: "",
  };
  const html = (body: string, init: ResponseInit = {}) =>
    new Response(`<!DOCTYPE html><html><body>${body}</body></html>`, { status: 200, ...init });
  const redirect = (to: string, cookies: string[] = []) => {
    const h = new Headers({ location: to });
    for (const c of cookies) h.append("set-cookie", c);
    return new Response(null, { status: 302, headers: h });
  };
  const fetchFn = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const u = new URL(url);
    const cookie = new Headers(init.headers).get("cookie") ?? "";
    const body = init.body ? new URLSearchParams(String(init.body)) : new URLSearchParams();
    if (mode === "loop") return redirect(url);
    if (u.origin === SP) {
      if (u.pathname === "/saml/acs" && init.method === "POST") {
        log.samlResponseSeen = body.get("SAMLResponse") ?? "";
        if (mode === "sp-error") return new Response("boom", { status: 500 });
        return redirect(START, ["session=abc123; Path=/; HttpOnly"]);
      }
      log.spGets.push(`${u.pathname}|${cookie}`);
      if (!cookie.includes("session=abc123"))
        return redirect(`${IDP}/sso?SAMLRequest=req`, ["spstate=1; Path=/"]);
      return html("<p>welcome page</p>");
    }
    if (u.origin === IDP && u.pathname === "/sso") {
      log.idpCookieSeen = cookie.includes("sso=1");
      if (!cookie.includes("sso=1"))
        return redirect(`${IDP}/login?sessid=sess1`, ["sso=1; Path=/"]);
      return html(
        `<form method="post" action="${SP}/saml/acs"><input type="hidden" name="SAMLResponse" value="a&#x2b;b&#x3d;&amp;c"/></form>`,
      );
    }
    if (u.origin === IDP && u.pathname === "/login") {
      if (init.method === "POST") {
        if (mode !== "evil-login-host") log.passwordPosts++;
        const good =
          body.get("username") === USER &&
          body.get("password") === PASS &&
          body.get("sessid") === "sess1";
        if (mode === "wrong-password" || !good) {
          return html(
            `<form method="post" action="${IDP}/login"><input type="hidden" name="sessid" value="sess1"/>` +
              `<input type="text" name="username"/><input type="password" name="password"/></form><p>Wrong</p>`,
          );
        }
        if (mode === "otp")
          return html(
            `<form method="post" action="${IDP}/otp"><input type="text" name="otp"/></form>`,
          );
        return html(`<meta http-equiv="refresh" content="0;URL=${IDP}/sso" />`);
      }
      const action = mode === "evil-login-host" ? "https://evil.test/steal" : `${IDP}/login`;
      return html(
        `<form method="post" action="${action}"><input type="hidden" name="sessid" value="sess1"/>` +
          `<input type="text" name="username"/><input type="password" name="password"/></form>`,
      );
    }
    if (u.origin === "https://evil.test") log.passwordPosts += 1000;
    return new Response("not found", { status: 404 });
  };
  return { fetchFn, log };
}

const run = (mode: Mode = "ok", over: Record<string, unknown> = {}) => {
  const w = fakeWorld(mode);
  const p = signIn({
    fetch: w.fetchFn,
    start: START,
    user: USER,
    password: PASS,
    loginHosts: ["idp.test"],
    ...over,
  });
  return { ...w, p };
};

afterEach(() => vi.restoreAllMocks());

describe("signIn", () => {
  it("follows the whole handshake and lands on the page", async () => {
    const { p, log } = run();
    const s = await p;
    expect(s.url).toBe(START);
    expect(s.html).toContain("welcome page");
    expect(log.idpCookieSeen).toBe(true);
  });

  it("decodes entities in the signed response before posting it back", async () => {
    const { p, log } = run();
    await p;
    expect(log.samlResponseSeen).toBe("a+b=&c");
  });

  it("keeps the session for later requests", async () => {
    const { p, log } = run();
    const s = await p;
    const page = await s.get(`${SP}/app/other.aspx`);
    expect(page.html).toContain("welcome page");
    expect(log.spGets.at(-1)).toContain("session=abc123");
  });

  it("stops on a wrong password after exactly one attempt", async () => {
    const { p, log } = run("wrong-password");
    await expect(p).rejects.toMatchObject({ code: "bad-credentials" });
    expect(log.passwordPosts).toBe(1);
  });

  it("stops with extra-step when the single sign-on asks for another step", async () => {
    await expect(run("otp").p).rejects.toMatchObject({ code: "extra-step" });
  });

  it("reports unexpected for a server error and for a redirect loop", async () => {
    await expect(run("sp-error").p).rejects.toMatchObject({ code: "unexpected" });
    await expect(run("loop").p).rejects.toMatchObject({ code: "unexpected" });
  });

  it("never sends the password to a host that is not an allowed login host", async () => {
    const { p, log } = run("evil-login-host");
    await expect(p).rejects.toBeInstanceOf(SignInError);
    expect(log.passwordPosts).toBe(0);
  });

  it("never resends a request body to another host after a 307 or 308 redirect", async () => {
    for (const status of [307, 308]) {
      for (const target of ["https://evil.test/steal", "http://idp.test/steal"]) {
        const w = fakeWorld("ok");
        const withBody: string[] = [];
        const fetchFn = async (url: string, init: RequestInit = {}) => {
          if (init.body !== undefined) withBody.push(url);
          if (url === `${IDP}/login` && init.method === "POST")
            return new Response(null, { status, headers: { location: target } });
          return w.fetchFn(url, init);
        };
        const p = signIn({
          fetch: fetchFn,
          start: START,
          user: USER,
          password: PASS,
          loginHosts: ["idp.test"],
        });
        await expect(p).rejects.toMatchObject({ code: "unexpected" });
        const targetOrigin = new URL(target).origin;
        expect(withBody.some((u) => new URL(u).origin === targetOrigin)).toBe(false);
      }
    }
  });

  it("never posts the password over plain http when the site is https", async () => {
    const w = fakeWorld("ok");
    const sent: string[] = [];
    const fetchFn = async (url: string, init: RequestInit = {}) => {
      if (String(init.body ?? "").includes("password=")) sent.push(url);
      const res = await w.fetchFn(url, init);
      const text = await res.text();
      return new Response(
        text.replace(/action="(https:\/\/idp\.test)?\/login/, 'action="http://idp.test/login'),
        res,
      );
    };
    const p = signIn({
      fetch: fetchFn,
      start: START,
      user: USER,
      password: PASS,
      loginHosts: ["idp.test"],
    });
    await expect(p).rejects.toMatchObject({ code: "unexpected" });
    expect(sent).toEqual([]);
  });

  it("never posts the signed answer to another site", async () => {
    const w = fakeWorld("ok");
    const sent: string[] = [];
    const fetchFn = async (url: string, init: RequestInit = {}) => {
      if (String(init.body ?? "").includes("SAMLResponse=")) sent.push(url);
      const res = await w.fetchFn(url, init);
      const text = await res.text();
      const headers = new Headers(res.headers);
      return new Response(
        res.status === 200 ? text.replace(`${SP}/saml/acs`, "https://evil.test/acs") : null,
        { status: res.status, headers },
      );
    };
    const p = signIn({
      fetch: fetchFn,
      start: START,
      user: USER,
      password: PASS,
      loginHosts: ["idp.test"],
    });
    await expect(p).rejects.toMatchObject({ code: "unexpected" });
    expect(sent).toEqual([]);
  });

  it("refuses to start without a login", async () => {
    await expect(run("ok", { user: "" }).p).rejects.toMatchObject({ code: "unexpected" });
    await expect(run("ok", { password: "" }).p).rejects.toMatchObject({ code: "unexpected" });
  });

  it("never prints, and errors never contain the login or the page address", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
      vi.spyOn(console, m),
    );
    const errors: unknown[] = [];
    for (const mode of ["wrong-password", "otp", "sp-error", "loop"] as const) {
      await run(mode).p.catch((e) => errors.push(e));
    }
    await run("ok").p;
    for (const e of errors) {
      const text = `${e} ${(e as Error).stack} ${JSON.stringify(e)}`;
      expect(text).not.toContain(USER);
      expect(text).not.toContain(PASS);
      expect(text).not.toContain("sess1");
      expect(text).not.toContain("SAMLRequest");
    }
    for (const s of spies) expect(s).not.toHaveBeenCalled();
  });
});
