import { useEffect, useState } from "react";

export async function requestGameplayFullscreen(): Promise<boolean> {
  if (typeof document === "undefined" || document.fullscreenElement) return true;
  const root = document.documentElement;
  if (!root.requestFullscreen) return false;
  try {
    await root.requestFullscreen();
    return true;
  } catch {
    return false;
  }
}

export async function exitGameplayFullscreen(): Promise<void> {
  if (!document.fullscreenElement || !document.exitFullscreen) return;
  try {
    await document.exitFullscreen();
  } catch {
    // The browser may already have exited fullscreen, or the request may be denied.
  }
}

export function FullscreenToggle({ className = "cb-tool" }: { className?: string }) {
  const [active, setActive] = useState(() => typeof document !== "undefined" && !!document.fullscreenElement);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const change = () => setActive(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", change);
    return () => document.removeEventListener("fullscreenchange", change);
  }, []);

  const toggle = async () => {
    if (active) {
      await exitGameplayFullscreen();
      return;
    }
    const entered = await requestGameplayFullscreen();
    setUnavailable(!entered);
  };

  return (
    <button
      className={className}
      type="button"
      title={unavailable ? "Fullscreen is not available in this browser" : active ? "Exit fullscreen" : "Enter fullscreen"}
      aria-label={unavailable ? "Fullscreen unavailable" : active ? "Exit fullscreen" : "Enter fullscreen"}
      onClick={() => void toggle()}
    >
      {active ? "⛶" : "⛶"}
    </button>
  );
}
