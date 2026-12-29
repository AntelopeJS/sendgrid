import type { EmailError } from "@antelopejs/interface-email";

export class Refusal extends Error {
  readonly details: EmailError;

  constructor(details: EmailError) {
    super(details.message);
    this.details = details;
  }
}

export function unsupportedOption(field: string, reason: string): Refusal {
  return new Refusal({
    code: "UNSUPPORTED_OPTION",
    message: `${field}: ${reason}`,
    field,
  });
}
