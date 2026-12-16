/** Sends the verification code. In dev there is no SMTP, so the code is logged and returned to the caller for the UI to show. */
export interface Emailer {
  readonly dev: boolean;
  sendVerification(to: string, code: string): Promise<void>;
}

export function createEmailer(env: NodeJS.ProcessEnv): Emailer {
  // Real email (SMTP/Resend/SES) would be wired here when EMAIL_PROVIDER is set.
  if (env.EMAIL_PROVIDER) {
    throw new Error(`EMAIL_PROVIDER=${env.EMAIL_PROVIDER} is set but no provider is implemented yet. Add one in email.ts.`);
  }
  return {
    dev: true,
    async sendVerification(to, code) {
      console.log(`[dev email] verification code for ${to}: ${code}`);
    },
  };
}
