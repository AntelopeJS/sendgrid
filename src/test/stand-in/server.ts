import { randomBytes } from "node:crypto";
import {
  type IncomingMessage,
  type Server,
  type ServerResponse,
  createServer,
} from "node:http";
import { createServer as createTlsServer } from "node:https";
import { buffer } from "node:stream/consumers";
import { setTimeout as delay } from "node:timers/promises";

import { close, listen } from "../support/listen";
import type {
  ApiError,
  DeliveredEmail,
  MailBody,
  StandInPersonalization,
} from "./types";
import { isMailBody } from "./mail-body";
import { ValidateMail } from "./validation";

export const STAND_IN_API_KEY = "SG.stand-in";
export const VERIFIED_DOMAIN = "example.com";

const MAX_BYTES = 30 * 1024 * 1024;

/**
 * What the stand-in does to a request instead of answering it as SendGrid's documentation says. `accept-then-drop`
 * takes the emails and loses the connection before the answer leaves; `hang` never answers; `refuse-first` finds one
 * problem at a time, always in the first personalization.
 */
export type Fault =
  | { kind: "rate-limit"; resetInMs: number }
  | { kind: "status"; status: number }
  | { kind: "accept-then-drop" }
  | { kind: "hang" }
  | { kind: "refuse-first" };

function addressesOf(list: { email: string }[] | undefined): string[] {
  return (list ?? []).map(({ email }) => email);
}

function substitute(
  text: string | undefined,
  substitutions: Record<string, string> = {},
): string | undefined {
  return Object.entries(substitutions).reduce(
    (result, [tag, value]) => result?.split(tag).join(value),
    text,
  );
}

export class StandIn {
  /** Every email a request was accepted for, in arrival order. */
  readonly delivered: DeliveredEmail[] = [];
  /** Every body that reached the stand-in, refused ones included. */
  readonly requests: MailBody[] = [];
  connections = 0;
  maxInFlight = 0;
  /** How long each answer takes. */
  latencyMs = 0;
  private inFlight = 0;
  private faults: Fault[] = [];
  private constantFault: Fault | undefined;

  private constructor(
    private readonly server: Server,
    readonly url: string,
  ) {}

  /** Starts on a free local port, over TLS when it gets a certificate. */
  static async start(tls?: { key: string; cert: string }): Promise<StandIn> {
    const server = tls ? createTlsServer(tls) : createServer();
    const standIn = new StandIn(server, await listen(server));
    server.on("connection", () => {
      standIn.connections += 1;
    });
    server.on("request", (request, response) => {
      void standIn.handle(request, response);
    });
    return standIn;
  }

  /** Applies each fault to one of the next requests, in order. */
  failNext(...faults: Fault[]): void {
    this.faults.push(...faults);
  }

  failAlways(fault: Fault): void {
    this.constantFault = fault;
  }

  stop(): Promise<void> {
    return close(this.server);
  }

  private async handle(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    this.inFlight += 1;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    response.on("close", () => {
      this.inFlight -= 1;
    });
    const raw = await buffer(request).catch(() => undefined);
    if (!raw) {
      return;
    }
    if (this.latencyMs) {
      await delay(this.latencyMs);
    }
    this.answer(request, response, raw);
  }

  private answer(
    request: IncomingMessage,
    response: ServerResponse,
    raw: Buffer,
  ): void {
    if (request.url !== "/v3/mail/send") {
      this.refuse(response, 404, "not found");
      return;
    }
    if (request.method !== "POST") {
      this.refuse(response, 405, "method not allowed");
      return;
    }
    if (request.headers.authorization !== `Bearer ${STAND_IN_API_KEY}`) {
      this.refuse(
        response,
        401,
        "The provided authorization grant is invalid, expired, or revoked",
      );
      return;
    }
    if (!request.headers.accept) {
      this.refuse(response, 406, "Missing Accept header");
      return;
    }
    if (raw.byteLength >= MAX_BYTES) {
      this.refuse(response, 413, "Payload Too Large");
      return;
    }
    const body: unknown = JSON.parse(raw.toString("utf8"));
    if (!isMailBody(body)) {
      this.refuse(response, 400, "Bad Request");
      return;
    }
    this.requests.push(body);

    const fault = this.faults.shift() ?? this.constantFault;
    if (fault) {
      this.applyFault(fault, response, body);
      return;
    }
    const errors = ValidateMail(body);
    if (errors.length > 0) {
      this.send(response, 400, errors);
      return;
    }
    if (!body.from?.email.endsWith(`@${VERIFIED_DOMAIN}`)) {
      this.refuse(
        response,
        403,
        "The from address does not match a verified Sender Identity.",
        "from",
      );
      return;
    }
    if (body.mail_settings?.sandbox_mode?.enable) {
      response.writeHead(200).end();
      return;
    }
    response.writeHead(202, { "X-Message-Id": this.deliver(body) }).end();
  }

  private applyFault(
    fault: Fault,
    response: ServerResponse,
    body: MailBody,
  ): void {
    switch (fault.kind) {
      case "rate-limit":
        response.setHeader("X-RateLimit-Limit", "150");
        response.setHeader("X-RateLimit-Remaining", "0");
        response.setHeader(
          "X-RateLimit-Reset",
          String(Math.ceil((Date.now() + fault.resetInMs) / 1000)),
        );
        this.refuse(response, 429, "too many requests");
        return;
      case "status":
        this.refuse(response, fault.status, "internal error");
        return;
      case "accept-then-drop":
        this.deliver(body);
        response.destroy();
        return;
      case "refuse-first":
        this.refuse(
          response,
          400,
          "Does not contain a valid address.",
          "personalizations.0.to.0.email",
        );
        return;
      case "hang":
    }
  }

  private refuse(
    response: ServerResponse,
    status: number,
    message: string,
    field: string | null = null,
  ): void {
    this.send(response, status, [{ message, field, help: null }]);
  }

  private send(
    response: ServerResponse,
    status: number,
    errors: ApiError[],
  ): void {
    response
      .writeHead(status, { "Content-Type": "application/json" })
      .end(JSON.stringify({ errors }));
  }

  private deliver(body: MailBody): string {
    const messageId = randomBytes(16).toString("base64url");
    for (const personalization of body.personalizations ?? []) {
      this.delivered.push(this.emailOf(body, personalization, messageId));
    }
    return messageId;
  }

  private emailOf(
    body: MailBody,
    personalization: StandInPersonalization,
    messageId: string,
  ): DeliveredEmail {
    const { substitutions } = personalization;
    const contentOf = (type: string) =>
      substitute(
        body.content?.find((part) => part.type === type)?.value,
        substitutions,
      );
    return {
      messageId,
      to: addressesOf(personalization.to),
      cc: addressesOf(personalization.cc),
      bcc: addressesOf(personalization.bcc),
      from: body.from ?? { email: "" },
      replyTo: addressesOf(
        body.reply_to ? [body.reply_to] : body.reply_to_list,
      ),
      subject: substitute(
        personalization.subject ?? body.subject,
        substitutions,
      ),
      text: contentOf("text/plain"),
      html: contentOf("text/html"),
      headers: personalization.headers ?? {},
      customArgs: personalization.custom_args ?? {},
      categories: body.categories ?? [],
      sendAt: personalization.send_at,
      tracking: body.tracking_settings,
      ipPool: body.ip_pool_name,
      attachments: body.attachments ?? [],
      templateId: body.template_id,
      templateData: personalization.dynamic_template_data,
    };
  }
}
