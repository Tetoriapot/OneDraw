import { describe, expect, it } from 'vitest';
import { createPhasedSession } from '../core/phase-engine';
import { createSession } from '../core/session';
import { DEFAULT_SETTINGS } from '../core/storage';
import {
  focusView,
  historyView,
  settingsView,
  startView,
} from './views';

describe('クイック開始', () => {
  it('5／10／15分と従来の30／60／90分を同時に表示する', () => {
    const html = startView(10, 0, 'simple');

    [5, 10, 15, 30, 60, 90].forEach((minutes) => {
      expect(html).toContain(`data-duration="${minutes}"`);
    });
    expect(html).toContain('id="restore-last-setup"');
    expect(html).toContain('短時間反復');
  });

  it('前回設定とお気に入りの有無を操作可否へ反映する', () => {
    const html = startView(60, 0, 'phased', {
      hasLastSetup: true,
      favoritePhaseCount: 2,
    });

    expect(html).not.toMatch(/id="restore-last-setup"[^>]*disabled/);
    expect(html).not.toMatch(/id="phase-favorite-select"[^>]*disabled/);
    expect(html).toContain('id="save-phase-favorite"');
  });
});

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

describe('通知と表示負荷の設定', () => {
  it('3種類の通知手段と独立した2種類の表示モードを選べる', () => {
    const html = settingsView(
      {
        ...DEFAULT_SETTINGS,
        vibrationEnabled: true,
        highVisibilityEnabled: true,
      },
      { canInstall: false, updateAvailable: false },
    );

    expect(html).toMatch(/id="vibration-enabled"[\s\S]*?checked/);
    expect(html).toContain('id="tab-timer-enabled"');
    expect(html).toContain('id="visual-notification-enabled"');
    expect(html).toMatch(/id="high-visibility-enabled"[\s\S]*?checked/);
    expect(html).toContain('id="low-pressure-enabled"');
    expect(html).toContain('点滅を使わず');
  });

  it('プレッシャー軽減時は秒・進捗・完成率を描画しない', () => {
    const session = createSession(
      '短時間練習',
      10,
      Date.now(),
      'calm-focus',
    );
    const focusHtml = focusView(session, true, true, false, 0.3, true);
    const historyHtml = historyView(0, 'history', true);
    const phasedHtml = focusView(
      createPhasedSession(
        '工程練習',
        [
          { id: 'phase-a', name: 'ラフ', durationMinutes: 5 },
          { id: 'phase-b', name: '線画', durationMinutes: 5 },
        ],
        Date.now(),
        'calm-phased-focus',
      ),
      true,
      true,
      false,
      0.3,
      true,
    );

    expect(focusHtml).toMatch(/id="timer-display"[^>]*>残り約10分<\/p>/);
    expect(focusHtml).not.toContain('id="timer-progress"');
    expect(phasedHtml).not.toContain('id="phase-progress"');
    expect(phasedHtml).not.toContain('id="phase-position"');
    expect(historyHtml).not.toContain('id="stats-rate"');
  });
});

describe('公開情報とデータ説明', () => {
  it('開始画面から公開情報と問い合わせへ移動できる', () => {
    const html = startView(60, 0, 'simple');

    expect(html).toContain('href="./about.html"');
    expect(html).toContain(
      'href="https://tetoriapot.sakura.ne.jp/index.html"',
    );
    expect(html).toContain('問い合わせ');
  });

  it('設定画面に平文バックアップ、削除範囲、公開情報を明記する', () => {
    const html = settingsView(DEFAULT_SETTINGS, {
      canInstall: false,
      updateAvailable: false,
    });

    expect(html).toContain('暗号化されないJSONファイル');
    expect(html).toContain('進行中セッションは含みません');
    expect(html).toContain('PWA本体のキャッシュ');
    expect(html).toContain('保存済みのバックアップファイル');
    expect(html).toContain('OneDrawのブラウザ保存データを削除');
    expect(html).toContain('href="./about.html#privacy"');
    expect(html).toContain('TeToriapotへ問い合わせ');
  });
});
