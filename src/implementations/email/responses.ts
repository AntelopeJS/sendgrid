import type { EmailResponse } from "@antelopejs/interface-email";

import type { RefusedOutcome, SendOutcome } from "./client";
import type { Personalization } from "./message";
import { Refusal, type RefusalDetails } from "./refusal";

export const PROVIDER_NAME = "sendgrid";

const HTTP_TOO_MANY_REQUESTS = 429;

const STATUS_CODES = new Map([
  [400, "INVALID_REQUEST"],
  [401, "UNAUTHORIZED"],
  [403, "FORBIDDEN"],
  [413, "EMAIL_TOO_LARGE"],
  [HTTP_TOO_MANY_REQUESTS, "RATE_LIMITED"],
]);

const HTTP_SERVER_ERROR_MIN = 500;

export function createErrorResponse(details: RefusalDetails): EmailResponse {
  const { retryable = false, ...error } = details;
  return {
    success: false,
    status: "failed",
    error: { ...error, retryable },
    timestamp: new Date(),
    provider: PROVIDER_NAME,
  };
}

/** The answer for an email that is not queued because the whitelist left it no recipient. */
export function createSkippedResponse(): EmailResponse {
  return {
    success: true,
    status: "queued",
    timestamp: new Date(),
    provider: PROVIDER_NAME,
  };
}

/** The answer for an error raised before the request, so nothing was sent. */
export function toFailureResponse(cause: unknown): EmailResponse {
  return createErrorResponse(
    cause instanceof Refusal
      ? cause.details
      : {
          code: "SEND_FAILED",
          message: cause instanceof Error ? cause.message : String(cause),
        },
  );
}

function toRefusedResponse({ status, errors }: RefusedOutcome): EmailResponse {
  return createErrorResponse({
    code: STATUS_CODES.get(status) ?? "API_ERROR",
    message: errors.map(({ message }) => message).join(" ") || `HTTP ${status}`,
    field: errors[0]?.field,
    retryable:
      status === HTTP_TOO_MANY_REQUESTS || status >= HTTP_SERVER_ERROR_MIN,
  });
}

/** What the outcome of a request means for one of the emails it carried. */
export function toEmailResponse(
  outcome: SendOutcome,
  personalization: Personalization | undefined,
): EmailResponse {
  switch (outcome.kind) {
    case "accepted": {
      const sendAt = personalization?.send_at ?? 0;
      return {
        success: true,
        status: sendAt * 1000 > Date.now() ? "scheduled" : "queued",
        messageId: outcome.messageId,
        timestamp: new Date(),
        provider: PROVIDER_NAME,
      };
    }
    case "refused":
      return toRefusedResponse(outcome);
    case "unreachable":
      return createErrorResponse({
        code: "UNREACHABLE",
        message: `SendGrid could not be reached, nothing was sent: ${outcome.reason}`,
        retryable: true,
      });
    case "unknown":
      return {
        ...createErrorResponse({
          code: "OUTCOME_UNKNOWN",
          message: `SendGrid did not say whether it accepted the email, so sending it again may deliver it twice: ${outcome.reason}`,
        }),
        status: "unknown",
      };
  }
}
