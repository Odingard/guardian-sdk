// Generated file — do not edit.
/**
 * Proof of possession for agent requests.
 *
 * An agent credential (gak_…) is a bearer secret: whoever holds a copy can
 * use it. An agent can also hold a key pair and sign every request, so a
 * copied credential alone is not enough. The owner registers the public
 * key in Guardian and may require the proof for that agent.
 *
 * The proof is a DPoP JWT (RFC 9449) sent in the `DPoP` header, signed
 * with ES256, with one added claim: `bdh`, the SHA-256 of the exact request
 * body, so the signed request cannot be replayed with a different body.
 *
 * Uses Web Crypto only (Node 20+, Deno, Bun, workers). The private key
 * never leaves the process and is never sent.
 */

import type { webcrypto } from "node:crypto";

/** A P-256 public key as a JWK. Safe to share; register it in Guardian. */
export type AgentProofPublicJwk = Readonly<{
  kty: "EC";
  crv: "P-256";
  x: string;
  y: string;
}>;

/** A P-256 private key as a JWK. Keep it secret; store it like a password. */
export type AgentProofPrivateJwk = AgentProofPublicJwk &
  Readonly<{ d: string }>;

export type AgentProofKeyPair = Readonly<{
  privateJwk: AgentProofPrivateJwk;
  publicJwk: AgentProofPublicJwk;
  /** RFC 7638 SHA-256 thumbprint of the public key (how Guardian names it). */
  thumbprint: string;
}>;

const encoder = new TextEncoder();

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function sha256(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(
    await crypto.subtle.digest("SHA-256", data as Uint8Array<ArrayBuffer>),
  );
}

const COORDINATE = /^[A-Za-z0-9_-]{43}$/;

function publicPart(jwk: unknown): AgentProofPublicJwk {
  const value = jwk as Record<string, unknown> | null;
  if (
    value === null ||
    typeof value !== "object" ||
    value.kty !== "EC" ||
    value.crv !== "P-256" ||
    typeof value.x !== "string" ||
    typeof value.y !== "string" ||
    !COORDINATE.test(value.x) ||
    !COORDINATE.test(value.y)
  ) {
    throw new TypeError("agent proof key must be a P-256 JWK");
  }
  return { kty: "EC", crv: "P-256", x: value.x, y: value.y };
}

/** RFC 7638 SHA-256 thumbprint of a P-256 public JWK, base64url. */
export async function agentProofThumbprint(
  publicJwk: AgentProofPublicJwk,
): Promise<string> {
  const key = publicPart(publicJwk);
  // Required members only, in lexicographic order, no whitespace.
  const canonical = `{"crv":"${key.crv}","kty":"${key.kty}","x":"${key.x}","y":"${key.y}"}`;
  return base64Url(await sha256(encoder.encode(canonical)));
}

/**
 * Creates a new key pair for an agent. Store `privateJwk` as a secret next
 * to the agent's credential; give `publicJwk` to the agent's owner to
 * register in Guardian.
 */
export async function generateAgentProofKey(): Promise<AgentProofKeyPair> {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const exported = (await crypto.subtle.exportKey(
    "jwk",
    pair.privateKey,
  )) as Record<string, unknown>;
  const publicJwk = publicPart(exported);
  if (typeof exported.d !== "string") {
    throw new TypeError("could not export the private key");
  }
  return {
    privateJwk: { ...publicJwk, d: exported.d },
    publicJwk,
    thumbprint: await agentProofThumbprint(publicJwk),
  };
}

export type AgentProofSigner = Readonly<{
  publicJwk: AgentProofPublicJwk;
  /** The value of the `DPoP` header for one request. */
  header(request: {
    method: string;
    /** The full request URL; its query and fragment are not signed. */
    url: string;
    /** The agent credential sent as the bearer token. */
    credential: string;
    /** The exact body text that will be sent; omit when there is none. */
    body?: string;
  }): Promise<string>;
}>;

/**
 * A signer for one private key. The key is imported once and cannot be
 * read back out of the signer.
 */
export function createAgentProofSigner(
  privateJwk: AgentProofPrivateJwk,
  options: Readonly<{
    /** Current time in milliseconds; for tests. */
    now?: () => number;
  }> = {},
): AgentProofSigner {
  const publicJwk = publicPart(privateJwk);
  if (typeof privateJwk.d !== "string" || privateJwk.d.length === 0) {
    throw new TypeError("agent proof key must be a private P-256 JWK");
  }
  const now = options.now ?? Date.now;
  let imported: Promise<webcrypto.CryptoKey> | null = null;
  const key = () => {
    imported ??= crypto.subtle.importKey(
      "jwk",
      { ...publicJwk, d: privateJwk.d },
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"],
    );
    return imported;
  };
  const protectedHeader = base64Url(
    encoder.encode(
      JSON.stringify({ typ: "dpop+jwt", alg: "ES256", jwk: publicJwk }),
    ),
  );
  return {
    publicJwk,
    async header(request) {
      const url = new URL(request.url);
      const body = encoder.encode(request.body ?? "");
      const claims: Record<string, unknown> = {
        htm: request.method.toUpperCase(),
        htu: `${url.origin}${url.pathname}`,
        iat: Math.floor(now() / 1000),
        jti: base64Url(crypto.getRandomValues(new Uint8Array(24))),
        ath: base64Url(await sha256(encoder.encode(request.credential))),
        ...(body.byteLength > 0 ? { bdh: base64Url(await sha256(body)) } : {}),
      };
      const signingInput = `${protectedHeader}.${base64Url(
        encoder.encode(JSON.stringify(claims)),
      )}`;
      // Web Crypto returns r || s, which is the JWS form for ES256.
      const signature = new Uint8Array(
        await crypto.subtle.sign(
          { name: "ECDSA", hash: "SHA-256" },
          await key(),
          encoder.encode(signingInput) as Uint8Array<ArrayBuffer>,
        ),
      );
      return `${signingInput}.${base64Url(signature)}`;
    },
  };
}
