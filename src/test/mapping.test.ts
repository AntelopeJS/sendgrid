import assert from "node:assert/strict";
import { createServer } from "node:http";

import {
  type EmailParams,
  Send,
  SendTemplate,
  type TemplateEmailParams,
} from "@antelopejs/interface-email";

import { close, listen } from "./support/listen";
import {
  SENDER,
  describeOnStandIn,
  standInOf,
  useSendGrid,
} from "./support/target";
import { TEMPLATE_ID } from "./stand-in/validation";

const EMAIL = { to: "ann@example.com", subject: "Hello", text: "Hello" };

const PEOPLE: Pick<
  TemplateEmailParams,
  "recipientVariables" | "to" | "variables"
> = {
  to: ["ann@example.com", "bob@example.com"],
  variables: { name: "friend", week: 12 },
  recipientVariables: { "ann@example.com": { name: "Ann {{week}} $&" } },
};

describeOnStandIn("Send, as SendGrid receives it", () => {
  const session = useSendGrid();

  it("carries every field to the email it names", async () => {
    const sendAt = new Date(Math.floor(Date.now() / 1000) * 1000 + 3_600_500);
    const result = await Send({
      ...EMAIL,
      html: "<p>Hello</p>",
      from: { email: "shop@example.com", name: "Shop" },
      cc: "cc@example.com",
      bcc: "bcc@example.com",
      replyTo: ["one@example.com", "two@example.com"],
      messageId: "own@example.com",
      inReplyTo: "<earlier@example.com>",
      references: ["<first@example.com>", "earlier@example.com"],
      priority: "high",
      tracking: { opens: true, clicks: false },
      tags: ["receipt"],
      metadata: { orderId: "42" },
      schedule: { sendAt },
      providerOptions: { sendgridIpPoolName: "receipts", brevoOption: 1 },
    });

    assert.deepEqual(standInOf(session).delivered, [
      {
        messageId: result.messageId,
        to: ["ann@example.com"],
        cc: ["cc@example.com"],
        bcc: ["bcc@example.com"],
        from: { email: "shop@example.com", name: "Shop" },
        replyTo: ["one@example.com", "two@example.com"],
        subject: "Hello",
        text: "Hello",
        html: "<p>Hello</p>",
        headers: {
          "Message-ID": "<own@example.com>",
          "In-Reply-To": "<earlier@example.com>",
          References: "<first@example.com> <earlier@example.com>",
          "X-Priority": "1 (Highest)",
          Importance: "High",
        },
        customArgs: { orderId: "42" },
        categories: ["receipt"],
        sendAt: Math.ceil(sendAt.getTime() / 1000),
        tracking: {
          open_tracking: { enable: true },
          click_tracking: { enable: false },
        },
        ipPool: "receipts",
        attachments: [],
        templateId: undefined,
        templateData: undefined,
      },
    ]);
    assert.equal(result.status, "scheduled");
  });

  it("queues at once, from the default sender, an email that asks for nothing else", async () => {
    const result = await Send(EMAIL);

    const [email] = standInOf(session).delivered;
    assert.equal(result.status, "queued");
    assert.equal(email.from.email, SENDER);
    assert.equal(email.tracking, undefined);
    assert.deepEqual(email.headers, {});
  });

  it("turns off every tracker when tracking is disabled, whatever else it asks", async () => {
    await Send({ ...EMAIL, tracking: { disabled: true, opens: true } });

    assert.deepEqual(standInOf(session).delivered[0].tracking, {
      click_tracking: { enable: false },
      open_tracking: { enable: false },
      ganalytics: { enable: false },
    });
  });

  it("wraps each Message-ID of a references string, and sends no header for an empty one", async () => {
    await Send({
      ...EMAIL,
      references: "first@example.com <next@example.com>",
    });
    await Send({ ...EMAIL, references: "" });

    assert.deepEqual(
      standInOf(session).delivered.map(({ headers }) => headers),
      [{ References: "<first@example.com> <next@example.com>" }, {}],
    );
  });

  it("reads a sendAt with a UTC offset as that instant", async () => {
    await Send({ ...EMAIL, schedule: { sendAt: "2026-01-02T03:04:05+02:00" } });

    assert.equal(
      standInOf(session).delivered[0].sendAt,
      Date.UTC(2026, 0, 2, 1, 4, 5) / 1000,
    );
  });
});

