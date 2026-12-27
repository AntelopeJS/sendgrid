import type { EmailAddressObject } from "@antelopejs/interface-email";

const REGION_URLS = {
  global: "https://api.sendgrid.com",
  eu: "https://api.eu.sendgrid.com",
};

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_CONCURRENCY = 16;

/** Node.js fires a timer set for longer than this after 1 ms. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/** `fetch` trims these four characters from the end of a header value, so a key may end with them. */
const SENDABLE_KEY = /^[\x21-\x7E]*[\t\n\r ]*$/;

export interface EmailClientConfig {
  /** SendGrid API key with the Mail Send permission. */
  apiKey: string;
  /** Where the key's account or subuser lives. Defaults to `global`. */
  region?: keyof typeof REGION_URLS;
  /** Replaces the region's host, to go through a proxy or a local stand-in. */
  baseUrl?: string;
  /** Sender of the messages that name none. */
  defaultSender?: EmailAddressObject;
  /** Regular expressions; a recipient that matches none is left out. */
  emailWhitelist?: string[];
  /** Has SendGrid validate every message and deliver none. */
  sandbox?: boolean;
  /** Longest a request may take, its waits on a rate limit included. Defaults to 30 seconds. */
  timeoutMs?: number;
  /** Most requests one `SendBatch` keeps in flight. Defaults to 16. */
  concurrency?: number;
}

export interface ResolvedConfig {
  apiKey: string;
  baseUrl: string;
  defaultSender: EmailAddressObject | undefined;
  whitelist: RegExp[];
  sandbox: boolean;
  timeoutMs: number;
  concurrency: number;
}

let current: ResolvedConfig | undefined;

/** Whether `fetch` can request `url`: it takes neither another scheme nor credentials. */
export function isRequestable(url: string): boolean {
  if (!URL.canParse(url)) {
    return false;
  }
  const { protocol, username, password } = new URL(url);
  return /^https?:$/.test(protocol) && !username && !password;
}

function resolveApiKey({ apiKey }: EmailClientConfig): string {
  if (!SENDABLE_KEY.test(apiKey)) {
    throw new Error(
      "[sendgrid] apiKey holds a space, a line break or a character that no HTTP header can carry",
    );
  }
  return apiKey;
}

function resolveBaseUrl(config: EmailClientConfig): string {
  const region = config.region ?? "global";
  if (!Object.hasOwn(REGION_URLS, region)) {
    throw new Error(
      `[sendgrid] region must be "global" or "eu", got: ${String(region)}`,
    );
  }
  const baseUrl = config.baseUrl ?? REGION_URLS[region];
  if (!isRequestable(baseUrl)) {
    throw new Error(
      "[sendgrid] baseUrl must be an http or https URL without credentials",
    );
  }
  return baseUrl.replace(/\/+$/, "");
}

function positiveInteger(
  name: string,
  value: number,
  max = Number.MAX_SAFE_INTEGER,
): number {
  if (!Number.isInteger(value) || value < 1 || value > max) {
    throw new Error(
      `[sendgrid] ${name} must be a whole number from 1 to ${max}`,
    );
  }
  return value;
}

export function setConfig(config: EmailClientConfig): void {
  current = {
    apiKey: resolveApiKey(config),
    baseUrl: resolveBaseUrl(config),
    defaultSender: config.defaultSender,
    whitelist: (config.emailWhitelist ?? []).map((entry) => new RegExp(entry)),
    sandbox: config.sandbox ?? false,
    timeoutMs: positiveInteger(
      "timeoutMs",
      config.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      MAX_TIMER_MS,
    ),
    concurrency: positiveInteger(
      "concurrency",
      config.concurrency ?? DEFAULT_CONCURRENCY,
    ),
  };
}

export function getConfig(): ResolvedConfig {
  if (!current) {
    throw new Error("[sendgrid] The module is not configured");
  }
  return current;
}
