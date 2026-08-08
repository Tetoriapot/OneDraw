import { describe, expect, it } from 'vitest';
import { createSession } from '../core/session';
import { DEFAULT_SETTINGS } from '../core/storage';
import { focusView, settingsView } from './views';

describe('音声設定画面', () => {
  it('3種類の効果音と6種類の環境音を選べる', () => {
    const html = settingsView(DEFAULT_SETTINGS, {
      canInstall: false,
      updateAvailable: false,
    });

    expect(html).toContain('<legend>効果音</legend>');
    expect(html).toContain('<legend>環境音BGM</legend>');
    expect(html).toContain('value="soft"');
    expect(html).toContain('value="clear"');
    expect(html).toContain('value="sparkle"');
    expect(html).toContain('value="rain"');
    expect(html).toContain('value="waves"');
    expect(html).toContain('value="stream"');
    expect(html).toContain('value="wind"');
    expect(html).toContain('value="pink-noise"');
    expect(html).toContain('value="brown-noise"');
    expect(html).toContain('風音');
    expect(html).toContain('ピンクノイズ');
    expect(html).toContain('ブラウンノイズ');
    expect(html).toContain('id="preview-sound"');
    expect(html).toContain('id="preview-ambient"');
    expect(html).toContain('aria-label="効果音を試聴"');
    expect(html).toContain('aria-label="環境音を試聴"');
  });

  it('環境音がOFFなら種類・試聴・音量を無効にする', () => {
    const html = settingsView(DEFAULT_SETTINGS, {
      canInstall: false,
      updateAvailable: false,
    });

    expect(html).toMatch(/id="ambient-sound"[^>]*disabled/);
    expect(html).toMatch(/id="preview-ambient"[\s\S]*?disabled[\s\S]*?>試聴<\/button>/);
    expect(html).toMatch(/id="ambient-volume"[\s\S]*?disabled/);
  });
});

describe('集中画面の環境音操作', () => {
  it('環境音のON/OFFと現在音量を作業中に操作できる', () => {
    const session = createSession('クロッキー', 30, 1_000, 'focus-audio');
    const html = focusView(session, true, true, true, 0.4);
    expect(html).toContain('id="toggle-ambient"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('環境音 ON');
    expect(html).toContain('id="focus-ambient-volume"');
    expect(html).toContain('value="0.4"');
    expect(html).toContain('aria-valuetext="40%"');
    expect(html).toContain('>40%</output>');
    expect(html).not.toMatch(/id="focus-ambient-volume"[^>]*disabled/);
  });

  it('環境音OFF時は集中画面の音量操作を無効にする', () => {
    const session = createSession('クロッキー', 30, 1_000, 'focus-muted');
    const html = focusView(session, true, true, false, 0.3);
    expect(html).toMatch(/id="focus-ambient-volume"[\s\S]*?disabled/);
  });
});
