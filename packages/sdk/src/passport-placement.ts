// Generated file — do not edit.
/**
 * Where a permission passport travels inside payment protocols. Both
 * places are fields the protocols already leave open, so a party that does
 * not check passports sees the same payment as before.
 *
 * - x402 (version 2): the payment payload's `extensions` map, under
 *   `X402_PASSPORT_EXTENSION`. The payment signature covers `payload`, not
 *   `extensions`, so the payment itself is unchanged.
 * - AP2: the closed payment mandate's `risk_data` map, under
 *   `AP2_PASSPORT_RISK_KEY`. Set it before the mandate is signed.
 */

export const X402_PASSPORT_EXTENSION = "odingard.guardian.passport";
export const AP2_PASSPORT_RISK_KEY = "odingard_guardian_passport";

const COMPACT = /^gp1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const MAX_COMPACT = 2048;

function plainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function compactOrThrow(passport: string): string {
  if (
    typeof passport !== "string" ||
    passport.length > MAX_COMPACT ||
    !COMPACT.test(passport)
  ) {
    throw new TypeError("not a passport");
  }
  return passport;
}

function compactOrNull(value: unknown): string | null {
  return typeof value === "string" &&
    value.length <= MAX_COMPACT &&
    COMPACT.test(value)
    ? value
    : null;
}

/** A copy of an x402 v2 payment payload carrying the passport. */
export function withX402Passport<T extends Record<string, unknown>>(
  paymentPayload: T,
  passport: string,
): T & { extensions: Record<string, unknown> } {
  if (!plainObject(paymentPayload) || paymentPayload.x402Version !== 2) {
    throw new TypeError("x402 passports need a version 2 payment payload");
  }
  const existing = paymentPayload.extensions;
  if (existing !== undefined && !plainObject(existing)) {
    throw new TypeError("x402 payment payload extensions must be an object");
  }
  return {
    ...paymentPayload,
    extensions: {
      ...(existing ?? {}),
      [X402_PASSPORT_EXTENSION]: { passport: compactOrThrow(passport) },
    },
  };
}

/** The passport an x402 payment payload carries, or null. */
export function x402Passport(paymentPayload: unknown): string | null {
  if (!plainObject(paymentPayload) || paymentPayload.x402Version !== 2) {
    return null;
  }
  const extensions = paymentPayload.extensions;
  if (!plainObject(extensions)) return null;
  const entry = extensions[X402_PASSPORT_EXTENSION];
  return plainObject(entry) ? compactOrNull(entry.passport) : null;
}

/** A copy of an AP2 mandate's `risk_data` carrying the passport. */
export function withAp2Passport(
  riskData: Readonly<Record<string, unknown>> | undefined,
  passport: string,
): Record<string, unknown> {
  if (riskData !== undefined && !plainObject(riskData)) {
    throw new TypeError("AP2 risk_data must be an object");
  }
  return {
    ...(riskData ?? {}),
    [AP2_PASSPORT_RISK_KEY]: compactOrThrow(passport),
  };
}

/** The passport an AP2 mandate's `risk_data` carries, or null. */
export function ap2Passport(riskData: unknown): string | null {
  return plainObject(riskData)
    ? compactOrNull(riskData[AP2_PASSPORT_RISK_KEY])
    : null;
}
