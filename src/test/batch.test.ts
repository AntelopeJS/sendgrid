import assert from "node:assert/strict";
import { createServer } from "node:http";

import {
  type BatchEmailMessage,
  type BatchEmailResponse,
  SendBatch,
} from "@antelopejs/interface-email";

import { close, listen } from "./support/listen";
import { describeOnStandIn, standInOf, useSendGrid } from "./support/target";

function readers(
  count: number,
  overrides: (index: number) => Partial<BatchEmailMessage> = () => ({}),
): BatchEmailMessage[] {
  return Array.from({ length: count }, (_, index) => ({
    to: `reader${index}@example.com`,
    subject: `Issue ${index}`,
    ...overrides(index),
  }));
}

function ownBody(index: number): Partial<BatchEmailMessage> {
  return { text: `Body ${index}` };
}

function codesOf({ responses }: BatchEmailResponse): string[] {
  return responses.map(({ success, error }) =>
    success ? "sent" : (error?.code ?? "no code"),
  );
}

describeOnStandIn("SendBatch, as SendGrid receives it", () => {
  const session = useSendGrid();

  it("packs emails that share a body into requests of at most 1,000 recipients", async () => {
    const result = await SendBatch({
      defaults: { text: "Same body" },
      messages: readers(2500, (index) => ({
        metadata: { reader: String(index) },
      })),
    });

    const { requests, delivered } = standInOf(session);
    assert.deepEqual(
      requests.map(({ personalizations }) => personalizations?.length),
      [1000, 1000, 500],
    );
    const byReader = new Map(
      delivered.map((email) => [email.customArgs.reader, email]),
    );
    assert.equal(byReader.size, 2500);
    result.responses.forEach((response, index) => {
      const email = byReader.get(String(index));
      assert.equal(response.index, index);
      assert.equal(response.recipient, `reader${index}@example.com`);
      assert.deepEqual(email?.to, [response.recipient]);
      assert.equal(email?.subject, `Issue ${index}`);
      assert.equal(email?.messageId, response.messageId);
    });
  });

  it("counts cc and bcc in the 1,000 recipients of a request", async () => {
    await SendBatch({
      defaults: { text: "Same body" },
      messages: readers(400, (index) => ({
        cc: `cc${index}@example.com`,
        bcc: `bcc${index}@example.com`,
      })),
    });

    assert.deepEqual(
      standInOf(session).requests.map(
        ({ personalizations }) => personalizations?.length,
      ),
      [333, 67],
    );
  });

  it("keeps apart emails whose sender, body, tags or attachments differ", async () => {
    const variants: Partial<BatchEmailMessage>[] = [
      {},
      { from: "other@example.com" },
      { text: "Own body" },
      { tags: ["own"] },
      { attachments: [{ filename: "own.txt", content: Buffer.from("own") }] },
      {},
    ];

    await SendBatch({
      defaults: { text: "Same body", tags: ["shared"] },
      messages: readers(variants.length, (index) => variants[index]),
    });

    const { requests, delivered } = standInOf(session);
    assert.equal(requests.length, 5);
    assert.deepEqual(
      delivered
        .map(({ subject, from, text, categories, attachments }) => [
          subject,
          from.email,
          text,
          categories,
          attachments.length,
        ])
        .toSorted(([a], [b]) => String(a).localeCompare(String(b))),
      [
        ["Issue 0", "sender@example.com", "Same body", ["shared"], 0],
        ["Issue 1", "other@example.com", "Same body", ["shared"], 0],
        ["Issue 2", "sender@example.com", "Own body", ["shared"], 0],
        ["Issue 3", "sender@example.com", "Same body", ["own"], 0],
        ["Issue 4", "sender@example.com", "Same body", ["shared"], 1],
        ["Issue 5", "sender@example.com", "Same body", ["shared"], 0],
      ],
    );
  });

  it("sends twice to a reader named twice, though SendGrid takes an address once per request", async () => {
    const result = await SendBatch({
      defaults: { text: "Same body" },
      messages: readers(3, () => ({ to: "ann@example.com" })),
    });

    assert.deepEqual(codesOf(result), ["sent", "sent", "sent"]);
    assert.equal(standInOf(session).delivered.length, 3);
  });

  it("downloads the attachments of the defaults once for the whole batch", async () => {
    let downloads = 0;
    const files = createServer((_, response) => {
      downloads += 1;
      response.end("terms");
    });
    const url = await listen(files);

    await SendBatch({
      defaults: { attachments: [{ filename: "terms.txt", url }] },
      messages: readers(30, ownBody),
    });
    await close(files);

    assert.equal(downloads, 1);
    assert.equal(
      standInOf(session).delivered.filter(
        ({ attachments }) => attachments.length === 1,
      ).length,
      30,
    );
  });
});