describeOnStandIn("Send, with attachments", () => {
  const session = useSendGrid();

  it("reads an attachment from the source it defines, whatever it leaves undefined", async () => {
    const files = createServer((_, response) => {
      response.end("file");
    });
    const url = await listen(files);
    const file = Buffer.from("file");
    const sources = [
      { content: file, encoding: undefined },
      { content: file.toString("base64"), encoding: "base64" as const },
      { path: __filename, content: undefined },
      { url, content: undefined, path: undefined },
    ];

    const result = await Send({
      ...EMAIL,
      attachments: sources.map((source) => ({ filename: "a.txt", ...source })),
    });
    await close(files);

    assert.equal(result.error, undefined);
    const [buffer, base64, path, download] = standInOf(
      session,
    ).delivered[0].attachments.map(({ content }) =>
      Buffer.from(content, "base64").toString(),
    );
    assert.deepEqual([buffer, base64, download], ["file", "file", "file"]);
    assert.match(path, /reads an attachment from the source it defines/);
  });

  it("calls an attachment retryable only when its URL may answer later", async () => {
    const files = createServer(({ url }, response) => {
      response.writeHead(Number(url?.slice(1))).end();
    });
    const url = await listen(files);

    const answers: [number, boolean | undefined][] = [];
    for (const status of [404, 408, 410, 425, 429, 500]) {
      const { error } = await Send({
        ...EMAIL,
        attachments: [{ filename: "a.txt", url: `${url}/${status}` }],
      });
      answers.push([status, error?.retryable]);
    }
    await close(files);

    assert.deepEqual(answers, [
      [404, false],
      [408, true],
      [410, false],
      [425, true],
      [429, true],
      [500, true],
    ]);
  });
});

describeOnStandIn("Send, when SendGrid must not receive the email", () => {
  const session = useSendGrid();

  it("refuses an attachment whose URL redirects, without following it", async () => {
    const requested: (string | undefined)[] = [];
    const files = createServer(({ url }, response) => {
      requested.push(url);
      if (url === "/moved") {
        response.writeHead(302, { location: "/file" });
      }
      response.end("file");
    });
    const url = `${await listen(files)}/moved`;

    const result = await Send({
      ...EMAIL,
      attachments: [{ filename: "a.txt", url }],
    });
    await close(files);

    assert.equal(result.error?.code, "ATTACHMENT_UNREADABLE");
    assert.match(result.error.message, /HTTP 302/);
    assert.equal(result.error.retryable, false);
    assert.deepEqual(requested, ["/moved"]);
    assert.equal(standInOf(session).requests.length, 0);
  });

  const refused: [string, Partial<EmailParams>, string, string][] = [
    [
      "a tracking domain",
      { tracking: { trackingDomain: "t.example.com" } },
      "UNSUPPORTED_OPTION",
      "tracking.trackingDomain",
    ],
    [
      "a misspelt SendGrid option",
      { providerOptions: { sendgridIpPool: "receipts" } },
      "UNSUPPORTED_OPTION",
      "providerOptions.sendgridIpPool",
    ],
    [
      "a sendAt that names no instant",
      { schedule: { sendAt: "2027-01-02T03:04:05", timezone: "Europe/Paris" } },
      "INVALID_SCHEDULE",
      "schedule.sendAt",
    ],
    [
      "an empty sendAt",
      { schedule: { sendAt: "" } },
      "INVALID_SCHEDULE",
      "schedule.sendAt",
    ],
    [
      "more recipients than a request may carry",
      { cc: Array.from({ length: 1000 }, (_, i) => `cc${i}@example.com`) },
      "TOO_MANY_RECIPIENTS",
      "to",
    ],
    ["no recipient", { to: [] }, "MISSING_RECIPIENT", "to"],
    ["an empty subject", { subject: "" }, "MISSING_SUBJECT", "subject"],
    [
      "an attachment that cannot be read",
      { attachments: [{ filename: "a.txt", path: "/nowhere/a.txt" }] },
      "ATTACHMENT_UNREADABLE",
      "attachments",
    ],
    [
      "an attachment whose URL no retry can fix",
      { attachments: [{ filename: "a.txt", url: "/files/a.txt" }] },
      "ATTACHMENT_UNREADABLE",
      "attachments",
    ],
  ];
  for (const [what, params, code, field] of refused) {
    it(`refuses ${what} without calling SendGrid`, async () => {
      const result = await Send({ ...EMAIL, ...params });

      assert.deepEqual(
        [result.success, result.status, result.error?.code],
        [false, "failed", code],
      );
      assert.equal(result.error?.field, field);
      assert.equal(result.error?.retryable, false);
      assert.equal(standInOf(session).requests.length, 0);
    });
  }

  it("refuses an email that reaches 30 MB before uploading it", async () => {
    const result = await Send({
      ...EMAIL,
      attachments: [
        { filename: "big.bin", content: Buffer.alloc(23 * 1024 * 1024) },
      ],
    });

    assert.equal(result.error?.code, "EMAIL_TOO_LARGE");
    assert.equal(standInOf(session).requests.length, 0);
  });

  it("refuses an email without a sender", async () => {
    session.configure({ defaultSender: undefined });

    const result = await Send(EMAIL);

    assert.equal(result.error?.code, "MISSING_SENDER");
  });

  it("sends only to the recipients the whitelist allows, and nothing when it allows none", async () => {
    session.configure({ emailWhitelist: ["@example\\.com$"] });

    await Send({ ...EMAIL, to: ["ann@example.com", "eve@other.test"] });
    const skipped = await Send({ ...EMAIL, to: "eve@other.test" });

    assert.deepEqual(
      standInOf(session).delivered.map(({ to }) => to),
      [["ann@example.com"]],
    );
    assert.deepEqual([skipped.success, skipped.messageId], [true, undefined]);
  });

  it("delivers nothing in sandbox mode", async () => {
    session.configure({ sandbox: true });

    const result = await Send(EMAIL);

    assert.equal(result.success, true);
    assert.equal(standInOf(session).requests.length, 1);
    assert.equal(standInOf(session).delivered.length, 0);
  });
});

