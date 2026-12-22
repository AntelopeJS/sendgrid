import { Agent, request } from "node:https";

import client from "@sendgrid/client";

import { setConfig } from "../../implementations/email/config";
import { SendBatch } from "../../implementations/email";
import { STAND_IN_API_KEY, VERIFIED_DOMAIN } from "../stand-in/server";

const SENDER = `sender@${VERIFIED_DOMAIN}`;
const BODY = "<p>An invoice line of the usual length.</p>".repeat(100);
const HTTP_ACCEPTED = 202;

export interface Load {
  url: string;
  emails: number;
  concurrency: number;
}

/** Sends the emails of a load and returns how many were accepted. */
export type Sender = (load: Load) => Promise<number>;

function emailOf(index: number, html: string) {
  return {
    to: `reader${index}@example.com`,
    subject: `Invoice ${index}`,
    html,
  };
}

function ownBody(index: number): string {
  return `${BODY}<p>${index}</p>`;
}

/** The body the module sends for the same email. */
function mailOf(index: number) {
  const { to, subject, html } = emailOf(index, ownBody(index));
  return {
    from: { email: SENDER },
    content: [{ type: "text/html", value: html }],
    personalizations: [{ to: [{ email: to }], subject }],
  };
}

async function inLanes(
  { emails, concurrency }: Load,
  send: (index: number) => Promise<number | undefined>,
): Promise<number> {
  const queue = Array.from({ length: emails }, (_, index) => index).values();
  let accepted = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      for (const index of queue) {
        const status = await send(index);
        accepted += status === HTTP_ACCEPTED ? 1 : 0;
      }
    }),
  );
  return accepted;
}

function throughModule(bodyOf: (index: number) => string): Sender {
  return async ({ url, emails, concurrency }) => {
    setConfig({
      apiKey: STAND_IN_API_KEY,
      baseUrl: url,
      concurrency,
      defaultSender: { email: SENDER },
    });
    const { successful } = await SendBatch({
      messages: Array.from({ length: emails }, (_, index) =>
        emailOf(index, bodyOf(index)),
      ),
    });
    return successful;
  };
}

function throughHttps(keepAlive: boolean): Sender {
  return (load) => {
    const options = {
      agent: new Agent({ keepAlive }),
      method: "POST",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${STAND_IN_API_KEY}`,
        "Content-Type": "application/json",
      },
    };
    return inLanes(
      load,
      (index) =>
        new Promise((resolve, reject) => {
          request(`${load.url}/v3/mail/send`, options, (response) => {
            response.resume().on("end", () => {
              resolve(response.statusCode);
            });
          })
            .on("error", reject)
            .end(JSON.stringify(mailOf(index)));
        }),
    );
  };
}

function throughOfficialClient(load: Load): Promise<number> {
  client.setApiKey(STAND_IN_API_KEY);
  client.setDefaultRequest("baseUrl", load.url);
  return inLanes(load, async (index) => {
    const [response] = await client.request({
      method: "POST",
      url: "/v3/mail/send",
      body: mailOf(index),
    });
    return response.statusCode;
  });
}

export const SENDERS = new Map<string, Sender>([
  ["module (fetch), own bodies", throughModule(ownBody)],
  ["module (fetch), one shared body", throughModule(() => BODY)],
  ["official client (axios)", throughOfficialClient],
  ["node:https, connections reused", throughHttps(true)],
  ["node:https, a connection per email", throughHttps(false)],
]);
