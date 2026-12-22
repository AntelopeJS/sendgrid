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

export interface MailContent {
  type: "text/html" | "text/plain";
  value: string;
}

/** What a Mail Send body holds once, for all of its personalizations. */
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

/** One copy of the email: who gets it, and what is theirs alone. */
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
  /** Read when the request leaves, so a batch never holds every file at once. */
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
  const replyTo = toAddresses(params.replyTo);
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

/** Unix seconds, rounded up so the email never leaves early. */
function toSendAt(schedule: EmailParams["schedule"]): number | undefined {
  const sendAt = schedule?.sendAt;
  if (!sendAt) {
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
  const references = [params.references ?? []].flat();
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

/** The request for one email, or `undefined` when the whitelist leaves nobody to send it to. */
export function buildMailRequest(params: EmailParams): MailRequest | undefined {
  const shared = { ...buildShared(params), content: buildContent(params) };
  const recipients = resolveRecipients(params);
  return (
    recipients && {
      shared,
      personalizations: [buildPersonalization(params, recipients)],
      attachments: params.attachments,
    }
  );
}
