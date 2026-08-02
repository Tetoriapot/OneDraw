import { describe, expect, it } from 'vitest';
import {
  AMBIENT_PROFILES,
  CompletionAudio,
  SOUND_PATTERNS,
} from './audio';

describe('効果音プリセット', () => {
  it('完了音と工程音に3種類ずつ異なるパターンを持つ', () => {
    expect(Object.keys(SOUND_PATTERNS)).toEqual([
      'soft',
      'clear',
      'sparkle',
    ]);
    const completionPatterns = Object.values(SOUND_PATTERNS).map((preset) =>
      JSON.stringify(preset.completion),
    );
    const phasePatterns = Object.values(SOUND_PATTERNS).map((preset) =>
      JSON.stringify(preset.phase),
    );
    expect(new Set(completionPatterns).size).toBe(3);
    expect(new Set(phasePatterns).size).toBe(3);
  });
});

describe('環境音プロファイル', () => {
  it('雨音・波音・せせらぎに異なる生成設定を持つ', () => {
    expect(Object.keys(AMBIENT_PROFILES)).toEqual([
      'rain',
      'waves',
      'stream',
    ]);
    expect(
      new Set(
        Object.values(AMBIENT_PROFILES).map((profile) =>
          JSON.stringify(profile),
        ),
      ).size,
    ).toBe(3);
  });

  it('Web Audioがない環境でも例外を外へ漏らさない', async () => {
    const audio = new CompletionAudio();
    await expect(audio.unlock()).resolves.toBe(false);
    await expect(audio.play(0.5, 'soft')).resolves.toBeUndefined();
    await expect(audio.playPhase(0.5, 'clear')).resolves.toBeUndefined();
    await expect(audio.startAmbient('rain', 0.3)).resolves.toBe(false);
    expect(() => audio.stopAmbient()).not.toThrow();
  });

  it('同じ環境音を二重起動せず、種類変更と停止で以前の音を止める', async () => {
    class FakeAudioParam {
      value = 0;
      setValueAtTime(value: number): void {
        this.value = value;
      }
      exponentialRampToValueAtTime(value: number): void {
        this.value = value;
      }
      setTargetAtTime(value: number): void {
        this.value = value;
      }
      cancelScheduledValues(): void {}
    }

    class FakeNode {
      connect(): void {}
      disconnect(): void {}
    }

    class FakeSource extends FakeNode {
      buffer: AudioBuffer | null = null;
      loop = false;
      startCount = 0;
      stopCount = 0;
      start(): void {
        this.startCount += 1;
      }
      stop(): void {
        this.stopCount += 1;
      }
      addEventListener(): void {}
    }

    class FakeFilter extends FakeNode {
      type: BiquadFilterType = 'lowpass';
      readonly frequency = new FakeAudioParam();
      readonly Q = new FakeAudioParam();
    }

    class FakeGain extends FakeNode {
      readonly gain = new FakeAudioParam();
    }

    const sources: FakeSource[] = [];
    const context = {
      state: 'running',
      currentTime: 0,
      sampleRate: 40,
      destination: new FakeNode(),
      resume: async () => undefined,
      createBufferSource: () => {
        const source = new FakeSource();
        sources.push(source);
        return source;
      },
      createBiquadFilter: () => new FakeFilter(),
      createGain: () => new FakeGain(),
      createBuffer: (_channels: number, length: number) => ({
        getChannelData: () => new Float32Array(length),
      }),
    } as unknown as AudioContext;
    const AudioContextConstructor = function AudioContextConstructor() {
      return context;
    } as unknown as typeof AudioContext;
    const originalWindow = Object.getOwnPropertyDescriptor(
      globalThis,
      'window',
    );
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { AudioContext: AudioContextConstructor },
    });

    try {
      const audio = new CompletionAudio();
      await expect(audio.startAmbient('rain', 0.3)).resolves.toBe(true);
      await expect(audio.startAmbient('rain', 0.5)).resolves.toBe(true);
      expect(sources).toHaveLength(1);

      await expect(audio.startAmbient('waves', 0.3)).resolves.toBe(true);
      expect(sources).toHaveLength(2);
      expect(sources[0]?.stopCount).toBe(1);

      audio.stopAmbient();
      expect(sources[1]?.stopCount).toBe(1);
    } finally {
      if (originalWindow) {
        Object.defineProperty(globalThis, 'window', originalWindow);
      } else {
        Reflect.deleteProperty(globalThis, 'window');
      }
    }
  });
});