describeOnStandIn("SendBatch, when part of it fails", () => {
  const session = useSendGrid();

  it("sends the emails SendGrid refused only because of another one, once each", async () => {
    const result = await SendBatch({
      defaults: { text: "Same body" },
      messages: readers(5, (index) => (index === 3 ? { to: "broken" } : {})),
    });

    assert.deepEqual(codesOf(result), [
      "sent",
      "sent",
      "sent",
      "INVALID_REQUEST",
      "sent",
    ]);
    assert.equal(standInOf(session).requests.length, 2);
    assert.deepEqual(
      standInOf(session).delivered.map(({ subject }) => subject),
      ["Issue 0", "Issue 1", "Issue 2", "Issue 4"],
    );
  });

  it("does not resend a request whose shared part is refused", async () => {
    const result = await SendBatch({
      defaults: {
        text: "Same body",
        tags: Array.from({ length: 11 }, (_, index) => `tag${index}`),
      },
      messages: readers(3),
    });

    assert.deepEqual(codesOf(result), Array(3).fill("INVALID_REQUEST"));
    assert.equal(standInOf(session).requests.length, 1);
  });

  it("stops resending after three refusals and says which emails were not sent", async () => {
    standInOf(session).failAlways({ kind: "refuse-first", status: 400 });

    const result = await SendBatch({
      defaults: { text: "Same body" },
      messages: readers(5),
    });

    assert.deepEqual(codesOf(result), [
      "INVALID_REQUEST",
      "INVALID_REQUEST",
      "INVALID_REQUEST",
      "NOT_SENT",
      "NOT_SENT",
    ]);
    assert.equal(result.responses[4].error?.retryable, true);
    assert.equal(standInOf(session).requests.length, 3);
  });

  it("does not resend after a 500, even one that names an email", async () => {
    standInOf(session).failAlways({ kind: "refuse-first", status: 500 });

    const result = await SendBatch({
      defaults: { text: "Same body" },
      messages: readers(3),
    });

    assert.deepEqual(codesOf(result), Array(3).fill("API_ERROR"));
    assert.equal(standInOf(session).requests.length, 1);
  });

  it("goes on after the email of a request SendGrid failed and one it never sent", async () => {
    session.configure({ concurrency: 1 });
    standInOf(session).failNext(
      { kind: "status", status: 500 },
      { kind: "accept-then-drop" },
    );

    const result = await SendBatch({
      messages: readers(4, (index) =>
        index === 2 ? { schedule: { sendAt: "tomorrow" } } : ownBody(index),
      ),
    });

    assert.deepEqual(codesOf(result), [
      "API_ERROR",
      "OUTCOME_UNKNOWN",
      "INVALID_SCHEDULE",
      "sent",
    ]);
    assert.deepEqual(
      standInOf(session).delivered.map(({ subject }) => subject),
      ["Issue 1", "Issue 3"],
    );
  });

  it("sends what comes before the first failure, and nothing after, without continueOnError", async () => {
    const broken = [
      { to: "broken" },
      { schedule: { sendAt: "tomorrow" } },
    ] satisfies Partial<BatchEmailMessage>[];

    for (const failure of broken) {
      const result = await SendBatch({
        continueOnError: false,
        defaults: { text: "Same body" },
        messages: readers(6, (index) => {
          if (index === 3) return failure;
          return index === 1 ? ownBody(index) : {};
        }),
      });

      assert.deepEqual(codesOf(result).slice(0, 3), ["sent", "sent", "sent"]);
      assert.deepEqual(codesOf(result).slice(4), ["NOT_SENT", "NOT_SENT"]);
      assert.equal(result.responses[3].success, false);
    }

    const once = ["Issue 0", "Issue 1", "Issue 2"];
    assert.deepEqual(
      standInOf(session).delivered.map(({ subject }) => subject),
      [...once, ...once],
    );
  });
});

