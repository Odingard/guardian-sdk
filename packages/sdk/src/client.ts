// Generated file — do not edit.
import { randomBytes } from "node:crypto";

import { AgentActionProposalSchema } from "./proposal.js";
import {
  AgentExecutionRequestSchema,
  AgentExecutionReceiptSchema,
  McpEnableParametersV1Schema,
  McpInstallParametersV1Schema,
  ToolInvokeParametersV1Schema,
  type AgentExecutionReceipt,
  type ToolAmountDeclaration,
  type McpEnableParametersV1,
  type McpInstallParametersV1,
  type ToolInvokeParametersV1,
} from "./contracts/index.js";
import { createAgentProofSigner, type AgentProofPrivateJwk } from "./proof.js";

/**
 * developer SDK — a thin typed client over the Guardian agent REST
 * surface. External agents call this instead of hand-rolling envelopes: the
 * request, claim and execute calls produce the same canonical action
 * envelopes the gateway/kernel/capability path already governs.
 *
 * Published as `@odingard/guardian-sdk` (npm, Apache-2.0). For governed
 * execution of your own action code use `createGuard` (./guard.ts).
 */

export type GuardianClientConfig = Readonly<{
  /** Production: https://guardian-api.odingard.com */
  baseUrl: string;
  /** Agent credential (gak_…). */
  credential: string;
  /** Adapter audience for executes; defaults to the tool adapter. */
  adapterId?: string;
  /**
   * Optional proof of possession: the agent's private key (from
   * `generateAgentProofKey`). When set, every request is signed and sent
   * with a `DPoP` header, so a copied credential alone cannot act as this
   * agent once its owner requires the proof. The key is never sent.
   */
  proofKey?: AgentProofPrivateJwk;
  fetch?: typeof fetch;
}>;

export type GuardianToolInvocation = Readonly<{
  action: "tool.invoke";
  connectionId: string;
  toolName: string;
  arguments: Record<string, unknown>;
  /**
   * The owner's amount declaration for this tool, echoed exactly
   * as set in the Guardian console. Guardian reads the amount from
   * `arguments[amountArgument.argument]` and refuses the call unless this
   * equals the owner's declaration.
   */
  amountArgument?: ToolAmountDeclaration;
  /** The amount in cents; must equal what Guardian reads. */
  valueCents?: number;
  adapterId?: string;
  purpose?: string;
  /** Optional intent/plan provenance bound into the action. */
  intentId?: string;
  planId?: string;
  /**
   * Optional causal provenance: the recorded parent action
   * (request id) and/or the recorded effect (attempt id) this action
   * uses. Validated fail-closed against recorded evidence.
   */
  parentActionId?: string;
  sourceEffectId?: string;
}>;

export type GuardianMcpInvocation =
  | Readonly<{
      action: "mcp.install";
      connectionId: string;
      tool: McpInstallParametersV1["tool"];
      adapterId?: string;
      purpose?: string;
      intentId?: string;
      planId?: string;
      parentActionId?: string;
      sourceEffectId?: string;
    }>
  | Readonly<{
      action: "mcp.enable";
      connectionId: string;
      toolName: string;
      adapterId?: string;
      purpose?: string;
      intentId?: string;
      planId?: string;
      parentActionId?: string;
      sourceEffectId?: string;
    }>;

/**
 * Minimal passthrough for the data-lineage + agent-communication
 * actions. Callers supply the already-formed material parameters (the
 * corresponding *V1Schema validates server-side); the SDK forwards them
 * into the canonical proposal unchanged.
 */
