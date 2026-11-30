// Generated file — do not edit.
import { createHash, createPublicKey, verify as edVerify } from "node:crypto";

/**
 * Permission passports (`gpassport.v1`): a short statement Guardian signs
 * that one exact request, to one receiver, was authorized by a person,
 * until a stated time. It names no person, account or agent.
 *
 * Two sides:
 *
 * - The agent attaches it: `attachPassport` sets the `Guardian-Passport`
 *   and `Content-Digest` headers on the request it is about to send, and
 *   `fetchWithPassport` asks Guardian for the passport first. With no
 *   passport the request goes out without the header, unchanged.
 * - The receiver checks it: `verifyPassport` answers accept or refuse, with
 *   a reason, using only Guardian's published passport keys. Steps, first
 *   failure wins: parse, key, signature, audience, time, request binding,
 *   amount, replay. Any doubt is a refusal.
 *
 * It imports nothing but `node:crypto`.
 */

export const PASSPORT_FORMAT = "gpassport.v1";
export const PASSPORT_DOMAIN = "odingard.guardian.passport.v1";
export const PASSPORT_BINDING_DOMAIN = "odingard.guardian.passport-binding.v1";
export const PASSPORT_KEYS_FORMAT = "gpassport-keys.v1";
export const PASSPORT_HEADER = "guardian-passport";
export const PASSPORT_MAX_LIFETIME_MS = 10 * 60_000;
/** Clock difference allowed between Guardian and the receiver. */
export const PASSPORT_DEFAULT_SKEW_MS = 60_000;

const MAX_PASSPORT_LENGTH = 4_096;

export type PassportBasis = "standing" | "mission" | "approved";

export type PassportClaims = Readonly<{
  v: typeof PASSPORT_FORMAT;
  pid: string;
  iss: string;
  kid: string;
  aud: string;
  iat: number;
  exp: number;
  act: "api.request";
  bind: string;
  amt?: Readonly<{ valueCents: number; currency: string }>;
  basis: PassportBasis;
  hv: "passkey" | "session";
}>;

export type PassportRefusalReason =
  | "MALFORMED_PASSPORT"
  | "UNKNOWN_KEY"
  | "SIGNATURE_INVALID"
  | "WRONG_AUDIENCE"
  | "EXPIRED"
  | "NOT_YET_VALID"
  | "REQUEST_MISMATCH"
  | "AMOUNT_MISMATCH"
  | "CURRENCY_MISMATCH"
  | "REPLAYED"
  | "VERIFIER_MISCONFIGURED";

export type PassportVerification =
  | Readonly<{ ok: true; claims: PassportClaims }>
  | Readonly<{ ok: false; reason: PassportRefusalReason }>;

export type PassportHeader = Readonly<{ name: string; value: string }>;

/** The request exactly as the receiver got it. */
export type PassportRequest = Readonly<{
  method: string;
  /** The full URL the request was sent to, as the sender wrote it. */
  targetUri: string;
  headers:
    | Headers
    | Readonly<Record<string, string>>
    | readonly PassportHeader[];
  /** The exact body text, or undefined when there was none. */
  body?: string;
}>;

/** Ids already accepted; the receiver keeps it until each `exp` passes. */
export type PassportReplayStore = Readonly<{
  /** Records `pid` and answers true only the first time it is seen. */
  firstUse(pid: string, expiresAtEpochMs: number): boolean | Promise<boolean>;
}>;

export type PassportKeySet = Readonly<{
  format: typeof PASSPORT_KEYS_FORMAT;
  keys: readonly Readonly<Record<string, unknown>>[];
}>;

export type VerifyPassportOptions = Readonly<{
  /** Guardian's published passport keys (`GET /v1/passports/keys`). */
  keys: PassportKeySet | readonly Readonly<Record<string, unknown>>[];
  /** This receiver's own https origin, e.g. "https://shop.example". */
  audience: string;
  request: PassportRequest;
  replay: PassportReplayStore;
  /** Required when the request moves money: what the receiver charges. */
  expectedAmount?: Readonly<{ valueCents: number; currency: string }>;
  /** Issuers accepted (host names); default any. */
  issuers?: readonly string[];
  nowEpochMs?: number;
  skewMs?: number;
  /**
   * Header names (lower case) that are part of the authorized request. By
   * default every received header is, except transport headers and the
   * passport's own (see `PASSPORT_UNBOUND_HEADERS`).
   */
  boundHeaders?: readonly string[];
}>;