describeOnStandIn(
  "SendBatch, when a message holds broken text or undefined",
  () => {
    const session = useSendGrid();

    it("does not fail the others over a message that holds half of an emoji", async () => {
      const half = "\u{1F600}".slice(0, 1);
      const broken: Partial<BatchEmailMessage>[] = [
        { subject: half },
        { metadata: { note: `\\${half}` } },
        { metadata: { [half]: "note" } },
        { text: half },
      ];

      const result = await SendBatch({
        defaults: { text: "Same body" },
        messages: [
          ...readers(1, () => ({ subject: "\u{1F600} \\ud83d" })),
          ...broken.map((part, index) => ({
            to: `broken${index}@example.com`,
            subject: "Broken",
            ...part,
          })),
          { to: "last@example.com", subject: "Last" },
        ],
      });

      assert.deepEqual(codesOf(result), [
        "sent",
        "INVALID_MESSAGE",
        "INVALID_MESSAGE",
        "INVALID_MESSAGE",
        "INVALID_REQUEST",
        "sent",
      ]);
      assert.deepEqual(
        standInOf(session).delivered.map(({ subject }) => subject),
        ["\u{1F600} \\ud83d", "Last"],
      );
    });

    it("does not fail the others over a message without a subject", async () => {
      const result = await SendBatch({
        defaults: { text: "Same body" },
        messages: readers(4, (index) => (index === 1 ? { subject: "" } : {})),
      });

      assert.deepEqual(codesOf(result), [
        "sent",
        "MISSING_SUBJECT",
        "sent",
        "sent",
      ]);
      assert.equal(standInOf(session).requests.length, 1);
    });

    it("names the recipient a message takes from the defaults", async () => {
      const [message] = readers(1);
      Reflect.deleteProperty(message, "to");

      const result = await SendBatch({
        defaults: { to: "ann@example.com", text: "Same body" },
        messages: [message],
      });

      assert.deepEqual(standInOf(session).delivered[0].to, ["ann@example.com"]);
      assert.equal(result.responses[0].recipient, "ann@example.com");
    });

    it("keeps the default of an option a message leaves undefined", async () => {
      await SendBatch({
        defaults: {
          from: "news@example.com",
          tags: ["news"],
          text: "Same body",
        },
        messages: readers(1, () => ({ from: undefined, tags: undefined })),
      });

      assert.deepEqual(
        standInOf(session).delivered.map(({ from, categories }) => [
          from.email,
          categories,
        ]),
        [["news@example.com", ["news"]]],
      );
    });
  },
);

describeOnStandIn("SendBatch, over many requests", () => {
  const session = useSendGrid();

  it("keeps `concurrency` requests in flight and reuses their connections", async () => {
    session.configure({ concurrency: 4 });
    standInOf(session).latencyMs = 5;

    await SendBatch({ messages: readers(200, ownBody) });

    const { delivered, maxInFlight, connections } = standInOf(session);
    assert.equal(delivered.length, 200);
    assert.equal(maxInFlight, 4);
    assert.ok(connections <= 8, `${connections} connections`);
  });

  it("does not fail 999 emails over one that repeats its own address", async () => {
    const result = await SendBatch({
      defaults: { text: "Same body" },
      messages: readers(1000, (index) =>
        index === 0 ? { cc: "reader0@example.com" } : {},
      ),
    });

    assert.equal(result.responses[0].error?.code, "INVALID_REQUEST");
    assert.equal(result.successful, 999);
  });

  it("groups long bodies that differ only at their end without stalling", async () => {
    standInOf(session).failAlways({ kind: "status", status: 500 });
    const start = "x".repeat(50_000);
    const messages = readers(1000, (index) => ({
      text: `${start}${String(index).padStart(4, "0")}`,
    }));
    const before = performance.now();

    await SendBatch({ continueOnError: false, messages });

    const elapsed = performance.now() - before;
    assert.equal(standInOf(session).requests.length, 1);
    assert.ok(elapsed < 1500, `took ${elapsed} ms`);
  });

  it("keeps apart long bodies that differ, and joins those that are equal", async () => {
    const start = "x".repeat(20_000);

    await SendBatch({
      messages: readers(60, (index) => ({
        text: `${start}${String(index % 30).padStart(2, "0")}`,
      })),
    });

    const { requests, delivered } = standInOf(session);
    assert.equal(requests.length, 30);
    for (const { subject, text } of delivered) {
      const index = Number(subject?.slice("Issue ".length));
      assert.equal(text?.slice(-2), String(index % 30).padStart(2, "0"));
    }
    assert.equal(delivered.length, 60);
  });

  it("takes a `concurrency` far above the number of requests", async () => {
    session.configure({ concurrency: Number.MAX_SAFE_INTEGER });

    const result = await SendBatch({ messages: readers(3, ownBody) });

    assert.deepEqual(codesOf(result), ["sent", "sent", "sent"]);
  });

  it("gives up on a silent API after a few timeouts, not one per email", async () => {
    session.configure({ concurrency: 4, timeoutMs: 200 });
    standInOf(session).failAlways({ kind: "hang" });
    const start = performance.now();

    const result = await SendBatch({ messages: readers(500, ownBody) });

    const elapsed = performance.now() - start;
    assert.ok(elapsed < 1000, `took ${elapsed} ms`);
    assert.ok(standInOf(session).requests.length <= 8);
    assert.equal(result.failed, 500);
    assert.equal(result.responses[499].error?.code, "NOT_SENT");
  });

  it("does not take five bad emails in a row for an outage", async () => {
    session.configure({ concurrency: 1 });

    const result = await SendBatch({
      messages: readers(8, (index) => ({
        ...ownBody(index),
        ...(index < 6 && { to: "broken" }),
      })),
    });

    assert.deepEqual(codesOf(result).slice(5), [
      "INVALID_REQUEST",
      "sent",
      "sent",
    ]);
  });
});
