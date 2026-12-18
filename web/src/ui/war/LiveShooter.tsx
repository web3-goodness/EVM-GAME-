import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  SHOOTER_MAPS,
  SHOOTER_MAP_IDS,
  SHOOTER_WEAPONS,
  type ShooterInput,
  type ShooterMapId,
} from "../../game/shooter";
import { ShooterPracticeSession } from "../../game/shooterPractice";
import { ShooterClient, type ShooterSession } from "../../game/shooterRemote";
import { ShooterAudio } from "../../three/war/ShooterAudio";
import { ShooterView } from "../../three/war/ShooterView";
import { exitGameplayFullscreen, FullscreenToggle, requestGameplayFullscreen } from "../FullscreenToggle";
import { ShooterVoiceChat, type ShooterVoiceState } from "../../game/shooterVoice";

export function LiveShooter({ onExit, mode = "online" }: { onExit: () => void; mode?: "online" | "practice" }) {
  const [, redraw] = useState(0);
  const clientRef = useRef<ShooterSession | null>(null);
  if (!clientRef.current) {
    const onChange = () => redraw((n) => n + 1);
    clientRef.current = mode === "practice" ? new ShooterPracticeSession(onChange) : new ShooterClient(onChange);
  }
  const client = clientRef.current;
  const [selected, setSelected] = useState<ShooterMapId>("frontline");

  useEffect(() => {
    client.connect();
    return () => client.close();
  }, [client]);

  const leave = () => {
    if (client.match && client.state.kind !== "over") client.leave();
    void exitGameplayFullscreen();
    onExit();
  };
  const findOpponent = (mapId: ShooterMapId) => {
    void requestGameplayFullscreen();
    client.queue(mapId);
  };

  if (client.state.kind === "found" || client.state.kind === "playing" || client.state.kind === "over") {
    return <ShooterArena client={client} onExit={leave} mode={mode} />;
  }

  return (
    <div className="center-screen title-bg shooter-lobby">
      <div className="card shooter-lobby-card">
        <div className="shooter-lobby-head">
          <div>
            <div className="action-ribbon gold">Modern Warfare · {mode === "practice" ? "practice" : "online 1v1"}</div>
            <h1 className="screen-title">Choose your battlefield</h1>
          </div>
          <FullscreenToggle />
        </div>
        {client.state.kind === "connecting" && <p className="muted">Connecting to the battle server…</p>}
        {client.state.kind === "selecting" && (
          <>
            <p className="muted">
              {mode === "practice"
                ? "Train against a computer-controlled soldier using the same movement, cover, weapons, and hit simulation. Practice does not change progression. Voice chat is unavailable here; no microphone control is used."
                : "Real players only. The server validates movement, cover, shots, damage, and match results."}
            </p>
            <div className="shooter-map-grid">
              {SHOOTER_MAP_IDS.map((id) => {
                const map = SHOOTER_MAPS[id];
                return (
                  <button
                    key={id}
                    className={`shooter-map-card ${selected === id ? "selected" : ""} theme-${map.theme}`}
                    onClick={() => setSelected(id)}
                    aria-pressed={selected === id}
                  >
                    <b>{map.name}</b>
                    <span>{map.description}</span>
                  </button>
                );
              })}
            </div>
            <button className="primary big wide" onClick={() => findOpponent(selected)}>
              {mode === "practice" ? "Start practice match" : "Find a real opponent"}
            </button>
          </>
        )}
        {client.state.kind === "searching" && (
          <>
            <div className="live-spinner" />
            <h2>Searching for an opponent…</h2>
            <p className="muted">{client.state.waiting} player{client.state.waiting === 1 ? "" : "s"} searching · {SHOOTER_MAPS[selected].name}</p>
            <p className="muted small">You will only be matched with another connected player. No bots fill online matches.</p>
            <button className="ghost wide" onClick={client.cancel.bind(client)}>Cancel search</button>
          </>
        )}
        {client.state.kind === "error" && (
          <>
            <p className="error">{client.state.message}</p>
            <button className="ghost wide" onClick={leave}>Back to lobby</button>
          </>
        )}
        <button className="link" onClick={leave}>← Return to lobby</button>
      </div>
    </div>
  );
}

