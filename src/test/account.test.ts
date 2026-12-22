import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  GetCapabilities,
  Send,
  SendBatch,
  SendTemplate,
} from "@antelopejs/interface-email";

import { close, listen } from "./support/listen";
import { hostedTemplateId, useSendGrid } from "./support/target";

const HOUR_MS = 60 * 60 * 1000;

describe("what a SendGrid account and the stand-in both answer", () => {
  const session = useSendGrid();

  it("accepts an email that uses every option the module maps", async () => {
    const result = await Send({
      to: { email: "ann@example.com", name: "Ann" },
      cc: "cc@example.com",
      bcc: ["bcc@example.com"],
      replyTo: ["one@example.com", "two@example.com"],
      subject: "Everything",
      text: "Hello",
      html: "<p>Hello</p>",
      messageId: "<everything@example.com>",
      inReplyTo: "<earlier@example.com>",
      references: ["<first@example.com>", "<earlier@example.com>"],
      priority: "high",
      tracking: { opens: true, clicks: false },
      tags: ["suite"],
      metadata: { orderId: "42" },
      schedule: { sendAt: new Date(Date.now() + HOUR_MS) },
    });

    assert.equal(result.error, undefined);
    assert.equal(result.status, "scheduled");
  });

  it("accepts every kind of attachment", async () => {
    const files = createServer((_, response) => {
      response.end("from a url");
    });
    const folder = await mkdtemp(join(tmpdir(), "sendgrid-"));
    const path = join(folder, "file.txt");
    await writeFile(path, "from a file");

    const result = await Send({
      to: "ann@example.com",
      subject: "Files",
      html: '<img src="cid:logo">',
      attachments: [
        { filename: "buffer.txt", content: Buffer.from("from a buffer") },
        {
          filename: "base64.txt",
          content: Buffer.from("from base64").toString("base64"),
          encoding: "base64",
        },
        { filename: "path.txt", path },
        { filename: "url.txt", url: await listen(files) },
        {
          filename: "logo.png",
          contentType: "image/png",
          content: Buffer.from("png"),
          cid: "logo",
          inline: true,
        },
      ],
    });
    await close(files);
    await rm(folder, { recursive: true });

    assert.equal(result.error, undefined);
    const received = session.standIn?.delivered[0].attachments.map(
      (attachment) => [
        attachment.filename,
        Buffer.from(attachment.content, "base64").toString(),
        attachment.type,
        attachment.disposition,
        attachment.content_id,
      ],
    );
    assert.deepEqual(
      received,
      session.standIn && [
        ["buffer.txt", "from a buffer", undefined, "attachment", undefined],
        ["base64.txt", "from base64", undefined, "attachment", undefined],
        ["path.txt", "from a file", undefined, "attachment", undefined],
        ["url.txt", "from a url", undefined, "attachment", undefined],
        ["logo.png", "png", "image/png", "inline", "logo"],
      ],
    );
  });
});

describe("what a SendGrid account and the stand-in both answer to a batch or a template", () => {
  const session = useSendGrid();

  it("answers each email of a batch at its own index when some are refused", async () => {
    const tooLate = new Date(Date.now() + 100 * HOUR_MS);
    const result = await SendBatch({
      defaults: { subject: "News", text: "Same body" },
      messages: [
        { to: "a@example.com", subject: "A", batchId: "a" },
        { to: "not an address", subject: "B", batchId: "b" },
        { to: "c@example.com", subject: "C", batchId: "c" },
        {
          to: "d@example.com",
          subject: "D",
          batchId: "d",
          schedule: { sendAt: tooLate },
        },
        { to: "e@example.com", subject: "E", batchId: "e" },
      ],
    });

    assert.deepEqual(
      result.responses.map(({ index, batchId, recipient, success, error }) => [
        index,
        batchId,
        recipient,
        success,
        error?.code,
      ]),
      [
        [0, "a", "a@example.com", true, undefined],
        [1, "b", "not an address", false, "INVALID_REQUEST"],
        [2, "c", "c@example.com", true, undefined],
        [3, "d", "d@example.com", false, "INVALID_REQUEST"],
        [4, "e", "e@example.com", true, undefined],
      ],
    );
    assert.match(
      result.responses[1].error?.field ?? "",
      /^personalizations\.1\b/,
    );
    assert.deepEqual(
      [result.success, result.total, result.successful, result.failed],
      [false, 5, 3, 2],
    );
  });

  it("accepts a batch larger than one request may carry", async () => {
    const result = await SendBatch({
      defaults: { subject: "News", text: "Same body" },
      messages: Array.from({ length: 1001 }, (_, index) => ({
        to: `reader${index}@example.com`,
        subject: "News",
      })),
    });

    assert.deepEqual([result.successful, result.failed], [1001, 0]);
  });

  it("accepts inline and hosted templates with variables per recipient", async () => {
    const people = {
      to: ["ann@example.com", "bob@example.com"],
      subject: "Hello",
      variables: { week: "12" },
      recipientVariables: {
        "ann@example.com": { name: "Ann" },
        "bob@example.com": { name: "Bob" },
      },
    };

    const inline = await SendTemplate({
      ...people,
      template: { content: "Hi {{ name }}, week {{week}}", type: "text" },
    });
    const hosted = await SendTemplate({
      ...people,
      template: { id: hostedTemplateId() },
    });

    assert.equal(inline.error, undefined);
    assert.equal(hosted.error, undefined);
  });

  it("reports an invalid key as an error a retry cannot fix", async () => {
    session.configure({ apiKey: "SG.not-a-key" });

    const result = await Send({
      to: "ann@example.com",
      subject: "Hello",
      text: "Hello",
    });

    assert.deepEqual(result.error, {
      code: "UNAUTHORIZED",
      message:
        "The provided authorization grant is invalid, expired, or revoked",
      field: undefined,
      retryable: false,
    });
  });

  it("claims in its capabilities only what the other tests show", async () => {
    assert.deepEqual(await GetCapabilities(), {
      name: "sendgrid",
      maxRecipients: 1000,
      maxEmailSize: 30 * 1024 * 1024,
      features: {
        batch: true,
        templates: true,
        providerTemplates: true,
        scheduling: true,
        openTracking: true,
        clickTracking: true,
        inlineAttachments: true,
        tags: true,
        metadata: true,
        priority: true,
      },
    });
  });
});
