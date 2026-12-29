import assert from "node:assert/strict";
import { createServer } from "node:http";

import { Send } from "@antelopejs/interface-email";

import type { EmailClientConfig } from "../implementations/email/config";
import { close, listen } from "./support/listen";
import { type Fault, STAND_IN_API_KEY } from "./stand-in/server";
import { describeOnStandIn, standInOf, useSendGrid } from "./support/target";

const EMAIL = { to: "ann@example.com", subject: "Hello", text: "Hello" };

async function timed<T>(work: Promise<T>): Promise<[T, number]> {
  const start = performance.now();
  return [await work, performance.now() - start];
}

describeOnStandIn("Send, when SendGrid limits, fails or stays silent", () => {
  const session = useSendGrid();

  it("waits out a rate limit that resets within the timeout, then sends once", async () => {
    standInOf(session).failNext({ kind: "rate-limit", resetInMs: 500 });

    const [result, elapsed] = await timed(Send(EMAIL));

    assert.equal(result.success, true);
    assert.ok(elapsed >= 990, `took ${elapsed} ms`);
    assert.equal(standInOf(session).requests.length, 2);
    assert.equal(standInOf(session).delivered.length, 1);
  });

  it("answers at once, as retryable, when the rate limit outlasts the timeout", async () => {
    standInOf(session).failAlways({ kind: "rate-limit", resetInMs: 60_000 });

    const [result, elapsed] = await timed(Send(EMAIL));

    assert.deepEqual(result.error, {
      code: "RATE_LIMITED",
      message: "too many requests",
      field: undefined,
      retryable: true,
    });
    assert.ok(elapsed < 1000, `took ${elapsed} ms`);
    assert.equal(standInOf(session).requests.length, 1);
  });

  it("stops retrying a rate limit that never clears when the timeout ends", async () => {
    session.configure({ timeoutMs: 1500 });
    standInOf(session).failAlways({ kind: "rate-limit", resetInMs: 0 });

    const [result, elapsed] = await timed(Send(EMAIL));

    assert.equal(result.error?.code, "RATE_LIMITED");
    assert.ok(elapsed < 2000, `took ${elapsed} ms`);
  });

  it("reports an answer lost on a reused connection as unknown and never sends the email twice", async () => {
    await Send({ ...EMAIL, subject: "Warms the connection" });
    standInOf(session).failNext({ kind: "accept-then-drop" });

    const result = await Send(EMAIL);

    assert.deepEqual(
      [result.success, result.status, result.error?.code],
      [false, "unknown", "OUTCOME_UNKNOWN"],
    );
    assert.equal(result.error?.retryable, false);
    assert.deepEqual(
      standInOf(session).delivered.map(({ subject }) => subject),
      ["Warms the connection", "Hello"],
    );
  });

  it("gives up on a silent API at the timeout, with an unknown outcome", async () => {
    session.configure({ timeoutMs: 300 });
    standInOf(session).failAlways({ kind: "hang" });

    const [result, elapsed] = await timed(Send(EMAIL));

    assert.equal(result.error?.code, "OUTCOME_UNKNOWN");
    assert.ok(elapsed < 1000, `took ${elapsed} ms`);
    assert.equal(standInOf(session).requests.length, 1);
  });

  const statuses: [Fault & { kind: "status" }, string, boolean][] = [
    [{ kind: "status", status: 500 }, "API_ERROR", true],
    [{ kind: "status", status: 503 }, "API_ERROR", true],
    [{ kind: "status", status: 502 }, "OUTCOME_UNKNOWN", false],
    [{ kind: "status", status: 504 }, "OUTCOME_UNKNOWN", false],
    [{ kind: "status", status: 451 }, "API_ERROR", false],
  ];
  for (const [fault, code, retryable] of statuses) {
    it(`reads HTTP ${fault.status} as ${code}, retryable: ${retryable}, and does not retry it`, async () => {
      standInOf(session).failAlways(fault);

      const result = await Send(EMAIL);

      assert.deepEqual(
        [result.error?.code, result.error?.retryable],
        [code, retryable],
      );
      assert.equal(standInOf(session).requests.length, 1);
    });
  }

  it("reports a host that takes no connection as retryable, since nothing left", async () => {
    await standInOf(session).stop();

    const result = await Send(EMAIL);

    assert.deepEqual(
      [result.status, result.error?.code, result.error?.retryable],
      ["failed", "UNREACHABLE", true],
    );
  });

  it("names the sender SendGrid has not verified", async () => {
    const result = await Send({ ...EMAIL, from: "shop@unverified.test" });

    assert.deepEqual(
      [result.error?.code, result.error?.field, result.error?.retryable],
      ["FORBIDDEN", "from", false],
    );
  });
});