function ShooterArena({ client, onExit, mode }: { client: ShooterSession; onExit: () => void; mode: "online" | "practice" }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<ShooterView | null>(null);
  const audio = useRef<ShooterAudio | null>(null);
  const input = useRef<ShooterInput>({
    moveX: 0, moveY: 0, yaw: 0, pitch: 0, fire: false, aim: false, sprint: false, crouch: false, reload: false, weapon: 0,
  });
  const keys = useRef(new Set<string>());
  const stickPointer = useRef<number | null>(null);
  const lookPointer = useRef<{ id: number; x: number; y: number } | null>(null);
  const touchMove = useRef({ x: 0, y: 0 });
  const sprintToggle = useRef(false);
  const voice = useRef<ShooterVoiceChat | null>(null);
  const [stick, setStickVisual] = useState({ x: 0, y: 0 });
  const [autoRun, setAutoRun] = useState(false);
  const [muted, setMuted] = useState(false);
  const [voiceState, setVoiceState] = useState<ShooterVoiceState>("off");
  const [voiceError, setVoiceError] = useState("");
  const [hitAt, setHitAt] = useState(0);
  const [viewError, setViewError] = useState("");
  const match = client.match!;
  const snapshot = client.snapshot;
  const you = match.seat;
  const rival = (1 - you) as 0 | 1;
  const mine = snapshot?.players[you];
  const enemy = snapshot?.players[rival];

  useEffect(() => {
    if (!host.current || !client.match) return;
    try {
      const current = new ShooterView(host.current, client.match.mapId, client.match.seat);
      view.current = current;
      audio.current = new ShooterAudio();
      input.current.yaw = client.snapshot?.players[client.match.seat].yaw ?? (client.match.seat === 0 ? Math.PI / 2 : -Math.PI / 2);
      input.current.pitch = client.snapshot?.players[client.match.seat].pitch ?? 0;
      current.setLook(input.current.yaw, input.current.pitch, false);
      if (client.snapshot) current.setSnapshot(client.snapshot);
      client.ready();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setViewError(`Could not open the 3D battlefield: ${message}`);
      return;
    }
    return () => {
      view.current?.dispose();
      view.current = null;
      audio.current?.dispose();
      audio.current = null;
    };
  }, [client, match.id]);

  useEffect(() => {
    if (!(client instanceof ShooterClient)) return;
    const voiceChat = new ShooterVoiceChat(client, match.seat, (state, error) => {
      setVoiceState(state);
      setVoiceError(error ?? "");
    });
    voice.current = voiceChat;
    return () => {
      voiceChat.close();
      voice.current = null;
    };
  }, [client, match.id, match.seat]);

  useEffect(() => {
    if (snapshot) view.current?.setSnapshot(snapshot);
  }, [snapshot]);

  useEffect(() => {
    if (!snapshot) return;
    for (const event of snapshot.events) {
      if (event.type === "shot") audio.current?.shot(event.weapon);
      if (event.type === "hit" && event.player === you) {
        audio.current?.hit();
        setHitAt(Date.now());
      }
      if (event.type === "reload" && event.player === you) audio.current?.reload(event.weapon);
    }
  }, [snapshot, you]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (client.state.kind !== "playing") return;
      const held = keys.current;
      input.current.moveX = touchMove.current.x + (held.has("KeyD") ? 1 : 0) - (held.has("KeyA") ? 1 : 0);
      input.current.moveY = touchMove.current.y + (held.has("KeyW") ? 1 : 0) - (held.has("KeyS") ? 1 : 0);
      input.current.sprint = sprintToggle.current || held.has("ShiftLeft") || held.has("ShiftRight");
      view.current?.setLook(input.current.yaw, input.current.pitch, input.current.aim);
      client.input(input.current);
    }, 50);
    return () => window.clearInterval(timer);
  }, [client]);

  useEffect(() => {
    const keyDown = (event: KeyboardEvent) => {
      if (["KeyW", "KeyA", "KeyS", "KeyD", "ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight", "KeyC", "KeyR", "Digit1", "Digit2"].includes(event.code)) {
        event.preventDefault();
        audio.current?.unlock();
      }
      if (event.repeat && ["KeyC", "KeyR", "Digit1", "Digit2"].includes(event.code)) return;
      keys.current.add(event.code);
      if (event.code === "KeyC") input.current.crouch = !input.current.crouch;
      if (event.code === "KeyR") input.current.reload = true;
      if (event.code === "Digit1") input.current.weapon = 0;
      if (event.code === "Digit2") input.current.weapon = 1;
    };
    const keyUp = (event: KeyboardEvent) => {
      keys.current.delete(event.code);
      if (event.code === "KeyR") input.current.reload = false;
    };
    const pointerMove = (event: PointerEvent) => {
      if (document.pointerLockElement === host.current) {
        input.current.yaw -= event.movementX * 0.0027;
        input.current.pitch = Math.max(-0.75, Math.min(0.55, input.current.pitch - event.movementY * 0.0022));
        view.current?.setLook(input.current.yaw, input.current.pitch, input.current.aim);
      }
    };
    const pointerUp = (event: PointerEvent) => {
      if (event.pointerType === "mouse" && event.button === 0) input.current.fire = false;
      if (event.pointerType === "mouse" && event.button === 2) input.current.aim = false;
    };
    const release = () => {
      keys.current.clear();
      input.current.fire = false;
      input.current.aim = false;
      input.current.sprint = sprintToggle.current;
      input.current.reload = false;
      input.current.moveX = input.current.moveY = 0;
      touchMove.current = { x: 0, y: 0 };
      stickPointer.current = null;
      setStickVisual({ x: 0, y: 0 });
    };
    window.addEventListener("keydown", keyDown);
    window.addEventListener("keyup", keyUp);
    window.addEventListener("pointermove", pointerMove);
    window.addEventListener("pointerup", pointerUp);
    window.addEventListener("blur", release);
    document.addEventListener("visibilitychange", release);
    return () => {
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
      window.removeEventListener("pointermove", pointerMove);
      window.removeEventListener("pointerup", pointerUp);
      window.removeEventListener("blur", release);
      document.removeEventListener("visibilitychange", release);
    };
  }, []);

  const unlockAudio = () => audio.current?.unlock();
  const setHeld = (key: "fire" | "aim" | "sprint" | "reload", value: boolean) => {
    unlockAudio();
    input.current[key] = value;
    view.current?.setLook(input.current.yaw, input.current.pitch, input.current.aim);
  };
  const toggleAutoRun = () => {
    sprintToggle.current = !sprintToggle.current;
    input.current.sprint = sprintToggle.current;
    setAutoRun(sprintToggle.current);
    unlockAudio();
  };
  const toggleVoice = async () => {
    if (voiceState !== "off") {
      voice.current?.disable();
      setVoiceError("");
      return;
    }
    try {
      setVoiceError("");
      await voice.current?.enable();
    } catch (error) {
      setVoiceError(error instanceof Error ? error.message : String(error));
      setVoiceState("off");
    }
  };
  const switchWeapon = () => {
    unlockAudio();
    input.current.weapon = input.current.weapon === 0 ? 1 : 0;
  };
  const toggleCrouch = () => {
    unlockAudio();
    input.current.crouch = !input.current.crouch;
  };
  const resetCamera = () => {
    input.current.yaw = mine?.yaw ?? (you === 0 ? Math.PI / 2 : -Math.PI / 2);
    input.current.pitch = 0;
    view.current?.setLook(input.current.yaw, input.current.pitch, input.current.aim);
  };
  const onCanvasDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "mouse") return;
    unlockAudio();
    if (event.button === 0) {
      input.current.fire = true;
      if (document.pointerLockElement !== host.current) void host.current?.requestPointerLock?.();
    }
    if (event.button === 2) input.current.aim = true;
    view.current?.setLook(input.current.yaw, input.current.pitch, input.current.aim);
  };

  const setMovement = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const radius = Math.max(1, Math.min(rect.width, rect.height) * 0.43);
    const dx = (event.clientX - (rect.left + rect.width / 2)) / radius;
    const dy = (event.clientY - (rect.top + rect.height / 2)) / radius;
    const magnitude = Math.hypot(dx, dy);
    const scale = magnitude > 1 ? 1 / magnitude : 1;
    input.current.moveX = dx * scale;
    input.current.moveY = -dy * scale;
    touchMove.current = { x: input.current.moveX, y: input.current.moveY };
    setStickVisual({ x: input.current.moveX, y: input.current.moveY });
  };

  const map = SHOOTER_MAPS[match.mapId];
  const activeWeapon = SHOOTER_WEAPONS[mine?.weapon ?? input.current.weapon].shortName;
  const winnerText = client.state.kind === "over"
    ? client.state.reason === "cancelled" ? "MATCH NOT STARTED" : client.state.winner === -1 ? "DRAW" : client.state.winner === you ? "VICTORY" : "DEFEAT"
    : "";
  const showHit = Date.now() - hitAt < 260 && hitAt > 0;

  return (
    <div className="shooter" onContextMenu={(event) => event.preventDefault()}>
      <div ref={host} className="shooter-host" onPointerDown={onCanvasDown} />
      <div
        className="shooter-look"
        onPointerDown={(event) => {
          if (event.pointerType !== "touch") return;
          lookPointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const last = lookPointer.current;
          if (!last || last.id !== event.pointerId) return;
          const dx = event.clientX - last.x;
          const dy = event.clientY - last.y;
          last.x = event.clientX;
          last.y = event.clientY;
          input.current.yaw -= dx * 0.006;
          input.current.pitch = Math.max(-0.75, Math.min(0.55, input.current.pitch - dy * 0.004));
          view.current?.setLook(input.current.yaw, input.current.pitch, input.current.aim);
        }}
        onPointerUp={() => { lookPointer.current = null; }}
        onPointerCancel={() => { lookPointer.current = null; }}
      />

      <div className="shooter-hud">
        <div className="shooter-scoreboard">
          <div className="shooter-player-card mine">
            <b>YOU</b>
            <span>{snapshot?.players[you].kills ?? 0}</span>
            <i><em style={{ width: `${mine?.health ?? 100}%` }} /></i>
            <small>{Math.ceil(mine?.health ?? 100)} HP</small>
          </div>
          <div className="shooter-match-meta">
            <b>{map.name}</b>
            <strong>{snapshot?.players[0].kills ?? 0} — {snapshot?.players[1].kills ?? 0}</strong>
            <span>{formatClock(snapshot?.timeLeft ?? 180)}</span>
          </div>
          <div className="shooter-player-card enemy">
            <b>{match.opponent}</b>
            <span>{snapshot?.players[rival].kills ?? 0}</span>
            <i><em style={{ width: `${enemy?.health ?? 100}%` }} /></i>
            <small>{Math.ceil(enemy?.health ?? 100)} HP</small>
          </div>
        </div>
        <div className="shooter-tools">
          {mode === "online" && (
            <button
              className={`shooter-tool mic ${voiceState !== "off" ? "active" : ""}`}
              onClick={() => void toggleVoice()}
              aria-label={voiceState === "off" ? "Turn microphone on" : "Turn microphone off"}
              aria-pressed={voiceState !== "off"}
              title={voiceError || (voiceState === "on" ? "Voice chat on" : voiceState === "connecting" ? "Connecting voice chat" : "Voice chat off")}
            >
              {voiceState === "off" ? "MIC" : voiceState === "on" ? "MIC" : "…"}
            </button>
          )}
          <button className="shooter-tool" onClick={() => { const m = !muted; setMuted(m); audio.current?.setMuted(m); unlockAudio(); }} aria-label={muted ? "Turn sound on" : "Mute sound"}>
            {muted ? "🔇" : "🔊"}
          </button>
          <button className="shooter-tool" onClick={resetCamera} aria-label="Reset camera behind your soldier" title="Reset camera">
            ↻
          </button>
          <FullscreenToggle className="shooter-tool" />
          <button className="shooter-tool leave" onClick={onExit} aria-label="Leave match">×</button>
        </div>
        <div className={`shooter-crosshair ${input.current.aim ? "hidden" : ""}`}><i /><b /></div>
        {input.current.aim && <div className="shooter-ads-sight" aria-label="Aiming down sights"><i /><b /><em /></div>}
        {showHit && <div className="shooter-hitmarker">×</div>}
        {mode === "online" && voiceError && <div className="shooter-voice-error" role="status">{voiceError}</div>}
        {mode === "practice" && <div className="shooter-voice-note">Voice chat unavailable in Practice vs Computer</div>}
        <div className="shooter-ammo">
          <span>{activeWeapon}</span>
          <b>{mine?.ammo ?? 30}<small> / {mine?.reserve ?? 120}</small></b>
          <button onClick={switchWeapon} aria-label="Switch weapon">SWAP</button>
        </div>
        {!client.opponentConnected && (
          <div className="shooter-disconnect">
            Opponent disconnected · {Math.max(0, Math.ceil((client.opponentGraceUntil - Date.now()) / 1000))}s to reconnect
          </div>
        )}
        {snapshot?.phase === "countdown" && <div className="shooter-count">{snapshot.countdown || "READY"}</div>}
        {client.state.kind === "found" && <div className="shooter-loading">Preparing {map.name}…</div>}
      </div>

      <div
        className="shooter-stick"
        onPointerDown={(event) => {
          event.preventDefault();
          stickPointer.current = event.pointerId;
          event.currentTarget.setPointerCapture(event.pointerId);
          setMovement(event);
        }}
        onPointerMove={(event) => stickPointer.current === event.pointerId && setMovement(event)}
        onPointerUp={() => { stickPointer.current = null; touchMove.current = { x: 0, y: 0 }; input.current.moveX = input.current.moveY = 0; setStickVisual({ x: 0, y: 0 }); }}
        onPointerCancel={() => { stickPointer.current = null; touchMove.current = { x: 0, y: 0 }; input.current.moveX = input.current.moveY = 0; setStickVisual({ x: 0, y: 0 }); }}
      >
        <i className="shooter-stick-knob" style={{ transform: `translate(${stick.x * 37}px, ${-stick.y * 37}px)` }} />
      </div>
      <button
        className={`shooter-run-toggle ${autoRun ? "active" : ""}`}
        onClick={(event) => { event.preventDefault(); toggleAutoRun(); }}
        aria-label={autoRun ? "Turn auto-run off" : "Turn auto-run on"}
        aria-pressed={autoRun}
      >
        RUN
      </button>
      <div className="shooter-actions">
        <HoldButton className="fire" label="FIRE" onDown={() => setHeld("fire", true)} onUp={() => setHeld("fire", false)} />
        <HoldButton className={`aim ${input.current.aim ? "active" : ""}`} label="AIM" onDown={() => setHeld("aim", true)} onUp={() => setHeld("aim", false)} />
        <button className={`shooter-touch-button crouch ${input.current.crouch ? "active" : ""}`} onPointerDown={(event) => { event.preventDefault(); toggleCrouch(); }}>
          {input.current.crouch ? "STAND" : "CROUCH"}
        </button>
        <button
          className="shooter-touch-button reload"
          onClick={(event) => {
            event.preventDefault();
            setHeld("reload", true);
            window.setTimeout(() => setHeld("reload", false), 150);
          }}
        >
          RELOAD
        </button>
        <button className="shooter-touch-button swap" onPointerDown={(event) => { event.preventDefault(); switchWeapon(); }}>
          {input.current.weapon === 0 ? "DMR" : "RIFLE"}
        </button>
      </div>

      {viewError && <div className="shooter-result"><h2>Battlefield unavailable</h2><p>{viewError}</p><button className="primary" onClick={onExit}>Return to lobby</button></div>}
      {client.state.kind === "over" && (
        <div className="shooter-result">
          <div className="result-kicker">{map.name} · {client.state.reason}</div>
          <h1 className="screen-title">{winnerText}</h1>
          <p>
            {snapshot?.players[0].kills ?? 0} — {snapshot?.players[1].kills ?? 0} ·{" "}
            {client.state.reason === "cancelled" ? "The match did not start; no progression was awarded." : client.state.reason === "disconnect" ? "Opponent did not return." : "Match complete."}
          </p>
          {client.state.reward && (
            <p className="shooter-reward">
              {client.state.reward.points > 0 ? "+" : ""}{client.state.reward.points} points · +{client.state.reward.xp} XP
              {client.state.reward.note ? ` · ${client.state.reward.note}` : ""}
            </p>
          )}
          {mode === "practice" && <p className="muted">Practice results do not affect account progression or online rankings.</p>}
          {client.state.progressionError && <p className="error">Match ended, but progression could not be recorded. Please contact support.</p>}
          <button className="primary big" onClick={() => { void requestGameplayFullscreen(); client.queue(match.mapId); }}>
            {mode === "practice" ? "Practice again" : "Find another opponent"}
          </button>
          <button className="ghost wide" onClick={onExit}>Return to lobby</button>
        </div>
      )}
      {!viewError && client.state.kind !== "over" && (
        <div className="shooter-help">{client.state.kind === "playing" ? "WASD move · Shift sprint · R reload · 1/2 weapon · mouse to aim" : ""}</div>
      )}
    </div>
  );
}

function HoldButton({ className, label, onDown, onUp }: { className: string; label: string; onDown: () => void; onUp: () => void }) {
  const pointer = useRef<number | null>(null);
  const end = () => {
    if (pointer.current === null) return;
    pointer.current = null;
    onUp();
  };
  return (
    <button
      className={`shooter-touch-button ${className}`}
      onPointerDown={(event) => {
        event.preventDefault();
        pointer.current = event.pointerId;
        event.currentTarget.setPointerCapture(event.pointerId);
        onDown();
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
    >
      {label}
    </button>
  );
}

function formatClock(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
