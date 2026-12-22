import type {
  Attachment,
  BatchEmailParams,
  BatchEmailResponse,
  EmailError,
  EmailResponse,
} from "@antelopejs/interface-email";

import { type SendGridAttachment, loadAttachments } from "./attachments";
import { type BatchEntry, planRequests } from "./batch-plan";
import type { RefusedOutcome, SendGridError } from "./client";
import { getConfig } from "./config";
import { type LoadAttachments, deliver } from "./deliver";
import { type MailRequest, buildMailRequest } from "./message";
import { getFirstRecipient } from "./recipients";
import {
  createErrorResponse,
  createSkippedResponse,
  toEmailResponse,
  toFailureResponse,
} from "./responses";

/** Requests in a row that fail for a reason other than their own emails before the batch gives up on SendGrid. */
const MAX_CONSECUTIVE_OUTAGES = 5;

/** Times a request leaves without the emails SendGrid named, before the rest is reported unsent. */
const MAX_ROUNDS = 3;

const ABOUT_THE_EMAIL = new Set([
  "ATTACHMENT_UNREADABLE",
  "EMAIL_TOO_LARGE",
  "INVALID_REQUEST",
]);

const STOPPED = "an earlier email failed and continueOnError is false";

const PERSONALIZATION_FIELD = /^personalizations\.(\d+)/;

/** Loads the attachments of `defaults` once, and those of a single email when it leaves. */
function createLoader(shared: Attachment[] | undefined): LoadAttachments {
  let loaded: Promise<SendGridAttachment[]> | undefined;
  return (attachments) =>
    attachments === shared
      ? (loaded ??= loadAttachments(attachments))
      : loadAttachments(attachments);
}

/**
 * The errors of each email SendGrid named, by position in the request. Empty when an error is about the whole request,
 * because leaving emails out would not fix it.
 */
function errorsByPosition(
  errors: SendGridError[],
  sent: number,
): Map<number, SendGridError[]> {
  const named = new Map<number, SendGridError[]>();
  for (const error of errors) {
    const position = Number(PERSONALIZATION_FIELD.exec(error.field ?? "")?.[1]);
    if (Number.isNaN(position) || position >= sent) {
      return new Map();
    }
    named.set(position, [...(named.get(position) ?? []), error]);
  }
  return named;
}

function joinEntries(entries: BatchEntry[]): MailRequest {
  return {
    ...entries[0].mail,
    personalizations: entries.flatMap(({ mail }) => mail.personalizations),
  };
}

function createUnsentResponse(reason: string): EmailResponse {
  return createErrorResponse({
    code: "NOT_SENT",
    message: `This email was not sent: ${reason}`,
    retryable: true,
  });
}

class BatchRun {
  private readonly results = new Map<number, EmailResponse>();
  private readonly load: LoadAttachments;
  private readonly stopsOnError: boolean;
  private consecutiveOutages = 0;
  private stopReason: string | undefined;

  constructor(private readonly params: BatchEmailParams) {
    this.load = createLoader(params.defaults?.attachments);
    this.stopsOnError = params.continueOnError === false;
  }

  async run(): Promise<BatchEmailResponse> {
    const queue = planRequests(this.prepare(), this.stopsOnError).values();
    const lanes = this.stopsOnError ? 1 : getConfig().concurrency;
    await Promise.all(
      Array.from({ length: lanes }, async () => {
        for (const { entries } of queue) {
          await this.send(entries);
          if (this.stopReason !== undefined) {
            return;
          }
        }
      }),
    );
    return this.report();
  }

  private prepare(): BatchEntry[] {
    const entries: BatchEntry[] = [];
    for (const [index, message] of this.params.messages.entries()) {
      try {
        const mail = buildMailRequest({ ...this.params.defaults, ...message });
        if (mail) {
          entries.push({ index, mail });
        } else {
          this.results.set(index, createSkippedResponse());
        }
      } catch (error) {
        this.results.set(index, toFailureResponse(error));
        if (this.stopsOnError) {
          break;
        }
      }
    }
    return entries;
  }

  private async send(
    entries: BatchEntry[],
    roundsLeft = MAX_ROUNDS,
  ): Promise<void> {
    try {
      const outcome = await deliver(joinEntries(entries), this.load);
      if (outcome.kind === "refused" && entries.length > 1) {
        const named = errorsByPosition(outcome.errors, entries.length);
        if (named.size > 0) {
          await this.sendWithout(named, outcome, entries, roundsLeft);
          return;
        }
      }
      this.settle(entries, ({ mail }) =>
        toEmailResponse(outcome, mail.personalizations[0]),
      );
    } catch (error) {
      this.settle(entries, () => toFailureResponse(error));
    }
  }

  /** SendGrid refuses a request whole, so the emails it did not name were not sent and can leave again. */
  private async sendWithout(
    named: Map<number, SendGridError[]>,
    outcome: RefusedOutcome,
    entries: BatchEntry[],
    roundsLeft: number,
  ): Promise<void> {
    const end = this.stopsOnError ? Math.min(...named.keys()) : entries.length;
    for (const [position, errors] of named) {
      if (position <= end) {
        this.settle([entries[position]], () =>
          toEmailResponse({ ...outcome, errors }, undefined),
        );
      }
    }
    const rest = entries.filter(
      (_, position) => position < end && !named.has(position),
    );
    if (rest.length === 0) {
      return;
    }
    if (roundsLeft > 1) {
      await this.send(rest, roundsLeft - 1);
      return;
    }
    for (const { index } of rest) {
      this.results.set(
        index,
        createUnsentResponse(
          "SendGrid kept refusing the request over other emails in it",
        ),
      );
    }
  }

  private settle(
    entries: BatchEntry[],
    respond: (entry: BatchEntry) => EmailResponse,
  ): void {
    for (const entry of entries) {
      this.results.set(entry.index, respond(entry));
    }
    this.decideToStop(this.results.get(entries[0].index)?.error);
  }

  private decideToStop(error: EmailError | undefined): void {
    const isOutage =
      error && (error.retryable || !ABOUT_THE_EMAIL.has(error.code));
    this.consecutiveOutages = isOutage ? this.consecutiveOutages + 1 : 0;
    if (error && this.stopsOnError) {
      this.stopReason ??= STOPPED;
    } else if (error && this.consecutiveOutages >= MAX_CONSECUTIVE_OUTAGES) {
      this.stopReason ??= `${MAX_CONSECUTIVE_OUTAGES} requests in a row failed, the last with ${error.code}`;
    }
  }

  private report(): BatchEmailResponse {
    const { messages } = this.params;
    const unsent = createUnsentResponse(this.stopReason ?? STOPPED);
    const responses = messages.map((message, index) => ({
      ...(this.results.get(index) ?? unsent),
      batchId: message.batchId,
      index,
      recipient: getFirstRecipient(message.to),
    }));
    const successful = responses.filter(({ success }) => success).length;
    return {
      success: successful === messages.length,
      total: messages.length,
      successful,
      failed: messages.length - successful,
      responses,
    };
  }
}

/** Sends every email of a batch and answers for each one, sent or not, at its own index. */
export function sendBatch(
  params: BatchEmailParams,
): Promise<BatchEmailResponse> {
  return new BatchRun(params).run();
}