/**
 * Headers a sender or the network adds that are never bound. The
 * credentials the receiver checks itself (`authorization`, `cookie`, ...)
 * are among them: an authorized request never carries one, and Guardian's
 * hosted connectors add the account's own credential only when they send.
 */
export const PASSPORT_UNBOUND_HEADERS: ReadonlySet<string> = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "guardian-passport",
  "guardian-passport-headers",
  "content-digest",
  "signature",
  "signature-input",
  "host",
  "content-length",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "te",
  "upgrade",
  "accept-encoding",
  "user-agent",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "forwarded",
  "via",
  "cdn-loop",
]);

function plainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** guardian-canonical-json.v1: keys sorted, no white space. */
function canonical(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || Object.is(value, -0)) {
      throw new TypeError("not a whole number");
    }
    return String(value);
  }
  if (Array.isArray(value)) {
    return `[${(value as readonly unknown[]).map(canonical).join(",")}]`;
  }
  if (plainObject(value)) {
    return `{${Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(",")}}`;
  }
  throw new TypeError("not canonical JSON");
}

const sha256Hex = (text: string) =>
  createHash("sha256").update(text, "utf8").digest("hex");

/** RFC 9530 `Content-Digest` of the exact body text. */
export function passportContentDigest(body: string): string {
  const digest = createHash("sha256").update(body, "utf8").digest("base64");
  return `sha-256=:${digest}:`;
}

function headerList(headers: PassportRequest["headers"]): PassportHeader[] {
  if (typeof Headers !== "undefined" && headers instanceof Headers) {
    return [...headers.entries()].map(([name, value]) => ({ name, value }));
  }
  if (Array.isArray(headers)) return [...(headers as PassportHeader[])];
  return Object.entries(headers as Record<string, string>).map(
    ([name, value]) => ({ name, value }),
  );
}

/**
 * The request binding digest: method, target URI, the bound headers (lower
 * case names, trimmed values, sorted) and the body's content digest. The
 * same digest Guardian computes from the request it authorized.
 */
export function passportBinding(
  input: Readonly<{
    method: string;
    targetUri: string;
    headers: readonly PassportHeader[];
    contentDigest: string | null;
  }>,
): string {
  const sent = new Map<string, string>();
  for (const header of input.headers) {
    sent.set(header.name.toLowerCase(), header.value.trim());
  }
  const headers = [...sent.entries()]
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return sha256Hex(
    canonical({
      domain: PASSPORT_BINDING_DOMAIN,
      act: "api.request",
      method: input.method,
      targetUri: input.targetUri,
      headers,
      contentDigest: input.contentDigest,
    }),
  );
}

/** The bytes Guardian signs for a passport. */
export function passportSigningBytes(claims: PassportClaims): Buffer {
  return Buffer.from(
    canonical({ domain: PASSPORT_DOMAIN, passport: claims }),
    "utf8",
  );
}

const BASE64URL = /^[A-Za-z0-9_-]+$/;
const PASSPORT_ID = /^gpp_[A-Za-z0-9_-]{8,128}$/;
const KEY_ID = /^gpkey_[0-9a-f]{32}$/;
const BIND = /^[0-9a-f]{64}$/;
const CURRENCY = /^[A-Z]{3}$/;
const CLAIM_FIELDS = new Set([
  "v",
  "pid",
  "iss",
  "kid",
  "aud",
  "iat",
  "exp",
  "act",
  "bind",
  "amt",
  "basis",
  "hv",
]);

function fromBase64url(text: string): Buffer | null {
  if (!BASE64URL.test(text)) return null;
  const bytes = Buffer.from(text, "base64url");
  return bytes.toString("base64url") === text ? bytes : null;
}

