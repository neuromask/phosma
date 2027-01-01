import { CAMPAIGN_LEVELS } from '../config/levels.js';
import { GAME_CONFIG } from '../config/gameConfig.js';
import { GamePhase } from '../core/GameState.js';

const TOTAL_LEVELS = CAMPAIGN_LEVELS.length;
const TAU = Math.PI * 2;
const MAP_BODY_COLORS = ['#ffc76e', '#7aefbf', '#ff91b4', '#b7a0ff', '#74d4ff'];
const MAP_THREAT_COLOR = '#ff86a8';
const MAP_NEUTRAL_COLOR = '#9bbfd5';
const MAP_DROPLET_COLOR = '#d2f8ff';

const ICONS = {
  arrow:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13M13 7l5 5-5 5"/></svg>',
  lock:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="10" rx="3"/><path d="M8 10V8a4 4 0 0 1 8 0v2"/></svg>',
  check:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7"/></svg>',
  pause:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="5.5" width="3.4" height="13" rx="1.2"/><rect x="13.6" y="5.5" width="3.4" height="13" rx="1.2"/></svg>',
  sound:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.2h3.8L13 5.3v13.4l-5.2-3.9H4z"/><path d="M15.8 8.8a4.7 4.7 0 0 1 0 6.4M18.5 6.3a8.4 8.4 0 0 1 0 11.4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  mute:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.2h3.8L13 5.3v13.4l-5.2-3.9H4z"/><path d="M16 9.3l5 5.4M21 9.3l-5 5.4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  close:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  back:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H6M11 7l-5 5 5 5"/></svg>',
  chevron:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
};

const RANGE_META = {
  masterVolume: { aria: 'settings.masterAria' },
  musicVolume: { aria: 'settings.musicAria' },
  sfxVolume: { aria: 'settings.sfxAria' },
};

function clamp01(value) {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
}

export function renderBoot(root, localization) {
  root.innerHTML = [
    '<div class="boot">',
    '  <div class="boot__glow" aria-hidden="true"></div>',
    '  <div class="boot__word">PHOSMA</div>',
    '  <div class="boot__line" aria-hidden="true"></div>',
    `  <p class="boot__message">${localization.t('loading.message')}</p>`,
    '</div>',
  ].join('\n');
}

/**
 * Last-resort screen when WebGL cannot initialise or its context is lost.
 * The retry button is a real reload action wired in main.js.
 */
export function renderFatalError(root, localization, kind = 'webgl') {
  const title = localization.t(`error.${kind}.title`);
  const message = localization.t(`error.${kind}.message`);
  const retry = localization.t(`error.${kind}.retry`);
  root.innerHTML = [
    '<div class="fatal" role="alert">',
    '  <div class="fatal__glow" aria-hidden="true"></div>',
    '  <p class="eyebrow">PHOSMA</p>',
    `  <h1 class="fatal__title">${title}</h1>`,
    `  <p class="fatal__message">${message}</p>`,
    `  <button type="button" class="button button--primary" data-error-retry>${retry}</button>`,
    '</div>',
  ].join('\n');
}

/**
 * HTML/CSS interface above the PixiJS canvas. All visible strings are read
 * from the active localization dictionary on every render.
 */
export class UIController {
  constructor({ root, state, i18n, onAction }) {
    this.root = root;
    this.state = state;
    this.i18n = i18n;
    this.onAction = onAction;

    this.phase = GamePhase.BOOT;
    this.payload = {};
    this.phaseBeforeRefresh = GamePhase.BOOT;
    this.settingsOpen = false;
    this.settingsEnterTimer = null;
    this.tutorialVisible = false;
    this.tutorialSceneId = null;
    this.tutorialTimer = null;
    this.toastTimer = null;
    this.debugMode = false;
    this._debugDirty = false;
    this.telemetryCollapsed =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 760px)').matches;
    this.reticleCache = { visible: false, x: NaN, y: NaN, engaged: false, invertAim: false };

