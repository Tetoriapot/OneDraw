export class CompletionAudio {
  private context: AudioContext | null = null;

  unlock(): void {
    try {
      const AudioContextConstructor =
        window.AudioContext ??
        (
          window as typeof window & {
            webkitAudioContext?: typeof AudioContext;
          }
        ).webkitAudioContext;
      if (!AudioContextConstructor) return;
      this.context ??= new AudioContextConstructor();
      void this.context.resume().catch(() => undefined);
    } catch {
      this.context = null;
    }
  }

  play(volume: number): void {
    try {
      this.unlock();
      if (!this.context) return;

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
