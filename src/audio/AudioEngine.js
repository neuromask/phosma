/**
 * Procedural Web Audio soundscape for PHOSMA.
 *
 * No audio files, no network requests: a slow four-chord warm pad progression
 * with a shared generated convolution room, sparse soft star chimes, airy
 * ejection sounds and glass-like absorption tones.
 *
 * The AudioContext is never constructed before a user gesture. Every method
 * fails silently when audio is unavailable so gameplay is never blocked.
 */

const CHORD_SLOT = 13.0; // seconds between chord starts (old release overlaps new attack)
const CHORD_RELEASE = 18.0; // total envelope length of one chord
const MAX_SFX_VOICES = 28;

const PROGRESSION = [
  // D add9 — warm, open
  [38, 45, 50, 54, 57, 64],
  // B minor 7 — reflective
  [35, 42, 47, 54, 57, 62],
  // G major 7 — spacious
  [43, 50, 55, 59, 62, 66],
  // A suspended — unresolved and calm, leading home
  [45, 52, 57, 59, 64, 69],
];

// A gentle D-major pentatonic figure for the ejection "droplet". It shares
// its notes with the ambient progression, so repeated pulses stay consonant.
const EJECTION_SCALE = [293.66, 329.63, 369.99, 440.0, 493.88, 587.33];
const EJECTION_MELODY = [0, 2, 3, 1, 4, 2, 5, 1, 3, 4, 2, 0];

const midiToFreq = (midi) => 440 * 2 ** ((midi - 69) / 12);
const clamp01 = (value) => Math.min(1, Math.max(0, value));

export class AudioEngine {
  constructor(settings = {}) {
    this.settings = {
      masterVolume: 0.78,
      musicVolume: 0.55,
      sfxVolume: 0.7,
      muted: false,
      ...settings,
    };

    this.context = null;
    this.ready = false;
    this.failed = false;

    this.masterGain = null;
    this.musicGain = null;
    this.sfxGain = null;
    this.musicReverbSend = null;
    this.sfxReverbSend = null;

    this.noiseBuffer = null;
    this.nextChordTime = 0;
    this.chordIndex = 0;
    this.currentChord = PROGRESSION[0];
    this.chimeClock = 5.2;
    this.activeSfx = 0;
    this.lastEjectAt = -1;
    this.ejectionPitchIndex = 0;
    this.lastAbsorbAt = -1;
    this.lastUiAt = -1;
  }

  /** Update stored preferences; applied immediately when the graph exists. */
  setSettings(settings) {
    this.settings = {
      ...this.settings,
      masterVolume: clamp01(settings.masterVolume ?? this.settings.masterVolume),
      musicVolume: clamp01(settings.musicVolume ?? this.settings.musicVolume),
      sfxVolume: clamp01(settings.sfxVolume ?? this.settings.sfxVolume),
      muted: Boolean(settings.muted ?? this.settings.muted),
    };
    this._applyVolumes();
  }

  _applyVolumes() {
    if (!this.context || !this.masterGain) return;
    const now = this.context.currentTime;
    const master = this.settings.muted ? 0 : this.settings.masterVolume;
    this.masterGain.gain.setTargetAtTime(master, now, 0.07);
    this.musicGain.gain.setTargetAtTime(this.settings.musicVolume, now, 0.07);
    this.sfxGain.gain.setTargetAtTime(this.settings.sfxVolume, now, 0.04);
  }

  /**
   * Call from a real pointer/keyboard/button gesture. Safe to call repeatedly:
   * it only constructs the context once and resumes it if the browser
   * suspended it while the tab was in the background.
   */
  async unlock() {
    if (this.failed) return false;
    if (!this.ready) {
      if (!this._buildGraph()) return false;
    }
    try {
      if (this.context.state !== 'running') await this.context.resume();
    } catch {
      return false;
    }
    return this.context.state === 'running';
  }

