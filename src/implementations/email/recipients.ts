import { Logging } from "@antelopejs/interface-core/logging";
import type {
  EmailAddress,
  EmailAddressObject,
  EmailParams,
} from "@antelopejs/interface-email";

import { getConfig } from "./config";
import { Refusal } from "./refusal";

export const MAX_RECIPIENTS = 1000;

export interface Recipients {
  to: EmailAddressObject[];
  cc: EmailAddressObject[];
  bcc: EmailAddressObject[];
}

function isPlainAddress(address: EmailAddress): address is string {
  return typeof address === "string";
}

function toAddress(address: EmailAddress): EmailAddressObject {
  return isPlainAddress(address) ? { email: address } : address;
}

export function toAddresses(
  addresses: EmailAddress | EmailAddress[] | undefined,
): EmailAddressObject[] {
  if (!addresses) {
    return [];
  }
  return (Array.isArray(addresses) ? addresses : [addresses]).map(toAddress);
}

export function getFirstRecipient(to: EmailParams["to"]): string {
  return toAddresses(to)[0]?.email ?? "";
}

function keepAllowed(addresses: EmailAddressObject[]): EmailAddressObject[] {
  const { whitelist } = getConfig();
  if (whitelist.length === 0) {
    return addresses;
  }
  return addresses.filter(({ email }) => {
    const isAllowed = whitelist.some((pattern) => pattern.test(email));
    if (!isAllowed) {
      Logging.Warn(
        `[sendgrid/email] Recipient "${email}" filtered by whitelist`,
      );
    }
    return isAllowed;
  });
}

/** The recipients the whitelist leaves, or `undefined` when it leaves no `to`, which makes the send a no-op. */
export function resolveRecipients(
  params: Pick<EmailParams, "bcc" | "cc" | "to">,
): Recipients | undefined {
  const asked = toAddresses(params.to);
  if (asked.length === 0) {
    throw new Refusal({
      code: "MISSING_RECIPIENT",
      message: "The email has no recipient",
      field: "to",
    });
  }
  const recipients = {
    to: keepAllowed(asked),
    cc: keepAllowed(toAddresses(params.cc)),
    bcc: keepAllowed(toAddresses(params.bcc)),
  };
  if (recipients.to.length === 0) {
    Logging.Warn(
      "[sendgrid/email] All recipients filtered by whitelist, nothing sent",
    );
    return undefined;
  }
  const { to, cc, bcc } = recipients;
  if (to.length + cc.length + bcc.length > MAX_RECIPIENTS) {
    throw new Refusal({
      code: "TOO_MANY_RECIPIENTS",
      message: `SendGrid takes at most ${MAX_RECIPIENTS} recipients per message, to, cc and bcc together`,
      field: "to",
    });
  }
  return recipients;
}

export function resolveSender(
  from: EmailAddress | undefined,
): EmailAddressObject {
  const sender = from ? toAddress(from) : getConfig().defaultSender;
  if (!sender) {
    throw new Refusal({
      code: "MISSING_SENDER",
      message: "No sender address provided and no default sender configured",
      field: "from",
    });
  }
  return sender;
}
