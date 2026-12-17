import Phaser from "phaser";
import { useEffect, useRef } from "react";
import type { Look } from "../game/cosmetics";
import type { Building, LiveColony } from "../game/rules";
import { ColonyScene } from "./ColonyScene";

interface Props {
  live: LiveColony | null;
  selected: Building | null;
  look: Look;
  onSelect: (b: Building | null) => void;
}

/** Mounts the Phaser game once and pushes React state into the scene. */
export function PhaserView({ live, selected, look, onSelect }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<ColonyScene | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const liveRef = useRef(live);
  liveRef.current = live;
  const lookRef = useRef(look);
  lookRef.current = look;

  useEffect(() => {
    const s = new ColonyScene();
    const game = new Phaser.Game({
      type: Phaser.AUTO,
      parent: host.current!,
      backgroundColor: "#16261b",
      scale: { mode: Phaser.Scale.RESIZE, width: "100%", height: "100%" },
      scene: s,
      antialias: true,
      banner: false,
    });
    game.events.on("select", (b: Building | null) => onSelectRef.current(b));
    // The scene's own event emitter only exists once Phaser has booted it (asynchronously), so don't wait on it: the
    // scene keeps whatever it is given and draws it in create(). (Subscribing to s.events here threw and blanked the page.)
    scene.current = s;
    s.setLook(lookRef.current);
    s.setLive(liveRef.current);
    return () => {
      scene.current = null;
      // Phaser destroys the game on its next step. Until then its scale manager would see the removed (0x0) host and
      // resize the renderer to nothing, which throws "Framebuffer status: Incomplete Attachment": detach it first.
      // If it hasn't booted yet (the view was switched away at once), finish that first, then destroy.
      const destroy = () => {
        game.scale.stopListeners();
        game.scale.removeAllListeners();
        game.destroy(true);
      };
      if (game.isBooted) destroy();
      else game.events.once(Phaser.Core.Events.READY, destroy);
    };
  }, []);

  useEffect(() => {
    scene.current?.setLive(live);
  }, [live]);

  useEffect(() => {
    scene.current?.setLook(look);
  }, [look]);

  useEffect(() => {
    scene.current?.setSelected(selected);
  }, [selected]);

  return <div ref={host} className="phaser-host" />;
}
