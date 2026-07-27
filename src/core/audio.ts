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
    await this.playTone(volume, [523.25, 659.25], 0.78, 0.16);
  }

  async playPhase(volume: number): Promise<void> {
    await this.playTone(volume * 0.72, [392, 523.25], 0.42, 0.1);
  }

  private async playTone(
    volume: number,
    frequencies: readonly number[],
    duration: number,
    spacing: number,
  ): Promise<void> {
    try {
      if (!(await this.unlock()) || !this.context) return;

      const now = this.context.currentTime;
      const gain = this.context.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, volume * 0.22), now + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      gain.connect(this.context.destination);

      frequencies.forEach((frequency, index) => {
        const oscillator = this.context!.createOscillator();
        oscillator.type = 'sine';
        oscillator.frequency.value = frequency;
        oscillator.connect(gain);
        oscillator.start(now + index * spacing);
        oscillator.stop(now + duration + 0.04);
      });
    } catch {
      // 音が利用できなくても終了処理は続ける。
    }
  }
}
