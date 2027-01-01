import en from './en.js';
import ru from './ru.js';

export const SUPPORTED_LANGUAGES = Object.freeze(['en', 'ru']);
export const DICTIONARIES = Object.freeze({ en, ru });

function readPath(source, key) {
  if (source === null || source === undefined) return undefined;
  // Dotted literal keys (for example the "level.1" group) take precedence
  // over walking the same characters as nested object segments.
  if (Object.prototype.hasOwnProperty.call(source, key)) return source[key];

  let separator = key.indexOf('.');
  while (separator !== -1) {
    const head = key.slice(0, separator);
    if (Object.prototype.hasOwnProperty.call(source, head)) {
      const found = readPath(source[head], key.slice(separator + 1));
      if (found !== undefined) return found;
    }
    separator = key.indexOf('.', separator + 1);
  }
  return undefined;
}

export function interpolate(template, variables = {}) {
  return template.replace(/\{(\w+)\}/g, (match, name) =>
    Object.prototype.hasOwnProperty.call(variables, name) ? String(variables[name]) : match,
  );
}

/**
 * Tiny central localization service. English is always the fallback and the
 * fresh-install default; browser locale is deliberately never consulted.
 */
export class Localization {
  constructor() {
    this.language = 'en';
    this.dictionary = en;
  }

  setLanguage(language) {
    if (!Object.prototype.hasOwnProperty.call(DICTIONARIES, language)) return false;
    this.language = language;
    this.dictionary = DICTIONARIES[language];
    if (typeof document !== 'undefined') {
      document.documentElement.lang = language;
    }
    return true;
  }

  has(key) {
    return readPath(this.dictionary, key) !== undefined || readPath(en, key) !== undefined;
  }

  t(key, variables = {}) {
    const value = readPath(this.dictionary, key) ?? readPath(en, key);
    if (typeof value !== 'string') return key;
    return interpolate(value, variables);
  }

  get locale() {
    return this.language === 'ru' ? 'ru-RU' : 'en-US';
  }

  formatNumber(value, digits = 1) {
    if (!Number.isFinite(value)) return '0';
    return new Intl.NumberFormat(this.locale, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(value);
  }

  formatTime(seconds) {
    const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
    const minutes = Math.floor(safe / 60);
    const remainder = safe % 60;
    return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
  }
}

export const i18n = new Localization();
export const t = (key, variables) => i18n.t(key, variables);
