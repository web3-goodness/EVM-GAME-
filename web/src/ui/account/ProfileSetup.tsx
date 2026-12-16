import { useState } from "react";
import { ApiError } from "../../account/api";
import type { Account } from "../../account/useAccount";
import { AVATAR_IDS, AVATAR_META } from "./avatars";
import { Crest, CREST_FIELD } from "./Crest";

const COUNTRIES = ["Nigeria", "Ghana", "Cameroon", "Guinea", "Kenya", "South Africa", "United States", "United Kingdom", "India", "Brazil", "Other"];

/** Step 3: pick a display name, avatar and (optional) country. Completing it unlocks the lobby. */
export function ProfileSetup({ account }: { account: Account }) {
  const user = account.user!;
  const [displayName, setDisplayName] = useState(user.displayName || user.username);
  const [avatar, setAvatar] = useState<string>(user.avatar || AVATAR_IDS[0]);
  const [country, setCountry] = useState<string>(user.country || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await account.updateProfile({ displayName: displayName.trim(), avatar, country: country || null });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't save your profile.");
      setBusy(false);
    }
  };

  return (
    <div className="center-screen title-bg">
      <form className="card profile-card" onSubmit={submit}>
        <div className="step-badge">Step 2 of 2</div>
        <h1 className="screen-title">Set up your commander</h1>
        <p className="muted">This is how other players will see you across the battlefield.</p>

        <div className="chosen-avatar">
          <Crest id={avatar} size={104} />
          <div>
            <div className="chosen-name">{displayName || "Your name"}</div>
            <div className="house-name">{CREST_FIELD[avatar]?.name}</div>
            <div className="muted small">@{user.username}</div>
          </div>
        </div>

        <label className="field">
          <span>Display name</span>
          <input value={displayName} maxLength={30} onChange={(e) => setDisplayName(e.target.value)} required />
        </label>

        <div className="field">
          <span>House crest</span>
          <div className="avatar-grid">
            {AVATAR_IDS.map((id) => (
              <button type="button" key={id} className={`avatar-pick ${avatar === id ? "on" : ""}`} onClick={() => setAvatar(id)} title={AVATAR_META[id].label}>
                <Crest id={id} size={54} />
                <span className="avatar-label">{AVATAR_META[id].label}</span>
              </button>
            ))}
          </div>
        </div>

        <label className="field">
          <span>Country <span className="muted">(optional)</span></span>
          <select value={country} onChange={(e) => setCountry(e.target.value)}>
            <option value="">Prefer not to say</option>
            {COUNTRIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>

        {error && <p className="error">{error}</p>}

        <button className="primary big" disabled={busy || displayName.trim().length < 2}>
          {busy ? "Saving…" : "Enter the war room"}
        </button>
      </form>
    </div>
  );
}
