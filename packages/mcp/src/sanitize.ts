/**
 * Payload sanitizing for the governed proxy.
 *
 * Arguments are checked and cleaned BEFORE Guardian decides, so what is
 * decided, held, signed and forwarded is one and the same payload. Results
 * are cleaned before the agent reads them.
 *
 * Always on: a field the tool's input schema does not declare is rejected.
 * Everything else comes from the owner's rules file (`--rules`).
 */

export type RedactKind = "secrets" | "ssn" | "cards" | "email";

export type ToolRules = {
  /** Argument → the only values it may take (each element, for an array). */
  allow?: Record<string, (string | number | boolean)[]>;
  /** Argument → largest number it may be. */
  max?: Record<string, number>;
  /** Argument (or "*") → pattern that no string inside it may match. */
  deny?: Record<string, string>;
  /** Replaced with [redacted] in arguments. */
  redact?: RedactKind[];
  /** Remove invisible and bidi characters from arguments. */
  stripHidden?: boolean;
  /** Cleaning applied to what the upstream returns. */
  response?: { redact?: RedactKind[]; stripHidden?: boolean };
};

/** Tool name → rules. "*" applies to every tool, on top of its own. */
export type SanitizeRules = Record<string, ToolRules>;

const KINDS: readonly string[] = ["secrets", "ssn", "cards", "email"];

/** Zero-width, bidi and tag characters. ZWJ/ZWNJ stay: scripts and emoji use them. */
const HIDDEN =
  /[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u{E0000}-\u{E007F}]/gu;

const INVISIBLE =
  /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u{E0000}-\u{E007F}]/gu;

const SECRETS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{22,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\b(?:sk|rk)[-_](?:live_|test_|proj-|ant-)?[A-Za-z0-9_-]{20,}/g,
  /\bgak_[A-Za-z0-9_-]{16,}/g,
  /\bAIza[0-9A-Za-z_-]{35}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/g,
];
const SSN = /\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g;
const CARD = /\b\d(?:[ -]?\d){12,18}\b/g;
const EMAIL =
  /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,24}\b/g;

function luhn(candidate: string): boolean {
  const digits = candidate.replace(/\D/g, "");
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return sum % 10 === 0;
}

type Clean = { redact: ReadonlySet<RedactKind>; stripHidden: boolean };

function cleanString(value: string, clean: Clean): string {
  let out = clean.stripHidden ? value.replace(HIDDEN, "") : value;
  const mark = "[redacted]";
  if (clean.redact.has("secrets")) {
    for (const pattern of SECRETS) out = out.replace(pattern, mark);
  }
  if (clean.redact.has("ssn")) out = out.replace(SSN, mark);
  if (clean.redact.has("cards")) {
    out = out.replace(CARD, (m) => (luhn(m) ? mark : m));
  }
  if (clean.redact.has("email")) out = out.replace(EMAIL, mark);
  return out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const TEXT_MIME = /^text\/|^application\/(json|xml|yaml)\b|\+(json|xml)\b/i;

/** Every string inside `value` cleaned; base64 payloads are left alone. */
function cleanValue(value: unknown, clean: Clean): unknown {
  if (typeof value === "string") return cleanString(value, clean);
  if (Array.isArray(value)) return value.map((v) => cleanValue(v, clean));
  if (!isRecord(value)) return value;
  const mime = typeof value.mimeType === "string" ? value.mimeType : undefined;
  // `blob` is always base64; `data` is plain text when the type says so.
  const opaque = (k: string) =>
    mime !== undefined &&
    (k === "blob" || (k === "data" && !TEXT_MIME.test(mime)));
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [
      k,
      opaque(k) ? v : cleanValue(v, clean),
    ]),
  );
}

