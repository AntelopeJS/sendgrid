import {
  MAX_EMAIL_BYTES,
  type SendGridAttachment,
  loadAttachments,
} from "./attachments";
import { type SendOutcome, postMail } from "./client";
import { getConfig } from "./config";
import type { MailRequest } from "./message";
import { Refusal } from "./refusal";

export type LoadAttachments = (
  attachments: NonNullable<MailRequest["attachments"]>,
) => Promise<SendGridAttachment[]>;

/** Sends one Mail Send request, or throws a `Refusal` when it cannot be built. */
export async function deliver(
  { shared, personalizations, attachments }: MailRequest,
  load: LoadAttachments = loadAttachments,
): Promise<SendOutcome> {
  const mail = Buffer.from(
    JSON.stringify({
      ...shared,
      personalizations,
      ...(attachments?.length && { attachments: await load(attachments) }),
      ...(getConfig().sandbox && {
        mail_settings: { sandbox_mode: { enable: true } },
      }),
    }),
  );
  if (mail.byteLength >= MAX_EMAIL_BYTES) {
    throw new Refusal({
      code: "EMAIL_TOO_LARGE",
      message:
        "The email reaches SendGrid's limit of 30 MB, attachments included",
    });
  }
  return postMail(mail);
}
