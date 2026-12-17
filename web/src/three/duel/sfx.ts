// Combat sounds, synthesised with Web Audio (no audio files): weapon whooshes, blows on the shield and on armour,
// a parry ring, steel drawn from the scabbard, a heavy blow gathering, footfalls on stone, armour clanking, the
// crowd, and a fanfare or a dirge at the end. Muted with the sound toggle.

export type SfxKind =
  | "swing" | "heavySwing" | "hit" | "heavyHit" | "block" | "parry" | "guardbreak" | "dodge" | "land" | "ko" | "fight" | "switch"
  | "draw" | "charge" | "step" | "armor" | "victory" | "defeat" | "fall" | "drop" | "pickup";
type Kind = SfxKind;

export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private crowd: AudioBufferSourceNode | null = null;
  private crowdGain: GainNode | null = null;
  muted = false;

  /** Audio can only start after a user gesture; call from one. */
  unlock() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.55;
    this.master.connect(this.ctx.destination);
    const len = this.ctx.sampleRate * 2;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.startCrowd();
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.55, this.ctx.currentTime, 0.05);
  }

  private startCrowd() {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = 520;
    f.Q.value = 0.6;
    const g = ctx.createGain();
    g.gain.value = 0.035;
    src.connect(f).connect(g).connect(this.master!);
    src.start();
    this.crowd = src;
    this.crowdGain = g;
  }

  /** the crowd roars for a moment */
  cheer(amount = 1) {
    if (!this.ctx || !this.crowdGain) return;
    const t = this.ctx.currentTime;
    this.crowdGain.gain.cancelScheduledValues(t);
    this.crowdGain.gain.setTargetAtTime(0.035 + 0.12 * amount, t, 0.08);
    this.crowdGain.gain.setTargetAtTime(0.035, t + 0.6 + amount * 0.6, 0.6);
  }

  private burst(t: number, dur: number, freq: number, q: number, gain: number, type: BiquadFilterType = "bandpass", sweepTo?: number) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.02, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master!);
    src.start(t, Math.random() * 1.5, dur + 0.05);
  }

  private ring(t: number, freqs: number[], dur: number, gain: number) {
    const ctx = this.ctx!;
    for (const [i, fr] of freqs.entries()) {
      const o = ctx.createOscillator();
      o.type = "sine";
      o.frequency.value = fr * (1 + (Math.random() - 0.5) * 0.01);
      const g = ctx.createGain();
      g.gain.setValueAtTime(gain / (i + 1), t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur / (1 + i * 0.3));
      o.connect(g).connect(this.master!);
      o.start(t);
      o.stop(t + dur + 0.05);
    }
  }

  private thud(t: number, freq: number, dur: number, gain: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * 0.45, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  /** a soft brass note */
  private horn(t: number, freq: number, dur: number, gain: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = "sawtooth";
    o.frequency.value = freq;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.setValueAtTime(freq * 2, t);
    f.frequency.linearRampToValueAtTime(freq * 5, t + 0.08);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.04);
    g.gain.setValueAtTime(gain, t + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f).connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  play(kind: Kind, near = 1) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime + 0.005;
    const v = Math.max(0.25, Math.min(1, near));
    switch (kind) {
      case "swing":
        this.burst(t, 0.22, 900, 1.2, 0.25 * v, "bandpass", 2600);
        break;
      case "heavySwing":
        this.burst(t, 0.42, 400, 1, 0.35 * v, "bandpass", 1600);
        break;
      case "hit":
        this.thud(t, 140, 0.18, 0.55 * v);
        this.burst(t, 0.12, 2200, 2, 0.25 * v);
        this.ring(t, [1180, 2630, 3900], 0.25, 0.05 * v);
        break;
      case "heavyHit":
        this.thud(t, 95, 0.32, 0.8 * v);
        this.burst(t, 0.2, 1400, 1.4, 0.35 * v);
        this.ring(t, [830, 1920, 3310], 0.4, 0.07 * v);
        this.cheer(0.6);
        break;
      case "block":
        // a blow on the shield: the wooden boards boom, the steel rim rings
        this.thud(t, 180, 0.2, 0.55 * v);
        this.burst(t, 0.1, 700, 1.2, 0.35 * v, "lowpass", 300);
        this.ring(t, [1560, 2890, 4410], 0.35, 0.07 * v);
        break;
      case "parry":
        this.ring(t, [1980, 3960, 5210], 0.9, 0.16 * v);
        this.burst(t, 0.1, 5200, 4, 0.3 * v);
        this.cheer(0.5);
        break;
      case "guardbreak":
        this.thud(t, 110, 0.3, 0.7 * v);
        this.ring(t, [620, 1490], 0.5, 0.1 * v);
        this.cheer(0.7);
        break;
      case "dodge":
        this.burst(t, 0.35, 600, 0.8, 0.22 * v, "lowpass", 200);
        break;
      case "land":
        this.thud(t, 80, 0.12, 0.3 * v);
        break;
      case "switch":
        this.ring(t, [2400, 3600], 0.25, 0.05 * v);
        break;
      case "draw":
        // steel sliding out of the scabbard
        this.burst(t, 0.38, 2600, 6, 0.12 * v, "bandpass", 5200);
        this.ring(t + 0.34, [3100, 4700], 0.3, 0.03 * v);
        break;
      case "charge": {
        // a rising strain as a heavy blow gathers
        const ctx = this.ctx;
        const o = ctx.createOscillator();
        o.type = "sawtooth";
        o.frequency.setValueAtTime(70, t);
        o.frequency.exponentialRampToValueAtTime(150, t + 1.2);
        const f = ctx.createBiquadFilter();
        f.type = "lowpass";
        f.frequency.value = 420;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.09 * v, t + 0.3);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
        o.connect(f).connect(g).connect(this.master!);
        o.start(t);
        o.stop(t + 1.5);
        break;
      }
      case "step":
        // an armoured foot on flagstones, with a little rattle of plate
        this.thud(t, 70 + Math.random() * 20, 0.07, 0.18 * v);
        this.burst(t, 0.05, 900 + Math.random() * 300, 1.5, 0.06 * v, "lowpass");
        if (Math.random() < 0.5) this.ring(t + 0.01, [2900 + Math.random() * 600, 4300], 0.08, 0.012 * v);
        break;
      case "armor":
        this.ring(t, [1900 + Math.random() * 400, 3100, 4700], 0.16, 0.035 * v);
        this.burst(t, 0.06, 3500, 2, 0.05 * v);
        break;
      case "victory":
        // a short brass fanfare: a rising major arpeggio
        [261.6, 329.6, 392, 523.3].forEach((fr, i) => this.horn(t + i * 0.16, fr, i === 3 ? 0.9 : 0.22, 0.09));
        this.cheer(1.8);
        break;
      case "defeat":
        [196, 185, 146.8].forEach((fr, i) => this.horn(t + i * 0.32, fr, 0.6, 0.07));
        break;
      case "fall":
        // a body in armour hitting the flagstones
        this.thud(t, 62, 0.4, 0.8 * v);
        this.burst(t, 0.25, 500, 0.8, 0.3 * v, "lowpass", 150);
        this.ring(t + 0.02, [1700, 2900, 4100], 0.25, 0.04 * v);
        this.ring(t + 0.12, [2100, 3500], 0.18, 0.025 * v);
        break;
      case "drop":
        // steel clattering onto stone, bouncing twice
        [0, 0.16, 0.27].forEach((d, i) => this.ring(t + d, [2600 + Math.random() * 500, 4100, 5900], 0.3 / (i + 1), (0.09 / (i + 1)) * v));
        this.burst(t, 0.08, 3000, 2, 0.15 * v);
        break;
      case "pickup":
        this.burst(t, 0.22, 2400, 3, 0.08 * v, "bandpass", 4200);
        this.ring(t + 0.18, [3000, 4400], 0.2, 0.03 * v);
        break;
      case "ko":
        this.thud(t, 70, 0.6, 0.9);
        this.cheer(1.6);
        break;
      case "fight":
        this.ring(t, [220, 330, 440], 1.4, 0.18);
        this.cheer(1);
        break;
    }
  }

  /**
   * A voice: a pain grunt (short), or a groan while getting up (long). Synthesised: a buzzing glottal tone
   * through two vowel formants, with breath noise; a woman's voice is pitched higher.
   */
  voice(kind: "grunt" | "groan" | "gasp", female: boolean, near = 1) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.01;
    const v = Math.max(0.25, Math.min(1, near));
    const dur = kind === "groan" ? 0.75 : kind === "gasp" ? 0.22 : 0.26 + Math.random() * 0.08;
    const f0 = (female ? 215 : 118) * (0.92 + Math.random() * 0.16);
    const o = ctx.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(f0 * (kind === "groan" ? 0.95 : 1.18), t);
    if (kind === "groan") {
      o.frequency.linearRampToValueAtTime(f0 * 1.08, t + dur * 0.45);
      o.frequency.linearRampToValueAtTime(f0 * 0.85, t + dur);
    } else o.frequency.exponentialRampToValueAtTime(f0 * 0.78, t + dur);
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, t);
    out.gain.exponentialRampToValueAtTime((kind === "gasp" ? 0.05 : 0.11) * v, t + 0.03);
    out.gain.setValueAtTime((kind === "gasp" ? 0.05 : 0.11) * v, t + dur * 0.55);
    out.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const vowel = kind === "groan" ? [520, 900] : [650, 1150];
    for (const [i, fr] of vowel.entries()) {
      const bp = ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = fr * (female ? 1.15 : 1);
      bp.Q.value = 6;
      const g = ctx.createGain();
      g.gain.value = i ? 0.5 : 1;
      if (kind !== "gasp") o.connect(bp).connect(g).connect(out);
    }
    out.connect(this.master!);
    o.start(t);
    o.stop(t + dur + 0.05);
    this.burst(t, dur * 0.9, female ? 1800 : 1300, 1.2, (kind === "gasp" ? 0.08 : 0.04) * v);
  }

  private bodyGain = 0.8;
  /** volume of breathing and the heartbeat (a comfort setting) */
  setBodyVolume(v: number) {
    this.bodyGain = Math.max(0, Math.min(1, v));
  }
  /** one heartbeat ("lub-dub"), `amount` 0..1 */
  heartbeat(amount: number) {
    if (!this.ctx || this.muted || this.bodyGain <= 0) return;
    const t = this.ctx.currentTime + 0.01;
    const g = 0.5 * amount * this.bodyGain;
    this.thud(t, 58, 0.14, g);
    this.thud(t + 0.17, 52, 0.12, g * 0.65);
  }
  /** one heavy breath (in and out), `amount` 0..1 */
  breath(amount: number, female: boolean) {
    if (!this.ctx || this.muted || this.bodyGain <= 0) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.01;
    const g = 0.09 * amount * this.bodyGain;
    for (const [at, dur, fr] of [
      [0, 0.42, female ? 1500 : 1100],
      [0.5, 0.55, female ? 1100 : 800],
    ] as const) {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      const f = ctx.createBiquadFilter();
      f.type = "bandpass";
      f.frequency.value = fr;
      f.Q.value = 0.9;
      const gn = ctx.createGain();
      gn.gain.setValueAtTime(0.0001, t + at);
      gn.gain.linearRampToValueAtTime(g, t + at + dur * 0.4);
      gn.gain.linearRampToValueAtTime(0.0001, t + at + dur);
      src.connect(f).connect(gn).connect(this.master!);
      src.start(t + at, Math.random(), dur + 0.05);
    }
  }

  dispose() {
    this.crowd?.stop();
    void this.ctx?.close();
    this.ctx = null;
  }
}
