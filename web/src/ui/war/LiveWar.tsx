// PLAY: live Modern Warfare against another real player. Searching, cancel, "Opponent found" only once the server
// has paired us with a second connected player, then the battle the server runs for both of us.
import { useEffect, useReducer, useRef } from "react";
import { LiveWarClient } from "../../game/warRemote";
import { WarPractice } from "./WarPractice";

export function LiveWar({ onExit }: { onExit: () => void }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const client = useRef<LiveWarClient | null>(null);
  if (!client.current) client.current = new LiveWarClient(redraw);
  const c = client.current;

  useEffect(() => {
    c.connect();
    c.search();
    const t = setInterval(redraw, 1000); // the search timer
    return () => {
      clearInterval(t);
      c.close();
    };
  }, [c]);

  const st = c.state;
  if ((st.kind === "playing" || st.kind === "over") && c.session) {
    return (
      <WarPractice
        key={c.session.seed}
        live={c.session}
        onExit={() => {
          if (st.kind === "playing") c.leave();
          onExit();
        }}
      />
    );
  }

  const cancel = () => {
    c.cancel();
    onExit();
  };
  return (
    <div className="center-screen title-bg live-war">
      <div className="card live-card" data-testid="live-status">
        <div className="action-ribbon gold">Live 1v1</div>
        <h1 className="screen-title">Modern Warfare</h1>
        {st.kind === "connecting" && (
          <>
            <div className="live-spinner" />
            <p className="muted">Connecting to the battle server…</p>
          </>
        )}
        {st.kind === "searching" && (
          <>
            <div className="live-spinner" />
            <h2>Searching for an opponent…</h2>
            <p className="muted">
              {Math.floor((Date.now() - st.since) / 1000)}s · {st.waiting <= 1 ? "you're the only commander searching right now" : `${st.waiting} commanders searching`}
            </p>
            <p className="muted small">You'll only be matched with a real player. We keep searching until someone joins.</p>
          </>
        )}
        {st.kind === "found" && (
          <>
            <h2 className="live-found">Opponent found</h2>
            <p>
              <b>{st.opp}</b> · you command {st.seat === 0 ? "Blue (west)" : "Red (east)"}
            </p>
            <p className="muted">Deploying both armies to the battlefield…</p>
          </>
        )}
        {st.kind === "error" && <p className="error">{st.message}</p>}
        {st.kind !== "found" && (
          <button className="ghost wide" onClick={cancel}>
            {st.kind === "error" ? "Back to lobby" : "Cancel search"}
          </button>
        )}
      </div>
    </div>
  );
}
