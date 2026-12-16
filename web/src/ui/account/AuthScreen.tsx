import { useState } from "react";
import { ApiError } from "../../account/api";
import type { Account } from "../../account/useAccount";

type Mode = "signin" | "register";

/** Entry screen: create an account or sign in. On success the parent re-renders to the next onboarding step. */
export function AuthScreen({ account, onRegistered }: { account: Account; onRegistered: (devCode?: string) => void }) {
  const [mode, setMode] = useState<Mode>("register");
  const [email, setEmail] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === "register") {
        const { devCode } = await account.register(email.trim(), username.trim(), password);
        onRegistered(devCode);
      } else {
        await account.login(identifier.trim(), password);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Try again.");
      setBusy(false);
    }
  };

  return (
    <div className="center-screen title-bg">
      <div className="auth-shell">
        <div className="brand">
          <div className="brand-mark">⚔</div>
          <h1>Empire Wars</h1>
          <p className="muted">Forge an empire. Command armies. Conquer rivals — every battle settled on-chain.</p>
        </div>

        <form className="card auth-card" onSubmit={submit}>
          <div className="seg">
            <button type="button" className={mode === "register" ? "on" : ""} onClick={() => { setMode("register"); setError(null); }}>
              Create account
            </button>
            <button type="button" className={mode === "signin" ? "on" : ""} onClick={() => { setMode("signin"); setError(null); }}>
              Sign in
            </button>
          </div>

          {mode === "register" ? (
            <>
              <label className="field">
                <span>Email</span>
                <input type="email" autoComplete="email" placeholder="commander@empire.gg" value={email} onChange={(e) => setEmail(e.target.value)} required />
              </label>
              <label className="field">
                <span>Username</span>
                <input autoComplete="username" placeholder="3–20 letters, numbers or _" value={username} onChange={(e) => setUsername(e.target.value)} required />
              </label>
            </>
          ) : (
            <label className="field">
              <span>Email or username</span>
              <input autoComplete="username" placeholder="commander@empire.gg" value={identifier} onChange={(e) => setIdentifier(e.target.value)} required />
            </label>
          )}

          <label className="field">
            <span>Password</span>
            <div className="input-wrap">
              <input
                type={show ? "text" : "password"}
                autoComplete={mode === "register" ? "new-password" : "current-password"}
                placeholder={mode === "register" ? "At least 8 characters, with a number" : "Your password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <button type="button" className="ghost reveal" onClick={() => setShow((v) => !v)} tabIndex={-1}>
                {show ? "Hide" : "Show"}
              </button>
            </div>
          </label>

          {error && <p className="error">{error}</p>}

          <button className="primary big" disabled={busy}>
            {busy ? "Please wait…" : mode === "register" ? "Create account" : "Sign in"}
          </button>

          <p className="muted small fine">
            {mode === "register"
              ? "We’ll send a 6-digit code to verify your email."
              : "Welcome back, commander."}
          </p>
        </form>
      </div>
    </div>
  );
}
