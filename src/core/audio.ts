export class CompletionAudio {
  private context: AudioContext | null = null;

  async unlock(): Promise<boolean> {
    try {
      const AudioContextConstructor =
        window.AudioContext ??
        (
          window as typeof window & {
            webkitAudioContext?: typeof AudioContext;
          }
        ).webkitAudioContext;
      if (!AudioContextConstructor) return false;
      this.context ??= new AudioContextConstructor();
      if (this.context.state === 'suspended') {
        await this.context.resume();
      }
      return this.context.state === 'running';
    } catch {
      return false;
    }
  }

  async play(volume: number): Promise<void> {
    try {
      if (!(await this.unlock()) || !this.context) return;

      const now = this.context.currentTime;
      const gain = this.context.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, volume * 0.22), now + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.78);
      gain.connect(this.context.destination);

      [523.25, 659.25].forEach((frequency, index) => {
        const oscillator = this.context!.createOscillator();
        oscillator.type = 'sine';
        oscillator.frequency.value = frequency;
        oscillator.connect(gain);
        oscillator.start(now + index * 0.16);
        oscillator.stop(now + 0.82);
      });
    } catch {
      // 音が利用できなくても終了処理は続ける。
    }
  }
}
