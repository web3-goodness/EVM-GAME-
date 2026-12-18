import { isHostedTest } from "./config.ts";

/**
 * Sends the verification code.
 * - Production: a real provider (EMAIL_PROVIDER=resend) is required; codes are emailed and never returned to the browser.
 * - Dev (no provider): the code is logged and returned to the caller for the UI to show.
 */
export interface Emailer {
  readonly dev: boolean;
  sendVerification(to: string, code: string): Promise<void>;
}

const RESEND_URL = "https://api.resend.com/emails";

export function createEmailer(env: NodeJS.ProcessEnv, send: typeof fetch = fetch): Emailer {
  const production = env.NODE_ENV === "production";
  if (isHostedTest(env)) {
    return {
      dev: false,
      async sendVerification() {
        throw new Error("Email verification is disabled in hosted test mode.");
      },
    };
  }
  if (env.EMAIL_PROVIDER === "resend") {
    const key = env.RESEND_API_KEY;
    const from = env.EMAIL_FROM;
    if (!key || !from) throw new Error("EMAIL_PROVIDER=resend needs RESEND_API_KEY and EMAIL_FROM.");
    return {
      dev: false,
      async sendVerification(to, code) {
        const res = await send(RESEND_URL, {
          method: "POST",
          headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
          body: JSON.stringify({
            from,
            to: [to],
            subject: "Your Empire Wars verification code",
            text: `Your Empire Wars verification code is ${code}.\n\nIt expires soon. If you did not sign up, ignore this email.`,
          }),
        });
        // Never log the code or the API key; the status is enough to diagnose delivery.
        if (!res.ok) throw new Error(`Email provider refused the message (HTTP ${res.status}).`);
      },
    };
  }
  if (env.EMAIL_PROVIDER) throw new Error(`EMAIL_PROVIDER=${env.EMAIL_PROVIDER} is not supported. Use "resend".`);
  if (production) throw new Error("No email provider in production: set EMAIL_PROVIDER=resend, RESEND_API_KEY and EMAIL_FROM.");
  return {
    dev: true,
    async sendVerification(to, code) {
      console.log(`[dev email] verification code for ${to}: ${code}`);
    },
  };
}