describeOnStandIn("Send, when an entry is not one address", () => {
  const session = useSendGrid();

  const refused: [string, Partial<EmailParams>, string][] = [
    [
      "two addresses in one string",
      { to: "ann@example.com, bob@example.com" },
      "to",
    ],
    [
      "two named addresses in one string",
      { cc: "Ann <ann@example.com>, Bob <bob@example.com>" },
      "cc",
    ],
    [
      "two addresses in the email of an object",
      { bcc: { email: "ann@example.com>, <bob@example.com", name: "Ann" } },
      "bcc",
    ],
    [
      "two reply-to addresses in one string",
      { replyTo: ["one@example.com;two@example.com"] },
      "replyTo",
    ],
    [
      "a line break in a sender",
      { from: "Ann\r\nB <ann@example.com>" },
      "from",
    ],
  ];
  for (const [what, params, field] of refused) {
    it(`refuses ${what} without calling SendGrid`, async () => {
      const result = await Send({ ...EMAIL, ...params });

      assert.equal(result.error?.code, "INVALID_ADDRESS");
      assert.equal(result.error.field, field);
      assert.equal(result.error.retryable, false);
      assert.equal(standInOf(session).requests.length, 0);
    });
  }

  it("tests the whitelist on the one address of an entry, not on its name", async () => {
    session.configure({ emailWhitelist: ["@example\\.com"] });

    const packed = await Send({
      ...EMAIL,
      to: "eve@other.test, ann@example.com",
    });
    const misnamed = await Send({
      ...EMAIL,
      to: "ann@example.com <eve@other.test>",
    });

    assert.equal(packed.error?.code, "INVALID_ADDRESS");
    assert.deepEqual([misnamed.success, misnamed.messageId], [true, undefined]);
    assert.equal(standInOf(session).requests.length, 0);
  });

  it("leaves an address given with its name in one string to SendGrid", async () => {
    session.configure({ emailWhitelist: ["^ann@example\\.com$"] });

    await Send({ ...EMAIL, to: "Ann <ann@example.com>" });

    assert.equal(standInOf(session).requests.length, 1);
  });
});

