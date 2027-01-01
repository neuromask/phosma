import {
  DEFAULT_PROGRESS,
  DEFAULT_SETTINGS,
  GAME_CONFIG,
} from '../config/gameConfig.js';
import { SUPPORTED_LANGUAGES } from '../localization/index.js';

export const GamePhase = Object.freeze({
  BOOT: 'boot',
  MENU: 'menu',
  LEVEL_SELECT: 'levelSelect',
  PLAYING: 'playing',
  PAUSED: 'paused',
  VICTORY: 'victory',
  DEFEAT: 'defeat',
});

const CAMPAIGN_LEVEL_COUNT = 3;

const clamp01 = (value) => Math.min(1, Math.max(0, value));

/**
 * Persistent preferences and campaign progress. A fresh installation always
 * starts in English; the browser locale is intentionally not inspected.
 */
export class GameState {
  constructor({ storage = null, config = GAME_CONFIG } = {}) {
    this.config = config;
    this.storage = storage ?? this._defaultStorage();
    this.phase = GamePhase.BOOT;
    this.settings = { ...DEFAULT_SETTINGS };
    this.progress = {
      unlocked: DEFAULT_PROGRESS.unlocked,
      completed: [],
      best: {},
    };
    this._load();
  }

  _defaultStorage() {
    try {
      return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
    } catch {
      return null;
    }
  }

  _read(key) {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  _write(key, value) {
    if (!this.storage) return;
    try {
      this.storage.setItem(key, JSON.stringify(value));
    } catch {
      // Private browsing or a full quota must not break the game.
    }
  }

  _load() {
    const storedSettings = this._read(this.config.storage.settingsKey);
    if (storedSettings && typeof storedSettings === 'object') {
      this.settings = this._sanitizeSettings(storedSettings);
    }

    const storedProgress = this._read(this.config.storage.progressKey);
    if (storedProgress && typeof storedProgress === 'object') {
      const unlocked = Number.isInteger(storedProgress.unlocked)
        ? Math.min(CAMPAIGN_LEVEL_COUNT, Math.max(1, storedProgress.unlocked))
        : 1;
      const completed = Array.isArray(storedProgress.completed)
        ? [...new Set(storedProgress.completed)]
            .filter(
              (index) =>
                Number.isInteger(index) && index >= 0 && index < CAMPAIGN_LEVEL_COUNT,
            )
            .sort((a, b) => a - b)
        : [];
      const best = {};
      if (storedProgress.best && typeof storedProgress.best === 'object') {
        for (let i = 0; i < CAMPAIGN_LEVEL_COUNT; i += 1) {
          const entry = storedProgress.best[String(i)];
          if (
            entry &&
            Number.isFinite(entry.mass) &&
            Number.isFinite(entry.time)
          ) {
            best[String(i)] = {
              mass: Math.max(0, entry.mass),
              time: Math.max(0, entry.time),
            };
          }
        }
      }
      this.progress = { unlocked, completed, best };
    }
  }

  _sanitizeSettings(raw) {
    const settings = { ...DEFAULT_SETTINGS };
    if (SUPPORTED_LANGUAGES.includes(raw.language)) settings.language = raw.language;
    for (const key of ['masterVolume', 'musicVolume', 'sfxVolume']) {
      if (Number.isFinite(raw[key])) settings[key] = clamp01(raw[key]);
    }
    for (const key of ['muted', 'invertAim']) {
      if (typeof raw[key] === 'boolean') settings[key] = raw[key];
    }
    return settings;
  }

  saveSettings() {
    this._write(this.config.storage.settingsKey, this.settings);
  }

  saveProgress() {
    this._write(this.config.storage.progressKey, this.progress);
  }

  /**
   * Apply one validated preference. Returns true when the value changed.
   */
  setSetting(key, value) {
    if (!Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, key)) return false;

    let next = value;
    if (key === 'language') {
      if (!SUPPORTED_LANGUAGES.includes(value)) return false;
    } else if (key.endsWith('Volume')) {
      if (!Number.isFinite(value)) return false;
      next = clamp01(value);
    } else if (typeof DEFAULT_SETTINGS[key] === 'boolean') {
      if (typeof value !== 'boolean') return false;
    }

    if (this.settings[key] === next) return false;
    this.settings[key] = next;
    this.saveSettings();
    return true;
  }

  isUnlocked(levelIndex) {
    return levelIndex < this.progress.unlocked;
  }

  isCompleted(levelIndex) {
    return this.progress.completed.includes(levelIndex);
  }

  getBest(levelIndex) {
    return this.progress.best[String(levelIndex)] ?? null;
  }

  completeLevel(levelIndex, { mass, time } = {}) {
    if (levelIndex < 0 || levelIndex >= CAMPAIGN_LEVEL_COUNT) return;

    if (!this.progress.completed.includes(levelIndex)) {
      this.progress.completed.push(levelIndex);
      this.progress.completed.sort((a, b) => a - b);
    }

    const newlyUnlocked = Math.min(CAMPAIGN_LEVEL_COUNT, levelIndex + 2);
    this.progress.unlocked = Math.max(this.progress.unlocked, newlyUnlocked);

    const key = String(levelIndex);
    const previous = this.progress.best[key];
    const safeMass = Number.isFinite(mass) ? mass : 0;
    const safeTime = Number.isFinite(time) ? time : 0;
    if (
      !previous ||
      safeMass > previous.mass ||
      (safeMass === previous.mass && safeTime < previous.time)
    ) {
      this.progress.best[key] = { mass: safeMass, time: safeTime };
    }
    this.saveProgress();
  }
}
