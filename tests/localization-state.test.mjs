import test from 'node:test';
import assert from 'node:assert/strict';
import { CAMPAIGN_LEVELS } from '../src/config/levels.js';
import {
  DICTIONARIES,
  interpolate,
  Localization,
} from '../src/localization/index.js';
import { GameState, GamePhase } from '../src/core/GameState.js';
import { GAME_CONFIG } from '../src/config/gameConfig.js';

class MemoryStorage {
  constructor(initial = {}) {
    this.data = new Map(Object.entries(initial));
  }
  getItem(key) {
    return this.data.has(key) ? this.data.get(key) : null;
  }
  setItem(key, value) {
    this.data.set(key, String(value));
  }
}

function flattenKeys(value, prefix = '', result = new Map()) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) {
      const next = prefix ? `${prefix}.${key}` : key;
      if (child && typeof child === 'object') flattenKeys(child, next, result);
      else result.set(next, child);
    }
  } else if (prefix) {
    result.set(prefix, value);
  }
  return result;
}

function placeholders(text) {
  return [...String(text).matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
}

test('English and Russian dictionaries contain the same complete key set', () => {
  const english = flattenKeys(DICTIONARIES.en);
  const russian = flattenKeys(DICTIONARIES.ru);
  assert.deepEqual([...english.keys()].sort(), [...russian.keys()].sort());

  for (const [key, value] of english) {
    assert.equal(typeof value, 'string', `${key} must be a string`);
    assert.ok(value.length > 0, `${key} must not be empty`);
    assert.equal(typeof russian.get(key), 'string');
    assert.ok(russian.get(key).length > 0);
    assert.deepEqual(placeholders(value), placeholders(russian.get(key)), `placeholders for ${key}`);
  }
});

test('every authored level text is present in both languages', () => {
  for (const dictionary of Object.values(DICTIONARIES)) {
    const flat = flattenKeys(dictionary);
    for (const level of CAMPAIGN_LEVELS) {
      for (const key of [level.nameKey, level.descriptionKey, level.objectiveKey, level.tutorialKey]) {
        assert.equal(typeof flat.get(key), 'string', `missing ${key}`);
        assert.ok(flat.get(key).length > 2, `${key} is real copy, not a placeholder`);
        assert.notEqual(flat.get(key), key, `${key} must not fall back to its key`);
      }
    }
  }
});

test('localization defaults to English and interpolation is explicit', () => {
  const localization = new Localization();
  assert.equal(localization.language, 'en');
  assert.equal(localization.t('menu.campaign'), 'Campaign');
  assert.equal(localization.t('does.not.exist'), 'does.not.exist');
  assert.equal(interpolate('Mass {current} / {target}', { current: 12, target: 34 }), 'Mass 12 / 34');
  assert.equal(interpolate('Hello {missing}', {}), 'Hello {missing}');

  assert.equal(localization.setLanguage('ru'), true);
  assert.equal(localization.language, 'ru');
  assert.equal(localization.t('menu.campaign'), 'Кампания');
  assert.equal(localization.t('level.2.name'), 'Инерция');
  assert.equal(localization.t('level.2.objective', { target: 40 }), 'Вырастите до массы 40.');
  assert.equal(localization.setLanguage('de'), false);
  assert.equal(localization.language, 'ru', 'unsupported locale leaves the selection untouched');
  assert.match(localization.formatNumber(1234.5, 1), /1\D234\D5/);
  assert.equal(localization.formatTime(125.9), '02:05');
});

test('fresh installation is English even when storage is empty or corrupt', () => {
  const storage = new MemoryStorage();
  const state = new GameState({ storage });
  assert.equal(state.settings.language, 'en');
  assert.equal(state.phase, GamePhase.BOOT);
  assert.equal(state.progress.unlocked, 1);
  assert.deepEqual(state.progress.completed, []);

  const corrupt = new MemoryStorage({
    [GAME_CONFIG.storage.settingsKey]: 'not json',
    [GAME_CONFIG.storage.progressKey]: JSON.stringify({ unlocked: 999, completed: [5, 'x', 0], best: { 0: { mass: 'bad' } } }),
  });
  const recovered = new GameState({ storage: corrupt });
  assert.equal(recovered.settings.language, 'en');
  assert.equal(recovered.progress.unlocked, 3);
  assert.deepEqual(recovered.progress.completed, [0]);
  assert.deepEqual(recovered.progress.best, {});
});

test('preferences are validated, saved and restored', () => {
  const storage = new MemoryStorage();
  const first = new GameState({ storage });
  assert.equal(first.setSetting('language', 'ru'), true);
  assert.equal(first.setSetting('language', 'ru'), false, 'no redundant write');
  assert.equal(first.setSetting('language', 'fr'), false);
  assert.equal(first.setSetting('masterVolume', 2), true);
  assert.equal(first.settings.masterVolume, 1);
  assert.equal(first.setSetting('musicVolume', -1), true);
  assert.equal(first.settings.musicVolume, 0);
  assert.equal(first.setSetting('muted', true), true);
  assert.equal(first.setSetting('muted', 'yes'), false);
  assert.equal(first.setSetting('invertAim', true), true);
  assert.equal(first.setSetting('unknown', 1), false);

  const restored = new GameState({ storage });
  assert.equal(restored.settings.language, 'ru');
  assert.equal(restored.settings.masterVolume, 1);
  assert.equal(restored.settings.musicVolume, 0);
  assert.equal(restored.settings.muted, true);
  assert.equal(restored.settings.invertAim, true);

  restored.setSetting('language', 'en');
  const englishAgain = new GameState({ storage });
  assert.equal(englishAgain.settings.language, 'en');
});

test('campaign progress unlocks chapters and remembers the best run', () => {
  const storage = new MemoryStorage();
  const state = new GameState({ storage });
  assert.equal(state.isUnlocked(0), true);
  assert.equal(state.isUnlocked(1), false);
  assert.equal(state.isUnlocked(2), false);

  state.completeLevel(0, { mass: 34.2, time: 120 });
  assert.equal(state.isCompleted(0), true);
  assert.equal(state.isUnlocked(1), true);
  assert.equal(state.isUnlocked(2), false);
  assert.deepEqual(state.getBest(0), { mass: 34.2, time: 120 });

  state.completeLevel(0, { mass: 33.9, time: 80 });
  assert.deepEqual(state.getBest(0), { mass: 34.2, time: 120 }, 'worse mass does not replace best');
  state.completeLevel(0, { mass: 35, time: 140 });
  assert.deepEqual(state.getBest(0), { mass: 35, time: 140 });
  state.completeLevel(0, { mass: 35, time: 130 });
  assert.deepEqual(state.getBest(0), { mass: 35, time: 130 }, 'equal mass with faster time wins');

  state.completeLevel(1, { mass: 40, time: 90 });
  assert.equal(state.isUnlocked(2), true);
  state.completeLevel(2, { mass: 68.1, time: 180 });
  assert.deepEqual(state.progress.completed, [0, 1, 2]);
  assert.equal(state.progress.unlocked, 3);

  const restored = new GameState({ storage });
  assert.deepEqual(restored.progress, state.progress);
});
