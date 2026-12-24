import type {
  BatchEmailParams,
  BatchEmailResponse,
  EmailParams,
  EmailResponse,
  ProviderCapabilities,
  TemplateEmailParams,
} from "@antelopejs/interface-email";

import { MAX_EMAIL_BYTES } from "./attachments";
import { sendBatch } from "./batch";
import { deliver } from "./deliver";
import { type MailRequest, buildMailRequest } from "./message";
import { MAX_RECIPIENTS } from "./recipients";
import {
  PROVIDER_NAME,
  createSkippedResponse,
  toEmailResponse,
  toFailureResponse,
} from "./responses";
import { buildTemplateRequest } from "./template";

const PROVIDER_CAPABILITIES: ProviderCapabilities = {
  name: PROVIDER_NAME,
  maxRecipients: MAX_RECIPIENTS,
  maxEmailSize: MAX_EMAIL_BYTES,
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
};

async function sendOne(
  build: () => MailRequest | undefined,
): Promise<EmailResponse> {
  try {
    const mail = build();
    return mail
      ? toEmailResponse(await deliver(mail), mail.personalizations[0])
      : createSkippedResponse();
  } catch (error) {
    return toFailureResponse(error);
  }
}

export function Send(params: EmailParams): Promise<EmailResponse> {
  return sendOne(() => buildMailRequest(params));
}

export function SendBatch(
  params: BatchEmailParams,
): Promise<BatchEmailResponse> {
  return sendBatch(params);
}

export function SendTemplate(
  params: TemplateEmailParams,
): Promise<EmailResponse> {
  return sendOne(() => buildTemplateRequest(params));
}

export function GetCapabilities(): Promise<ProviderCapabilities> {
  return Promise.resolve(PROVIDER_CAPABILITIES);
}
