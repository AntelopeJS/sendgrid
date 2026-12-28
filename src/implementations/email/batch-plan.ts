import { createHash } from "node:crypto";

import type { Attachment } from "@antelopejs/interface-email";

import type { MailRequest, Personalization } from "./message";
import { MAX_RECIPIENTS } from "./recipients";

/** V8 hashes a longer string by its length alone, so a `Map` compares it in full with each key of that length. */
const MAX_HASHED_LENGTH = 16_383;

/** Long bodies told apart by comparison, so one that many emails share is not digested for each. The rest use a digest. */
const MAX_LONG_BODIES = 8;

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
  let longBodies = 0;
  const bodyIdOf = (body: string): number | string => {
    if (body.length <= MAX_HASHED_LENGTH || ids.has(body)) {
      return idOf(body);
    }
    if (longBodies < MAX_LONG_BODIES) {
      longBodies += 1;
      return idOf(body);
    }
    return createHash("sha256").update(body, "utf16le").digest("base64");
  };
  return ({ shared: { content = [], ...rest }, attachments }) =>
    JSON.stringify([
      content.map(({ type, value }) => [type, bodyIdOf(value)]),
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
