export interface RefusalDetails {
  code: string;
  message: string;
  field?: string;
  retryable?: boolean;
}

export class Refusal extends Error {
  readonly details: RefusalDetails;

  constructor(details: RefusalDetails) {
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
