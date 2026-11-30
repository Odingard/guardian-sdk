// Generated file — do not edit.
import { createPublicKey, verify } from "node:crypto";

import {
  passportBoundHeaders,
  passportContentDigest,
  receivedHeader,
  signatureMember,
  type PassportKeySet,
  type PassportRequest,
} from "./passport.js";

/**
 * The RFC 9421 HTTP Message Signature that travels beside a passport,
 * under the label `guardian`. Guardian signs it with the passport key over
 * the authorized request, so a receiver with a standard RFC 9421 library
 * and Guardian's passport keys can check it without this SDK.
 */
export const PASSPORT_SIGNATURE_LABEL = "guardian";
export const PASSPORT_SIGNATURE_TAG = "gpassport";

export type PassportSignatureComponents = Readonly<{
  method: string;
  targetUri: string;
  /** The bound headers, lower-case names, in the order they are covered. */
  headers: readonly Readonly<{ name: string; value: string }>[];
  contentDigest: string | null;
}>;

export type PassportSignatureParams = Readonly<{
  created: number;
  expires: number;
  keyid: string;
  nonce: string;
}>;

const sfString = (value: string) => {
  if (!/^[\x20-\x7e]*$/.test(value)) throw new TypeError("not an sf-string");
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
};

/** The `@signature-params` value (also the `Signature-Input` member). */
// The body digest is covered once, as its own component.
const signedHeaders = (components: PassportSignatureComponents) =>
  components.headers.filter((h) => h.name !== "content-digest");

export function passportSignatureParams(
  components: PassportSignatureComponents,
  params: PassportSignatureParams,
): string {
  const covered = [
    '"@method"',
    '"@target-uri"',
    ...signedHeaders(components).map((h) => sfString(h.name)),
    ...(components.contentDigest === null ? [] : ['"content-digest"']),
  ];
  return (
    `(${covered.join(" ")})` +
    `;created=${params.created};expires=${params.expires}` +
    `;keyid=${sfString(params.keyid)};alg="ed25519"` +
    `;nonce=${sfString(params.nonce)};tag="${PASSPORT_SIGNATURE_TAG}"`
  );
}

/** The RFC 9421 signature base, exactly the bytes Guardian signs. */
export function passportSignatureBase(
  components: PassportSignatureComponents,
  params: PassportSignatureParams,
): string {
  const lines = [
    `"@method": ${components.method.toUpperCase()}`,
    `"@target-uri": ${components.targetUri}`,
    ...signedHeaders(components).map((h) => `"${h.name}": ${h.value.trim()}`),
    ...(components.contentDigest === null
      ? []
      : [`"content-digest": ${components.contentDigest}`]),
    `"@signature-params": ${passportSignatureParams(components, params)}`,
  ];
  return lines.join("\n");
}

const PARAMS = new RegExp(
  '^guardian=(\\((?:"[a-z0-9@_.-]+"(?: "[a-z0-9@_.-]+")*)\\))' +
    ";created=(\\d{1,12});expires=(\\d{1,12})" +
    ';keyid="([A-Za-z0-9_.:-]{1,128})";alg="ed25519"' +
    ';nonce="(gpp_[0-9a-f]{32})";tag="gpassport"$',
);
const SIGNATURE = /^guardian=:([A-Za-z0-9+/]{86}==):$/;

export type PassportSignatureCheck =
  | Readonly<{ ok: true; keyid: string; nonce: string }>
  | Readonly<{
      ok: false;
      reason:
        | "MALFORMED"
        | "UNKNOWN_KEY"
        | "EXPIRED"
        | "REQUEST_MISMATCH"
        | "SIGNATURE_INVALID";
    }>;

/**
 * Checks the `guardian` RFC 9421 signature on a received request. It
 * covers the method, the target URI, the headers the passport binds and
 * the body digest; any change fails.
 */
export function verifyPassportSignature(
  request: PassportRequest,
  keys: PassportKeySet,
  nowEpochMs: number = Date.now(),
): PassportSignatureCheck {
  const header = (name: string) => receivedHeader(request.headers, name);
  const input = header("signature-input");
  const signature = header("signature");
  const member = (value: string | null) =>
    value === null ? null : signatureMember(value, PASSPORT_SIGNATURE_LABEL);
  const inputMember = member(input);
  const signatureValue = member(signature);
  const parsed = inputMember === null ? null : PARAMS.exec(inputMember);
  const sig = signatureValue === null ? null : SIGNATURE.exec(signatureValue);
  if (parsed === null || sig === null)
    return { ok: false, reason: "MALFORMED" };
  const [, list, created, expires, keyid, nonce] =
    parsed as unknown as string[];
  const now = Math.floor(nowEpochMs / 1000);
  if (now >= Number(expires) || now + 60 < Number(created)) {
    return { ok: false, reason: "EXPIRED" };
  }
  const key = keys.keys.find((k) => k.kid === keyid);
  if (key === undefined || typeof key.x !== "string") {
    return { ok: false, reason: "UNKNOWN_KEY" };
  }
  const hasBody = request.body !== undefined;
  const bound = passportBoundHeaders(request.headers, undefined, hasBody);
  if (bound === null) return { ok: false, reason: "REQUEST_MISMATCH" };
  const sent = hasBody ? header("content-digest") : null;
  const digest = hasBody ? passportContentDigest(request.body!) : null;
  if (hasBody && sent !== digest)
    return { ok: false, reason: "REQUEST_MISMATCH" };
  const components: PassportSignatureComponents = {
    method: request.method,
    targetUri: request.targetUri,
    headers: bound
      .map((h) => ({ name: h.name.toLowerCase(), value: h.value }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    contentDigest: digest,
  };
  const params = {
    created: Number(created),
    expires: Number(expires),
    keyid: keyid!,
    nonce: nonce!,
  };
  if (passportSignatureParams(components, params).split(";")[0] !== list) {
    return { ok: false, reason: "REQUEST_MISMATCH" };
  }
  const publicKey = createPublicKey({
    key: { kty: "OKP", crv: "Ed25519", x: key.x },
    format: "jwk",
  });
  const valid = verify(
    null,
    Buffer.from(passportSignatureBase(components, params), "utf8"),
    publicKey,
    Buffer.from(sig[1]!, "base64"),
  );
  return valid
    ? { ok: true, keyid: keyid!, nonce: nonce! }
    : { ok: false, reason: "SIGNATURE_INVALID" };
}
