import { describe, expect, it } from "vitest";
import { decodeIdTokenPayload, validateClaims } from "../src/auth/claims";

const expected = { clientId: "client-1", nonce: "nonce-1", domain: "icu.ac.jp", now: 1_000_000 };
const good = {
  iss: "https://accounts.google.com",
  aud: "client-1",
  exp: 1_000_100,
  nonce: "nonce-1",
  email: "Ann@icu.ac.jp",
  email_verified: true,
  hd: "icu.ac.jp",
  sub: "sub-1",
};
const fails = (change: Record<string, unknown>, reason: string) =>
  expect(validateClaims({ ...good, ...change }, expected)).toEqual({ ok: false, reason });

describe("validateClaims", () => {
  it("accepts a good token and returns the lowercase email and sub", () => {
    expect(validateClaims(good, expected)).toEqual({
      ok: true,
      email: "ann@icu.ac.jp",
      googleSub: "sub-1",
    });
  });

  it("accepts both Google issuer spellings", () => {
    expect(validateClaims({ ...good, iss: "accounts.google.com" }, expected).ok).toBe(true);
  });

  it("rejects a wrong issuer", () => fails({ iss: "https://evil.example" }, "iss"));
  it("rejects a wrong audience", () => fails({ aud: "someone-else" }, "aud"));
  it("accepts an audience list that includes us", () => {
    expect(validateClaims({ ...good, aud: ["x", "client-1"] }, expected).ok).toBe(true);
  });
  it("rejects an expired token", () => fails({ exp: 999_999 }, "expired"));
  it("rejects a token that expires right now", () => fails({ exp: 1_000_000 }, "expired"));
  it("rejects a wrong nonce", () => fails({ nonce: "other" }, "nonce"));
  it("rejects an unverified email", () => fails({ email_verified: false }, "email_unverified"));
  it("rejects a missing email_verified", () =>
    fails({ email_verified: undefined }, "email_unverified"));
  it("rejects a wrong hd", () => fails({ hd: "gmail.com" }, "domain"));
  it("rejects a missing hd", () => fails({ hd: undefined }, "domain"));
  it("rejects an email outside the domain even when hd matches", () =>
    fails({ email: "ann@gmail.com" }, "domain"));
  it("rejects look-alike domains", () => {
    fails({ email: "ann@icu.ac.jp.evil.com" }, "domain");
    fails({ email: "ann@evilicu.ac.jp" }, "domain");
    fails({ email: "ann@evil.com@icu.ac.jp" }, "domain");
  });
  it("rejects a missing sub", () => fails({ sub: undefined }, "missing"));
});

describe("decodeIdTokenPayload", () => {
  const b64url = (o: unknown) =>
    btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o))))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");

  it("reads the payload of a JWT", () => {
    expect(decodeIdTokenPayload(`h.${b64url({ sub: "é", n: 1 })}.s`)).toEqual({ sub: "é", n: 1 });
  });
  it("returns null for garbage", () => {
    expect(decodeIdTokenPayload("not-a-jwt")).toBeNull();
    expect(decodeIdTokenPayload("a.!!!.c")).toBeNull();
    expect(decodeIdTokenPayload(`a.${b64url([1, 2])}.c`)).toBeNull();
  });
});
