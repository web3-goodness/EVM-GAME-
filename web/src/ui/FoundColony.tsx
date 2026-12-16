import { useState } from "react";
import type { GameClient } from "../game/client";
import { friendlyError } from "../game/errors";

export function FoundColony({ client, onFounded, onBack }: { client: GameClient; onFounded: (id: string) => void; onBack: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const len = new TextEncoder().encode(name.trim()).length;
  const valid = len >= 3 && len <= 24;

  const found = async () => {
    setBusy(true);
    setError(null);
    try {
      onFounded(await client.foundColony(name.trim()));
    } catch (e) {
      setError(friendlyError(e));
      setBusy(false);
    }
  };

  return (
    <div className="center-screen title-bg">
      <form
        className="card connect"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && !busy) found();
        }}
      >
        <div className="logo">🏰</div>
        <h1>Found your colony</h1>
        <p className="muted">
          {client.identity ? (
            <>Name your colony. You start with a Town Hall, Gold Mine, Farm, Storage and 500 of each resource.</>
          ) : (
            <>
              Your colony is minted as an NFT to <code>{short(client.address)}</code>. You start with a Town Hall, Gold
              Mine, Farm, Storage and 500 of each resource.
            </>
          )}
        </p>
        <input autoFocus placeholder="Colony name" value={name} maxLength={24} onChange={(e) => setName(e.target.value)} />
        <div className="muted small">{len}/24 characters (min 3)</div>
        <button className="primary big" disabled={!valid || busy}>
          {busy ? "Founding…" : "Found colony"}
        </button>
        {error && <p className="error">{error}</p>}
        <button type="button" className="link" onClick={onBack}>
          Back
        </button>
      </form>
    </div>
  );
}

export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