function httpsOrigin(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 512) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.origin === value;
  } catch {
    return false;
  }
}

const whole = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

function readClaims(value: unknown): PassportClaims | null {
  if (!plainObject(value)) return null;
  if (Object.keys(value).some((key) => !CLAIM_FIELDS.has(key))) return null;
  const c = value;
  if (c.v !== PASSPORT_FORMAT || c.act !== "api.request") return null;
  if (typeof c.pid !== "string" || !PASSPORT_ID.test(c.pid)) return null;
  if (typeof c.iss !== "string" || c.iss.length === 0 || c.iss.length > 255)
    return null;
  if (typeof c.kid !== "string" || !KEY_ID.test(c.kid)) return null;
  if (!httpsOrigin(c.aud)) return null;
  if (!whole(c.iat) || !whole(c.exp) || c.exp <= c.iat) return null;
  if (c.exp - c.iat > PASSPORT_MAX_LIFETIME_MS) return null;
  if (typeof c.bind !== "string" || !BIND.test(c.bind)) return null;
  if (c.basis !== "standing" && c.basis !== "mission" && c.basis !== "approved")
    return null;
  if (c.hv !== "passkey" && c.hv !== "session") return null;
  if (c.amt !== undefined) {
    const amt = c.amt;
    if (
      !plainObject(amt) ||
      Object.keys(amt).length !== 2 ||
      !whole(amt.valueCents) ||
      typeof amt.currency !== "string" ||
      !CURRENCY.test(amt.currency)
    ) {
      return null;
    }
  }
  return c as unknown as PassportClaims;
}

/**
 * Reads `gp1.<claims>.<signature>`. The claims must be the canonical JSON
 * of what they hold, byte for byte. Checks shape only.
 */
export function parsePassport(
  compact: unknown,
): Readonly<{ claims: PassportClaims; signature: Buffer }> | null {
  if (typeof compact !== "string" || compact.length > MAX_PASSPORT_LENGTH) {
    return null;
  }
  const parts = compact.split(".");
  if (parts.length !== 3 || parts[0] !== "gp1") return null;
  const claimBytes = fromBase64url(parts[1]!);
  const signature = fromBase64url(parts[2]!);
  if (claimBytes === null || signature === null || signature.length !== 64) {
    return null;
  }
  let parsed: unknown;
  const text = claimBytes.toString("utf8");
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const claims = readClaims(parsed);
  if (claims === null) return null;
  try {
    if (canonical(claims) !== text) return null;
  } catch {
    return null;
  }
  return { claims, signature };
}

/** The passport key id of an Ed25519 public key `x`. */
export function passportKeyId(x: string): string {
  const digest = createHash("sha256")
    .update(Buffer.from(x, "base64url"))
    .digest("hex")
    .slice(0, 32);
  return `gpkey_${digest}`;
}

function findKey(
  keys: VerifyPassportOptions["keys"],
  kid: string,
): string | null {
  const list = Array.isArray(keys)
    ? keys
    : plainObject(keys) &&
        (keys as PassportKeySet).format === PASSPORT_KEYS_FORMAT
      ? (keys as PassportKeySet).keys
      : null;
  if (!Array.isArray(list)) return null;
  for (const key of list as readonly Readonly<Record<string, unknown>>[]) {
    if (!plainObject(key)) continue;
    if (key.kty !== "OKP" || key.crv !== "Ed25519") continue;
    if (key.kid !== kid || typeof key.x !== "string") continue;
    if (
      key.state !== undefined &&
      key.state !== "active" &&
      key.state !== "retiring"
    )
      continue;
    const bytes = fromBase64url(key.x);
    if (bytes === null || bytes.length !== 32) continue;
    if (passportKeyId(key.x) !== kid) continue;
    return key.x;
  }
  return null;
}

function signatureGood(
  claims: PassportClaims,
  x: string,
  sig: Buffer,
): boolean {
  try {
    return edVerify(
      null,
      passportSigningBytes(claims),
      createPublicKey({
        key: { kty: "OKP", crv: "Ed25519", x },
        format: "jwk",
      }),
      sig,
    );
  } catch {
    return false;
  }
}

