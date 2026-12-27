import type { Attachment } from "@antelopejs/interface-email";

import type { MailRequest, Personalization } from "./message";
import { MAX_RECIPIENTS } from "./recipients";

export interface BatchEntry {
  index: number;
  mail: MailRequest;
}

export interface PlannedRequest {
  entries: BatchEntry[];
  addresses: Set<string>;
  /** Counts an address again each time an email repeats it, as SendGrid does. */
  recipients: number;
}

function addressesOf({ mail }: BatchEntry): string[] {
  return mail.personalizations
    .flatMap(({ to, cc = [], bcc = [] }: Personalization) => [
      ...to,
      ...cc,
      ...bcc,
    ])
    .map(({ email }) => email.toLowerCase());
}

function hasRoom(request: PlannedRequest, addresses: string[]): boolean {
  return (
    request.recipients + addresses.length <= MAX_RECIPIENTS &&
    !addresses.some((address) => request.addresses.has(address))
  );
}

function createKeyOf(): (mail: MailRequest) => string {
  const ids = new Map<Attachment[] | string, number>();
  const idOf = (value: Attachment[] | string): number => {
    const id = ids.get(value) ?? ids.size;
    ids.set(value, id);
    return id;
  };
  return ({ shared: { content = [], ...rest }, attachments }) =>
    JSON.stringify([
      content.map(({ type, value }) => [type, idOf(value)]),
      attachments?.length ? idOf(attachments) : null,
      rest,
    ]);
}

/**
 * Packs the emails that share their content into as few requests as SendGrid's limits allow: 1,000 recipients per
 * request, and each address once. `inOrder` only joins neighbours, so no email leaves before an earlier one.
 */
export function planRequests(
  entries: BatchEntry[],
  inOrder: boolean,
): PlannedRequest[] {
  const keyOf = createKeyOf();
  const open = new Map<string, PlannedRequest>();
  const planned: PlannedRequest[] = [];

  for (const entry of entries) {
    const key = keyOf(entry.mail);
    const addresses = addressesOf(entry);
    let request = open.get(key);
    if (!request || !hasRoom(request, addresses)) {
      if (inOrder) {
        open.clear();
      }
      request = { entries: [], addresses: new Set(), recipients: 0 };
      open.set(key, request);
      planned.push(request);
    }
    request.entries.push(entry);
    request.recipients += addresses.length;
    for (const address of addresses) {
      request.addresses.add(address);
    }
  }
  return planned;
}
