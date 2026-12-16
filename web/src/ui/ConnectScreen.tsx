import { useState } from "react";
import { ChainClient } from "../game/chainClient";
import type { GameClient } from "../game/client";
import { DemoClient } from "../game/demoClient";
import { friendlyError } from "../game/errors";
import { LOCAL_CHAIN_ID, deployments } from "../config/deployments";

/** Offline fallback (and developer options) when the game network can't be reached. */
export function ConnectScreen({ onConnected, onBack, offline }: { onConnected: (c: GameClient) => void; onBack?: () => void; offline?: string | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasLocal = Boolean(deployments[LOCAL_CHAIN_ID]);

  const connectLocal = async () => {
    setBusy(true);
    setError(null);
    try {
      onConnected(await ChainClient.connectLocal());
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="center-screen title-bg">
      <div className="card connect">
        <div className="logo">🏰</div>
        <h1>Your empire</h1>
        {offline ? (
          <div className="offline-note">
            {offline} You can play the in-browser demo meanwhile; it doesn't share progress with your account.
          </div>
        ) : (
          <p className="muted">Choose how to play.</p>
        )}

        <button className="primary big" onClick={() => onConnected(new DemoClient())}>
          Play demo
          <span className="sub">Runs in your browser, no blockchain needed</span>
        </button>

        <button className="big" disabled={busy || !hasLocal} onClick={connectLocal}>
          {busy ? "Connecting…" : "Developer: local chain, browser wallet"}
          <span className="sub">{hasLocal ? "Anvil at 127.0.0.1:8545 · not linked to your account" : "Deploy contracts to Anvil first"}</span>
        </button>

        {error && <p className="error">{error}</p>}

        <div className="row-split">
          {onBack && (
            <button className="link" onClick={onBack}>
              ← Back to lobby
            </button>
          )}
          <button
            className="link"
            onClick={() => {
              if (confirm("Delete your demo colony and start over?")) DemoClient.reset();
            }}
          >
            Reset demo colony
          </button>
        </div>
      </div>
    </div>
  );
}
