import type { AmbientSound, SoundPreset } from '../types';

export interface TonePattern {
  frequencies: readonly number[];
  duration: number;
  spacing: number;
  waveform: OscillatorType;
  gainMultiplier: number;
}

export const SOUND_PATTERNS = {
  soft: {
    completion: {
      frequencies: [523.25, 659.25],
      duration: 0.78,
      spacing: 0.16,
      waveform: 'sine',
      gainMultiplier: 1,
    },
    phase: {
      frequencies: [392, 523.25],
      duration: 0.42,
      spacing: 0.1,
      waveform: 'sine',
      gainMultiplier: 0.72,
    },
  },
  clear: {
    completion: {
      frequencies: [659.25, 783.99, 1046.5],
      duration: 0.68,
      spacing: 0.11,
      waveform: 'triangle',
      gainMultiplier: 0.82,
    },
    phase: {
      frequencies: [523.25, 659.25],
      duration: 0.34,
      spacing: 0.075,
      waveform: 'triangle',
      gainMultiplier: 0.6,
    },
  },
  sparkle: {
    completion: {
      frequencies: [783.99, 987.77, 1318.51],
      duration: 0.82,
      spacing: 0.095,
      waveform: 'sine',
      gainMultiplier: 0.78,
    },
    phase: {
      frequencies: [659.25, 987.77],
      duration: 0.38,
      spacing: 0.07,
      waveform: 'sine',
      gainMultiplier: 0.58,
    },
  },
} as const satisfies Record<
  SoundPreset,
  { completion: TonePattern; phase: TonePattern }
>;

type NoiseColor =
  | 'white'
  | 'waves'
  | 'water'
  | 'wind'
  | 'pink'
  | 'brown';

export const AMBIENT_PROFILES = {
  rain: {
    noise: 'white',
    filterType: 'highpass',
    frequency: 650,
    q: 0.45,
    gainMultiplier: 0.12,
  },
  waves: {
    noise: 'waves',
    filterType: 'lowpass',
    frequency: 950,
    q: 0.6,
    gainMultiplier: 0.17,
  },
  stream: {
    noise: 'water',
    filterType: 'bandpass',
    frequency: 1750,
    q: 0.55,
    gainMultiplier: 0.15,
  },
  wind: {
    noise: 'wind',
    filterType: 'lowpass',
    frequency: 900,
    q: 0.35,
    gainMultiplier: 0.13,
  },
  'pink-noise': {
    noise: 'pink',
    filterType: 'lowpass',
    frequency: 6200,
    q: 0.25,
    gainMultiplier: 0.095,
  },
  'brown-noise': {
    noise: 'brown',
    filterType: 'lowpass',
    frequency: 520,
    q: 0.4,
    gainMultiplier: 0.15,
  },
} as const satisfies Record<
  AmbientSound,
  {
    noise: NoiseColor;
    filterType: BiquadFilterType;
    frequency: number;
    q: number;
    gainMultiplier: number;
  }
>;

interface AmbientPlayback {
  sound: AmbientSound;
  output: GainNode;
  source: AudioBufferSourceNode;
  filter: BiquadFilterNode;
}

