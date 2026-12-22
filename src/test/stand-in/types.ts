import type { JsonObject } from "@antelopejs/interface-email";

export interface StandInAddress {
  email: string;
  name?: string;
}

export interface StandInPersonalization {
  to: StandInAddress[];
  cc?: StandInAddress[];
  bcc?: StandInAddress[];
  subject?: string;
  headers?: Record<string, string>;
  custom_args?: Record<string, string>;
  send_at?: number;
  substitutions?: Record<string, string>;
  dynamic_template_data?: JsonObject;
}

export interface StandInAttachment {
  content: string;
  filename: string;
  type?: string;
  disposition?: string;
  content_id?: string;
}

/** The body of `POST /v3/mail/send`, as SendGrid's OpenAPI description names its fields. */
export interface MailBody {
  personalizations?: StandInPersonalization[];
  from?: StandInAddress;
  reply_to?: StandInAddress;
  reply_to_list?: StandInAddress[];
  subject?: string;
  content?: { type: string; value: string }[];
  attachments?: StandInAttachment[];
  template_id?: string;
  categories?: string[];
  ip_pool_name?: string;
  mail_settings?: { sandbox_mode?: { enable: boolean } };
  tracking_settings?: Record<string, { enable: boolean }>;
}

export interface ApiError {
  message: string;
  field: string | null;
  help: null;
}

/** One email SendGrid would deliver: a personalization with the content it shares, its substitutions made. */
export interface DeliveredEmail {
  messageId: string;
  to: string[];
  cc: string[];
  bcc: string[];
  from: StandInAddress;
  replyTo: string[];
  subject: string | undefined;
  text: string | undefined;
  html: string | undefined;
  headers: Record<string, string>;
  customArgs: Record<string, string>;
  categories: string[];
  sendAt: number | undefined;
  tracking: Record<string, { enable: boolean }> | undefined;
  ipPool: string | undefined;
  attachments: StandInAttachment[];
  templateId: string | undefined;
  templateData: JsonObject | undefined;
}