export type GuardianGovernedInvocation = Readonly<{
  action:
    | "api.request"
    | "protected_data.derive"
    | "protected_data.transform"
    | "protected_data.export"
    | "agent.message"
    | "agent.share_context"
    | "agent.share_memory"
    | "agent.transfer_task"
    | "agent.transfer_capability";
  connectionId: string;
  materialParameters: Record<string, unknown>;
  /**
   * Money this action moves, in minor units (cents) of the account
   * currency. Bound into the action, so caps, "ask above" and approvals
   * apply to it.
   *
   * Guardian accepts it only when the action's definition derives the
   * same value from the action's parameters. For `api.request`, Guardian
   * derives it from the exact request for known money endpoints (Stripe
   * refunds, payouts, payments, charges, transfers): a money request must
   * declare exactly the amount in a form-encoded body
   * (`application/x-www-form-urlencoded`; any other content type is
   * refused), or it is refused (INVALID_REQUEST), and so is one whose
   * amount cannot be read unambiguously. A request that moves no
   * money must not declare it. Requires a Guardian deployment that
   * derives `api.request` amounts; older deployments refuse any declared
   * value on `api.request`.
   */
  valueCents?: number;
  /**
   * Merchant and category, checked against grant allowlists.
   * Not derived for `api.request` (the request names no merchant
   * unambiguously), so declaring them on an `api.request` is refused.
   */
  merchantId?: string;
  merchantCategory?: string;
  /** Whether this is a recurring payment (grant recurrence rules). */
  recurring?: boolean;
  adapterId?: string;
  purpose?: string;
  intentId?: string;
  planId?: string;
  parentActionId?: string;
  sourceEffectId?: string;
}>;

export type GuardianInvocation = (
  | GuardianToolInvocation
  | GuardianMcpInvocation
  | GuardianGovernedInvocation
) &
  Readonly<{
    /**
     * How long the request stays open, in ms (default 120000). An ASK that
     * no one approves within it expires. Whole number from 1 to
     * GUARDIAN_MAX_REQUEST_TTL_MS (the gateway's limit); anything else is
     * refused before a request is sent.
     */
    ttlMs?: number;
    /**
     * Watch mode: say that this caller handles the watched answer
     * (`decision: "DENY"`, reasonCode `WATCHED`, with `watched`). Sent as
     * a request header, never as part of the proposal. The guard sets it,
     * with `watchMode: true`, for tools that run in your own process; leave
     * it unset otherwise. A claim never asks for it.
     */
    watchAware?: boolean;
  }>;

/** The request header that marks a watch-aware request. */
const WATCH_AWARE_HEADER = "x-guardian-watch-aware";

/** Longest request window the gateway accepts (5 minutes). */
export const GUARDIAN_MAX_REQUEST_TTL_MS = 300_000;
export const GUARDIAN_DEFAULT_REQUEST_TTL_MS = 120_000;

export type GuardianRequestResult =
  | {
      ok: true;
      requestId: string;
      decision: "ALLOW" | "ASK" | "DENY";
      capabilityToken?: string;
      reasonCode?: string;
      /**
       * Watch mode, for a request sent with `watchAware: true`: the agent
       * is in watch mode and Guardian would have asked (`"ASK"`) or denied
       * (`"DENY"`) this call under the current rules. It comes with
       * `decision: "DENY"` and reasonCode `WATCHED`: Guardian issued no
       * capability and performs nothing for the call. With `watchMode: true`
       * the guard runs a tool that runs in your own process anyway, because
       * watch mode lets the agent's own tools run while Guardian watches.
       * Set only on an answer to a request sent with `watchAware: true`.
       */
      watched?: "ASK" | "DENY";
    }
  | {
      ok: false;
      reasonCode: string;
      /** The proposal's request id — needed to `claim` after an ASK. */
      requestId?: string;
    };

/** One of the agent's own requests that is waiting for a person (ASK). */
export type GuardianHeldRequest = Readonly<{
  requestId: string;
  /** The action requested, e.g. "tool.invoke". */
  action: string;
  /** The tool named in the request (tool.invoke, mcp.enable); else null. */
  toolName: string | null;
  /** The purpose the agent gave with the request. */
  purpose: string;
  createdAtEpochMs: number;
  expiresAtEpochMs: number;
}>;

export type GuardianPendingResult =
  | {
      ok: true;
      /** From newest to oldest. */
      requests: readonly GuardianHeldRequest[];
      /** Pass as `before` for the next page; null on the last page. */
      next: string | null;
    }
  | { ok: false; reasonCode: string };