export class CompletionAudio {
  private context: AudioContext | null = null;
  private ambientPlayback: AmbientPlayback | null = null;
  private readonly ambientBuffers = new Map<AmbientSound, AudioBuffer>();
  private ambientGeneration = 0;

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
      if (this.context?.state === 'closed') {
        this.stopAmbientNodes();
        this.context = null;
        this.ambientBuffers.clear();
      }
      this.context ??= new AudioContextConstructor();
      if (this.context.state !== 'running') {
        await this.context.resume();
      }
      return this.context.state === 'running';
    } catch {
      return false;
    }
  }

  async play(volume: number, preset: SoundPreset = 'soft'): Promise<void> {
    await this.playTone(volume, SOUND_PATTERNS[preset].completion);
  }

  async playPhase(
    volume: number,
    preset: SoundPreset = 'soft',
  ): Promise<void> {
    await this.playTone(volume, SOUND_PATTERNS[preset].phase);
  }

  async startAmbient(
    sound: AmbientSound,
    volume: number,
  ): Promise<boolean> {
    const generation = ++this.ambientGeneration;
    if (!(await this.unlock()) || !this.context) return false;
    if (generation !== this.ambientGeneration) return false;

    if (this.ambientPlayback?.sound === sound) {
      this.setAmbientVolume(volume);
      return true;
    }

    this.stopAmbientNodes();
    if (generation !== this.ambientGeneration) return false;

    try {
      const profile = AMBIENT_PROFILES[sound];
      const source = this.context.createBufferSource();
      source.buffer = this.getAmbientBuffer(sound);
      source.loop = true;

      const filter = this.context.createBiquadFilter();
      filter.type = profile.filterType;
      filter.frequency.value = profile.frequency;
      filter.Q.value = profile.q;

      const output = this.context.createGain();
      const now = this.context.currentTime;
      output.gain.setValueAtTime(0.0001, now);
      output.gain.exponentialRampToValueAtTime(
        this.getAmbientGain(sound, volume),
        now + 0.18,
      );

      source.connect(filter);
      filter.connect(output);
      output.connect(this.context.destination);
      source.start(now);
      this.ambientPlayback = { sound, output, source, filter };
      return true;
    } catch {
      this.stopAmbientNodes();
      return false;
    }
  }

  setAmbientVolume(volume: number): void {
    if (!this.context || !this.ambientPlayback) return;
    try {
      const now = this.context.currentTime;
      const gain = this.ambientPlayback.output.gain;
      gain.cancelScheduledValues(now);
      gain.setTargetAtTime(
        this.getAmbientGain(this.ambientPlayback.sound, volume),
        now,
        0.08,
      );
    } catch {
      // 音量変更に失敗してもタイマーは継続する。
    }
  }

  stopAmbient(): void {
    this.ambientGeneration += 1;
    this.stopAmbientNodes();
  }

  private async playTone(
    volume: number,
    pattern: TonePattern,
  ): Promise<void> {
    try {
      if (!(await this.unlock()) || !this.context) return;

      const now = this.context.currentTime;
      const gain = this.context.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(
        Math.max(0.0001, volume * 0.22 * pattern.gainMultiplier),
        now + 0.025,
      );
      gain.gain.exponentialRampToValueAtTime(
        0.0001,
        now + pattern.duration,
      );
      gain.connect(this.context.destination);

      pattern.frequencies.forEach((frequency, index) => {
        const oscillator = this.context!.createOscillator();
        oscillator.type = pattern.waveform;
        oscillator.frequency.value = frequency;
        oscillator.connect(gain);
        oscillator.addEventListener(
          'ended',
          () => {
            oscillator.disconnect();
            if (index === pattern.frequencies.length - 1) gain.disconnect();
          },
          { once: true },
        );
        oscillator.start(now + index * pattern.spacing);
        oscillator.stop(now + pattern.duration + 0.04);
      });
    } catch {
      // 音が利用できなくても終了処理は続ける。
    }
  }

  private createNoiseBuffer(noise: NoiseColor): AudioBuffer {
    if (!this.context) throw new Error('AudioContext is not available');
    const durationSeconds = 8;
    const length = Math.floor(this.context.sampleRate * durationSeconds);
    const buffer = this.context.createBuffer(
      1,
      length,
      this.context.sampleRate,
    );
    const data = buffer.getChannelData(0);
    let last = 0;
    let pink0 = 0;
    let pink1 = 0;
    let pink2 = 0;

    for (let index = 0; index < length; index += 1) {
      const white = Math.random() * 2 - 1;
      if (noise === 'waves') {
        last = (last + 0.025 * white) / 1.025;
        const swell =
          0.38 +
          0.62 *
            ((Math.sin((index / length) * Math.PI * 4 - Math.PI / 2) + 1) /
              2);
        data[index] = last * 3.4 * swell;
      } else if (noise === 'water') {
        last = last * 0.62 + white * 0.38;
        data[index] = white * 0.48 + last * 0.52;
      } else if (noise === 'wind') {
        last = last * 0.985 + white * 0.015;
        const time = index / this.context.sampleRate;
        const gust =
          0.34 +
          0.66 * ((Math.sin(time * Math.PI * 0.24 - Math.PI / 2) + 1) / 2);
        data[index] = last * 5.2 * gust;
      } else if (noise === 'pink') {
        pink0 = 0.99765 * pink0 + white * 0.099046;
        pink1 = 0.963 * pink1 + white * 0.2965164;
        pink2 = 0.57 * pink2 + white * 1.0526913;
        data[index] = (pink0 + pink1 + pink2 + white * 0.1848) * 0.18;
      } else if (noise === 'brown') {
        last = (last + 0.02 * white) / 1.02;
        data[index] = last * 3.5;
      } else {
        data[index] = white;
      }
    }

    const fadeLength = Math.min(
      Math.floor(this.context.sampleRate * 0.025),
      Math.floor(length / 2),
    );
    for (let index = 0; index < fadeLength; index += 1) {
      const scale = index / Math.max(1, fadeLength - 1);
      data[index] = (data[index] ?? 0) * scale;
      const endingIndex = length - index - 1;
      data[endingIndex] = (data[endingIndex] ?? 0) * scale;
    }
    return buffer;
  }

  private getAmbientBuffer(sound: AmbientSound): AudioBuffer {
    const cached = this.ambientBuffers.get(sound);
    if (cached) return cached;
    const buffer = this.createNoiseBuffer(AMBIENT_PROFILES[sound].noise);
    this.ambientBuffers.set(sound, buffer);
    return buffer;
  }

  private getAmbientGain(sound: AmbientSound, volume: number): number {
    const normalized = Number.isFinite(volume)
      ? Math.min(1, Math.max(0, volume))
      : 0;
    return Math.max(
      0.0001,
      normalized * AMBIENT_PROFILES[sound].gainMultiplier,
    );
  }

  private stopAmbientNodes(): void {
    const playback = this.ambientPlayback;
    this.ambientPlayback = null;
    if (!playback) return;

    try {
      const now = this.context?.currentTime ?? 0;
      playback.output.gain.cancelScheduledValues(now);
      playback.output.gain.setTargetAtTime(0.0001, now, 0.025);
      playback.source.stop(now + 0.1);
      playback.source.addEventListener(
        'ended',
        () => {
          playback.source.disconnect();
          playback.filter.disconnect();
          playback.output.disconnect();
        },
        { once: true },
      );
    } catch {
      try {
        playback.source.disconnect();
        playback.filter.disconnect();
        playback.output.disconnect();
      } catch {
        // 停止に失敗してもアプリ状態は変更しない。
      }
    }
  }
}
