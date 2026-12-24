import type { EmailAddressObject } from "@antelopejs/interface-email";

const REGION_URLS = {
  global: "https://api.sendgrid.com",
  eu: "https://api.eu.sendgrid.com",
};

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_CONCURRENCY = 16;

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

function resolveBaseUrl(config: EmailClientConfig): string {
  const region = config.region ?? "global";
  if (!Object.hasOwn(REGION_URLS, region)) {
    throw new Error(
      `[sendgrid] region must be "global" or "eu", got: ${String(region)}`,
    );
  }
  return (config.baseUrl ?? REGION_URLS[region]).replace(/\/+$/, "");
}

function positiveInteger(name: string, value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`[sendgrid] ${name} must be a positive whole number`);
  }
  return value;
}

export function setConfig(config: EmailClientConfig): void {
  current = {
    apiKey: config.apiKey,
    baseUrl: resolveBaseUrl(config),
    defaultSender: config.defaultSender,
    whitelist: (config.emailWhitelist ?? []).map((entry) => new RegExp(entry)),
    sandbox: config.sandbox ?? false,
    timeoutMs: positiveInteger(
      "timeoutMs",
      config.timeoutMs ?? DEFAULT_TIMEOUT_MS,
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
