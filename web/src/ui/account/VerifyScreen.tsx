import { useState } from "react";
import { ApiError } from "../../account/api";
import type { Account } from "../../account/useAccount";

/** Step 2: confirm the email with the 6-digit code. In dev the code is shown; in production it's emailed. */
export function VerifyScreen({ account, devCode: initialDevCode }: { account: Account; devCode?: string }) {
  const [code, setCode] = useState("");
  const [devCode, setDevCode] = useState(initialDevCode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resent, setResent] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await account.verify(code.trim());
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't verify. Try again.");
      setBusy(false);
    }
  };

  const resend = async () => {
    setError(null);
    try {
      const { devCode } = await account.resend();
      setDevCode(devCode);
      setResent(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't resend.");
    }
  };

  return (
    <div className="center-screen title-bg">
      <form className="card auth-card" onSubmit={submit}>
        <div className="step-badge">Step 1 of 2</div>
        <h1 className="screen-title">Verify your email</h1>
        <p className="muted">
          Enter the 6-digit code we sent to <b>{account.user?.email}</b>.
        </p>

        {devCode && (
          <div className="dev-hint">
            Dev mode — your code is <b className="code">{devCode}</b>
          </div>
        )}

        <input
          className="code-input"
          inputMode="numeric"
          autoFocus
          maxLength={6}
          placeholder="______"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
        />

        {error && <p className="error">{error}</p>}
        {resent && !error && <p className="muted small">A new code is on its way.</p>}

        <button className="primary big" disabled={busy || code.length !== 6}>
          {busy ? "Verifying…" : "Verify email"}
        </button>

        <div className="row-split">
          <button type="button" className="link" onClick={resend}>
            Resend code
          </button>
          <button type="button" className="link" onClick={() => account.logout()}>
            Use a different account
          </button>
        </div>
      </form>
    </div>
  );
}