export type GuardianWithdrawResult =
  | {
      ok: true;
      requestId: string;
      state: "withdrawn";
      withdrawnAtEpochMs: number;
    }
  | {
      ok: false;
      /**
       * NOT_FOUND (no held request of this agent with that id),
       * ALREADY_DECIDED (with `state`: approved, denied, expired …),
       * SERVICE_UNAVAILABLE (with `outcomeUnknown`), and others.
       */
      reasonCode: string;
      requestId?: string;
      state?: string;
      /**
       * Set when no clear answer came back: the connection failed, Guardian
       * answered 5xx, or an answer could not be read. The request may or may
       * not have been withdrawn; withdrawing it again with the same
       * requestId is safe and gives a clear answer. Without it, the failure
       * is Guardian's refusal and nothing changed.
       */
      outcomeUnknown?: true;
    };

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/**
 * The execution receipt, read leniently: fields a newer Guardian adds are
 * ignored instead of making a successful execute unreadable. Every field
 * this SDK reads is still checked.
 */
const LenientExecutionReceiptSchema =
  AgentExecutionReceiptSchema.strip().extend({
    delivered: AgentExecutionReceiptSchema.shape.delivered
      .unwrap()
      .strip()
      .optional(),
  });

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** The refusal code of an answer: reasonCode, then code, then the status. */
function refusalCode(
  data: Record<string, unknown> | null,
  status: number,
): string {
  return typeof data?.reasonCode === "string"
    ? data.reasonCode
    : typeof data?.code === "string"
      ? data.code
      : `HTTP_${status}`;
}

/** One listed held request, every field checked; null when one is off. */
function heldRequest(value: unknown): GuardianHeldRequest | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const entry = value as Record<string, unknown>;
  if (
    typeof entry.requestId !== "string" ||
    typeof entry.action !== "string" ||
    !(entry.toolName === null || typeof entry.toolName === "string") ||
    typeof entry.purpose !== "string" ||
    !Number.isSafeInteger(entry.createdAtEpochMs) ||
    !Number.isSafeInteger(entry.expiresAtEpochMs)
  ) {
    return null;
  }
  return {
    requestId: entry.requestId,
    action: entry.action,
    toolName: entry.toolName as string | null,
    purpose: entry.purpose,
    createdAtEpochMs: entry.createdAtEpochMs as number,
    expiresAtEpochMs: entry.expiresAtEpochMs as number,
  };
}

function randomId(prefix: "req" | "cor"): string {
  return `${prefix}_${randomBytes(16).toString("hex")}`;
}

export interface GuardianClient {
  /**
   * Request a capability for a tool/MCP action. ALLOW returns a
   * capabilityToken immediately; ASK returns decision "ASK" and the human
   * approves out-of-band (then call `claim`); DENY refuses.
   */
  request(invocation: GuardianInvocation): Promise<GuardianRequestResult>;
  /** Collect a capability after human approval of a prior ASK. */
  claim(requestId: string): Promise<GuardianRequestResult>;
  /**
   * Execute a held capability; resolves to the execution receipt.
   *
   * `outcomeUnknown: true` on a failure means the execute call was sent but
   * no usable answer came back (the connection failed, Guardian answered
   * 5xx, or an `ok: true` answer could not be read). Guardian may have
   * redeemed the capability and performed the action: do not retry it as a
   * new request; look it up by requestId (`receipts`) first.
   */
  execute(input: {
    requestId: string;
    capabilityToken: string;
  }): Promise<
    | { ok: true; receipt: AgentExecutionReceipt }
    | { ok: false; reasonCode: string; outcomeUnknown?: boolean }
  >;
  /**
   * The signed portable authority receipt (`greceipt.v1`) for a
   * completed request. Verify it with `verifyReceiptOffline` (no Guardian
   * credential or service needed) or `verifyReceiptOnline`.
   */
  portableReceipt(
    requestId: string,
  ): Promise<
    { ok: true; receipt: unknown } | { ok: false; reasonCode: string }
  >;
  /** Machine-readable proof for a request. */
  receipts(
    requestId: string,
  ): Promise<
    | { ok: true; requestId: string; receipts: readonly unknown[] }
    | { ok: false; reasonCode: string }
  >;
  /**
   * A permission passport (`gp1.…`) for this agent's own authorized
   * request, for one receiver (`audience`, an https origin). Send it as the
   * `Guardian-Passport` header (see `attachPassport`). Refused when the
   * request is not authorized or no longer in force, or when the deployment
   * does not issue passports.
   */
  passport?(
    requestId: string,
    audience: string,
  ): Promise<
    | {
        ok: true;
        passport: string;
        /** The RFC 9421 `guardian` pair: `Signature-Input` and `Signature`. */
        signatureInput?: string;
        signature?: string;
      }
    | { ok: false; reasonCode: string }
  >;
  /**
   * This agent's own requests still waiting for a person (held as ASK),
   * from newest to oldest, at most `limit` (1 to 100, default 20) per page.
   * It reads and changes nothing, and never returns another agent's
   * requests. Present on clients from `createGuardianClient`; optional so a
   * custom client still type-checks.
   */
  pending?(options?: {
    limit?: number;
    before?: string;
  }): Promise<GuardianPendingResult>;
  /**
   * Withdraw one of this agent's own held requests: the person no longer
   * sees it and it can never be claimed. It takes authority away and runs
   * nothing. Withdrawing again answers "withdrawn" again; a request the
   * person already decided answers ALREADY_DECIDED and nothing changes.
   * A failure with `outcomeUnknown: true` (no clear answer came back) may
   * or may not have withdrawn it; retrying with the same requestId is safe.
   * Present on clients from `createGuardianClient`.
   */
  withdraw?(requestId: string): Promise<GuardianWithdrawResult>;
}

