import { Send } from "@antelopejs/interface-email";
import { Logging } from "@antelopejs/interface-core/logging";

const TEST_EMAIL = process.env.TEST_EMAIL;

export function construct(): void {
  Logging.Info("Email playground initialized");
}

export async function start(): Promise<void> {
  if (!TEST_EMAIL) {
    Logging.Error("TEST_EMAIL environment variable is not set");
    return;
  }

  if (!process.env.SENDGRID_API_KEY || !process.env.SENDGRID_SENDER) {
    Logging.Error("SENDGRID_API_KEY or SENDGRID_SENDER is not set");
    return;
  }

  Logging.Info(`=== Sending test email (to: ${TEST_EMAIL}) ===`);

  const result = await Send({
    to: TEST_EMAIL,
    subject: "[SendGrid Test] Email Test",
    html: `
      <h1>Test email</h1>
      <p>This email tests the SendGrid email interface.</p>
      <p><a href="https://antelopejs.com">Visit AntelopeJS</a></p>
    `,
    text: "Test email. Open the HTML version to see its content.",
    tracking: { opens: true, clicks: true },
    tags: ["playground-test"],
  });

  if (result.success) {
    Logging.Info(`Email sent successfully! MessageId: ${result.messageId}`);
  } else {
    Logging.Error("Failed to send email:", result.error?.message);
  }
}
