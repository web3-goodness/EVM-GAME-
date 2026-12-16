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
    s.events.once(Phaser.Scenes.Events.CREATE, () => {
      scene.current = s;
      s.setLook(lookRef.current);
      s.setLive(liveRef.current);
    });
    return () => {
      scene.current = null;
      game.destroy(true);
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