function materialParametersFor(
  invocation: GuardianInvocation,
): Record<string, unknown> {
  if ("materialParameters" in invocation) {
    return invocation.materialParameters;
  }
  if (invocation.action === "tool.invoke") {
    const params: ToolInvokeParametersV1 = ToolInvokeParametersV1Schema.parse({
      schema: "odingard.guardian.tool.invoke.v1",
      connectionId: invocation.connectionId,
      toolName: invocation.toolName,
      arguments: invocation.arguments,
      ...(invocation.amountArgument === undefined
        ? {}
        : { amountArgument: invocation.amountArgument }),
    });
    return { ...params };
  }
  if (invocation.action === "mcp.install") {
    const params: McpInstallParametersV1 = McpInstallParametersV1Schema.parse({
      schema: "odingard.guardian.mcp.install.v1",
      connectionId: invocation.connectionId,
      tool: invocation.tool,
    });
    return { ...params };
  }
  const params: McpEnableParametersV1 = McpEnableParametersV1Schema.parse({
    schema: "odingard.guardian.mcp.enable.v1",
    connectionId: invocation.connectionId,
    toolName: invocation.toolName,
  });
  return { ...params };
}

const RESOURCE_TYPE: Record<string, string> = {
  "tool.invoke": "tool:server",
  "mcp.install": "mcp:server",
  "mcp.enable": "mcp:server",
  "api.request": "api:endpoint",
  "protected_data.derive": "protected:data",
  "protected_data.transform": "protected:data",
  "protected_data.export": "protected:data",
  "agent.message": "guardian-agent",
  "agent.share_context": "guardian-agent",
  "agent.share_memory": "guardian-agent",
  "agent.transfer_task": "guardian-agent",
  "agent.transfer_capability": "guardian-agent",
};

const DEFAULT_ADAPTER: Record<string, string> = {
  "api.request": "adp_00000002",
  "tool.invoke": "adp_00000006",
  "mcp.install": "adp_00000006",
  "mcp.enable": "adp_00000006",
  "protected_data.derive": "adp_00000005",
  "protected_data.transform": "adp_00000005",
  "protected_data.export": "adp_00000005",
  "agent.message": "adp_00000007",
  "agent.share_context": "adp_00000007",
  "agent.share_memory": "adp_00000007",
  "agent.transfer_task": "adp_00000007",
  "agent.transfer_capability": "adp_00000007",
};

/**
 * Watch mode: a watched answer carries `watch: { wouldDecision }`, what
 * Guardian would have decided under the current rules. Only an exact
 * "ASK" or "DENY" is kept; anything else (absent, "ALLOW", malformed)
 * leaves an ordinary DENY.
 */
