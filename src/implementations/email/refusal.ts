export interface RefusalDetails {
  code: string;
  message: string;
  field?: string;
  retryable?: boolean;
}

/** A message the module declines before any request, so nothing was sent. */
export class Refusal extends Error {
  readonly details: RefusalDetails;

  constructor(details: RefusalDetails) {
    super(details.message);
    this.details = details;
  }
}

/** Refuses an option the Mail Send API has no equivalent for. */
export function unsupportedOption(field: string, reason: string): Refusal {
  return new Refusal({
    code: "UNSUPPORTED_OPTION",
    message: `${field}: ${reason}`,
    field,
  });
}