/** The first field the schema does not declare, as a dotted path. */
function undeclared(
  schema: unknown,
  value: unknown,
  path: string,
): string | undefined {
  if (!isRecord(schema)) return undefined;
  // Combined or referenced schemas are left to the upstream server.
  if (["$ref", "anyOf", "oneOf", "allOf"].some((k) => k in schema)) {
    return undefined;
  }
  if (Array.isArray(value)) {
    for (const [i, item] of value.entries()) {
      const found = undeclared(schema.items, item, `${path}[${i}]`);
      if (found) return found;
    }
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  const properties = isRecord(schema.properties)
    ? schema.properties
    : undefined;
  const patterns = isRecord(schema.patternProperties)
    ? Object.entries(schema.patternProperties)
    : [];
  const extra = schema.additionalProperties;
  // A bare `{type: "object"}` declares nothing to check against.
  if (!properties && !patterns.length && extra !== false) return undefined;
  for (const [key, item] of Object.entries(value)) {
    const at = path ? `${path}.${key}` : key;
    let declared: unknown;
    if (properties && Object.hasOwn(properties, key)) {
      declared = properties[key];
    } else {
      const match = patterns.find(([source]) => matches(source, key));
      if (match) declared = match[1];
      else if ((extra ?? false) !== false) declared = extra;
      // (The reserved pin key is left for the SDK to refuse by name.)
      else if (key === "guardianContentPins") continue;
      else return at;
    }
    const found = undeclared(declared, item, at);
    if (found) return found;
  }
  return undefined;
}

function matches(source: string, key: string): boolean {
  try {
    return new RegExp(source, "u").test(key);
  } catch {
    return false;
  }
}

function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (!isRecord(value)) return [];
  return Object.entries(value).flatMap(([k, v]) => [k, ...strings(v)]);
}

function rulesFor(rules: SanitizeRules, tool: string): ToolRules[] {
  return ["*", tool].flatMap((key) =>
    Object.hasOwn(rules, key) ? [rules[key]!] : [],
  );
}

export type Sanitized =
  | { ok: true; args: Record<string, unknown>; changed: boolean }
  /** `why` names the argument and rule, never the value. */
  | { ok: false; why: string };

export function sanitizeArguments(
  rules: SanitizeRules,
  tool: string,
  inputSchema: Record<string, unknown>,
  args: Record<string, unknown>,
): Sanitized {
  const extra = undeclared(inputSchema, args, "");
  if (extra) {
    return {
      ok: false,
      why: `"${extra.slice(0, 100)}" is not in the tool's input schema`,
    };
  }
  const applied = rulesFor(rules, tool);
  const clean: Clean = {
    redact: new Set(applied.flatMap((r) => r.redact ?? [])),
    stripHidden: applied.some((r) => r.stripHidden === true),
  };
  const out = cleanValue(args, clean) as Record<string, unknown>;
  const has = (name: string) => Object.hasOwn(out, name);
  for (const rule of applied) {
    for (const [name, values] of Object.entries(rule.allow ?? {})) {
      if (!has(name)) continue;
      const given = Array.isArray(out[name]) ? out[name] : [out[name]];
      if (!(given as unknown[]).every((v) => values.includes(v as string))) {
        return { ok: false, why: `"${name}" is not an allowed value` };
      }
    }
    for (const [name, limit] of Object.entries(rule.max ?? {})) {
      if (!has(name)) continue;
      const given = out[name];
      // A number sent as text must not slip past the limit.
      if (typeof given !== "number" || !(given <= limit)) {
        return { ok: false, why: `"${name}" must be a number up to ${limit}` };
      }
    }
    for (const [name, source] of Object.entries(rule.deny ?? {})) {
      const target = name === "*" ? out : has(name) ? out[name] : undefined;
      const pattern = new RegExp(source, "i");
      // Invisible characters must not split a blocked word, whatever the cleaning rules say.
      const seen = strings(target).flatMap((s) => [
        s,
        s.replace(INVISIBLE, ""),
      ]);
      if (seen.some((s) => pattern.test(s))) {
        return { ok: false, why: `"${name}" matches a blocked pattern` };
      }
    }
  }
  return {
    ok: true,
    args: out,
    changed: JSON.stringify(out) !== JSON.stringify(args),
  };
}

