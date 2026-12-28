import { createReadStream } from "node:fs";

import type {
  Attachment,
  Base64Attachment,
  BufferAttachment,
  PathAttachment,
} from "@antelopejs/interface-email";

import { getConfig, isRequestable } from "./config";
import { Refusal } from "./refusal";

/** SendGrid refuses an email of 30 MB or more, attachments included. */
export const MAX_EMAIL_BYTES = 30 * 1024 * 1024;

/** Request Timeout, Too Early and Too Many Requests: the client errors that ask for the same request later. */
const HTTP_ASK_LATER = new Set([408, 425, 429]);
const HTTP_SERVER_ERROR_MIN = 500;

const SELF_CONTAINED_URL = /^(?:blob|data):/i;

export interface SendGridAttachment {
  content: string;
  filename: string;
  type?: string;
  disposition: "attachment" | "inline";
  content_id?: string;
}

function unreadable(
  { filename }: Attachment,
  reason: string,
  retryable: boolean,
): Refusal {
  return new Refusal({
    code: "ATTACHMENT_UNREADABLE",
    message: `Attachment "${filename}" could not be read: ${reason}`,
    field: "attachments",
    retryable,
  });
}

async function readAll(
  attachment: Attachment,
  source: AsyncIterable<Uint8Array>,
): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of source) {
    size += chunk.byteLength;
    if (size >= MAX_EMAIL_BYTES) {
      throw new Refusal({
        code: "EMAIL_TOO_LARGE",
        message: `Attachment "${attachment.filename}" alone reaches SendGrid's limit of 30 MB per email`,
        field: "attachments",
      });
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function download(
  attachment: Attachment,
  url: string,
  signal: AbortSignal,
): Promise<Buffer> {
  if (!isRequestable(url) && !SELF_CONTAINED_URL.test(url)) {
    throw unreadable(
      attachment,
      "its url is not an http or https URL without credentials",
      false,
    );
  }
  const response = await fetch(url, { redirect: "manual", signal });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw unreadable(
      attachment,
      `HTTP ${response.status}`,
      HTTP_ASK_LATER.has(response.status) ||
        response.status >= HTTP_SERVER_ERROR_MIN,
    );
  }
  return readAll(attachment, response.body);
}

function holdsContent(
  attachment: Attachment,
): attachment is Base64Attachment | BufferAttachment {
  return "content" in attachment && attachment.content !== undefined;
}

function namesPath(attachment: Attachment): attachment is PathAttachment {
  return "path" in attachment && attachment.path !== undefined;
}

async function readContent(attachment: Attachment): Promise<string> {
  if (holdsContent(attachment)) {
    const { content } = attachment;
    return Buffer.isBuffer(content) ? content.toString("base64") : content;
  }

  const signal = AbortSignal.timeout(getConfig().timeoutMs);
  try {
    const bytes = namesPath(attachment)
      ? await readAll(attachment, createReadStream(attachment.path, { signal }))
      : await download(attachment, attachment.url, signal);
    return bytes.toString("base64");
  } catch (error) {
    if (error instanceof Refusal) {
      throw error;
    }
    const cause = error instanceof Error ? (error.cause ?? error) : error;
    throw unreadable(
      attachment,
      cause instanceof Error ? cause.message : String(cause),
      !namesPath(attachment),
    );
  }
}

export function loadAttachments(
  attachments: Attachment[],
): Promise<SendGridAttachment[]> {
  return Promise.all(
    attachments.map(async (attachment) => ({
      content: await readContent(attachment),
      filename: attachment.filename,
      type: attachment.contentType,
      disposition:
        (attachment.inline ?? attachment.cid !== undefined)
          ? ("inline" as const)
          : ("attachment" as const),
      content_id: attachment.cid,
    })),
  );
}