describeOnStandIn("SendTemplate, as SendGrid receives it", () => {
  const session = useSendGrid();

  it("gives each recipient their own copy of an inline template, in one request", async () => {
    const result = await SendTemplate({
      ...PEOPLE,
      subject: "News {{name}}",
      template: {
        content: "Hi {{ name }}{{name}}, {{week}}, {{ missing }}",
        type: "html",
      },
    });

    const { delivered, requests } = standInOf(session);
    assert.equal(result.error, undefined);
    assert.equal(requests.length, 1);
    assert.deepEqual(
      delivered.map(({ to, html, subject }) => [to, html, subject]),
      [
        [
          ["ann@example.com"],
          "Hi Ann {{week}} $&Ann {{week}} $&, 12, {{ missing }}",
          "News {{name}}",
        ],
        [
          ["bob@example.com"],
          "Hi friendfriend, 12, {{ missing }}",
          "News {{name}}",
        ],
      ],
    );
  });

  it("renders the same text for one recipient, who may then have a cc", async () => {
    await SendTemplate({
      ...PEOPLE,
      to: "ann@example.com",
      cc: "boss@example.com",
      subject: "News",
      template: { content: "Hi {{ name }}, {{week}}", type: "text" },
    });

    const [email] = standInOf(session).delivered;
    assert.equal(email.text, "Hi Ann {{week}} $&, 12");
    assert.deepEqual(email.cc, ["boss@example.com"]);
  });

  it("renders an inline template that leaves the id of a hosted one undefined", async () => {
    const template = {
      id: undefined,
      content: "Hi {{name}}",
      type: "text" as const,
    };

    const result = await SendTemplate({
      to: "ann@example.com",
      subject: "News",
      template,
      variables: { name: "Ann" },
    });

    assert.equal(result.error, undefined);
    assert.equal(standInOf(session).delivered[0].text, "Hi Ann");
  });

  it("leaves the subject to a hosted template when the email has none", async () => {
    const result = await SendTemplate({
      to: "ann@example.com",
      template: { id: TEMPLATE_ID },
    });

    assert.equal(result.success, true);
    assert.equal(standInOf(session).requests.length, 1);
  });

  it("shows recipients to each other when they share their variables", async () => {
    await SendTemplate({
      to: ["ann@example.com", "bob@example.com"],
      template: { id: TEMPLATE_ID },
      variables: { week: 12 },
    });

    assert.deepEqual(
      standInOf(session).delivered.map(({ to, templateData }) => [
        to,
        templateData,
      ]),
      [[["ann@example.com", "bob@example.com"], { week: 12 }]],
    );
  });

  it("gives a hosted template the variables of each recipient", async () => {
    await SendTemplate({ ...PEOPLE, template: { id: TEMPLATE_ID } });

    assert.deepEqual(
      standInOf(session).delivered.map(({ to, templateId, templateData }) => [
        to,
        templateId,
        templateData,
      ]),
      [
        [
          ["ann@example.com"],
          TEMPLATE_ID,
          { name: "Ann {{week}} $&", week: 12 },
        ],
        [["bob@example.com"], TEMPLATE_ID, { name: "friend", week: 12 }],
      ],
    );
  });
});

describeOnStandIn(
  "SendTemplate, when SendGrid must not receive the email",
  () => {
    const session = useSendGrid();

    const refused: [string, Partial<TemplateEmailParams>, string, string][] = [
      [
        "a template version",
        { template: { id: TEMPLATE_ID, version: "3" } },
        "UNSUPPORTED_OPTION",
        "template.version",
      ],
      [
        "the ID of a legacy template",
        { template: { id: "welcome" } },
        "INVALID_TEMPLATE_ID",
        "template.id",
      ],
      [
        "a cc beside a copy per recipient",
        { cc: "boss@example.com" },
        "UNSUPPORTED_OPTION",
        "cc",
      ],
      [
        "more variables than a personalization may carry",
        { variables: { name: "x".repeat(100_001) } },
        "VARIABLES_TOO_LARGE",
        "recipientVariables",
      ],
    ];
    for (const [what, params, code, field] of refused) {
      it(`refuses ${what} without calling SendGrid`, async () => {
        const result = await SendTemplate({
          ...PEOPLE,
          subject: "News",
          template: { content: "Hi {{name}}", type: "text" },
          ...params,
        });

        assert.deepEqual(
          [result.error?.code, result.error?.field],
          [code, field],
        );
        assert.equal(standInOf(session).requests.length, 0);
      });
    }

    it("says which text is broken when a subject or a variable holds half of an emoji", async () => {
      const half = "\u{1F600}".slice(0, 1);
      const broken: Partial<TemplateEmailParams>[] = [
        { subject: half },
        { variables: { name: half } },
        { template: { id: TEMPLATE_ID }, variables: { name: { first: half } } },
      ];

      for (const params of broken) {
        const { error } = await SendTemplate({
          ...PEOPLE,
          subject: "News",
          template: { content: "Hi {{name}}", type: "text" },
          ...params,
        });

        assert.equal(error?.code, "INVALID_MESSAGE");
      }
    });
  },
);