function watchedDecision(value: unknown): "ASK" | "DENY" | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const wouldDecision = (value as { wouldDecision?: unknown }).wouldDecision;
  return wouldDecision === "ASK" || wouldDecision === "DENY"
    ? wouldDecision
    : undefined;
}

export function createGuardianClient(
  config: GuardianClientConfig,
): GuardianClient {
  const transport: FetchLike = config.fetch ?? fetch;
  const base = config.baseUrl.replace(/\/+$/, "");
  const proof = config.proofKey
    ? createAgentProofSigner(config.proofKey)
    : null;
  const call = async (
    path: string,
    body?: unknown,
    method: "GET" | "POST" = "POST",
    extraHeaders: Readonly<Record<string, string>> = {},
  ) => {
    // Serialized once: the bytes that are signed are the bytes sent.
    const text = body === undefined ? undefined : JSON.stringify(body);
    let response: Response;
    try {
      const init: RequestInit = {
        method,
        headers: {
          authorization: `Bearer ${config.credential}`,
          ...(text === undefined ? {} : { "content-type": "application/json" }),
          ...extraHeaders,
          // Last, so nothing passed in can replace the proof. A signing
          // failure is caught below: no proof, no request.
          ...(proof
            ? {
                DPoP: await proof.header({
                  method,
                  url: `${base}${path}`,
                  credential: config.credential,
                  ...(text === undefined ? {} : { body: text }),
                }),
              }
            : {}),
        },
        ...(text === undefined ? {} : { body: text }),
      };
      response = await transport(`${base}${path}`, init);
    } catch {
      // Fail closed: an unreachable Guardian is a refusal, never an allow.
      return {
        status: 0,
        body: { ok: false, reasonCode: "SERVICE_UNAVAILABLE" },
      };
    }
    const parsed = (await response.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    return { status: response.status, body: parsed };
  };

  const requestCapability = async (
    path: "/v1/agent/requests" | "/v1/agent/claims",
    body: unknown,
    extraHeaders: Readonly<Record<string, string>> = {},
  ): Promise<GuardianRequestResult> => {
    const response = await call(path, body, "POST", extraHeaders);
    // A watched answer counts only when this call asked for it.
    const askedForWatch = extraHeaders[WATCH_AWARE_HEADER] === "1";
    const data = response.body;
    const requestId = (body as { requestId?: unknown }).requestId;
    if (!data || data.ok !== true) {
      return {
        ok: false,
        reasonCode:
          typeof data?.reasonCode === "string"
            ? data.reasonCode
            : typeof data?.code === "string"
              ? data.code
              : `HTTP_${response.status}`,
        ...(typeof requestId === "string" ? { requestId } : {}),
      };
    }
    const answeredRequestId =
      typeof data.requestId === "string"
        ? data.requestId
        : ((body as { requestId?: string }).requestId ?? "");
    const reasonCode =
      typeof data.reasonCode === "string" ? data.reasonCode : undefined;
    if (data.decision === "ASK" || data.decision === "DENY") {
      const watched =
        askedForWatch && data.decision === "DENY" && reasonCode === "WATCHED"
          ? watchedDecision(data.watch)
          : undefined;
      return {
        ok: true,
        requestId: answeredRequestId,
        decision: data.decision,
        ...(reasonCode === undefined ? {} : { reasonCode }),
        ...(watched === undefined ? {} : { watched }),
      };
    }
    // An ALLOW needs a capability token. The hosted gateway answers an ALLOW
    // with `token` and no `decision`; `capabilityToken` and
    // `decision: "ALLOW"` are accepted too. Any other decision value, or no
    // token, is a malformed answer and fails closed as a denial.
    const capabilityToken =
      nonEmptyString(data.capabilityToken) ?? nonEmptyString(data.token);
    if (
      (data.decision === undefined || data.decision === "ALLOW") &&
      capabilityToken !== undefined
    ) {
      return {
        ok: true,
        requestId: answeredRequestId,
        decision: "ALLOW",
        capabilityToken,
        ...(reasonCode === undefined ? {} : { reasonCode }),
      };
    }
    return {
      ok: true,
      requestId: answeredRequestId,
      decision: "DENY",
      reasonCode: "MALFORMED_RESPONSE",
    };
  };

  return {
    request(invocation) {
      const ttlMs = invocation.ttlMs ?? GUARDIAN_DEFAULT_REQUEST_TTL_MS;
      if (
        !Number.isSafeInteger(ttlMs) ||
        ttlMs < 1 ||
        ttlMs > GUARDIAN_MAX_REQUEST_TTL_MS
      ) {
        throw new RangeError(
          `ttlMs must be a whole number from 1 to ${GUARDIAN_MAX_REQUEST_TTL_MS}`,
        );
      }
      const requestId = randomId("req");
      const proposal = AgentActionProposalSchema.parse({
        schemaVersion: 1,
        requestId,
        correlationId: randomId("cor"),
        action: invocation.action,
        resource: `${RESOURCE_TYPE[invocation.action]}:${invocation.connectionId}`,
        uses: 1,
        materialParameters: materialParametersFor(invocation),
        purpose: invocation.purpose ?? `Guardian ${invocation.action}`,
        initiatingContext: "agent",
        requestedAdapterId:
          invocation.adapterId ??
          DEFAULT_ADAPTER[invocation.action] ??
          "adp_00000006",
        requestedTtlMs: ttlMs,
        ...("valueCents" in invocation && invocation.valueCents !== undefined
          ? { valueCents: invocation.valueCents }
          : {}),
        ...("merchantId" in invocation && invocation.merchantId !== undefined
          ? { merchantId: invocation.merchantId }
          : {}),
        ...("merchantCategory" in invocation &&
        invocation.merchantCategory !== undefined
          ? { merchantCategory: invocation.merchantCategory }
          : {}),
        ...("recurring" in invocation && invocation.recurring !== undefined
          ? { recurring: invocation.recurring }
          : {}),
        ...(invocation.intentId !== undefined
          ? { intentId: invocation.intentId }
          : {}),
        ...(invocation.planId !== undefined
          ? { planId: invocation.planId }
          : {}),
        ...(invocation.parentActionId !== undefined
          ? { parentActionId: invocation.parentActionId }
          : {}),
        ...(invocation.sourceEffectId !== undefined
          ? { sourceEffectId: invocation.sourceEffectId }
          : {}),
      });
      return requestCapability(
        "/v1/agent/requests",
        proposal,
        invocation.watchAware === true ? { [WATCH_AWARE_HEADER]: "1" } : {},
      );
    },

    claim(requestId) {
      return requestCapability("/v1/agent/claims", {
        schemaVersion: 1,
        requestId,
      });
    },

    async execute({ requestId, capabilityToken }) {
      const request = AgentExecutionRequestSchema.parse({
        schemaVersion: 1,
        requestId,
        capabilityToken,
      });
      const response = await call("/v1/agent/execute", request);
      const data = response.body;
      const receipt = LenientExecutionReceiptSchema.safeParse(data?.receipt);
      if (data?.ok === true && receipt.success) {
        return { ok: true, receipt: receipt.data as AgentExecutionReceipt };
      }
      const reasonCode =
        typeof data?.reasonCode === "string"
          ? data.reasonCode
          : typeof data?.code === "string"
            ? data.code
            : data?.ok === true
              ? "RECEIPT_UNREADABLE"
              : `HTTP_${response.status}`;
      // The execute was sent. Unless Guardian answered with a readable
      // refusal (a 4xx, or a 2xx `ok: false`), it may have performed the
      // action: no answer, a 5xx, an unreadable body, or an `ok: true`
      // whose receipt cannot be read.
      const definitiveRefusal =
        response.status >= 200 &&
        response.status < 500 &&
        data !== null &&
        data.ok === false;
      return {
        ok: false,
        reasonCode,
        ...(definitiveRefusal ? {} : { outcomeUnknown: true }),
      };
    },

    async portableReceipt(requestId) {
      const response = await call(
        `/v1/agent/receipts/${encodeURIComponent(requestId)}/portable`,
        undefined,
        "GET",
      );
      const data = response.body;
      if (!data || data.ok !== true || typeof data.receipt !== "object") {
        return {
          ok: false,
          reasonCode:
            typeof data?.reasonCode === "string"
              ? data.reasonCode
              : typeof data?.code === "string"
                ? data.code
                : `HTTP_${response.status}`,
        };
      }
      return { ok: true, receipt: data.receipt };
    },

    async pending(options = {}) {
      const query = new URLSearchParams({ status: "pending" });
      if (options.limit !== undefined)
        query.set("limit", String(options.limit));
      if (options.before !== undefined) query.set("before", options.before);
      const response = await call(
        `/v1/agent/requests?${query.toString()}`,
        undefined,
        "GET",
      );
      const data = response.body;
      if (!data || data.ok !== true || !Array.isArray(data.requests)) {
        return { ok: false, reasonCode: refusalCode(data, response.status) };
      }
      const requests: GuardianHeldRequest[] = [];
      for (const entry of data.requests as unknown[]) {
        const held = heldRequest(entry);
        // An entry this SDK cannot read fails the whole answer closed.
        if (held === null) {
          return { ok: false, reasonCode: "MALFORMED_RESPONSE" };
        }
        requests.push(held);
      }
      return {
        ok: true,
        requests,
        next: typeof data.next === "string" ? data.next : null,
      };
    },

    async withdraw(requestId) {
      const response = await call(
        `/v1/agent/requests/${encodeURIComponent(requestId)}/withdraw`,
        {},
        "POST",
      );
      const data = response.body;
      if (
        data?.ok === true &&
        data.state === "withdrawn" &&
        typeof data.requestId === "string" &&
        typeof data.withdrawnAtEpochMs === "number"
      ) {
        return {
          ok: true,
          requestId: data.requestId,
          state: "withdrawn",
          withdrawnAtEpochMs: data.withdrawnAtEpochMs,
        };
      }
      // Anything else is not a confirmed withdrawal, whatever `ok` says.
      // A readable refusal (a 2xx to 4xx answer with `ok: false`) says
      // nothing changed; without one (no answer, a 5xx, an unreadable
      // answer) Guardian may have withdrawn the request.
      const definitiveRefusal =
        response.status >= 200 &&
        response.status < 500 &&
        data !== null &&
        data.ok === false;
      return {
        ok: false,
        reasonCode:
          data?.ok === true
            ? "MALFORMED_RESPONSE"
            : refusalCode(data, response.status),
        ...(typeof data?.requestId === "string"
          ? { requestId: data.requestId }
          : {}),
        ...(typeof data?.state === "string" ? { state: data.state } : {}),
        ...(definitiveRefusal ? {} : { outcomeUnknown: true as const }),
      };
    },

    async receipts(requestId) {
      const response = await call(
        `/v1/agent/receipts/${encodeURIComponent(requestId)}`,
        undefined,
        "GET",
      );
      const data = response.body;
      if (!data || data.ok !== true || !Array.isArray(data.receipts)) {
        return {
          ok: false,
          reasonCode:
            typeof data?.code === "string"
              ? data.code
              : `HTTP_${response.status}`,
        };
      }
      return {
        ok: true,
        requestId: data.requestId as string,
        receipts: data.receipts as readonly unknown[],
      };
    },

    async passport(requestId, audience) {
      const response = await call("/v1/agent/passports", {
        requestId,
        audience,
      });
      const data = response.body;
      if (
        !data ||
        data.ok !== true ||
        typeof data.passport !== "string" ||
        !data.passport.startsWith("gp1.")
      ) {
        return {
          ok: false,
          reasonCode:
            typeof data?.code === "string"
              ? data.code
              : `HTTP_${response.status}`,
        };
      }
      const pair =
        typeof data.signatureInput === "string" &&
        typeof data.signature === "string" &&
        data.signatureInput.startsWith("guardian=") &&
        data.signature.startsWith("guardian=:")
          ? { signatureInput: data.signatureInput, signature: data.signature }
          : {};
      return { ok: true, passport: data.passport, ...pair };
    },
  };
}