function responseClean(rules: SanitizeRules, tool: string): Clean | undefined {
  const applied = rulesFor(rules, tool).map((r) => r.response ?? {});
  const clean: Clean = {
    redact: new Set(applied.flatMap((r) => r.redact ?? [])),
    stripHidden: applied.some((r) => r.stripHidden === true),
  };
  return clean.redact.size || clean.stripHidden ? clean : undefined;
}

/** What the upstream returned, cleaned by the owner's `response` rules. */
export function sanitizeResult<T>(
  rules: SanitizeRules,
  tool: string,
  result: T,
): T {
  const clean = responseClean(rules, tool);
  return clean ? (cleanValue(result, clean) as T) : result;
}

/** Cleans descriptions and titles only: names and schema values must still work. */
function cleanDocs(value: unknown, clean: Clean): unknown {
  if (Array.isArray(value)) return value.map((v) => cleanDocs(v, clean));
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [
      k,
      (k === "description" || k === "title") && typeof v === "string"
        ? cleanString(v, clean)
        : cleanDocs(v, clean),
    ]),
  );
}

/**
 * The tool as the agent sees it. A cleaned result may no longer satisfy the
 * upstream's output schema, so that schema is not advertised.
 */
export function sanitizeTool<T extends { name: string }>(
  rules: SanitizeRules,
  tool: T,
): T {
  const clean = responseClean(rules, tool.name);
  if (!clean) return tool;
  const out = cleanDocs(tool, clean) as Record<string, unknown>;
  delete out.outputSchema;
  return { ...out, name: tool.name } as T;
}

/** Rule names that match no tool: a misspelt one would otherwise limit nothing. */
export function unknownRules(
  rules: SanitizeRules,
  tools: Iterable<string>,
): string[] {
  const known = new Set(["*", ...tools]);
  return Object.keys(rules).filter((k) => !known.has(k));
}

/** Validate a parsed rules file. A typo is an error, never a skipped rule. */
export function parseRules(input: unknown): SanitizeRules {
  const fail = (what: string): never => {
    throw new Error(`guardian-mcp proxy: invalid rules file: ${what}.`);
  };
  const object = (v: unknown, what: string) =>
    isRecord(v) ? v : fail(`${what} must be an object`);
  const only = (v: Record<string, unknown>, keys: string[], what: string) => {
    for (const k of Object.keys(v)) {
      if (!keys.includes(k)) fail(`unknown setting "${k}" in ${what}`);
    }
  };
  const cleaning = (v: Record<string, unknown>, what: string) => {
    if (
      v.redact !== undefined &&
      !(Array.isArray(v.redact) && v.redact.every((k) => KINDS.includes(k)))
    ) {
      fail(`${what}.redact takes a list of ${KINDS.join(", ")}`);
    }
    if (v.stripHidden !== undefined && typeof v.stripHidden !== "boolean") {
      fail(`${what}.stripHidden must be true or false`);
    }
  };
  for (const [tool, raw] of Object.entries(object(input, "the file"))) {
    const rule = object(raw, tool);
    only(
      rule,
      ["allow", "max", "deny", "redact", "stripHidden", "response"],
      tool,
    );
    cleaning(rule, tool);
    for (const [name, v] of Object.entries(
      object(rule.allow ?? {}, `${tool}.allow`),
    )) {
      if (!Array.isArray(v)) fail(`${tool}.allow.${name} must be a list`);
    }
    for (const [name, v] of Object.entries(
      object(rule.max ?? {}, `${tool}.max`),
    )) {
      if (typeof v !== "number") fail(`${tool}.max.${name} must be a number`);
    }
    for (const [name, v] of Object.entries(
      object(rule.deny ?? {}, `${tool}.deny`),
    )) {
      if (typeof v !== "string") fail(`${tool}.deny.${name} must be text`);
      try {
        new RegExp(v as string);
      } catch {
        fail(`${tool}.deny.${name} is not a valid pattern`);
      }
    }
    const response = object(rule.response ?? {}, `${tool}.response`);
    only(response, ["redact", "stripHidden"], `${tool}.response`);
    cleaning(response, `${tool}.response`);
  }
  return input as SanitizeRules;
}
