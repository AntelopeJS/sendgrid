import type {
  Attachment,
  EmailAddressObject,
  EmailParams,
  EmailPriority,
  JsonObject,
  JsonValue,
  TemplateEmailParams,
} from "@antelopejs/interface-email";

import {
  type Recipients,
  checkAddresses,
  resolveRecipients,
  resolveSender,
  toAddresses,
} from "./recipients";
import { Refusal, unsupportedOption } from "./refusal";

const IP_POOL_OPTION = "sendgridIpPoolName";

const PRIORITY_HEADERS: Record<EmailPriority, Record<string, string>> = {
  high: { "X-Priority": "1 (Highest)", Importance: "High" },
  normal: {},
  low: { "X-Priority": "5 (Lowest)", Importance: "Low" },
};

const INSTANT = /T.*(?:Z|[+-]\d{2}:?\d{2})$/i;

/** Half of a surrogate pair, as `JSON.stringify` writes it. */
const HALF_CHARACTER = /(?<!\\)(?:\\\\)*\\ud[89a-f]/;

export interface MailContent {
  type: "text/html" | "text/plain";
  value: string;
}

export interface SharedPart {
  from: EmailAddressObject;
  reply_to?: EmailAddressObject;
  reply_to_list?: EmailAddressObject[];
  content?: MailContent[];
  template_id?: string;
  categories?: string[];
  ip_pool_name?: string;
  tracking_settings?: TrackingSettings;
}

interface TrackingSettings {
  click_tracking?: { enable: boolean };
  open_tracking?: { enable: boolean };
  ganalytics?: { enable: boolean };
}

export interface Personalization {
  to: EmailAddressObject[];
  cc?: EmailAddressObject[];
  bcc?: EmailAddressObject[];
  subject?: string;
  headers?: Record<string, string>;
  custom_args?: Record<string, string>;
  send_at?: number;
  substitutions?: Record<string, string>;
  dynamic_template_data?: JsonObject;
}

export interface MailRequest {
  shared: SharedPart;
  personalizations: Personalization[];
  attachments: Attachment[] | undefined;
}

type SharedParams = Pick<
  TemplateEmailParams,
  "from" | "providerOptions" | "replyTo" | "tags" | "tracking"
>;

type EnvelopeParams = Pick<
  EmailParams,
  | "inReplyTo"
  | "messageId"
  | "metadata"
  | "priority"
  | "references"
  | "schedule"
> & { subject?: string };

function nonEmpty<T>(items: T[] | undefined): T[] | undefined {
  return items && items.length > 0 ? items : undefined;
}

export function nonEmptyRecord(
  record: Record<string, string> | undefined,
): Record<string, string> | undefined {
  return record && Object.keys(record).length > 0 ? record : undefined;
}

function buildTracking(
  tracking: EmailParams["tracking"],
): TrackingSettings | undefined {
  if (!tracking) {
    return undefined;
  }
  if (tracking.trackingDomain) {
    throw unsupportedOption(
      "tracking.trackingDomain",
      "SendGrid sets the tracking domain per account, through link branding",
    );
  }
  if (tracking.disabled) {
    return {
      click_tracking: { enable: false },
      open_tracking: { enable: false },
      ganalytics: { enable: false },
    };
  }
  return {
    ...(tracking.clicks !== undefined && {
      click_tracking: { enable: tracking.clicks },
    }),
    ...(tracking.opens !== undefined && {
      open_tracking: { enable: tracking.opens },
    }),
  };
}

function isText(value: JsonValue | undefined): value is string {
  return typeof value === "string";
}

function readIpPool(options: JsonObject = {}): string | undefined {
  const unknownName = Object.keys(options).find(
    (name) =>
      name.startsWith("sendgrid") &&
      name !== IP_POOL_OPTION &&
      options[name] !== undefined,
  );
  if (unknownName) {
    throw unsupportedOption(
      `providerOptions.${unknownName}`,
      `the only SendGrid option is ${IP_POOL_OPTION}`,
    );
  }
  const pool = options[IP_POOL_OPTION];
  if (pool !== undefined && !isText(pool)) {
    throw unsupportedOption(
      `providerOptions.${IP_POOL_OPTION}`,
      "the name of an IP pool is a string",
    );
  }
  return pool;
}