    this._buildRoot();
    this._bindEvents();
    this._applyDocumentLocale();
  }

  t(key, variables) {
    return this.i18n.t(key, variables);
  }

  fmt(value, digits = 1) {
    return this.i18n.formatNumber(value, digits);
  }

  _coordinate(value) {
    const safe = Number.isFinite(value) ? Math.round(value) : 0;
    const sign = safe < 0 ? '−' : '';
    return `${sign}${String(Math.abs(safe)).padStart(4, '0')}`;
  }

  _signed(value, digits = 1) {
    const safe = Number.isFinite(value) ? value : 0;
    const clean = Math.abs(safe) < 0.05 ? 0 : safe;
    const text = this.fmt(clean, digits);
    return clean >= 0 ? `+${text}` : text;
  }

  _debugNumber(value, digits = 3) {
    if (!Number.isFinite(value)) return '0';
    return String(Number(value.toFixed(digits)));
  }

  /**
   * Screen-space sector map drawn into a small HUD canvas. It is a schematic
   * of the 2D world: player marker with heading and pulsing ring, current
   * camera viewport, edible / neutral / dangerous / ejected bodies, world
   * bounds and a slow scanning wave. No gameplay state is modified here.
   */
  _drawTelemetryMap(model) {
    const canvas = this.hudLayer.querySelector('.telemetry__map-canvas');
    if (!canvas) return;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width < 8 || height < 8) return;

    const pixelRatio = Math.min(2, window.devicePixelRatio || 1);
    const pixelWidth = Math.round(width * pixelRatio);
    const pixelHeight = Math.round(height * pixelRatio);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const windowWidth = Math.max(1, model.mapWindowWidth || model.viewWidth || 1);
    const windowHeight = Math.max(1, model.mapWindowHeight || model.viewHeight || 1);
    const padX = 9;
    const padY = 7;
    const scale = Math.min(
      (width - padX * 2) / windowWidth,
      (height - padY * 2) / windowHeight,
    );
    const mapWidth = windowWidth * scale;
    const mapHeight = windowHeight * scale;
    const left = (width - mapWidth) * 0.5;
    const top = (height - mapHeight) * 0.5;
    const playerX = Number.isFinite(model.x) ? model.x : 0;
    const playerY = Number.isFinite(model.y) ? model.y : 0;
    const toX = (x) => left + ((x - playerX) / windowWidth + 0.5) * mapWidth;
    const toY = (y) => top + ((y - playerY) / windowHeight + 0.5) * mapHeight;

    const backdrop = ctx.createLinearGradient(0, 0, width, height);
    backdrop.addColorStop(0, 'rgba(6, 20, 38, 0.96)');
    backdrop.addColorStop(0.55, 'rgba(8, 18, 42, 0.94)');
    backdrop.addColorStop(1, 'rgba(14, 9, 37, 0.96)');
    ctx.fillStyle = backdrop;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = 'rgba(4, 12, 26, 0.62)';
    ctx.fillRect(left, top, mapWidth, mapHeight);

    // Faint star specks and a coordinate grid make the map feel like a
    // star-chart rather than a plain minimap.
    for (let i = 0; i < 22; i += 1) {
      const sx = ((i * 73.13 + 17) % 100) / 100;
      const sy = ((i * 39.71 + 7) % 100) / 100;
      ctx.globalAlpha = 0.16 + 0.28 * ((i * 17) % 7) / 7;
      ctx.fillStyle = i % 3 === 0 ? '#ffe0ad' : '#b8e9ff';
      ctx.fillRect(left + sx * mapWidth, top + sy * mapHeight, 0.8, 0.8);
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = 'rgba(128, 196, 227, 0.075)';
    ctx.lineWidth = 0.5;
    for (let i = 1; i < 4; i += 1) {
      const gx = left + (mapWidth * i) / 4;
      const gy = top + (mapHeight * i) / 4;
      ctx.beginPath();
      ctx.moveTo(gx, top);
      ctx.lineTo(gx, top + mapHeight);
      ctx.moveTo(left, gy);
      ctx.lineTo(left + mapWidth, gy);
      ctx.stroke();
    }

    // The HUD schematic may show the logical sector lattice; the playfield
    // itself never draws a sector grid. Only draw it when the spacing is
    // readable and the cells are finite in number.
    const sectorSize = Number(model.sectorSize) || 0;
    if (sectorSize > 0 && sectorSize * scale > 4) {
      ctx.strokeStyle = 'rgba(155, 223, 250, 0.11)';
      ctx.lineWidth = 0.6;
      const minKx = Math.floor((playerX - windowWidth * 0.5) / sectorSize);
      const maxKx = Math.ceil((playerX + windowWidth * 0.5) / sectorSize);
      const minKy = Math.floor((playerY - windowHeight * 0.5) / sectorSize);
      const maxKy = Math.ceil((playerY + windowHeight * 0.5) / sectorSize);
      if (maxKx - minKx < 80 && maxKy - minKy < 80) {
        for (let kx = minKx; kx <= maxKx; kx += 1) {
          const x = toX(kx * sectorSize);
          ctx.beginPath();
          ctx.moveTo(x, top);
          ctx.lineTo(x, top + mapHeight);
          ctx.stroke();
        }
        for (let ky = minKy; ky <= maxKy; ky += 1) {
          const y = toY(ky * sectorSize);
          ctx.beginPath();
          ctx.moveTo(left, y);
          ctx.lineTo(left + mapWidth, y);
          ctx.stroke();
        }
      }
    }

    // Luminous world frame with brighter instrument-style corners.
    ctx.strokeStyle = 'rgba(135, 220, 248, 0.26)';
    ctx.lineWidth = 1;
    ctx.strokeRect(left + 0.5, top + 0.5, mapWidth - 1, mapHeight - 1);
    ctx.strokeStyle = 'rgba(180, 241, 255, 0.72)';
    ctx.lineWidth = 1.2;
    const corner = 9;
    for (const [cx, cy, sx, sy] of [
      [left, top, 1, 1],
      [left + mapWidth, top, -1, 1],
      [left, top + mapHeight, 1, -1],
      [left + mapWidth, top + mapHeight, -1, -1],
    ]) {
      ctx.beginPath();
      ctx.moveTo(cx + sx * corner, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + sy * corner);
      ctx.stroke();
    }

    const playerVisible =
      Number.isFinite(model.x) && Number.isFinite(model.y) && (model.mass ?? 0) > 0;

    // Current camera viewport — a thin luminous box around the player.
    if (playerVisible) {
      const halfW = Math.max(1, model.viewWidth || 1) * 0.5;
      const halfH = Math.max(1, model.viewHeight || 1) * 0.5;
      const vx0 = toX(model.x - halfW);
      const vx1 = toX(model.x + halfW);
      const vy0 = toY(model.y - halfH);
      const vy1 = toY(model.y + halfH);
      ctx.fillStyle = 'rgba(98, 211, 246, 0.055)';
      ctx.fillRect(vx0, vy0, Math.max(1, vx1 - vx0), Math.max(1, vy1 - vy0));
      ctx.strokeStyle = 'rgba(133, 226, 249, 0.32)';
      ctx.lineWidth = 0.7;
      ctx.strokeRect(vx0, vy0, Math.max(1, vx1 - vx0), Math.max(1, vy1 - vy0));
    }

    // Normal bodies first so the player marker always stays on top.
    const bodies = Array.isArray(model.mapBodies) ? model.mapBodies : [];
    for (const entry of bodies) {
      const [bx, by, bodyRadius, risk, colorIndex] = entry;
      const x = toX(bx);
      const y = toY(by);
      if (x < left - 3 || x > left + mapWidth + 3 || y < top - 3 || y > top + mapHeight + 3) {
        continue;
      }

      let color = MAP_NEUTRAL_COLOR;
      let radius = Math.max(0.9, Math.min(2.3, bodyRadius * scale + 0.3));
      if (risk === 2) {
        color = MAP_THREAT_COLOR;
        radius = Math.max(1.5, Math.min(3.1, bodyRadius * scale * 1.12));
      } else if (risk === 3) {
        color = MAP_DROPLET_COLOR;
        radius = Math.max(0.75, Math.min(1.7, bodyRadius * scale + 0.55));
      } else if (risk === 0) {
        color = MAP_BODY_COLORS[((colorIndex % 5) + 5) % 5];
        radius = Math.max(1.05, Math.min(2.5, bodyRadius * scale * 1.12 + 0.3));
      }

      if (risk === 2) {
        ctx.globalAlpha = 0.26;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(x, y, radius * 2.6, 0, TAU);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, TAU);
      ctx.fill();
    }

    // Slow scanner wave behind the player marker.
    const sweep = ((model.gameTime || 0) * 0.075) % 1;
    const sweepY = top + mapHeight * sweep;
    const wave = ctx.createLinearGradient(0, sweepY - 12, 0, sweepY + 1);
    wave.addColorStop(0, 'rgba(120, 225, 255, 0)');
    wave.addColorStop(1, 'rgba(146, 232, 255, 0.12)');
    ctx.fillStyle = wave;
    ctx.fillRect(left, sweepY - 12, mapWidth, 13);

    if (playerVisible) {
      const px = toX(model.x);
      const py = toY(model.y);
      const pulse = 0.66 + 0.34 * Math.sin((model.gameTime || 0) * 2.4);
      const glow = ctx.createRadialGradient(px, py, 0, px, py, 13 + pulse * 2);
      glow.addColorStop(0, 'rgba(246, 255, 255, 0.96)');
      glow.addColorStop(0.22, 'rgba(121, 236, 255, 0.76)');
      glow.addColorStop(0.56, 'rgba(72, 189, 255, 0.22)');
      glow.addColorStop(1, 'rgba(72, 189, 255, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(px, py, 15, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = `rgba(163, 241, 255, ${0.2 + 0.35 * pulse})`;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.arc(px, py, 5.1 + pulse * 2.5, 0, TAU);
      ctx.stroke();

      const speed = Math.hypot(model.vx || 0, model.vy || 0);
      if (speed > 0.4) {
        const ux = model.vx / speed;
        const uy = model.vy / speed;
        ctx.strokeStyle = 'rgba(203, 250, 255, 0.9)';
        ctx.lineWidth = 1.4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(px + ux * 3.5, py + uy * 3.5);
        ctx.lineTo(px + ux * 11, py + uy * 11);
        ctx.stroke();
      }
      ctx.fillStyle = '#f4feff';
      ctx.beginPath();
      ctx.arc(px, py, 2.6, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = 'rgba(9, 44, 64, 0.9)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }
  }

  _buildRoot() {
    this.root.innerHTML = [
      '<div class="ui__screen-layer"></div>',
      '<div class="ui__hud-layer" hidden></div>',
      '<div class="ui__modal-layer" hidden></div>',
      '<div class="ui__settings-layer" hidden></div>',
      '<div class="toast-layer" role="status" aria-live="polite" aria-atomic="true"></div>',
      '<div class="aim-reticle" aria-hidden="true" hidden>',
      '  <span class="aim-reticle__ring"></span>',
      '  <span class="aim-reticle__dot"></span>',
      '  <span class="aim-reticle__tick aim-reticle__tick--a"></span>',
      '  <span class="aim-reticle__tick aim-reticle__tick--b"></span>',
      '  <span class="aim-reticle__tick aim-reticle__tick--c"></span>',
      '  <span class="aim-reticle__tick aim-reticle__tick--d"></span>',
      '</div>',
    ].join('\n');

    this.screenLayer = this.root.querySelector('.ui__screen-layer');
    this.hudLayer = this.root.querySelector('.ui__hud-layer');
    this.modalLayer = this.root.querySelector('.ui__modal-layer');
    this.settingsLayer = this.root.querySelector('.ui__settings-layer');
    this.toastLayer = this.root.querySelector('.toast-layer');
    this.reticle = this.root.querySelector('.aim-reticle');
  }

  _bindEvents() {
    this.root.addEventListener('click', (event) => {
      const target = event.target.closest?.('[data-action]');
      if (!target || target.disabled) return;
      const action = target.dataset.action;
      if (!action) return;
      if (action === 'debug-apply') {
        this._applyDebugInputs();
        return;
      }
      this.onAction(action, { ...target.dataset });
    });

    this.root.addEventListener('input', (event) => {
      const input = event.target;
      if (input.matches?.('[data-debug]')) {
        this._debugDirty = true;
        return;
      }
      if (!input.matches?.('[data-setting-range]')) return;
      const key = input.dataset.settingRange;
      const value = Number(input.value);
      const meta = RANGE_META[key];
      const percent = Math.round(value * 100);
      input.style.setProperty('--fill', `${percent}%`);
      if (meta) input.setAttribute('aria-label', this.t(`${meta.aria}`, { value: percent }));
      const output = input
        .closest('.volume-row')
        ?.querySelector('[data-setting-output]');
      if (output) output.textContent = `${percent}%`;
      this.onAction('setting', { key, value });
    });

    this.root.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      if (!event.target.matches?.('[data-debug]')) return;
      event.preventDefault();
      this._applyDebugInputs();
    });
  }

  _applyDocumentLocale() {
    if (typeof document === 'undefined') return;
    document.documentElement.lang = this.i18n.language;
    document.title = `PHOSMA — ${this.t('meta.tagline')}`;
    const canvas = document.querySelector('#stage canvas');
    if (canvas) {
      canvas.setAttribute('aria-label', `${this.t('meta.tagline')} ${this.t('hints.desktopAim')}`);
    }
  }

  _languageToggle(context) {
    const language = this.i18n.language;
    return [
      `<div class="lang-switch" role="group" aria-label="${this.t('aria.language')}" data-lang-context="${context}">`,
      `  <button type="button" class="lang-switch__button ${language === 'en' ? 'is-active' : ''}" data-action="language" data-lang="en" aria-pressed="${language === 'en'}">${this.t('languageNames.shortEn')}</button>`,
      '  <span class="lang-switch__slash" aria-hidden="true">/</span>',
      `  <button type="button" class="lang-switch__button ${language === 'ru' ? 'is-active' : ''}" data-action="language" data-lang="ru" aria-pressed="${language === 'ru'}">${this.t('languageNames.shortRu')}</button>`,
      '</div>',
    ].join('');
  }

  _menuButton(action, number, titleKey, hintKey, variant, autofocus = false) {
    return [
      `<button type="button" class="menu-button menu-button--${variant}" data-action="${action}" ${autofocus ? 'data-autofocus' : ''}>`,
      `  <span class="menu-button__index" aria-hidden="true">${number}</span>`,
      '  <span class="menu-button__copy">',
      `    <span class="menu-button__title">${this.t(titleKey)}</span>`,
      hintKey ? `    <span class="menu-button__hint">${this.t(hintKey)}</span>` : '',
      '  </span>',
      `  <span class="menu-button__arrow" aria-hidden="true">${ICONS.arrow}</span>`,
      '</button>',
    ].join('');
  }

  _menuTemplate(payload = {}) {
    const hasSave = Boolean(payload.hasSave);
    const buttons = [];
    let index = 1;
    if (hasSave) {
      buttons.push(
        this._menuButton(
          'continue',
          String(index).padStart(2, '0'),
          'menu.continue',
          'menu.continueHint',
          'continue',
          true,
        ),
      );
      index += 1;
    }
    buttons.push(
      this._menuButton(
        'campaign',
        String(index).padStart(2, '0'),
        'menu.campaign',
        'menu.campaignHint',
        'campaign',
        !hasSave,
      ),
    );
    index += 1;
    buttons.push(
      this._menuButton('zen', String(index).padStart(2, '0'), 'menu.zen', 'menu.zenHint', 'zen'),
    );
    index += 1;
    buttons.push(
      this._menuButton(
        'settings',
        String(index).padStart(2, '0'),
        'menu.settings',
        null,
        'settings',
      ),
    );
    return [
      '<section class="screen screen--menu" data-screen="menu">',
      '  <div class="screen__veil screen__veil--menu" aria-hidden="true"></div>',
      '  <header class="topbar topbar--menu">',
      '    <div class="wordmark"><span class="wordmark__dot" aria-hidden="true"></span><span>PHOSMA</span></div>',
      this._languageToggle('menu'),
      '  </header>',
      '  <div class="menu-content">',
      `    <p class="eyebrow menu__eyebrow">${this.t('meta.stage')}</p>`,
      '    <h1 class="logo">PHOSMA</h1>',
      '    <div class="logo-rule" aria-hidden="true"><span></span><i></i><span></span></div>',
      `    <p class="menu__tagline">${this.t('meta.tagline')}</p>`,
      '    <nav class="menu-actions">',
      ...buttons,
      '    </nav>',
      '  </div>',
      `  <p class="menu__footer">${this.t('menu.footer')}</p>`,
      `  <nav class="menu__credits" aria-label="${this.t('menu.credits')}">`,
      `    <a href="https://github.com/neuromask/phosma" target="_blank" rel="noopener noreferrer" title="${this.t('menu.github')}">GitHub</a>`,
      '    <span aria-hidden="true">·</span>',
      `    <a href="https://t.me/neuromask" target="_blank" rel="noopener noreferrer" title="${this.t('menu.telegram')}">neuromask</a>`,
      '    <span aria-hidden="true">·</span>',
      '    <span>© 2027</span>',
      '  </nav>',
      `  <p class="menu__version" aria-hidden="true">${this.t('menu.version')}</p>`,
      '</section>',
    ].join('\n');
  }

  _levelCard(level, index) {
    const unlocked = this.state.isUnlocked(index);
    const completed = this.state.isCompleted(index);
    const best = this.state.getBest(index);
    const name = this.t(level.nameKey);
    const description = this.t(level.descriptionKey);
    const startMass = this.fmt(level.player.mass, 0);
    const targetMass = this.fmt(level.targetMass, 0);
    const statusIcon = completed ? ICONS.check : unlocked ? ICONS.arrow : ICONS.lock;
    const statusLabel = completed
      ? this.t('levels.completed')
      : unlocked
        ? this.t('levels.open')
        : this.t('levels.locked');
    const lockedHint = unlocked
      ? ''
      : `<span class="level-card__locked-hint">${this.t('levels.lockedHint', {
          level: this.t(CAMPAIGN_LEVELS[Math.max(0, index - 1)].nameKey),
        })}</span>`;
    const bestLine = completed && best
      ? `<span class="level-card__best">${this.t('levels.best', { mass: this.fmt(best.mass, 1) })}</span>`
      : '';

    return [
      `<button type="button" class="level-card ${completed ? 'is-completed' : ''} ${unlocked ? '' : 'is-locked'}"`,
      `  data-action="start-level" data-level="${index}" style="--accent: ${level.accent}"`,
      `${unlocked ? '' : ' disabled'} ${unlocked && index === 0 ? 'data-autofocus' : ''}>`,
      '  <span class="level-card__wash" aria-hidden="true"></span>',
      `  <span class="level-card__number" aria-hidden="true">0${index + 1}</span>`,
      '  <span class="level-card__topline">',
      `    <span class="level-card__chapter">${this.t('levels.chapter', { number: index + 1 })}</span>`,
      `    <span class="level-card__status">${statusIcon}<span>${statusLabel}</span></span>`,
      '  </span>',
      `  <span class="level-card__name">${name}</span>`,
      `  <span class="level-card__description">${description}</span>`,
      '  <span class="level-card__meta">',
      `    <span>${this.t('levels.growthGoal', { start: startMass, target: targetMass })}</span>`,
      `    <span>${this.t('levels.objective', { objective: this.t(level.objectiveKey, { target: targetMass }) })}</span>`,
      '  </span>',
      bestLine,
      lockedHint,
      '  <span class="level-card__action">',
      `    <span>${unlocked ? this.t('levels.play') : this.t('levels.locked')}</span>`,
      `    <span class="level-card__action-icon" aria-hidden="true">${statusIcon}</span>`,
      '  </span>',
      '</button>',
    ].join('\n');
  }

  _levelSelectTemplate() {
    const cards = CAMPAIGN_LEVELS.map((level, index) => this._levelCard(level, index)).join('\n');
    return [
      '<section class="screen screen--levels" data-screen="levels">',
      '  <div class="screen__veil screen__veil--levels" aria-hidden="true"></div>',
      '  <header class="topbar">',
      `    <button type="button" class="text-button" data-action="menu">${ICONS.back}<span>${this.t('levels.back')}</span></button>`,
      this._languageToggle('levels'),
      '  </header>',
      '  <div class="levels-wrap">',
      '    <div class="levels-heading">',
      `      <p class="eyebrow">${this.t('levels.eyebrow')}</p>`,
      `      <h1 class="display-title">${this.t('levels.title')}</h1>`,
      `      <p class="lede">${this.t('levels.subtitle')}</p>`,
      '    </div>',
      `    <div class="level-grid">${cards}</div>`,
      `    <p class="levels-footnote">${this.t('levels.footnote')}</p>`,
      '  </div>',
      '</section>',
    ].join('\n');
  }

  _telemetryTemplate(payload) {
    const speed = payload.speed ?? 0;
    const maxSpeed = Math.max(1, payload.maxSpeed ?? 98);
    const speedRatio = clamp01(speed / maxSpeed);
    const sectorDensity = clamp01(payload.sectorDensity ?? 0);
    const sectorLabel = `${payload.sectorX ?? 0}, ${payload.sectorY ?? 0}`;
    const massText = this.fmt(payload.mass ?? 0, 1);
    const speedText = this.fmt(payload.timeScale ?? GAME_CONFIG.timeScale.default, 2);
    const collapsed = this.telemetryCollapsed;
    const muted = Boolean(this.state.settings.muted);
    const debugPanel = this.debugMode
      ? [
          `    <section class="telemetry__debug" data-hud="debug" aria-label="${this.t('debug.title')}">`,
          '      <header class="telemetry__debug-head">',
          `        <span>${this.t('debug.title')}</span>`,
          `        <span class="telemetry__debug-badge">${this.t('debug.badge')}</span>`,
          `        <button type="button" class="telemetry__debug-close" data-action="debug-disable" aria-label="${this.t('debug.hide')}" title="${this.t('debug.hide')}">${ICONS.close}</button>`,
          '      </header>',
          `      <label class="telemetry__debug-field"><span>${this.t('debug.mass')}</span><input type="number" data-debug="mass" min="0.01" step="any" inputmode="decimal" autocomplete="off" value="${this._debugNumber(payload.mass ?? 0, 2)}" aria-label="${this.t('debug.mass')}"></label>`,
          `      <label class="telemetry__debug-field"><span>${this.t('debug.flow')} ×</span><input type="number" data-debug="flow" min="0.01" step="0.1" max="${GAME_CONFIG.timeScale.debugMax}" inputmode="decimal" autocomplete="off" value="${this._debugNumber(payload.timeScale ?? GAME_CONFIG.timeScale.default, 2)}" aria-label="${this.t('debug.flow')}" title="${this.t('debug.flowHint', { max: GAME_CONFIG.timeScale.debugMax })}"></label>`,
          `      <p class="telemetry__debug-note">${this.t('debug.flowHint', { max: GAME_CONFIG.timeScale.debugMax })}</p>`,
          `      <button type="button" class="telemetry__debug-apply" data-action="debug-apply">${this.t('debug.apply')}</button>`,
          '    </section>',
        ].join('\n')
      : '';
    return [
      `<aside class="telemetry${collapsed ? ' is-collapsed' : ''}${this.debugMode ? ' telemetry--debug' : ''}" data-telemetry aria-label="${this.t('telemetry.title')}">`,
      '  <span class="telemetry__scan" aria-hidden="true"></span>',
      '  <header class="telemetry__head">',
      `    <button type="button" class="telemetry__toggle" data-action="toggle-telemetry" aria-expanded="${!collapsed}" aria-label="${this.t(collapsed ? 'telemetry.expand' : 'telemetry.collapse')}">${ICONS.chevron}</button>`,
      '    <div class="telemetry__heading">',
      '      <span class="telemetry__pulse" aria-hidden="true"></span>',
      `      <span class="telemetry__title">${this.t('telemetry.title')}</span>`,
      `      <span class="telemetry__live">${this.t('telemetry.live')}</span>`,
      '    </div>',
      '    <div class="telemetry__header-actions">',
      `      <button type="button" class="telemetry__mute${muted ? ' is-muted' : ''}" data-action="toggle-setting" data-key="muted" data-hud="mute" aria-pressed="${muted}" aria-label="${this.t(muted ? 'aria.unmuteSim' : 'aria.muteSim')}" title="${this.t(muted ? 'aria.unmuteSim' : 'aria.muteSim')}">${muted ? ICONS.mute : ICONS.sound}</button>`,
      `      <button type="button" class="hud-pause telemetry__pause" data-action="pause" aria-label="${this.t('aria.pauseSim')}" title="${this.t('hud.pause')}">${ICONS.pause}</button>`,
      '    </div>',
      '  </header>',
      '  <div class="telemetry__drawer">',
      '  <div class="telemetry__body">',
      '    <div class="telemetry__command">',
      `      <div class="telemetry__mass" data-hud="mass-wrap" aria-label="${this.t('hud.massAria', { mass: massText })}">`,
      `        <span class="telemetry__mass-label">${this.t('hud.mass')}</span>`,
      `        <span class="telemetry__mass-value" data-hud="mass" data-tm="mass">${massText}</span>`,
      '      </div>',
      '      <div class="telemetry__controls">',
      `        <span class="telemetry__flow-title">${this.t('telemetry.flow')}</span>`,
      `        <div class="speed-pill" role="group" aria-label="${this.t('hud.flow')}">`,
      `          <button type="button" class="hud-step" data-action="slower" data-hud="slower" aria-label="${this.t('aria.slower')}" title="${this.t('hud.slower')}" ${payload.canSlow ? '' : 'disabled'}>−</button>`,
      `          <div class="hud-speed" data-hud="speed-wrap" role="status" aria-label="${this.t('hud.speedAria', { speed: speedText })}" title="${this.t('hud.speedAria', { speed: speedText })}"><span data-hud="speed">${speedText}</span><span class="hud-speed__unit">×</span></div>`,
      `          <button type="button" class="hud-step" data-action="faster" data-hud="faster" aria-label="${this.t('aria.faster')}" title="${this.t('hud.faster')}" ${payload.canFast ? '' : 'disabled'}>+</button>`,
      '        </div>',
      '      </div>',
      '    </div>',
      '    <div class="telemetry__coords">',
      `      <span class="telemetry__sublabel">${this.t('telemetry.coordinates')}</span>`,
      '      <div class="telemetry__coordline">',
      `        <div class="telemetry__coord"><span class="telemetry__axis">X</span><span class="telemetry__coord-value" data-tm="x">${this._coordinate(payload.x)}</span></div>`,
      '        <span class="telemetry__coord-divider" aria-hidden="true"></span>',
      `        <div class="telemetry__coord"><span class="telemetry__axis">Y</span><span class="telemetry__coord-value" data-tm="y">${this._coordinate(payload.y)}</span></div>`,
      '      </div>',
      '    </div>',
      '    <div class="telemetry__map">',
      '      <div class="telemetry__map-head">',
      `        <span class="telemetry__sublabel">${this.t('telemetry.map')}</span>`,
      `        <span class="telemetry__map-legend"><i class="is-you" aria-hidden="true"></i>${this.t('telemetry.you')}<i class="is-threat" aria-hidden="true"></i>${this.t('telemetry.threat')}</span>`,
      '      </div>',
      '      <div class="telemetry__map-frame">',
      `        <canvas class="telemetry__map-canvas" width="608" height="248" role="img" aria-label="${this.t('telemetry.mapAria')}"></canvas>`,
      '      </div>',
      '    </div>',
      '    <div class="telemetry__block">',
      `      <div class="telemetry__row"><span class="telemetry__label">${this.t('telemetry.velocity')}</span><span class="telemetry__readout"><b data-tm="speed">${this.fmt(speed, 1)}</b><small>${this.t('telemetry.speedUnit')}</small></span></div>`,
      `      <div class="telemetry__bar telemetry__bar--velocity" aria-hidden="true"><span class="telemetry__bar-fill" data-tm="speed-bar" style="transform: scaleX(${speedRatio.toFixed(4)})"></span></div>`,
      '      <div class="telemetry__vector">',
      `        <span class="telemetry__vector-label">${this.t('telemetry.vector')}</span>`,
      `        <span>VX <b data-tm="vx">${this._signed(payload.vx)}</b></span>`,
      `        <span>VY <b data-tm="vy">${this._signed(payload.vy)}</b></span>`,
      '      </div>',
      '    </div>',
      '    <dl class="telemetry__metrics">',
      `      <div><dt>${this.t('telemetry.radius')}</dt><dd><span data-tm="radius">${this.fmt(payload.radius ?? 0, 1)}</span><small>${this.t('telemetry.unit')}</small></dd></div>`,
      `      <div><dt>${this.t('telemetry.ecosystem')}</dt><dd><span data-tm="ecosystem">${payload.ecosystemCount ?? 0}</span></dd></div>`,
      `      <div><dt>${this.t('telemetry.absorbed')}</dt><dd><span data-tm="absorbed">${payload.absorbed ?? 0}</span></dd></div>`,
      `      <div><dt>${this.t('telemetry.droplets')}</dt><dd><span data-tm="droplets">${payload.droplets ?? 0}</span></dd></div>`,
      '    </dl>',
      '    <div class="telemetry__block telemetry__block--sector" title="' + this.t('telemetry.sectorBar') + '">',
      `      <div class="telemetry__row"><span class="telemetry__label">${this.t('telemetry.sector')}</span><span class="telemetry__readout"><b data-tm="sector" aria-label="${this.t('telemetry.sectorAria', { x: payload.sectorX ?? 0, y: payload.sectorY ?? 0, percent: Math.round(sectorDensity * 100) })}">${sectorLabel}</b></span></div>`,
      `      <div class="telemetry__bar telemetry__bar--sector" aria-hidden="true" title="${this.t('telemetry.sectorBar')}"><span class="telemetry__bar-fill" data-tm="sector-bar" style="transform: scaleX(${sectorDensity.toFixed(4)})"></span></div>`,
      '    </div>',
      debugPanel,
      '    <footer class="telemetry__foot">',
      `      <span class="telemetry__foot-item"><span>${this.t('telemetry.time')}</span><b data-tm="time">${this.i18n.formatTime(payload.gameTime ?? 0)}</b></span>`,
      `      <span class="telemetry__foot-item"><span>${this.t('telemetry.flow')}</span><b data-tm="flow">${this.fmt(payload.timeScale ?? GAME_CONFIG.timeScale.default, 2)}×</b></span>`,
      '      <span class="telemetry__signal" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>',
      '    </footer>',
      '  </div>',
      '  </div>',
      '</aside>',
    ].join('\n');
  }

  _hudTemplate(payload) {
    const zen = Boolean(payload.zen);
    const massText = this.fmt(payload.mass ?? 0, 1);
    const targetText = payload.targetMass === null || payload.targetMass === undefined
      ? ''
      : this.fmt(payload.targetMass, 0);
    const progress = clamp01(payload.progress ?? 0);
    const growthText = zen
      ? ''
      : this.t('hud.growth', { current: massText, target: targetText });
    const objectiveBlock = zen
      ? [
          `        <p class="eyebrow">${this.t('hud.zenEyebrow')}</p>`,
          `        <h2 class="hud-title">${this.t('hud.zen')}</h2>`,
          `        <p class="hud-objective">${this.t('hud.zenObjective')}</p>`,
          `        <p class="hud-zen-sub">${this.t('hud.zenSub')}</p>`,
        ].join('\n')
      : [
          `        <p class="eyebrow">${this.t('hud.chapter', { number: payload.levelIndex + 1, total: TOTAL_LEVELS })}</p>`,
          `        <h2 class="hud-title">${this.t(CAMPAIGN_LEVELS[payload.levelIndex].nameKey)}</h2>`,
          `        <div class="hud-progress" role="progressbar" aria-label="${this.t('aria.progress')}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(progress * 100)}" aria-valuetext="${growthText}" data-hud="progress-wrap">`,
          '          <div class="hud-progress__meta">',
          `            <span>${this.t('hud.objective')}</span>`,
          `            <span data-hud="growth">${growthText}</span>`,
          '          </div>',
          `          <div class="hud-progress__track"><div class="hud-progress__fill" data-hud="progress" style="transform: scaleX(${progress})"></div></div>`,
          '        </div>',
        ].join('\n');

    const tutorial = payload.tutorialKey && this.tutorialVisible
      ? [
          '    <aside class="tutorial" data-hud="tutorial" aria-live="polite">',
          '      <span class="tutorial__mark" aria-hidden="true"></span>',
          `      <p>${this.t(payload.tutorialKey)}</p>`,
          `      <button type="button" class="tutorial__close" data-action="dismiss-tutorial" aria-label="${this.t('tutorial.dismiss')}" title="${this.t('tutorial.dismiss')}">${ICONS.close}</button>`,
          '    </aside>',
        ].join('\n')
      : '';
    const telemetry = this._telemetryTemplate(payload);

    return [
      `<div class="hud ${zen ? 'hud--zen' : ''}">`,
      '  <header class="hud__top">',
      '    <section class="hud-panel hud-panel--objective">',
      objectiveBlock,
      '    </section>',
      '  </header>',
      tutorial,
      telemetry,
      '  <footer class="hints">',
      '    <span class="hints__desktop">',
      `      <span class="hint"><i aria-hidden="true"></i>${this.t('hints.desktopAim')}</span>`,
      `      <span class="hint"><i aria-hidden="true"></i>${this.t('hints.desktopRecoil')}</span>`,
      `      <span class="hint hint--quiet"><i aria-hidden="true"></i>${this.t('hints.desktopSpeed')}</span>`,
      `      <span class="hint hint--quiet"><i aria-hidden="true"></i>${this.t('hints.desktopPause')}</span>`,
      '    </span>',
      '    <span class="hints__touch">',
      `      <span class="hint"><i aria-hidden="true"></i>${this.t('hints.touchAim')}</span>`,
      `      <span class="hint hint--quiet"><i aria-hidden="true"></i>${this.t('hints.touchRecoil')}</span>`,
      '    </span>',
      '  </footer>',
      '</div>',
    ].join('\n');
  }

  _pauseTemplate() {
    return [
      '<div class="modal-backdrop modal-backdrop--pause" data-modal="pause">',
      '  <section class="dialog dialog--pause" role="dialog" aria-modal="true" aria-labelledby="pause-title">',
      '    <header class="dialog__head">',
      '      <div>',
      `        <p class="eyebrow">${this.t('pause.eyebrow')}</p>`,
      `        <h2 class="dialog__title" id="pause-title">${this.t('pause.title')}</h2>`,
      `        <p class="dialog__lede">${this.t('pause.subtitle')}</p>`,
      '      </div>',
      this._languageToggle('pause'),
      '    </header>',
      '    <div class="pause-grid">',
      '      <nav class="dialog__actions">',
      `        <button type="button" class="button button--primary button--wide" data-action="resume" data-autofocus><span>${this.t('pause.resume')}</span>${ICONS.arrow}</button>`,
      `        <button type="button" class="button button--ghost button--wide" data-action="restart">${this.t('pause.restart')}</button>`,
      `        <button type="button" class="button button--ghost button--wide" data-action="settings">${this.t('pause.settings')}</button>`,
      `        <button type="button" class="button button--ghost button--quiet button--wide" data-action="menu">${this.t('pause.menu')}</button>`,
      '      </nav>',
      '      <section class="pause-controls">',
      `        <h3>${this.t('pause.controls')}</h3>`,
      '        <ul>',
      `          <li>${this.t('pause.controlAim')}</li>`,
      `          <li>${this.t('pause.controlRecoil')}</li>`,
      `          <li>${this.t('pause.controlSpeed')}</li>`,
      `          <li>${this.t('pause.controlPause')}</li>`,
      `          <li>${this.t('pause.controlRestart')}</li>`,
      `          <li>${this.t('pause.controlEscape')}</li>`,
      '        </ul>',
      '      </section>',
      '    </div>',
      '  </section>',
      '</div>',
    ].join('\n');
  }

  _resultTemplate(kind, payload) {
    const victory = kind === GamePhase.VICTORY;
    const final = victory && payload.isFinal;
    const titleKey = victory ? (final ? 'victory.finalTitle' : 'victory.title') : 'defeat.title';
    const eyebrowKey = victory ? 'victory.eyebrow' : 'defeat.eyebrow';
    const ledeKey = victory ? (final ? 'victory.finalSubtitle' : 'victory.subtitle') : 'defeat.subtitle';
    const eyebrow = victory && final ? this.t('victory.final') : this.t(eyebrowKey);
    const titleId = `${kind}-title`;
    const actions = [];

    if (victory) {
      if (payload.hasNext) {
        actions.push(
          `<button type="button" class="button button--primary button--wide" data-action="next-level" data-autofocus><span>${this.t('victory.next')}</span>${ICONS.arrow}</button>`,
        );
        actions.push(
          `<button type="button" class="button button--ghost" data-action="continue-victory">${this.t('victory.continue')}</button>`,
        );
      } else {
        actions.push(
          `<button type="button" class="button button--primary button--wide" data-action="continue-victory" data-autofocus><span>${this.t('victory.continue')}</span>${ICONS.arrow}</button>`,
        );
      }
      actions.push(
        `<button type="button" class="button button--ghost" data-action="replay-level">${this.t('victory.replay')}</button>`,
      );
      actions.push(
        `<button type="button" class="button button--ghost button--quiet" data-action="level-select">${this.t('victory.levels')}</button>`,
      );
    } else {
      actions.push(
        `<button type="button" class="button button--primary button--wide" data-action="replay-level" data-autofocus><span>${this.t('defeat.retry')}</span>${ICONS.arrow}</button>`,
      );
      actions.push(
        `<button type="button" class="button button--ghost button--quiet" data-action="level-select">${this.t('defeat.levels')}</button>`,
      );
    }

    return [
      `<div class="modal-backdrop modal-backdrop--result modal-backdrop--${victory ? 'victory' : 'defeat'}" data-modal="${kind}">`,
      `  <section class="dialog dialog--result dialog--${victory ? 'victory' : 'defeat'}" role="dialog" aria-modal="true" aria-labelledby="${titleId}">`,
      '    <div class="result-sigil" aria-hidden="true"><span></span><i></i><span></span></div>',
      `    <p class="eyebrow">${eyebrow}</p>`,
      `    <h2 class="result-title" id="${titleId}">${this.t(titleKey)}</h2>`,
      `    <p class="dialog__lede result-lede">${this.t(ledeKey)}</p>`,
      '    <div class="result-stats">',
      '      <div class="result-stat">',
      `        <span class="result-stat__label">${this.t('victory.mass')}</span>`,
      `        <span class="result-stat__value">${this.fmt(payload.mass ?? 0, 1)}</span>`,
      '      </div>',
      '      <div class="result-stat">',
      `        <span class="result-stat__label">${this.t('victory.time')}</span>`,
      `        <span class="result-stat__value">${this.i18n.formatTime(payload.time ?? 0)}</span>`,
      '      </div>',
      victory
        ? [
            '      <div class="result-stat">',
            `        <span class="result-stat__label">${this.t('victory.absorbed')}</span>`,
            `        <span class="result-stat__value">${payload.absorbed ?? 0}</span>`,
            '      </div>',
          ].join('\n')
        : '',
      '    </div>',
      '    <div class="result-actions">',
      actions.join('\n'),
      '    </div>',
      '  </section>',
      '</div>',
    ].join('\n');
  }

  _volumeRow(key, label, value) {
    const percent = Math.round(clamp01(value) * 100);
    const meta = RANGE_META[key];
    const aria = this.t(meta.aria, { value: percent });
    return [
      '<div class="volume-row">',
      `  <div class="volume-row__top"><label for="setting-${key}">${label}</label><output data-setting-output>${percent}%</output></div>`,
      `  <input id="setting-${key}" class="range" type="range" min="0" max="1" step="0.01" value="${clamp01(value)}" style="--fill: ${percent}%" data-setting-range="${key}" aria-label="${aria}">`,
      '</div>',
    ].join('\n');
  }

  _settingsTemplate() {
    const settings = this.state.settings;
    return [
      '<div class="modal-backdrop modal-backdrop--settings" data-modal="settings">',
      '  <section class="dialog dialog--settings" role="dialog" aria-modal="true" aria-labelledby="settings-title">',
      '    <header class="dialog__head dialog__head--settings">',
      '      <div>',
      `        <p class="eyebrow">${this.t('settings.eyebrow')}</p>`,
      `        <h2 class="dialog__title" id="settings-title">${this.t('settings.title')}</h2>`,
      '      </div>',
      `      <button type="button" class="icon-button" data-action="settings-close" aria-label="${this.t('aria.closeSettings')}">${ICONS.close}</button>`,
      '    </header>',
      '    <div class="settings-scroll">',
      '      <section class="settings-group">',
      `        <h3 class="settings-group__title">${this.t('settings.audio')}</h3>`,
      this._volumeRow('masterVolume', this.t('settings.master'), settings.masterVolume),
      this._volumeRow('musicVolume', this.t('settings.music'), settings.musicVolume),
      this._volumeRow('sfxVolume', this.t('settings.sfx'), settings.sfxVolume),
      '        <div class="switch-row">',
      `          <span class="switch-row__label" id="mute-label">${this.t('settings.mute')}</span>`,
      `          <button type="button" class="switch ${settings.muted ? 'is-on' : ''}" role="switch" aria-checked="${settings.muted}" aria-labelledby="mute-label" aria-label="${this.t('settings.mute')}" data-action="toggle-setting" data-key="muted"><span class="switch__thumb"></span></button>`,
      '        </div>',
      '      </section>',
      '      <section class="settings-group">',
      `        <h3 class="settings-group__title">${this.t('settings.controls')}</h3>`,
      `        <p class="field-label">${this.t('settings.direction')}</p>`,
      `        <div class="segmented" role="group" aria-label="${this.t('settings.direction')}">`,
      `          <button type="button" class="segmented__button ${settings.invertAim ? '' : 'is-active'}" data-action="toggle-setting" data-key="invertAim" data-value="false" aria-pressed="${!settings.invertAim}">${this.t('settings.normal')}</button>`,
      `          <button type="button" class="segmented__button ${settings.invertAim ? 'is-active' : ''}" data-action="toggle-setting" data-key="invertAim" data-value="true" aria-pressed="${settings.invertAim}">${this.t('settings.inverted')}</button>`,
      '        </div>',
      `        <p class="field-hint">${this.t(settings.invertAim ? 'settings.directionHintInverted' : 'settings.directionHintNormal')}</p>`,
      '      </section>',
      '      <section class="settings-group">',
      `        <h3 class="settings-group__title">${this.t('settings.language')}</h3>`,
      '        <div class="segmented segmented--language" role="group" aria-label="' + this.t('settings.language') + '">',
      `          <button type="button" class="segmented__button ${this.i18n.language === 'en' ? 'is-active' : ''}" data-action="language" data-lang="en" aria-pressed="${this.i18n.language === 'en'}">${this.t('languageNames.en')}</button>`,
      `          <button type="button" class="segmented__button ${this.i18n.language === 'ru' ? 'is-active' : ''}" data-action="language" data-lang="ru" aria-pressed="${this.i18n.language === 'ru'}">${this.t('languageNames.ru')}</button>`,
      '        </div>',
      `        <p class="field-hint">${this.t('settings.languageHint')}</p>`,
      '      </section>',
      '    </div>',
      '    <footer class="dialog__footer">',
      `      <button type="button" class="button button--primary button--wide" data-action="settings-close">${this.t('settings.close')}</button>`,
      '    </footer>',
      '  </section>',
      '</div>',
    ].join('\n');
  }

  _tutorialDismiss() {
    this.tutorialVisible = false;
    if (this.tutorialTimer) {
      clearTimeout(this.tutorialTimer);
      this.tutorialTimer = null;
    }
    const element = this.hudLayer.querySelector('[data-hud="tutorial"]');
    if (element) element.remove();
  }

  _armTutorialTimer() {
    if (this.tutorialTimer) clearTimeout(this.tutorialTimer);
    this.tutorialTimer = null;
    if (!this.tutorialVisible) return;
    this.tutorialTimer = window.setTimeout(() => {
      this.tutorialTimer = null;
      this._tutorialDismiss();
    }, 16000);
  }

  _renderBase() {
    const phase = this.phase;
    this._debugDirty = false;
    const showScreens = phase === GamePhase.MENU || phase === GamePhase.LEVEL_SELECT;
    this.screenLayer.hidden = !showScreens;
    this.hudLayer.hidden = !(phase === GamePhase.PLAYING || phase === GamePhase.PAUSED);

    if (phase === GamePhase.MENU) {
      this.screenLayer.innerHTML = this._menuTemplate(this.payload);
    } else if (phase === GamePhase.LEVEL_SELECT) {
      this.screenLayer.innerHTML = this._levelSelectTemplate();
    } else {
      this.screenLayer.innerHTML = '';
    }

    if (!this.hudLayer.hidden) {
      this.hudLayer.innerHTML = this._hudTemplate(this.payload);
      if (!this.telemetryCollapsed) this._drawTelemetryMap(this.payload);
    } else {
      this.hudLayer.innerHTML = '';
    }
  }

  _renderModal() {
    if (this.phase === GamePhase.PAUSED) {
      this.modalLayer.innerHTML = this._pauseTemplate();
      this.modalLayer.hidden = false;
    } else if (this.phase === GamePhase.VICTORY || this.phase === GamePhase.DEFEAT) {
      this.modalLayer.innerHTML = this._resultTemplate(this.phase, this.payload);
      this.modalLayer.hidden = false;
    } else {
      this.modalLayer.innerHTML = '';
      this.modalLayer.hidden = true;
    }
  }

  _focusAfterRender() {
    if (typeof window === 'undefined') return;
    window.requestAnimationFrame(() => {
      if (this.settingsOpen) {
        const settingsFocus = this.settingsLayer.querySelector('[data-action="settings-close"]');
        settingsFocus?.focus({ preventScroll: true });
        return;
      }
      if (this.phase === GamePhase.PLAYING) {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        return;
      }
      const focusable =
        this.root.querySelector('[data-autofocus]') ??
        this.root.querySelector('[data-action]');
      focusable?.focus({ preventScroll: true });
    });
  }

  setPhase(phase, payload = {}) {
    this.phase = phase;
    this.payload = payload;

    if (this.settingsOpen) this._closeSettingsWithoutFocus();

    if (
      phase === GamePhase.PLAYING &&
      payload.sceneId !== undefined &&
      payload.sceneId !== this.tutorialSceneId
    ) {
      this.tutorialSceneId = payload.sceneId;
      this.tutorialVisible = Boolean(payload.tutorialKey);
      this._armTutorialTimer();
    }

    this.root.dataset.phase = phase;
    this._renderBase();
    this._renderModal();
    this._focusAfterRender();
  }

  refresh() {
    this._applyDocumentLocale();
    if (this.settingsOpen) {
      // Re-render only the foreground panel so a language or toggle change
      // never replays the dialog entrance animation or flashes the HUD behind.
      this.settingsLayer.classList.remove('is-entering');
      this._renderSettings();
      this._focusAfterRender();
      return;
    }
    this._renderBase();
    this._renderModal();
    this._focusAfterRender();
  }

  _renderSettings() {
    this.settingsLayer.innerHTML = this._settingsTemplate();
    this.settingsLayer.hidden = false;
  }

  openSettings() {
    this.settingsOpen = true;
    if (this.settingsEnterTimer) clearTimeout(this.settingsEnterTimer);
    this.settingsLayer.classList.add('is-entering');
    this._renderSettings();
    this._focusAfterRender();
    this.settingsEnterTimer = window.setTimeout(() => {
      this.settingsEnterTimer = null;
      this.settingsLayer.classList.remove('is-entering');
    }, 650);
  }

  _closeSettingsWithoutFocus() {
    this.settingsOpen = false;
    if (this.settingsEnterTimer) {
      clearTimeout(this.settingsEnterTimer);
      this.settingsEnterTimer = null;
    }
    this.settingsLayer.classList.remove('is-entering');
    this.settingsLayer.hidden = true;
    this.settingsLayer.innerHTML = '';
  }

  closeSettings() {
    if (!this.settingsOpen) return;
    this._closeSettingsWithoutFocus();
    this._applyDocumentLocale();
    // Preferences may have changed language or direction while covered.
    this._renderBase();
    this._renderModal();
    this._focusAfterRender();
  }

  toggleTelemetry() {
    this.telemetryCollapsed = !this.telemetryCollapsed;
    const panel = this.hudLayer.querySelector('.telemetry');
    if (!panel) return;
    panel.classList.toggle('is-collapsed', this.telemetryCollapsed);
    const button = panel.querySelector('.telemetry__toggle');
    button?.setAttribute('aria-expanded', String(!this.telemetryCollapsed));
    button?.setAttribute(
      'aria-label',
      this.t(this.telemetryCollapsed ? 'telemetry.expand' : 'telemetry.collapse'),
    );
    if (!this.telemetryCollapsed) this._drawTelemetryMap(this.payload);
  }

  setDebugMode(enabled) {
    this.debugMode = Boolean(enabled);
    this._debugDirty = false;
    if (this.debugMode) this.telemetryCollapsed = false;
    if (
      this.phase === GamePhase.PLAYING ||
      this.phase === GamePhase.PAUSED
    ) {
      this._renderBase();
    }
  }

  _applyDebugInputs() {
    const mass = this.hudLayer.querySelector('[data-debug="mass"]')?.value ?? '';
    const flow = this.hudLayer.querySelector('[data-debug="flow"]')?.value ?? '';
    this._debugDirty = false;
    this.onAction('debug', { mass, flow });
  }

  updateHud(model) {
    if (this.hudLayer.hidden) return;
    this.payload = model;
    const setText = (selector, text) => {
      const element = this.hudLayer.querySelector(selector);
      if (element && element.textContent !== text) element.textContent = text;
    };

    const massText = this.fmt(model.mass ?? 0, 1);
    setText('[data-hud="mass"]', massText);
    const massWrap = this.hudLayer.querySelector('[data-hud="mass-wrap"]');
    massWrap?.setAttribute('aria-label', this.t('hud.massAria', { mass: massText }));

    if (!model.zen) {
      const targetText = this.fmt(model.targetMass ?? 0, 0);
      const growthText = this.t('hud.growth', { current: massText, target: targetText });
      setText('[data-hud="growth"]', growthText);
      const wrap = this.hudLayer.querySelector('[data-hud="progress-wrap"]');
      const progress = clamp01(model.progress ?? 0);
      if (wrap) {
        wrap.setAttribute('aria-valuenow', String(Math.round(progress * 100)));
        wrap.setAttribute('aria-valuetext', growthText);
      }
      const fill = this.hudLayer.querySelector('[data-hud="progress"]');
      if (fill) fill.style.transform = `scaleX(${progress.toFixed(4)})`;
    }

    const speedText = this.fmt(model.timeScale ?? GAME_CONFIG.timeScale.default, 2);
    setText('[data-hud="speed"]', speedText);
    const speedWrap = this.hudLayer.querySelector('[data-hud="speed-wrap"]');
    const speedLabel = this.t('hud.speedAria', { speed: speedText });
    speedWrap?.setAttribute('aria-label', speedLabel);
    speedWrap?.setAttribute('title', speedLabel);
    const slower = this.hudLayer.querySelector('[data-hud="slower"]');
    const faster = this.hudLayer.querySelector('[data-hud="faster"]');
    if (slower) slower.disabled = !model.canSlow;
    if (faster) faster.disabled = !model.canFast;

    if (this.debugMode && !this._debugDirty) {
      const massInput = this.hudLayer.querySelector('[data-debug="mass"]');
      const flowInput = this.hudLayer.querySelector('[data-debug="flow"]');
      if (massInput) massInput.value = this._debugNumber(model.mass ?? 0, 2);
      if (flowInput) {
        flowInput.value = this._debugNumber(
          model.timeScale ?? GAME_CONFIG.timeScale.default,
          2,
        );
      }
    }

    const telemetryPanel = this.hudLayer.querySelector('.telemetry');
    if (!telemetryPanel) return;
    const setTm = (key, text) => {
      const element = telemetryPanel.querySelector(`[data-tm="${key}"]`);
      if (element && element.textContent !== text) element.textContent = text;
    };
    setTm('x', this._coordinate(model.x));
    setTm('y', this._coordinate(model.y));
    setTm('speed', this.fmt(model.speed ?? 0, 1));
    setTm('vx', this._signed(model.vx ?? 0));
    setTm('vy', this._signed(model.vy ?? 0));
    setTm('mass', massText);
    setTm('radius', this.fmt(model.radius ?? 0, 1));
    setTm('ecosystem', String(model.ecosystemCount ?? 0));
    setTm('absorbed', String(model.absorbed ?? 0));
    setTm('sector', `${model.sectorX ?? 0}, ${model.sectorY ?? 0}`);
    setTm('time', this.i18n.formatTime(model.gameTime ?? 0));
    setTm('flow', `${this.fmt(model.timeScale ?? GAME_CONFIG.timeScale.default, 2)}×`);

    const speedRatio = clamp01((model.speed ?? 0) / Math.max(1, model.maxSpeed ?? 98));
    const speedBar = telemetryPanel.querySelector('[data-tm="speed-bar"]');
    if (speedBar) speedBar.style.transform = `scaleX(${speedRatio.toFixed(4)})`;

    const sectorDensity = clamp01(model.sectorDensity ?? 0);
    const sectorBar = telemetryPanel.querySelector('[data-tm="sector-bar"]');
    if (sectorBar) sectorBar.style.transform = `scaleX(${sectorDensity.toFixed(4)})`;
    const sectorReadout = telemetryPanel.querySelector('[data-tm="sector"]');
    sectorReadout?.setAttribute(
      'aria-label',
      this.t('telemetry.sectorAria', {
        x: model.sectorX ?? 0,
        y: model.sectorY ?? 0,
        percent: Math.round(sectorDensity * 100),
      }),
    );
    if (!telemetryPanel.classList.contains('is-collapsed')) {
      this._drawTelemetryMap(model);
    }
  }

  updateAim({ visible, x = 0, y = 0, engaged = false, invertAim = false }) {
    const cache = this.reticleCache;
    if (visible) {
      if (!cache.visible || cache.x !== x || cache.y !== y) {
        this.reticle.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
        cache.x = x;
        cache.y = y;
      }
      if (cache.engaged !== engaged) this.reticle.classList.toggle('is-engaged', engaged);
      if (cache.invertAim !== invertAim) this.reticle.classList.toggle('is-inverted', invertAim);
    }
    if (cache.visible !== visible) this.reticle.hidden = !visible;
    cache.visible = visible;
    cache.engaged = engaged;
    cache.invertAim = invertAim;
  }

  dismissTutorial() {
    this._tutorialDismiss();
  }

  showToast(message, duration = 2800) {
    if (!this.toastLayer || !message) return;
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastLayer.textContent = message;
    this.toastLayer.classList.add('is-visible');
    this.toastTimer = window.setTimeout(() => {
      this.toastTimer = null;
      this.toastLayer.classList.remove('is-visible');
    }, duration);
  }
}
