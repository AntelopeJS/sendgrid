import { Logging } from "@antelopejs/interface-core/logging";
import type {
  EmailAddress,
  EmailAddressObject,
  EmailParams,
} from "@antelopejs/interface-email";

import { getConfig } from "./config";
import { Refusal } from "./refusal";

export const MAX_RECIPIENTS = 1000;

/** Characters no single address holds, which would let one string carry several. */
const ADDRESS_BREAKERS = /[\s,;<>"]/;

/** The `Name <address>` form of an address. A name with a separator in it must be quoted, or it reads as another address. */
const NAMED_ADDRESS = /^(?:"(?:[^"\\\r\n]|\\.)*" *|[^"<>,;\r\n]*)<([^<>]*)>$/;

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

/** The address alone, without the name its string can carry. */
function addressOf({ email }: EmailAddressObject): string {
  return NAMED_ADDRESS.exec(email)?.[1] ?? email;
}

/** Refuses an entry that is not one address, which SendGrid would read in its own way. */
export function checkAddresses(
  addresses: EmailAddressObject[],
  field: string,
): EmailAddressObject[] {
  const invalid = addresses.find((address) =>
    ADDRESS_BREAKERS.test(addressOf(address)),
  );
  if (invalid) {
    throw new Refusal({
      code: "INVALID_ADDRESS",
      message: `${JSON.stringify(invalid.email)} is not a single email address. Pass a display name as { email, name } and several addresses as an array`,
      field,
    });
  }
  return addresses;
}

export function getFirstRecipient(to: EmailParams["to"]): string {
  return toAddresses(to)[0]?.email ?? "";
}

function keepAllowed(addresses: EmailAddressObject[]): EmailAddressObject[] {
  const { whitelist } = getConfig();
  if (whitelist.length === 0) {
    return addresses;
  }
  return addresses.filter((address) => {
    const email = addressOf(address);
    const isAllowed = whitelist.some((pattern) => pattern.test(email));
    if (!isAllowed) {
      Logging.Warn(
        `[sendgrid/email] Recipient "${email}" filtered by whitelist`,
      );
    }
    return isAllowed;
  });
}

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
    to: checkAddresses(keepAllowed(asked), "to"),
    cc: checkAddresses(keepAllowed(toAddresses(params.cc)), "cc"),
    bcc: checkAddresses(keepAllowed(toAddresses(params.bcc)), "bcc"),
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
  checkAddresses([sender], "from");
  return sender;
}
