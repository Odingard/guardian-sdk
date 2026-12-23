import { describe, expect, it, vi } from "vitest";

import { parseCli } from "../src/config.js";
import { createGovernedProxy } from "../src/proxy.js";
import {
  parseRules,
  sanitizeArguments,
  sanitizeResult,
  sanitizeTool,
  type SanitizeRules,
} from "../src/sanitize.js";

const KEY = `AKIA${"A".repeat(16)}`;
const schema = {
  type: "object",
  properties: {
    body: { type: "string" },
    to: { type: "string" },
    amount: { type: "number" },
  },
};

function setup(rules: SanitizeRules = {}, log: (m: string) => void = () => {}) {
  const request = vi.fn(async () => ({
    ok: true,
    decision: "ASK",
    requestId: "req_1",
  }));
  const callTool = vi.fn(async () => ({
    content: [{ type: "text", text: `key ${KEY}\u202E` }],
  }));
  const proxy = createGovernedProxy({
    client: { request } as never,
    connectionId: "pcn_test_connection",
    rules,
    log,
    upstream: {
      listTools: async () => [
        { name: "send", description: "a\u200Bb", inputSchema: schema },
      ],
      callTool,
    },
  });
  return { proxy, request, callTool };
}

const text = (r: unknown) => JSON.stringify(r);

describe("payload sanitizing", () => {
  it.each<[string, SanitizeRules, Record<string, unknown>]>([
    ["an undeclared field", {}, { body: "x", sudo: true }],
    [
      "a value not allowed",
      { send: { allow: { to: ["a@x.io"] } } },
      { to: "b@x.io" },
    ],
    [
      "an amount over the limit",
      { send: { max: { amount: 50 } } },
      { amount: 51 },
    ],
    [
      "an amount sent as text",
      { send: { max: { amount: 50 } } },
      { amount: "51" },
    ],
    [
      "a blocked pattern",
      { "*": { deny: { "*": "drop table" } } },
      { body: "DROP TABLE x" },
    ],
    [
      "a blocked word split by invisible characters",
      { send: { deny: { body: "drop" } } },
      { body: "dr\u2060\u200Dop x" },
    ],
  ])("refuses %s before asking Guardian", async (_, rules, args) => {
    const { proxy, request, callTool } = setup(rules);
    const result = await proxy.callTool("send", args);
    expect(text(result)).toContain("PAYLOAD_REJECTED");
    expect(request).not.toHaveBeenCalled();
    expect(callTool).not.toHaveBeenCalled();
  });

  it("gives Guardian the redacted arguments, never the originals", async () => {
    const { proxy, request } = setup({ "*": { redact: ["secrets", "cards"] } });
    await proxy.callTool("send", {
      body: `${KEY} 4111 1111 1111 1111 1234567890123`,
    });
    const sent = text(request.mock.calls);
    expect(sent).not.toContain(KEY);
    expect(sent).not.toContain("4111");
    expect(sent).toContain("1234567890123");
  });

  it("cleans tool descriptions when asked", async () => {
    const { proxy } = setup({ "*": { response: { stripHidden: true } } });
    const tools = await proxy.listTools();
    expect(tools.find((t) => t.name === "send")?.description).toContain("ab");
  });

  it("keeps names and schema values, and drops the output schema", async () => {
    const tool = {
      name: "sk_search_knowledge_base_tool",
      description: `use ${KEY}`,
      inputSchema: {
        type: "object",
        properties: { to: { type: "string", enum: ["ops@example.com"] } },
      },
      outputSchema: { type: "object" },
    };
    const out = sanitizeTool(
      { "*": { response: { redact: ["secrets", "email"] } } },
      tool,
    );
    expect(out.name).toBe(tool.name);
    expect(out.description).toBe("use [redacted]");
    expect(out.inputSchema).toEqual(tool.inputSchema);
    expect(out).not.toHaveProperty("outputSchema");
  });

  it("cleans results", () => {
    const out = sanitizeResult(
      { send: { response: { redact: ["secrets"], stripHidden: true } } },
      "send",
      {
        content: [{ type: "text", text: `key ${KEY}\u202E` }],
        doc: { mimeType: "text/plain", data: KEY },
        image: { mimeType: "image/png", data: KEY },
      },
    );
    expect(out.content[0]!.text).toBe("key [redacted]");
    expect(out.doc.data).toBe("[redacted]");
    expect(out.image.data).toBe(KEY);
  });

  it.each([
    [{ type: "object", additionalProperties: false }, { verbose: true }, false],
    [
      { type: "object", patternProperties: { "^label_": {} } },
      { sudo: 1 },
      false,
    ],
    [
      { type: "object", patternProperties: { "^label_": {} } },
      { label_a: 1 },
      true,
    ],
    [{ type: "object" }, { anything: 1 }, true],
  ])("checks fields against %j with %j", (input, args, ok) => {
    expect(sanitizeArguments({}, "t", input, args).ok).toBe(ok);
  });

  it("refuses a rules file that names a tool the server lacks", async () => {
    const log = vi.fn();
    const { proxy } = setup({ sned: { max: { amount: 1 } } }, log);
    await expect(proxy.listTools()).rejects.toThrow(/no tools are served/);
    expect(log.mock.calls.flat().join(" ")).toContain("sned");
  });

  it("rejects a mistyped rules file", () => {
    expect(() => parseRules({ send: { allowed: {} } })).toThrow(
      /unknown setting/,
    );
    expect(() => parseRules({ send: { redact: ["secret"] } })).toThrow(
      /redact/,
    );
  });

  it("reads --rules before the upstream command", () => {
    const parsed = parseCli(
      ["proxy", "--rules", "r.json", "--", "srv", "--rules"],
      {
        GUARDIAN_BASE_URL: "https://g.example",
        GUARDIAN_AGENT_CREDENTIAL: "x",
        GUARDIAN_CONNECTION_ID: "pcn_test_connection",
      },
    );
    expect(parsed.ok && parsed.config.mode).toMatchObject({
      rulesFile: "r.json",
      command: "srv",
      args: ["--rules"],
    });
  });
});
