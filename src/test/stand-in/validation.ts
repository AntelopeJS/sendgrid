import type {
  ApiError,
  MailBody,
  StandInAddress,
  StandInPersonalization,
} from "./types";

export const TEMPLATE_ID = "d-00000000000000000000000000000001";

const MAX_RECIPIENTS = 1000;
const MAX_CATEGORIES = 10;
const MAX_CATEGORY_LENGTH = 255;
const MAX_CUSTOM_ARGS_BYTES = 10_000;
const MAX_SUBSTITUTIONS = 550;
const MAX_SUBSTITUTION_BYTES = 100_000;
const MAX_SCHEDULE_SECONDS = 72 * 60 * 60;

const ADDRESS = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const BASE64 =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

const RESERVED_HEADERS = new Set([
  "x-sg-id",
  "x-sg-eid",
  "received",
  "dkim-signature",
  "content-type",
  "content-transfer-encoding",
  "to",
  "from",
  "subject",
  "reply-to",
  "cc",
  "bcc",
]);

function fail(field: string | null, message: string): ApiError {
  return { message, field, help: null };
}

export function RecipientsOf(
  personalization: StandInPersonalization,
): StandInAddress[] {
  return [
    ...(personalization.to ?? []),
    ...(personalization.cc ?? []),
    ...(personalization.bcc ?? []),
  ];
}

function byteLength(record: Record<string, string>): number {
  return Object.entries(record).reduce(
    (total, [key, value]) => total + Buffer.byteLength(key + value),
    0,
  );
}

function checkAddresses(
  personalization: StandInPersonalization,
  path: string,
): ApiError[] {
  const errors = (["to", "cc", "bcc"] as const).flatMap((list) =>
    (personalization[list] ?? []).flatMap(({ email }, index) =>
      ADDRESS.test(email)
        ? []
        : [
            fail(
              `${path}.${list}.${index}.email`,
              "Does not contain a valid address.",
            ),
          ],
    ),
  );
  return personalization.to?.length
    ? errors
    : [
        ...errors,
        fail(
          `${path}.to`,
          "The to parameter is required for all personalization objects.",
        ),
      ];
}

function checkEnvelope(
  { headers = {}, custom_args = {}, send_at }: StandInPersonalization,
  path: string,
): ApiError[] {
  const errors: ApiError[] = [];
  if (
    Object.keys(headers).some((key) => RESERVED_HEADERS.has(key.toLowerCase()))
  )
    errors.push(
      fail(`${path}.headers`, "Header can't be one of the reserved keys."),
    );
  if (byteLength(custom_args) > MAX_CUSTOM_ARGS_BYTES)
    errors.push(
      fail(
        `${path}.custom_args`,
        "The total length of custom arguments must be less than 10,000 bytes.",
      ),
    );
  if (send_at !== undefined && !Number.isInteger(send_at))
    errors.push(
      fail(
        `${path}.send_at`,
        "The send_at parameter is expecting a UNIX timestamp as an integer.",
      ),
    );
  if (send_at && send_at > Date.now() / 1000 + MAX_SCHEDULE_SECONDS)
    errors.push(
      fail(
        `${path}.send_at`,
        "Scheduling more than 72 hours in advance is forbidden.",
      ),
    );
  return errors;
}

function checkSubstitutions(
  { substitutions = {} }: StandInPersonalization,
  path: string,
): ApiError[] {
  const values = Object.values(substitutions);
  const errors: ApiError[] = [];
  if (values.length > MAX_SUBSTITUTIONS)
    errors.push(
      fail(
        `${path}.substitutions`,
        "Substitutions are limited to 550 items per personalization block.",
      ),
    );
  if (byteLength(substitutions) > MAX_SUBSTITUTION_BYTES)
    errors.push(
      fail(
        `${path}.substitutions`,
        "Substitutions are limited to 100,000 bytes per personalization block.",
      ),
    );
  return errors;
}

