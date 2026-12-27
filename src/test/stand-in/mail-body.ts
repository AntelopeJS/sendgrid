import type { JsonObject, JsonValue } from "@antelopejs/interface-email";

import type {
  MailBody,
  StandInAddress,
  StandInAttachment,
  StandInPersonalization,
} from "./types";

type Guard<T> = (value: unknown) => value is T;
type Fields<T> = { [K in keyof Required<T>]: Guard<T[K]> };

function isText(value: unknown): value is string {
  return typeof value === "string";
}

function isNumber(value: unknown): value is number {
  return typeof value === "number";
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

function isPlainObject(value: unknown): value is object {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isParsedObject(value: unknown): value is JsonObject {
  return isPlainObject(value);
}

function optional<T>(guard: Guard<T>): Guard<T | undefined> {
  return (value): value is T | undefined => value === undefined || guard(value);
}

function listOf<T>(guard: Guard<T>): Guard<T[]> {
  return (value): value is T[] => Array.isArray(value) && value.every(guard);
}

function recordOf<T>(guard: Guard<T>): Guard<Record<string, T>> {
  return (value): value is Record<string, T> =>
    isPlainObject(value) && Object.values(value).every(guard);
}

function objectWith<T extends object>(fields: Fields<T>): Guard<T> {
  const guards = new Map<string, Guard<T[keyof T]>>(Object.entries(fields));
  return (value): value is T => {
    if (!isPlainObject(value)) {
      return false;
    }
    const entries = new Map<string, unknown>(Object.entries(value));
    return (
      [...entries.keys()].every((name) => guards.has(name)) &&
      [...guards].every(([name, guard]) => guard(entries.get(name)))
    );
  };
}

const isAddress = objectWith<StandInAddress>({
  email: isText,
  name: optional(isText),
});

const isSetting = objectWith<{ enable: boolean }>({ enable: isBoolean });

const isPersonalization = objectWith<StandInPersonalization>({
  to: listOf(isAddress),
  cc: optional(listOf(isAddress)),
  bcc: optional(listOf(isAddress)),
  subject: optional(isText),
  headers: optional(recordOf(isText)),
  custom_args: optional(recordOf(isText)),
  send_at: optional(isNumber),
  substitutions: optional(recordOf(isText)),
  dynamic_template_data: optional(isParsedObject),
});

const isAttachment = objectWith<StandInAttachment>({
  content: isText,
  filename: isText,
  type: optional(isText),
  disposition: optional(isText),
  content_id: optional(isText),
});

/** Whether a name or a text in `json` holds half of a surrogate pair, such as an emoji cut by `slice()`. */
export function holdsHalfACharacter(json: string): boolean {
  let isFound = false;
  JSON.parse(json, (name: string, value: JsonValue) => {
    isFound ||= [name, value].some(
      (part) => isText(part) && /\p{Surrogate}/u.test(part),
    );
    return value;
  });
  return isFound;
}

/** Accepts only the fields and types SendGrid's OpenAPI description gives the body of Mail Send. */
export const isMailBody = objectWith<MailBody>({
  personalizations: optional(listOf(isPersonalization)),
  from: optional(isAddress),
  reply_to: optional(isAddress),
  reply_to_list: optional(listOf(isAddress)),
  subject: optional(isText),
  content: optional(
    listOf(
      objectWith<{ type: string; value: string }>({
        type: isText,
        value: isText,
      }),
    ),
  ),
  attachments: optional(listOf(isAttachment)),
  template_id: optional(isText),
  categories: optional(listOf(isText)),
  ip_pool_name: optional(isText),
  mail_settings: optional(
    objectWith<NonNullable<MailBody["mail_settings"]>>({
      sandbox_mode: optional(isSetting),
    }),
  ),
  tracking_settings: optional(recordOf(isSetting)),
});
