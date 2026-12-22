import type { Attachment } from "@antelopejs/interface-email";

import type { MailRequest, Personalization } from "./message";
import { MAX_RECIPIENTS } from "./recipients";

/** One email of a batch, and its place in the caller's array. */
export interface BatchEntry {
  index: number;
  mail: MailRequest;
}

/** One Mail Send request: emails that differ only by their personalization. */
export interface PlannedRequest {
  entries: BatchEntry[];
  addresses: Set<string>;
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
    request.addresses.size + addresses.length <= MAX_RECIPIENTS &&
    !addresses.some((address) => request.addresses.has(address))
  );
}

/** Names the shared part of an email. Bodies and attachments count by identity, so no key ever copies them. */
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
      request = { entries: [], addresses: new Set() };
      open.set(key, request);
      planned.push(request);
    }
    request.entries.push(entry);
    for (const address of addresses) {
      request.addresses.add(address);
    }
  }
  return planned;
}