function checkPersonalizations(
  personalizations: StandInPersonalization[],
): ApiError[] {
  if (personalizations.length === 0)
    return [
      fail("personalizations", "You must have at least one personalization."),
    ];
  if (personalizations.length > MAX_RECIPIENTS)
    return [
      fail(
        "personalizations",
        `The personalization block is limited to 1000 personalizations per API request. You have provided ${personalizations.length} personalizations.`,
      ),
    ];
  const total = personalizations.flatMap(RecipientsOf).length;
  if (total > MAX_RECIPIENTS)
    return [
      fail(
        "personalizations",
        "There is a limit of 1000 total recipients (to + cc + bcc) per request.",
      ),
    ];

  const seen = new Set<string>();
  return personalizations.flatMap((personalization, index) => {
    const path = `personalizations.${index}`;
    const repeats = RecipientsOf(personalization).filter(({ email }) => {
      const address = email.toLowerCase();
      const isRepeat = seen.has(address);
      seen.add(address);
      return isRepeat;
    });
    return [
      ...checkAddresses(personalization, path),
      ...checkEnvelope(personalization, path),
      ...checkSubstitutions(personalization, path),
      ...repeats.map(() =>
        fail(
          path,
          "Each unique email address in the `personalizations` array should only be included once. You have included email address more than once.",
        ),
      ),
    ];
  });
}

function checkContent({
  content = [],
  template_id,
  subject,
  personalizations = [],
}: MailBody): ApiError[] {
  if (template_id)
    return template_id === TEMPLATE_ID
      ? []
      : [
          fail(
            "template_id",
            `The Template ID must be a valid template id for your account. You provided ${template_id}.`,
          ),
        ];
  const errors: ApiError[] = [];
  if (!subject && personalizations.some((item) => !item.subject))
    errors.push(
      fail(
        "subject",
        "The subject is required. You can get around this requirement if you use a template with a subject defined or if every personalization has a subject defined.",
      ),
    );
  if (content.length === 0)
    errors.push(
      fail(
        "content",
        "Unless a valid template_id is provided, the content parameter is required. There must be at least one defined content block.",
      ),
    );
  if (content.findIndex(({ type }) => type === "text/plain") > 0)
    errors.push(
      fail(
        "content",
        "text/plain needs to be first, followed by text/html, followed by any other content.",
      ),
    );
  content.forEach(({ value }, index) => {
    if (!value)
      errors.push(
        fail(
          `content.${index}.value`,
          "The content value must be a string at least one character in length.",
        ),
      );
  });
  return errors;
}

function checkCategories(categories: string[]): ApiError[] {
  const errors: ApiError[] = [];
  if (categories.length > MAX_CATEGORIES)
    errors.push(
      fail(
        "categories",
        `There is a limit of 10 categories for each email that is sent. You provided ${categories.length} categories.`,
      ),
    );
  if (new Set(categories).size < categories.length)
    errors.push(fail("categories", "The categories must be a unique list."));
  if (categories.some(({ length }) => length > MAX_CATEGORY_LENGTH))
    errors.push(
      fail(
        "categories",
        "Each category must not be longer than 255 characters.",
      ),
    );
  return errors;
}

function checkAttachments({ attachments = [] }: MailBody): ApiError[] {
  return attachments.flatMap(({ content, filename, type }, index) => {
    const path = `attachments.${index}`;
    return [
      ...(content && BASE64.test(content)
        ? []
        : [
            fail(
              `${path}.content`,
              "The attachment content must be base64 encoded.",
            ),
          ]),
      ...(filename ? [] : [fail(`${path}.filename`, "filename is required.")]),
      ...(type === undefined || !/[;\r\n]/.test(type)
        ? []
        : [
            fail(
              `${path}.type`,
              "The type can't contain ';', or CRLF characters.",
            ),
          ]),
    ];
  });
}

/** Every reason SendGrid's documentation gives to answer `body` with a 400. */
export function ValidateMail(body: MailBody): ApiError[] {
  return [
    ...checkPersonalizations(body.personalizations ?? []),
    ...(body.from?.email && ADDRESS.test(body.from.email)
      ? []
      : [
          fail(
            "from",
            "The from object must be provided for every email send. It is an object that requires the email parameter, but may also contain a name parameter.",
          ),
        ]),
    ...(body.reply_to && body.reply_to_list
      ? [
          fail(
            "reply_to",
            "The reply_to and reply_to_list properties are mutually exclusive.",
          ),
        ]
      : []),
    ...checkContent(body),
    ...checkCategories(body.categories ?? []),
    ...checkAttachments(body),
  ];
}
