export type Expected = { clientId: string; nonce: string; domain: string; now: number };
export type Failure =
  "missing" | "iss" | "aud" | "expired" | "nonce" | "email_unverified" | "domain";
export type Result =
  { ok: true; email: string; googleSub: string } | { ok: false; reason: Failure };

const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

// The token comes straight from Google's token endpoint over TLS, so claims are checked and the signature is not (OIDC Core 3.1.3.7).
export function validateClaims(c: Record<string, unknown>, e: Expected): Result {
  const { sub, email } = c;
  if (typeof sub !== "string" || !sub || typeof email !== "string")
    return { ok: false, reason: "missing" };
  if (!ISSUERS.includes(c.iss as string)) return { ok: false, reason: "iss" };
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!aud.includes(e.clientId)) return { ok: false, reason: "aud" };
  if (typeof c.exp !== "number" || c.exp <= e.now) return { ok: false, reason: "expired" };
  if (c.nonce !== e.nonce) return { ok: false, reason: "nonce" };
  if (c.email_verified !== true) return { ok: false, reason: "email_unverified" };
  const domainRe = new RegExp(`^[^@\\s]+@${e.domain.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i");
  if (
    typeof c.hd !== "string" ||
    c.hd.toLowerCase() !== e.domain.toLowerCase() ||
    !domainRe.test(email)
  ) {
    return { ok: false, reason: "domain" };
  }
  return { ok: true, email: email.toLowerCase(), googleSub: sub };
}

export function decodeIdTokenPayload(idToken: string): Record<string, unknown> | null {
  const parts = idToken.split(".");
  const payloadPart = parts[1];
  if (parts.length !== 3 || !payloadPart) return null;
  try {
    const b64 = payloadPart.replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    const payload: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return payload && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}
