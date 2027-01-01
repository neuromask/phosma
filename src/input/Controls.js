/**
 * Unified pointer (mouse, pen, touch) and keyboard input.
 *
 * Controls only reports raw intent. It never changes physics, camera or UI;
 * Game decides what an action means in the current phase.
 */
export class Controls {
  constructor(canvas, { onKey = null, onGesture = null } = {}) {
    this.canvas = canvas;
    this.onKey = onKey;
    this.onGesture = onGesture;
    this.enabled = false;
    this.pressPending = false;
    this.pointer = {
      id: null,
      type: 'mouse',
      screenX: 0,
      screenY: 0,
      inside: false,
      engaged: false,
    };

    this._onPointerDown = this._onPointerDown.bind(this);
    this._onPointerMove = this._onPointerMove.bind(this);
    this._onPointerUp = this._onPointerUp.bind(this);
    this._onPointerCancel = this._onPointerCancel.bind(this);
    this._onPointerEnter = this._onPointerEnter.bind(this);
    this._onPointerLeave = this._onPointerLeave.bind(this);
    this._onContextMenu = this._onContextMenu.bind(this);
    this._onKeyDown = this._onKeyDown.bind(this);
    this._onBlur = this._onBlur.bind(this);

    canvas.addEventListener('pointerdown', this._onPointerDown, { passive: false });
    canvas.addEventListener('pointermove', this._onPointerMove, { passive: false });
    canvas.addEventListener('pointerup', this._onPointerUp, { passive: false });
    canvas.addEventListener('pointercancel', this._onPointerCancel, { passive: false });
    canvas.addEventListener('pointerenter', this._onPointerEnter, { passive: false });
    canvas.addEventListener('pointerleave', this._onPointerLeave, { passive: false });
    canvas.addEventListener('contextmenu', this._onContextMenu);
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('blur', this._onBlur);
  }

  setEnabled(enabled) {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    if (!enabled) this.release();
  }

  /** Consume a press even if it ended before the next animation frame. */
  takePress() {
    const pending = this.pressPending;
    this.pressPending = false;
    return pending;
  }

  _updatePosition(event) {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.screenX = event.clientX - rect.left;
    this.pointer.screenY = event.clientY - rect.top;
  }

  _onPointerDown(event) {
    this.onGesture?.();
    if (!this.enabled) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (this.pointer.engaged && this.pointer.id !== event.pointerId) return;

    // A click on the playfield returns keyboard intent to the game even when a
    // HUD button (for example the telemetry toggle) was focused before aiming.
    if (typeof document !== 'undefined') {
      const active = document.activeElement;
      if (active && typeof active.blur === 'function') active.blur();
    }

    this._updatePosition(event);
    this.pointer.id = event.pointerId;
    this.pointer.type = event.pointerType || 'mouse';
    this.pointer.inside = true;
    this.pointer.engaged = true;
    this.pressPending = true;

    try {
      this.canvas.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is a convenience, not a requirement.
    }
    event.preventDefault();
  }

  _onPointerMove(event) {
    if (event.pointerType === 'mouse') {
      this._updatePosition(event);
      this.pointer.inside = true;
      if (!this.pointer.engaged) this.pointer.type = 'mouse';
      if (this.pointer.engaged && this.pointer.id === null) this.pointer.id = event.pointerId;
      return;
    }
    if (this.pointer.engaged && event.pointerId === this.pointer.id) {
      this._updatePosition(event);
      event.preventDefault();
    }
  }

  _onPointerUp(event) {
    this.onGesture?.();
    if (!this.pointer.engaged || event.pointerId !== this.pointer.id) return;
    this.pointer.engaged = false;
    this.pointer.inside = event.pointerType === 'mouse';
    if (event.pointerType !== 'mouse') this.pointer.id = null;
    try {
      if (this.canvas.hasPointerCapture?.(event.pointerId)) {
        this.canvas.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Capture may already have been lost.
    }
    event.preventDefault();
  }

  _onPointerCancel(event) {
    if (this.pointer.engaged && event.pointerId === this.pointer.id) {
      this.release();
    }
  }

  _onPointerEnter(event) {
    this._updatePosition(event);
    this.pointer.inside = true;
    if (!this.pointer.engaged) this.pointer.type = event.pointerType || 'mouse';
  }

  _onPointerLeave(event) {
    if (event.pointerType === 'mouse' && !this.pointer.engaged) {
      this.pointer.inside = false;
    }
  }

  _onContextMenu(event) {
    event.preventDefault();
  }

  _onKeyDown(event) {
    const target =
      event.target && event.target.nodeType === 1
        ? event.target.closest('button, input, select, textarea, a, [role="button"]')
        : null;
    const textEntry = Boolean(
      event.target?.matches?.('input, textarea, select, [contenteditable="true"]'),
    );

    // Let focused controls handle Space/Enter/R-type shortcuts themselves.
    // PageDown is the hidden debug entry point and still works when a game
    // button has focus, but never while typing into a field.
    if (target && event.code !== 'Escape') {
      if (event.code !== 'PageDown' || textEntry) return;
    }
    if (event.repeat) return;

    let action = null;
    switch (event.code) {
      case 'KeyQ':
        action = 'slower';
        break;
      case 'KeyE':
        action = 'faster';
        break;
      case 'Space':
      case 'KeyP':
        action = 'pause';
        break;
      case 'KeyR':
        action = 'restart';
        break;
      case 'Escape':
        action = 'escape';
        break;
      case 'PageDown':
        action = 'debug';
        break;
      default:
        return;
    }

    this.onGesture?.();
    if (event.code === 'Space' || event.code === 'PageDown') event.preventDefault();
    this.onKey?.(action, event);
  }

  _onBlur() {
    this.release();
  }

  release() {
    const wasEngaged = this.pointer.engaged;
    const pointerId = this.pointer.id;
    this.pointer.engaged = false;
    this.pressPending = false;
    if (this.pointer.type !== 'mouse') {
      this.pointer.inside = false;
      this.pointer.id = null;
    }
    if (wasEngaged && pointerId !== null) {
      try {
        if (this.canvas.hasPointerCapture?.(pointerId)) {
          this.canvas.releasePointerCapture(pointerId);
        }
      } catch {
        // The browser may already have released capture.
      }
    }
  }

  destroy() {
    this.release();
    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    this.canvas.removeEventListener('pointermove', this._onPointerMove);
    this.canvas.removeEventListener('pointerup', this._onPointerUp);
    this.canvas.removeEventListener('pointercancel', this._onPointerCancel);
    this.canvas.removeEventListener('pointerenter', this._onPointerEnter);
    this.canvas.removeEventListener('pointerleave', this._onPointerLeave);
    this.canvas.removeEventListener('contextmenu', this._onContextMenu);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('blur', this._onBlur);
  }
}