/** Names the sender bound, so headers its HTTP stack adds stay unbound. */
export const PASSPORT_HEADERS_HEADER = "guardian-passport-headers";
const HEADER_NAME = /^[a-z0-9!#$%&'*+.^_`|~-]+$/;
const MAX_LISTED_HEADERS = 64;

/**
 * Headers an HTTP stack adds on its own (Node's fetch, browsers), with
 * the default values it adds them with. With a
 * header list these may arrive unlisted; any other unlisted header is a
 * mismatch, because Guardian never authorized it.
 */
const TRANSPORT_ADDED = new Set([
  "accept-language",
  "sec-fetch-mode",
  "sec-fetch-site",
  "sec-fetch-dest",
  "sec-fetch-user",
  "priority",
  "pragma",
  "cache-control",
]);

function transportAdded(
  name: string,
  value: string,
  hasBody: boolean,
): boolean {
  return (
    PASSPORT_UNBOUND_HEADERS.has(name) ||
    TRANSPORT_ADDED.has(name) ||
    name.startsWith("sec-ch-") ||
    (name === "accept" && value.trim() === "*/*") ||
    // fetch sets this for a string body sent without a content type.
    (hasBody &&
      name === "content-type" &&
      value.trim().toLowerCase() === "text/plain;charset=utf-8")
  );
}

function listedHeaderNames(value: string): string[] | null {
  const trimmed = value.trim();
  if (trimmed === "") return [];
  const names = trimmed.split(",").map((name) => name.trim());
  if (
    names.length > MAX_LISTED_HEADERS ||
    new Set(names).size !== names.length ||
    names.some(
      (name) => !HEADER_NAME.test(name) || PASSPORT_UNBOUND_HEADERS.has(name),
    )
  ) {
    return null;
  }
  return names;
}

/**
 * The headers a receiver binds, from what it received: the names the
 * receiver configured, else the names the sender listed in
 * `Guardian-Passport-Headers` (each must arrive exactly once, and any
 * other header must be one an HTTP stack adds on its own), else every
 * received header except `PASSPORT_UNBOUND_HEADERS`. The list cannot drop
 * or add a bound header unnoticed: the binding covers the header set.
 * `null` when the list is malformed or a listed header is missing.
 */
export function passportBoundHeaders(
  headers: PassportRequest["headers"],
  boundHeaders?: readonly string[],
  hasBody = false,
): PassportHeader[] | null {
  const all = headerList(headers);
  if (boundHeaders === undefined) {
    const listed = all.filter(
      ({ name }) => name.toLowerCase() === PASSPORT_HEADERS_HEADER,
    );
    if (listed.length > 1) return null;
    if (listed.length === 0) {
      return all.filter(
        ({ name }) => !PASSPORT_UNBOUND_HEADERS.has(name.toLowerCase()),
      );
    }
    const names = listedHeaderNames(listed[0]!.value);
    if (names === null) return null;
    const named = new Set(names);
    if (
      all.some(
        ({ name, value }) =>
          !named.has(name.toLowerCase()) &&
          !transportAdded(name.toLowerCase(), value, hasBody),
      )
    ) {
      return null;
    }
    const out: PassportHeader[] = [];
    for (const name of names) {
      const found = all.filter((header) => header.name.toLowerCase() === name);
      if (found.length !== 1) return null;
      out.push(found[0]!);
    }
    return out;
  }
  const allow = new Set(boundHeaders.map((name) => name.toLowerCase()));
  return all.filter(({ name }) => allow.has(name.toLowerCase()));
}

export function receivedHeader(
  headers: PassportRequest["headers"],
  wanted: string,
): string | null {
  const found = headerList(headers).filter(
    ({ name }) => name.toLowerCase() === wanted,
  );
  return found.length === 1 ? found[0]!.value.trim() : null;
}

/**
 * Checks a passport at the receiver with no call to Guardian. Refuses on
 * the first failed step. A passport is accepted once: the replay store
 * records its id.
 */
export async function verifyPassport(
  compact: unknown,
  options: VerifyPassportOptions,
): Promise<PassportVerification> {
  const no = (reason: PassportRefusalReason) =>
    ({ ok: false, reason }) as const;
  try {
    if (!httpsOrigin(options.audience) || options.replay === undefined) {
      return no("VERIFIER_MISCONFIGURED");
    }
    const parsed = parsePassport(compact);
    if (parsed === null) return no("MALFORMED_PASSPORT");
    const { claims, signature } = parsed;
    const x = findKey(options.keys, claims.kid);
    if (x === null) return no("UNKNOWN_KEY");
    if (!signatureGood(claims, x, signature)) return no("SIGNATURE_INVALID");
    if (
      options.issuers !== undefined &&
      !options.issuers.includes(claims.iss)
    ) {
      return no("UNKNOWN_KEY");
    }
    if (claims.aud !== options.audience) return no("WRONG_AUDIENCE");
    const now = options.nowEpochMs ?? Date.now();
    const skew = options.skewMs ?? PASSPORT_DEFAULT_SKEW_MS;
    if (!whole(skew) || skew > PASSPORT_MAX_LIFETIME_MS) {
      return no("VERIFIER_MISCONFIGURED");
    }
    if (now >= claims.exp + skew) return no("EXPIRED");
    if (now + skew < claims.iat) return no("NOT_YET_VALID");

    const request = options.request;
    let target: URL;
    try {
      target = new URL(request.targetUri);
    } catch {
      return no("REQUEST_MISMATCH");
    }
    if (target.origin !== options.audience) return no("REQUEST_MISMATCH");
    let digest: string | null = null;
    if (request.body !== undefined) {
      digest = passportContentDigest(request.body);
      const sent = receivedHeader(request.headers, "content-digest");
      if (sent !== null && sent !== digest) return no("REQUEST_MISMATCH");
    }
    const bound = passportBoundHeaders(
      request.headers,
      options.boundHeaders,
      request.body !== undefined,
    );
    if (bound === null) return no("REQUEST_MISMATCH");
    const bind = passportBinding({
      method: request.method.toUpperCase(),
      targetUri: request.targetUri,
      headers: bound,
      contentDigest: digest,
    });
    if (bind !== claims.bind) return no("REQUEST_MISMATCH");

    const expected = options.expectedAmount;
    if (claims.amt !== undefined || expected !== undefined) {
      if (claims.amt === undefined || expected === undefined) {
        return no("AMOUNT_MISMATCH");
      }
      if (claims.amt.currency !== expected.currency.toUpperCase()) {
        return no("CURRENCY_MISMATCH");
      }
      if (claims.amt.valueCents !== expected.valueCents) {
        return no("AMOUNT_MISMATCH");
      }
    }
    if (
      (await options.replay.firstUse(claims.pid, claims.exp + skew)) !== true
    ) {
      return no("REPLAYED");
    }
    return { ok: true, claims };
  } catch {
    return no("VERIFIER_MISCONFIGURED");
  }
}

/** An in-memory replay store for one process; entries drop after `exp`. */
export function createMemoryPassportReplayStore(
  now: () => number = Date.now,
): PassportReplayStore {
  const seen = new Map<string, number>();
  return {
    firstUse(pid, expiresAtEpochMs) {
      if (seen.has(pid)) return false;
      const at = now();
      for (const [id, until] of seen) if (until <= at) seen.delete(id);
      seen.set(pid, expiresAtEpochMs);
      return true;
    },
  };
}

/**
 * Adds the passport, the body's `Content-Digest` and the bound header
 * names (`Guardian-Passport-Headers`) to the headers of a request about to
 * be sent. The headers already set are left as they are.
 */
/**
 * The members of an RFC 9421 `Signature`/`Signature-Input` dictionary,
 * split on the commas outside quoted strings.
 */
export function signatureMembers(value: string): string[] {
  const members: string[] = [];
  let start = 0;
  let quoted = false;
  for (let i = 0; i < value.length; i += 1) {
    const char = value[i];
    if (quoted && char === "\\") i += 1;
    else if (char === '"') quoted = !quoted;
    else if (!quoted && char === ",") {
      members.push(value.slice(start, i));
      start = i + 1;
    }
  }
  members.push(value.slice(start));
  return members.map((member) => member.trim()).filter((m) => m !== "");
}

/** The value of one labelled member, or null when it is absent or repeated. */
export function signatureMember(value: string, label: string): string | null {
  const found = signatureMembers(value).filter((m) =>
    m.startsWith(`${label}=`),
  );
  return found.length === 1 ? found[0]! : null;
}

function withSignatureMember(
  existing: string | undefined,
  member: string,
): string {
  const label = member.slice(0, member.indexOf("=") + 1);
  const kept =
    existing === undefined
      ? []
      : signatureMembers(existing).filter((m) => !m.startsWith(label));
  return [...kept, member].join(", ");
}

export function attachPassport(
  headers: Readonly<Record<string, string>>,
  passport: string,
  body?: string,
  signature?: Readonly<{ signatureInput: string; signature: string }>,
): Record<string, string> {
  const out: Record<string, string> = {};
  let priorInput: string | undefined;
  let priorSignature: string | undefined;
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (
      lower === PASSPORT_HEADER ||
      lower === PASSPORT_HEADERS_HEADER ||
      lower === "content-digest" ||
      (signature !== undefined &&
        (lower === "signature-input" || lower === "signature"))
    ) {
      if (lower === "signature-input") priorInput = value;
      if (lower === "signature") priorSignature = value;
      continue;
    }
    out[name] = value;
  }
  const bound = Object.keys(out)
    .map((name) => name.toLowerCase())
    .filter((name) => !PASSPORT_UNBOUND_HEADERS.has(name))
    .sort();
  out["Guardian-Passport"] = passport;
  out["Guardian-Passport-Headers"] = bound.join(", ");
  if (body !== undefined) out["Content-Digest"] = passportContentDigest(body);
  if (signature !== undefined) {
    // Other signatures on the request stay; only a stale `guardian` goes.
    out["Signature-Input"] = withSignatureMember(
      priorInput,
      signature.signatureInput,
    );
    out["Signature"] = withSignatureMember(priorSignature, signature.signature);
  }
  return out;
}