export function buildShared(params: SharedParams): SharedPart {
  const replyTo = checkAddresses(toAddresses(params.replyTo), "replyTo");
  return {
    from: resolveSender(params.from),
    ...(replyTo.length > 1
      ? { reply_to_list: replyTo }
      : { reply_to: replyTo[0] }),
    categories: nonEmpty(params.tags),
    ip_pool_name: readIpPool(params.providerOptions),
    tracking_settings: buildTracking(params.tracking),
  };
}

function toSendAt(schedule: EmailParams["schedule"]): number | undefined {
  const sendAt = schedule?.sendAt;
  if (sendAt === undefined) {
    return undefined;
  }
  const time =
    sendAt instanceof Date
      ? sendAt.getTime()
      : INSTANT.test(sendAt)
        ? Date.parse(sendAt)
        : Number.NaN;
  if (Number.isNaN(time)) {
    throw new Refusal({
      code: "INVALID_SCHEDULE",
      message:
        "schedule.sendAt must be a valid Date, or an ISO 8601 date and time that ends with Z or a UTC offset",
      field: "schedule.sendAt",
    });
  }
  return Math.ceil(time / 1000);
}

function toMessageId(id: string): string {
  return id.startsWith("<") ? id : `<${id}>`;
}

function buildHeaders(params: EnvelopeParams) {
  const references = [params.references ?? []]
    .flat()
    .flatMap((ids) => ids.split(/\s+/).filter(Boolean));
  return {
    ...(params.messageId && { "Message-ID": toMessageId(params.messageId) }),
    ...(params.inReplyTo && { "In-Reply-To": toMessageId(params.inReplyTo) }),
    ...(references.length > 0 && {
      References: references.map(toMessageId).join(" "),
    }),
    ...PRIORITY_HEADERS[params.priority ?? "normal"],
  };
}

export function buildPersonalization(
  params: EnvelopeParams,
  { to, cc, bcc }: Recipients,
): Personalization {
  return {
    to,
    cc: nonEmpty(cc),
    bcc: nonEmpty(bcc),
    subject: params.subject || undefined,
    headers: nonEmptyRecord(buildHeaders(params)),
    custom_args: nonEmptyRecord(params.metadata),
    send_at: toSendAt(params.schedule),
  };
}

export function buildContent(
  params: Pick<EmailParams, "html" | "text">,
): MailContent[] {
  return [
    ...(params.text
      ? [{ type: "text/plain" as const, value: params.text }]
      : []),
    ...(params.html
      ? [{ type: "text/html" as const, value: params.html }]
      : []),
  ];
}

/**
 * SendGrid refuses a whole request over half of a character and names no email. The shared part needs no check: a
 * request joins only emails whose shared parts are equal, so a broken one fails no other email.
 */
export function checkCharacters(
  personalization: Personalization,
): Personalization {
  if (HALF_CHARACTER.test(JSON.stringify(personalization))) {
    throw new Refusal({
      code: "INVALID_MESSAGE",
      message:
        "The subject, a header, the metadata, a recipient or a template variable holds half of a character, such as an emoji cut by slice()",
    });
  }
  return personalization;
}

export function buildMailRequest(params: EmailParams): MailRequest | undefined {
  if (!params.subject) {
    throw new Refusal({
      code: "MISSING_SUBJECT",
      message: "The email has no subject, which SendGrid requires",
      field: "subject",
    });
  }
  const shared = { ...buildShared(params), content: buildContent(params) };
  const recipients = resolveRecipients(params);
  return (
    recipients && {
      shared,
      personalizations: [
        checkCharacters(buildPersonalization(params, recipients)),
      ],
      attachments: params.attachments,
    }
  );
}