describeOnStandIn(
  "Send, when the host breaks or redirects the exchange",
  () => {
    const session = useSendGrid();

    it("does not take the page behind a redirect for SendGrid's answer", async () => {
      const requested: (string | undefined)[] = [];
      const proxy = createServer((request, response) => {
        requested.push(request.url);
        request.resume();
        if (request.url === "/v3/mail/send") {
          response.writeHead(302, { location: "/login" });
        }
        response.end();
      });
      session.configure({ baseUrl: await listen(proxy) });

      const result = await Send(EMAIL);
      await close(proxy);

      assert.deepEqual(
        [result.success, result.error?.code, result.error?.message],
        [false, "API_ERROR", "HTTP 302"],
      );
      assert.deepEqual(requested, ["/v3/mail/send"]);
    });

    it("sends again after a rate limit whose answer is cut, since its status says nothing was taken", async () => {
      let requests = 0;
      const api = createServer((request, response) => {
        requests += 1;
        request.resume();
        if (requests > 1) {
          response.writeHead(202).end();
          return;
        }
        response.writeHead(429, { "content-length": "100" });
        response.write("{", () => {
          setImmediate(() => response.destroy());
        });
      });
      session.configure({ baseUrl: await listen(api) });

      const result = await Send(EMAIL);
      await close(api);

      assert.equal(result.error, undefined);
      assert.equal(requests, 2);
    });
  },
);

describeOnStandIn("Send, when the connection fails", () => {
  useSendGrid();

  function failure(code: string, syscall?: string): Error {
    return Object.assign(new Error(code), { code, syscall });
  }

  const failures: [string, Error, string][] = [
    [
      "every address of the host fails, the first by a timeout",
      Object.assign(
        new AggregateError([
          failure("ETIMEDOUT", "connect"),
          failure("ENETUNREACH", "connect"),
        ]),
        { code: "ETIMEDOUT" },
      ),
      "UNREACHABLE",
    ],
    [
      "the host has no address",
      failure("ENOTFOUND", "getaddrinfo"),
      "UNREACHABLE",
    ],
    [
      "the certificate is not trusted",
      failure("DEPTH_ZERO_SELF_SIGNED_CERT"),
      "UNREACHABLE",
    ],
    [
      "an open connection times out",
      failure("ETIMEDOUT", "read"),
      "OUTCOME_UNKNOWN",
    ],
  ];
  for (const [what, cause, code] of failures) {
    it(`reports ${code} when ${what}`, async () => {
      const realFetch = globalThis.fetch;
      globalThis.fetch = () =>
        Promise.reject(new TypeError("fetch failed", { cause }));
      try {
        assert.equal((await Send(EMAIL)).error?.code, code);
      } finally {
        globalThis.fetch = realFetch;
      }
    });
  }
});

describeOnStandIn("a configuration no request can be made from", () => {
  const session = useSendGrid();

  const refused: [string, Partial<EmailClientConfig>, RegExp][] = [
    ["an API key with a line break inside", { apiKey: "SG.a\nb" }, /apiKey/],
    ["an API key after a line break", { apiKey: "\nSG.a" }, /apiKey/],
    ["an API key with a typographic character", { apiKey: "SG.…" }, /apiKey/],
    ["a baseUrl without a scheme", { baseUrl: "localhost:3000" }, /baseUrl/],
    ["an empty baseUrl", { baseUrl: "" }, /baseUrl/],
    [
      "a baseUrl with credentials",
      { baseUrl: "https://user:secret@example.com" },
      /baseUrl/,
    ],
    ["a timeout no timer can hold", { timeoutMs: 2 ** 31 }, /timeoutMs/],
  ];
  for (const [what, config, named] of refused) {
    it(`refuses ${what}, and does not repeat a secret`, () => {
      assert.throws(
        () => {
          session.configure(config);
        },
        ({ message }: Error) =>
          named.test(message) && !/SG\.|secret/.test(message),
      );
    });
  }

  it("takes a key read from a file with its final line break", async () => {
    session.configure({ apiKey: `${STAND_IN_API_KEY}\n` });

    assert.equal((await Send(EMAIL)).error, undefined);
  });
});

describeOnStandIn("the connections and hosts Send uses", () => {
  const session = useSendGrid();

  it("reuses its connections from one email to the next", async () => {
    for (let sent = 0; sent < 20; sent += 1) {
      await Send(EMAIL);
    }

    assert.equal(standInOf(session).delivered.length, 20);
    const { connections } = standInOf(session);
    assert.ok(connections <= 2, `${connections} connections`);
  });

  it("calls the EU host for the eu region and the global host otherwise", async () => {
    const urls: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (input) => {
      urls.push(new Request(input).url);
      return Promise.resolve(new Response(null, { status: 202 }));
    };
    try {
      session.configure({ baseUrl: undefined, region: "eu" });
      await Send(EMAIL);
      session.configure({ baseUrl: undefined });
      await Send(EMAIL);
    } finally {
      globalThis.fetch = realFetch;
    }

    assert.deepEqual(urls, [
      "https://api.eu.sendgrid.com/v3/mail/send",
      "https://api.sendgrid.com/v3/mail/send",
    ]);
  });
});
