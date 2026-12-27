import { setTimeout as delay } from "node:timers/promises";

import { getConfig } from "./config";

const HTTP_TOO_MANY_REQUESTS = 429;

/** RFC 9110: a gateway that lost the server behind it cannot say what that server did. */
const LOST_BY_GATEWAY = new Set([502, 504]);

const MIN_RATE_LIMIT_WAIT_MS = 1000;

/** The system calls that run before a connection opens. */
const CONNECTING = new Set(["connect", "getaddrinfo"]);

/** The errors that end a connection before a request can use it: undici's own timeout, and a refused certificate. */
const NEVER_CONNECTED = new Set([
  "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UND_ERR_CONNECT_TIMEOUT",
]);

export interface SendGridError {
  message: string;
  field: string | undefined;
}

export interface RefusedOutcome {
  kind: "refused";
  status: number;
  errors: SendGridError[];
}

/**
 * What became of one Mail Send request. `refused` and `unreachable` mean SendGrid sent nothing; `unknown` means the
 * request left and no answer tells whether SendGrid accepted it.
 */
export type SendOutcome =
  | { kind: "accepted"; messageId: string | undefined }
  | RefusedOutcome
  | { kind: "unreachable"; reason: string }
  | { kind: "unknown"; reason: string };

interface ErrorEntry {
  message: string;
  field?: string | null;
}

function isErrorEntry(entry: unknown): entry is ErrorEntry {
  return (
    typeof entry === "object" &&
    entry !== null &&
    "message" in entry &&
    typeof entry.message === "string" &&
    (!("field" in entry) ||
      entry.field === null ||
      typeof entry.field === "string")
  );
}

function isErrorBody(body: unknown): body is { errors: ErrorEntry[] } {
  return (
    typeof body === "object" &&
    body !== null &&
    "errors" in body &&
    Array.isArray(body.errors) &&
    body.errors.every(isErrorEntry)
  );
}

async function readErrors(response: Response): Promise<SendGridError[]> {
  const body: unknown = await response.json().catch(() => undefined);
  return isErrorBody(body)
    ? body.errors.map(({ message, field }) => ({
        message,
        field: field ?? undefined,
      }))
    : [];
}

async function readOutcome(response: Response): Promise<SendOutcome> {
  if (response.ok) {
    await response.arrayBuffer().catch(() => undefined);
    return {
      kind: "accepted",
      messageId: response.headers.get("x-message-id") ?? undefined,
    };
  }
  const errors = await readErrors(response);
  return LOST_BY_GATEWAY.has(response.status)
    ? { kind: "unknown", reason: `HTTP ${response.status}` }
    : { kind: "refused", status: response.status, errors };
}

/** Node.js groups the failures of a host's addresses in an `AggregateError`. */
function hasNeverConnected(cause: unknown): boolean {
  if (cause instanceof AggregateError) {
    return cause.errors.every(hasNeverConnected);
  }
  return (
    cause instanceof Error &&
    (("syscall" in cause && CONNECTING.has(String(cause.syscall))) ||
      ("code" in cause && NEVER_CONNECTED.has(String(cause.code))))
  );
}

function readFailure(cause: unknown): SendOutcome {
  const error = cause instanceof Error ? (cause.cause ?? cause) : cause;
  const code =
    error instanceof Error && "code" in error ? String(error.code) : "";
  const message = error instanceof Error ? error.message : String(error);
  return {
    kind: hasNeverConnected(error) ? "unreachable" : "unknown",
    reason: message || code,
  };
}

function rateLimitWait(response: Response): number {
  const resetAt = Number(response.headers.get("x-ratelimit-reset")) * 1000;
  return Math.max(resetAt - Date.now() || 0, MIN_RATE_LIMIT_WAIT_MS);
}

/**
 * Posts one Mail Send body. Only a rate-limited request is sent again, because SendGrid did not take it, and only when
 * the limit resets before `timeoutMs` runs out.
 */
export async function postMail(
  mail: Buffer<ArrayBuffer>,
): Promise<SendOutcome> {
  const { apiKey, baseUrl, timeoutMs } = getConfig();
  const deadline = performance.now() + timeoutMs;
  const request = {
    method: "POST",
    body: mail,
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    redirect: "manual" as const,
    signal: AbortSignal.timeout(timeoutMs),
  };

  try {
    for (;;) {
      const response = await fetch(`${baseUrl}/v3/mail/send`, request);
      const outcome = await readOutcome(response);
      const wait = rateLimitWait(response);
      if (
        response.status !== HTTP_TOO_MANY_REQUESTS ||
        performance.now() + wait >= deadline
      ) {
        return outcome;
      }
      await delay(wait);
    }
  } catch (error) {
    return readFailure(error);
  }
}
