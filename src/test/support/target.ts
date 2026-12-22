import type { EmailClientConfig } from "../../implementations/email/config";
import { STAND_IN_API_KEY, StandIn, VERIFIED_DOMAIN } from "../stand-in/server";
import { TEMPLATE_ID } from "../stand-in/validation";
import { setConfig } from "../../implementations/email/config";

const ACCOUNT_KEY = process.env.SENDGRID_TEST_API_KEY;
const ACCOUNT_SENDER = process.env.SENDGRID_TEST_SENDER;
const ACCOUNT_REGION = process.env.SENDGRID_TEST_REGION;

export const SENDER = ACCOUNT_SENDER ?? `sender@${VERIFIED_DOMAIN}`;

/** Skips a suite that reads what SendGrid received or breaks its answers, which a real account cannot do. */
export const describeOnStandIn = ACCOUNT_KEY ? describe.skip : describe;

export function hostedTemplateId(): string {
  return process.env.SENDGRID_TEST_TEMPLATE_ID ?? TEMPLATE_ID;
}

function accountConfig(apiKey: string): EmailClientConfig {
  if (!ACCOUNT_SENDER) {
    throw new Error(
      "SENDGRID_TEST_SENDER must name a verified sender of the account",
    );
  }
  return {
    apiKey,
    region: ACCOUNT_REGION === "eu" ? "eu" : "global",
    defaultSender: { email: ACCOUNT_SENDER, name: "Sender" },
    sandbox: true,
  };
}

export interface Session {
  /** Absent when the suite runs against a SendGrid account. */
  standIn: StandIn | undefined;
  configure: (overrides?: Partial<EmailClientConfig>) => void;
}

/** Points the module at a fresh stand-in before each test, or at the account `SENDGRID_TEST_API_KEY` opens. */
export function useSendGrid(): Session {
  const session: Session = {
    standIn: undefined,
    configure: (overrides) => {
      setConfig({
        ...(ACCOUNT_KEY
          ? accountConfig(ACCOUNT_KEY)
          : {
              apiKey: STAND_IN_API_KEY,
              baseUrl: session.standIn?.url,
              defaultSender: { email: SENDER, name: "Sender" },
            }),
        ...overrides,
      });
    },
  };
  beforeEach(async () => {
    session.standIn = ACCOUNT_KEY ? undefined : await StandIn.start();
    session.configure();
  });
  afterEach(async () => {
    await session.standIn?.stop();
  });
  return session;
}

/** The stand-in of a suite declared with `describeOnStandIn`. */
export function standInOf({ standIn }: Session): StandIn {
  if (!standIn) {
    throw new Error("This test needs the stand-in");
  }
  return standIn;
}
