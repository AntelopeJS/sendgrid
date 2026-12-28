import { randomUUID } from "node:crypto";

import {
  type EmailAddressObject,
  type InlineTemplate,
  type JsonObject,
  type ProviderTemplate,
  type TemplateEmailParams,
  renderInlineTemplate,
} from "@antelopejs/interface-email";

import {
  type MailContent,
  type MailRequest,
  type Personalization,
  buildContent,
  buildPersonalization,
  buildShared,
  checkCharacters,
  nonEmptyRecord,
} from "./message";
import { resolveRecipients } from "./recipients";
import { Refusal, unsupportedOption } from "./refusal";

const DYNAMIC_TEMPLATE_PREFIX = "d-";
const PLACEHOLDER = /\{\{[^{}]*\}\}/g;

const MAX_SUBSTITUTIONS = 550;
const MAX_SUBSTITUTION_BYTES = 100_000;

interface TemplatePart {
  content?: MailContent[];
  template_id?: string;
  personalize: (variables: JsonObject) => Partial<Personalization>;
}

function isHosted(
  template: TemplateEmailParams["template"],
): template is ProviderTemplate {
  return "id" in template && template.id !== undefined;
}

function hostedTemplate(template: ProviderTemplate): TemplatePart {
  if (!template.id.startsWith(DYNAMIC_TEMPLATE_PREFIX)) {
    throw new Refusal({
      code: "INVALID_TEMPLATE_ID",
      message: `Template ID must be a dynamic template's, which starts with "${DYNAMIC_TEMPLATE_PREFIX}", got: ${template.id}`,
      field: "template.id",
    });
  }
  if (template.version) {
    throw unsupportedOption(
      "template.version",
      "SendGrid always sends the template's active version",
    );
  }
  return {
    template_id: template.id,
    personalize: (variables) => ({ dynamic_template_data: variables }),
  };
}

function inlineContent(type: InlineTemplate["type"], value: string) {
  return buildContent(type === "html" ? { html: value } : { text: value });
}

function assertSubstitutionsFit(substitutions: Record<string, string>): void {
  const entries = Object.entries(substitutions);
  const bytes = entries.reduce(
    (total, [tag, value]) => total + Buffer.byteLength(tag + value),
    0,
  );
  if (entries.length > MAX_SUBSTITUTIONS || bytes > MAX_SUBSTITUTION_BYTES) {
    throw new Refusal({
      code: "VARIABLES_TOO_LARGE",
      message: `SendGrid takes at most ${MAX_SUBSTITUTIONS} placeholders and ${MAX_SUBSTITUTION_BYTES} bytes of variables per recipient`,
      field: "recipientVariables",
    });
  }
}

/**
 * Sends the template once and each recipient's values beside it. Every placeholder becomes a tag no template and no
 * value can hold, so SendGrid's plain text replacement gives what `renderInlineTemplate` gives.
 */
function substitutedTemplate(template: InlineTemplate): TemplatePart {
  const nonce = randomUUID();
  const placeholders = [...new Set(template.content.match(PLACEHOLDER))];
  const tags = new Map(
    placeholders.map((placeholder, index) => [
      placeholder,
      `-${nonce}.${index}-`,
    ]),
  );
  return {
    content: inlineContent(
      template.type,
      template.content.replace(
        PLACEHOLDER,
        (placeholder) => tags.get(placeholder) ?? placeholder,
      ),
    ),
    personalize: (variables) => {
      const substitutions = Object.fromEntries(
        [...tags].map(([placeholder, tag]) => [
          tag,
          renderInlineTemplate(placeholder, variables),
        ]),
      );
      assertSubstitutionsFit(substitutions);
      return { substitutions: nonEmptyRecord(substitutions) };
    },
  };
}

function renderedTemplate(
  template: InlineTemplate,
  variables: JsonObject,
): TemplatePart {
  return {
    content: inlineContent(
      template.type,
      renderInlineTemplate(template.content, variables),
    ),
    personalize: () => ({}),
  };
}

function variablesOf(
  params: TemplateEmailParams,
  [recipient]: EmailAddressObject[],
): JsonObject {
  const own = params.recipientVariables ?? {};
  return {
    ...params.variables,
    ...(recipient &&
      Object.hasOwn(own, recipient.email) &&
      own[recipient.email]),
  };
}

export function buildTemplateRequest(
  params: TemplateEmailParams,
): MailRequest | undefined {
  const { template, attachments } = params;
  const shared = buildShared(params);
  const recipients = resolveRecipients(params);
  if (!recipients) {
    return undefined;
  }

  const { to, cc, bcc } = recipients;
  const ownCopies = params.recipientVariables !== undefined && to.length > 1;
  if (ownCopies && cc.length + bcc.length > 0) {
    throw unsupportedOption(
      cc.length > 0 ? "cc" : "bcc",
      "with recipientVariables each recipient gets their own copy, and SendGrid takes an address once per request",
    );
  }

  const envelope = buildPersonalization(params, recipients);
  const { personalize, ...content } = isHosted(template)
    ? hostedTemplate(template)
    : ownCopies
      ? substitutedTemplate(template)
      : renderedTemplate(template, variablesOf(params, to));
  return {
    shared: { ...shared, ...content },
    personalizations: (ownCopies ? to.map((address) => [address]) : [to]).map(
      (copy) =>
        checkCharacters({
          ...envelope,
          to: copy,
          ...personalize(variablesOf(params, copy)),
        }),
    ),
    attachments,
  };
}