export type PassportSource = Readonly<{
  passport?(
    requestId: string,
    audience: string,
  ): Promise<
    | {
        ok: true;
        passport: string;
        signatureInput?: string;
        signature?: string;
      }
    | { ok: false; reasonCode: string }
  >;
}>;

/**
 * Sends one authorized request with its passport. It asks Guardian for the
 * passport of `requestId` for the request's origin; if there is none (the
 * feature is off, Guardian is unreachable, or the request is not
 * authorized) the request goes out without the header, exactly as it
 * would have. Guardian's decision on the request is unaffected either way.
 */
export async function fetchWithPassport(
  client: PassportSource,
  requestId: string,
  url: string,
  init: Readonly<{
    method: string;
    headers?: Readonly<Record<string, string>>;
    body?: string;
  }>,
  transport: typeof fetch = fetch,
): Promise<Response & { passportAttached?: boolean }> {
  const headers = { ...(init.headers ?? {}) };
  let attached = false;
  let finalHeaders: Record<string, string> = headers;
  if (client.passport) {
    const audience = new URL(url).origin;
    const result = await client
      .passport(requestId, audience)
      .catch(() => ({ ok: false as const, reasonCode: "SERVICE_UNAVAILABLE" }));
    if (result.ok) {
      finalHeaders = attachPassport(
        headers,
        result.passport,
        init.body,
        result.signatureInput !== undefined && result.signature !== undefined
          ? {
              signatureInput: result.signatureInput,
              signature: result.signature,
            }
          : undefined,
      );
      attached = true;
    }
  }
  const response = await transport(url, {
    method: init.method,
    headers: finalHeaders,
    ...(init.body === undefined ? {} : { body: init.body }),
    // A passport is for this origin only: never follow a redirect with it.
    ...(attached ? { redirect: "manual" as const } : {}),
  });
  return Object.assign(response, { passportAttached: attached });
}
