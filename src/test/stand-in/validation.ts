import type {
  ApiError,
  MailBody,
  StandInAddress,
  StandInPersonalization,
} from "./types";

export const TEMPLATE_ID = "d-00000000000000000000000000000001";

const MAX_RECIPIENTS = 1000;
const MAX_CATEGORIES = 10;
const MAX_SCHEDULE_SECONDS = 72 * 60 * 60;

const ADDRESS = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const BASE64 =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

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

function checkAddresses(
  personalization: StandInPersonalization,
  path: string,
): ApiError[] {
  return (["to", "cc", "bcc"] as const).flatMap((list) =>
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
}

function checkEnvelope(
  { send_at }: StandInPersonalization,
  path: string,
): ApiError[] {
  return send_at && send_at > Date.now() / 1000 + MAX_SCHEDULE_SECONDS
    ? [
        fail(
          `${path}.send_at`,
          "Scheduling more than 72 hours in advance is forbidden.",
        ),
      ]
    : [];
}

function checkPersonalizations(
  personalizations: StandInPersonalization[],
): ApiError[] {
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
  if (template_id) return [];
  const errors: ApiError[] = [];
  if (!subject && personalizations.some((item) => !item.subject))
    errors.push(
      fail(
        "subject",
        "The subject is required. You can get around this requirement if you use a template with a subject defined or if every personalization has a subject defined.",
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
  return categories.length > MAX_CATEGORIES
    ? [
        fail(
          "categories",
          `There is a limit of 10 categories for each email that is sent. You provided ${categories.length} categories.`,
        ),
      ]
    : [];
}

function checkAttachments({ attachments = [] }: MailBody): ApiError[] {
  return attachments.flatMap(({ content }, index) =>
    content && BASE64.test(content)
      ? []
      : [
          fail(
            `attachments.${index}.content`,
            "The attachment content must be base64 encoded.",
          ),
        ],
  );
}

/** Every reason SendGrid's documentation gives to answer `body` with a 400. */
export function ValidateMail(body: MailBody): ApiError[] {
  return [
    ...checkPersonalizations(body.personalizations ?? []),
    ...checkContent(body),
    ...checkCategories(body.categories ?? []),
    ...checkAttachments(body),
  ];
}