  _buildGraph() {
    try {
      const Ctor = globalThis.AudioContext ?? globalThis.webkitAudioContext;
      if (!Ctor) {
        this.failed = true;
        return false;
      }

      const context = new Ctor({ latencyHint: 'playback' });
      this.context = context;

      const master = context.createGain();
      const compressor = context.createDynamicsCompressor();
      compressor.threshold.value = -18;
      compressor.knee.value = 18;
      compressor.ratio.value = 2.6;
      compressor.attack.value = 0.04;
      compressor.release.value = 0.4;
      master.connect(compressor);
      compressor.connect(context.destination);
      this.masterGain = master;

      const music = context.createGain();
      const sfx = context.createGain();
      music.connect(master);
      sfx.connect(master);
      this.musicGain = music;
      this.sfxGain = sfx;

      const impulse = this._makeImpulse(3.6, 2.7);
      const musicReverb = context.createConvolver();
      musicReverb.buffer = impulse;
      const sfxReverb = context.createConvolver();
      sfxReverb.buffer = impulse;

      const musicSend = context.createGain();
      const sfxSend = context.createGain();
      const musicWet = context.createGain();
      const sfxWet = context.createGain();
      musicSend.gain.value = 0.62;
      sfxSend.gain.value = 0.45;
      musicWet.gain.value = 0.46;
      sfxWet.gain.value = 0.38;

      musicSend.connect(musicReverb);
      musicReverb.connect(musicWet);
      musicWet.connect(music);
      sfxSend.connect(sfxReverb);
      sfxReverb.connect(sfxWet);
      sfxWet.connect(sfx);
      this.musicReverbSend = musicSend;
      this.sfxReverbSend = sfxSend;

      this.noiseBuffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
      const noise = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < noise.length; i += 1) noise[i] = Math.random() * 2 - 1;

      this.ready = true;
      this._applyVolumes();
      return true;
    } catch {
      this.failed = true;
      this.ready = false;
      return false;
    }
  }

  _makeImpulse(seconds, decay) {
    const context = this.context;
    const length = Math.floor(context.sampleRate * seconds);
    const buffer = context.createBuffer(2, length, context.sampleRate);

    for (let channel = 0; channel < 2; channel += 1) {
      const data = buffer.getChannelData(channel);
      let brown = 0;
      for (let i = 0; i < length; i += 1) {
        const white = Math.random() * 2 - 1;
        brown = brown * 0.76 + white * 0.24;
        const position = i / length;
        const fadeIn = Math.min(1, i / (context.sampleRate * 0.028));
        const fadeOut = Math.pow(1 - position, decay);
        data[i] = brown * fadeOut * fadeIn;
      }
    }
    return buffer;
  }

  /**
   * Real-time clock for the soundtrack. Music is scheduled slightly ahead,
   * and chords overlap rather than restart, so no hard musical edge is heard.
   */
  update(realDelta) {
    if (!this.ready || !this.context || this.context.state !== 'running') return;
    const context = this.context;
    const now = context.currentTime;

    if (this.nextChordTime === 0) this.nextChordTime = now + 0.18;
    if (this.nextChordTime < now - 0.5) this.nextChordTime = now + 0.22;

    while (this.nextChordTime < now + 2.2) {
      const chord = PROGRESSION[this.chordIndex % PROGRESSION.length];
      this._scheduleChord(chord, this.nextChordTime);
      this.currentChord = chord;
      this.chordIndex += 1;
      this.nextChordTime += CHORD_SLOT;
    }

    this.chimeClock -= Math.max(0, Math.min(realDelta, 0.1));
    if (this.chimeClock <= 0) {
      this.chimeClock = 8 + Math.random() * 8;
      this._scheduleChime(now + 0.08);
    }
  }

  _scheduleChord(notes, start) {
    const context = this.context;
    if (!context) return;

    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.55;
    filter.frequency.setValueAtTime(620, start);
    filter.frequency.linearRampToValueAtTime(780, start + 6);
    filter.frequency.linearRampToValueAtTime(480, start + CHORD_RELEASE);

    const envelope = context.createGain();
    envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.linearRampToValueAtTime(0.68, start + 4.4);
    envelope.gain.setValueAtTime(0.68, start + 11.3);
    envelope.gain.linearRampToValueAtTime(0.0001, start + CHORD_RELEASE);

    filter.connect(envelope);
    envelope.connect(this.musicGain);
    envelope.connect(this.musicReverbSend);

    for (let index = 0; index < notes.length; index += 1) {
      const frequency = midiToFreq(notes[index]);
      const sineGain = context.createGain();
      sineGain.gain.value = index === 0 ? 0.052 : 0.031;
      const sine = context.createOscillator();
      sine.type = 'sine';
      sine.frequency.setValueAtTime(frequency, start);
      sine.detune.setValueAtTime(-4 + (index % 2) * 8, start);
      sine.connect(sineGain);
      sineGain.connect(filter);
      sine.start(start);
      sine.stop(start + CHORD_RELEASE + 0.12);
      sine.onended = () => sine.disconnect();

      // A quiet triangle partner adds a little reed-like warmth without edge.
      const triangleGain = context.createGain();
      triangleGain.gain.value = 0.015;
      const triangle = context.createOscillator();
      triangle.type = 'triangle';
      triangle.frequency.setValueAtTime(frequency, start);
      triangle.detune.setValueAtTime(5 - (index % 2) * 9, start);
      triangle.connect(triangleGain);
      triangleGain.connect(filter);
      triangle.start(start);
      triangle.stop(start + CHORD_RELEASE + 0.12);
      triangle.onended = () => triangle.disconnect();
    }
  }

  _scheduleChime(when) {
    if (!this.context || !this.musicGain) return;
    const chord = this.currentChord;
    const choices = [chord[4] + 12, chord[5] + 12, chord[3] + 24];
    const note = choices[Math.floor(Math.random() * choices.length)];
    const second = choices[Math.floor(Math.random() * choices.length)];
    const filter = this.context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1650;
    filter.Q.value = 0.3;
    filter.connect(this.musicGain);
    filter.connect(this.musicReverbSend);

    const frequencies = [midiToFreq(note), midiToFreq(second)];
    frequencies.forEach((frequency, index) => {
      const gain = this.context.createGain();
      const start = when + index * 0.42;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(index === 0 ? 0.012 : 0.007, start + 0.5);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 3.6);
      const oscillator = this.context.createOscillator();
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(frequency, start);
      oscillator.connect(gain);
      gain.connect(filter);
      oscillator.start(start);
      oscillator.stop(start + 3.85);
      oscillator.onended = () => oscillator.disconnect();
    });
  }

  // -------------------------------------------------------------------------
  // Sound effects
  // -------------------------------------------------------------------------

  _canPlaySfx(minGap, now) {
    if (!this.ready || !this.context || this.context.state !== 'running') return false;
    if (this.activeSfx >= MAX_SFX_VOICES) return false;
    if (now - this.lastUiAt < 0.03) return false;
    if (now - this.lastSfxAt < minGap) return false;
    return true;
  }

  get lastSfxAt() {
    return this._lastSfxAt ?? -1;
  }

  set lastSfxAt(value) {
    this._lastSfxAt = value;
  }

  _track(source, nodes) {
    this.activeSfx += 1;
    source.addEventListener(
      'ended',
      () => {
        this.activeSfx = Math.max(0, this.activeSfx - 1);
        for (const node of nodes) {
          try {
            node.disconnect();
          } catch {
            // Already disconnected.
          }
        }
      },
      { once: true },
    );
  }

  _playSfxTone({
    frequency,
    glideTo = null,
    glideTime = 0.2,
    type = 'sine',
    when,
    attack = 0.03,
    hold = 0,
    release = 0.8,
    peak = 0.02,
    detune = 0,
  }) {
    const context = this.context;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const end = when + attack + hold + release;
    oscillator.type = type;
    oscillator.detune.value = detune;
    oscillator.frequency.setValueAtTime(frequency, when);
    if (glideTo !== null) {
      oscillator.frequency.exponentialRampToValueAtTime(glideTo, when + glideTime);
    }
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), when + attack);
    if (hold > 0) gain.gain.setValueAtTime(Math.max(0.0002, peak), when + attack + hold);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    oscillator.connect(gain);
    gain.connect(this.sfxGain);
    gain.connect(this.sfxReverbSend);
    oscillator.start(when);
    oscillator.stop(end + 0.05);
    this._track(oscillator, [oscillator, gain]);
    return { oscillator, gain };
  }

  /**
   * A tuned, airy droplet: a soft pentatonic pluck with a quiet breath and a
   * warm low body. Its notes belong to the ambient harmony, making repeated
   * pulses feel like part of the music instead of a mechanical click.
   */
  playEject() {
    const now = this.ready ? this.context.currentTime : 0;
    if (!this._canPlaySfx(0.115, now)) return;
    this.lastSfxAt = now;
    this.lastEjectAt = now;

    const context = this.context;
    const when = now + 0.006;
    const noteIndex =
      EJECTION_MELODY[this.ejectionPitchIndex % EJECTION_MELODY.length];
    this.ejectionPitchIndex += 1;
    const base = EJECTION_SCALE[noteIndex];
    const detune = (Math.random() - 0.5) * 4;

    // Tuned droplet body: mostly sine, with a very quiet octave underneath.
    this._playSfxTone({
      frequency: base,
      type: 'sine',
      when,
      attack: 0.028,
      release: 0.62 + Math.random() * 0.12,
      peak: 0.018,
      detune,
    });
    this._playSfxTone({
      frequency: base * 0.5,
      type: 'sine',
      when: when + 0.004,
      attack: 0.04,
      release: 0.48,
      peak: 0.0085,
      detune: detune * 0.6,
    });
    this._playSfxTone({
      frequency: base * 1.5,
      type: 'sine',
      when: when + 0.012,
      attack: 0.045,
      release: 0.38,
      peak: 0.0046,
    });
    this._playSfxTone({
      frequency: base,
      type: 'triangle',
      when,
      attack: 0.034,
      release: 0.24,
      peak: 0.0028,
      detune: detune + 3,
    });

    // Soft, slower-opening breath: low band, low-passed, never a click.
    const source = context.createBufferSource();
    source.buffer = this.noiseBuffer;
    const filterA = context.createBiquadFilter();
    filterA.type = 'bandpass';
    filterA.Q.value = 0.55;
    const air = 350 + Math.random() * 80;
    filterA.frequency.setValueAtTime(air, when);
    filterA.frequency.exponentialRampToValueAtTime(air * 0.72, when + 0.26);
    const filterB = context.createBiquadFilter();
    filterB.type = 'lowpass';
    filterB.frequency.setValueAtTime(1150, when);
    filterB.frequency.exponentialRampToValueAtTime(700, when + 0.26);
    filterB.Q.value = 0.3;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, when);
    gain.gain.linearRampToValueAtTime(0.0125, when + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.29);
    source.connect(filterA);
    filterA.connect(filterB);
    filterB.connect(gain);
    gain.connect(this.sfxGain);
    gain.connect(this.sfxReverbSend);
    const offset = Math.random() * Math.max(0, this.noiseBuffer.duration - 0.34);
    source.start(when, offset, 0.32);
    source.stop(when + 0.33);
    this._track(source, [source, filterA, filterB, gain]);

    // A barely-there low body: breath, not thump.
    this._playSfxTone({
      frequency: 148 + Math.random() * 8,
      glideTo: 112,
      glideTime: 0.22,
      type: 'sine',
      when,
      attack: 0.055,
      release: 0.24,
      peak: 0.0045,
    });
  }

  /** Glassy, warm harmonics whose register follows the absorbed mass. */
  playAbsorb(mass) {
    const now = this.ready ? this.context.currentTime : 0;
    if (!this._canPlaySfx(0.13, now)) return;
    this.lastSfxAt = now;
    this.lastAbsorbAt = now;

    const amount = clamp01(Math.log(1 + Math.max(0.1, mass)) / Math.log(121));
    const fundamental = 640 - amount * 390;
    const duration = 1.45 + amount * 0.9;
    const when = now + 0.01;

    this._playSfxTone({
      frequency: fundamental,
      when,
      attack: 0.035,
      release: duration,
      peak: 0.027,
    });
    this._playSfxTone({
      frequency: fundamental * 1.498,
      when: when + 0.013,
      attack: 0.045,
      release: duration * 0.78,
      peak: 0.0105,
    });
    this._playSfxTone({
      frequency: fundamental * 2.0,
      when: when + 0.018,
      attack: 0.04,
      release: duration * 0.56,
      peak: 0.0072,
    });
    this._playSfxTone({
      frequency: fundamental * 2.994,
      type: 'triangle',
      when: when + 0.02,
      attack: 0.05,
      release: duration * 0.33,
      peak: 0.0018,
    });
  }

  playGrowth(mass) {
    const now = this.ready ? this.context.currentTime : 0;
    if (!this._canPlaySfx(0.16, now)) return;
    this.lastSfxAt = now;
    const amount = clamp01(Math.log(1 + Math.max(0.1, mass)) / Math.log(121));
    const fundamental = 246 + amount * 110;
    const when = now + 0.015;
    this._playSfxTone({
      frequency: fundamental,
      when,
      attack: 0.16,
      hold: 0.06,
      release: 1.15,
      peak: 0.017,
    });
    this._playSfxTone({
      frequency: fundamental * 1.5,
      when: when + 0.13,
      attack: 0.18,
      hold: 0.05,
      release: 1.3,
      peak: 0.013,
    });
  }

  playRespawn() {
    const now = this.ready ? this.context.currentTime : 0;
    if (!this._canPlaySfx(0.2, now)) return;
    this.lastSfxAt = now;
    const when = now + 0.03;
    [329.63, 440, 587.33].forEach((frequency, index) => {
      this._playSfxTone({
        frequency,
        when: when + index * 0.15,
        attack: 0.18,
        release: 1.7,
        peak: 0.0155,
      });
    });
  }

  playVictory() {
    const now = this.ready ? this.context.currentTime : 0;
    if (!this._canPlaySfx(0.3, now)) return;
    this.lastSfxAt = now;
    const when = now + 0.06;
    const notes = [293.66, 369.99, 440.0, 587.33, 739.99, 880.0];
    notes.forEach((frequency, index) => {
      this._playSfxTone({
        frequency,
        when: when + index * 0.24,
        attack: 0.16,
        hold: 0.12,
        release: 2.6,
        peak: index < 2 ? 0.022 : 0.017,
      });
      this._playSfxTone({
        frequency: frequency * 2,
        when: when + index * 0.24 + 0.025,
        attack: 0.2,
        release: 1.7,
        peak: 0.0055,
      });
    });
  }

  playDefeat() {
    const now = this.ready ? this.context.currentTime : 0;
    if (!this._canPlaySfx(0.3, now)) return;
    this.lastSfxAt = now;
    const when = now + 0.04;
    [185.0, 155.56, 123.47].forEach((frequency, index) => {
      this._playSfxTone({
        frequency,
        glideTo: frequency * 0.94,
        glideTime: 2.1,
        when: when + index * 0.38,
        attack: 0.12,
        release: 2.6,
        peak: 0.026,
      });
      this._playSfxTone({
        frequency: frequency * 0.5,
        when: when + index * 0.38,
        attack: 0.18,
        release: 2.8,
        peak: 0.016,
      });
    });
  }

  /** A barely-there tactile confirmation for interface buttons. */
  playUi() {
    const now = this.ready ? this.context.currentTime : 0;
    if (!this.ready || this.context.state !== 'running') return;
    if (now - this.lastUiAt < 0.045) return;
    this.lastUiAt = now;
    const when = now + 0.006;
    this._playSfxTone({
      frequency: 294,
      when,
      attack: 0.018,
      release: 0.14,
      peak: 0.008,
    });
  }
}
