export class ShooterAudio {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  muted = false;

  unlock() {
    if (this.context) {
      void this.context.resume();
      return;
    }
    if (!window.AudioContext) return;
    this.context = new AudioContext();
    this.master = this.context.createGain();
    this.master.gain.value = this.muted ? 0 : 0.7;
    this.master.connect(this.context.destination);
    this.noise = this.context.createBuffer(1, this.context.sampleRate, this.context.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.context && this.master) this.master.gain.setTargetAtTime(muted ? 0 : 0.7, this.context.currentTime, 0.04);
  }

  shot(weapon: 0 | 1) {
    if (!this.context || this.muted || !this.noise) return;
    const t = this.context.currentTime + 0.005;
    const source = this.context.createBufferSource();
    source.buffer = this.noise;
    const filter = this.context.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(weapon === 1 ? 1250 : 2100, t);
    filter.frequency.exponentialRampToValueAtTime(weapon === 1 ? 240 : 380, t + (weapon === 1 ? 0.18 : 0.11));
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(weapon === 1 ? 0.42 : 0.3, t + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + (weapon === 1 ? 0.22 : 0.14));
    source.connect(filter).connect(gain).connect(this.master!);
    source.start(t, Math.random() * 0.7, weapon === 1 ? 0.23 : 0.15);
  }

  hit() {
    if (!this.context || this.muted || !this.master) return;
    const t = this.context.currentTime + 0.005;
    const osc = this.context.createOscillator();
    const gain = this.context.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(960, t);
    osc.frequency.exponentialRampToValueAtTime(620, t + 0.08);
    gain.gain.setValueAtTime(0.16, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
    osc.connect(gain).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.11);
  }

  reload(weapon: 0 | 1) {
    if (!this.context || this.muted || !this.master) return;
    const t = this.context.currentTime + 0.005;
    const sounds = weapon === 1 ? [[0, 940], [0.2, 570], [0.37, 820]] as const : [[0, 1300], [0.18, 780]] as const;
    for (const [delay, freq] of sounds) {
      const osc = this.context.createOscillator();
      const gain = this.context.createGain();
      osc.type = "square";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t + delay);
      gain.gain.exponentialRampToValueAtTime(0.07, t + delay + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + delay + 0.035);
      osc.connect(gain).connect(this.master);
      osc.start(t + delay);
      osc.stop(t + delay + 0.04);
    }
  }

  dispose() {
    void this.context?.close();
    this.context = null;
    this.master = null;
    this.noise = null;
  }
}
