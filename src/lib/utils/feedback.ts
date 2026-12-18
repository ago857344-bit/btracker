import { get } from 'svelte/store';
import { tracker } from '$lib/stores/tracker';
import { browser } from '$app/environment';

function vibrate(pattern: number | number[]) {
    if (!browser || !navigator.vibrate) return;
    try { navigator.vibrate(pattern); } catch (e) {}
}

/** Haptic pulse that honours the user's haptics preference. */
export function haptic(pattern: number | number[] = 10) {
    const state = get(tracker);
    if (state.ui.haptics === false) return;
    vibrate(pattern);
}

// Simple oscillator beep for micro-UI sounds
let audioCtx: AudioContext | null = null;

function playOsc(freq: number, type: OscillatorType, duration: number, vol = 0.05) {
    if (!browser) return;
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
        if (!audioCtx || audioCtx.state === 'closed') {
            audioCtx = new Ctor();
        }
        if (audioCtx.state === 'suspended') {
            void audioCtx.resume().catch(() => {});
        }

        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.5, audioCtx.currentTime + duration);

        gain.gain.setValueAtTime(vol, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);

        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start();
        osc.stop(audioCtx.currentTime + duration);
    } catch {}
}

export function playTick() { playOsc(800, 'sine', 0.05, 0.03); }
export function playPop() { playOsc(400, 'sine', 0.08, 0.05); }
export function playSuccess() {
    playOsc(600, 'sine', 0.1, 0.05);
    setTimeout(() => playOsc(800, 'sine', 0.15, 0.05), 100);
}

export function uiClick() {
    const state = get(tracker);
    if (state.ui.haptics !== false) haptic(10);
    if (state.ui.sounds !== false) playTick();
}

export function uiSuccess() {
    const state = get(tracker);
    if (state.ui.haptics !== false) haptic([15, 50, 20]);
    if (state.ui.sounds !== false) playSuccess();
}

export function uiPop() {
    const state = get(tracker);
    if (state.ui.haptics !== false) haptic(20);
    if (state.ui.sounds !== false) playPop();
}

/* ------------------------------------------------------------------ *
 * Bento Studio glass cues — subtle sweeps + haptic ticks for builder
 * interactions. Volumes stay in the 0.012–0.03 range.
 * ------------------------------------------------------------------ */

export type GlassCue =
    | 'enter-edit'
    | 'exit-edit'
    | 'thumb'
    | 'pickup'
    | 'insert'
    | 'drop'
    | 'span'
    | 'lock'
    | 'remove'
    | 'detent';

interface CueDef {
    haptic: number | number[];
    from: number;
    to: number;
    duration: number;
    vol: number;
    type?: OscillatorType;
    overtone?: number;
}

const GLASS_CUES: Record<Exclude<GlassCue, 'span'>, CueDef> = {
    'enter-edit': { haptic: [8, 30, 12], from: 520, to: 780, duration: 0.065, vol: 0.025 },
    'exit-edit': { haptic: 10, from: 660, to: 440, duration: 0.055, vol: 0.02 },
    thumb: { haptic: 6, from: 920, to: 640, duration: 0.028, vol: 0.018 },
    pickup: { haptic: 16, from: 340, to: 510, duration: 0.05, vol: 0.03 },
    insert: { haptic: 5, from: 1100, to: 880, duration: 0.018, vol: 0.012 },
    drop: { haptic: [12, 20, 8], from: 480, to: 260, duration: 0.06, vol: 0.03, overtone: 960 },
    lock: { haptic: [10, 25, 10], from: 1200, to: 1080, duration: 0.022, vol: 0.02, type: 'triangle' },
    remove: { haptic: [14, 35, 8], from: 420, to: 190, duration: 0.075, vol: 0.025 },
    detent: { haptic: 8, from: 260, to: 160, duration: 0.04, vol: 0.02 }
};

const SPAN_PITCH = { 1: 700, 2: 820, 3: 940 } as const;
let lastInsertCueAt = 0;

function sweepOsc(from: number, to: number, duration: number, vol: number, type: OscillatorType, delay = 0) {
    if (!browser) return;
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
        if (!audioCtx || audioCtx.state === 'closed') audioCtx = new Ctor();
        if (audioCtx.state === 'suspended') void audioCtx.resume().catch(() => {});
        const start = audioCtx.currentTime + delay;
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(from, start);
        osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), start + duration);
        gain.gain.setValueAtTime(vol, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(start);
        osc.stop(start + duration + 0.01);
    } catch {}
}

/** Play a builder cue honoring the user's haptics/sounds preferences. */
export function glassCue(cue: GlassCue, options: { step?: 1 | 2 | 3 } = {}) {
    const state = get(tracker);
    const haptics = state.ui.haptics !== false;
    const sounds = state.ui.sounds !== false;
    if (!haptics && !sounds) return;

    if (cue === 'insert') {
        const now = Date.now();
        if (now - lastInsertCueAt < 70) return;
        lastInsertCueAt = now;
    }

    const def: CueDef =
        cue === 'span'
            ? { haptic: 8, from: SPAN_PITCH[options.step ?? 2], to: SPAN_PITCH[options.step ?? 2] * 0.92, duration: 0.03, vol: 0.018 }
            : GLASS_CUES[cue];

    if (haptics) vibrate(def.haptic);
    if (!sounds) return;
    sweepOsc(def.from, def.to, def.duration, def.vol, def.type ?? 'sine');
    if (def.overtone) sweepOsc(def.overtone, def.overtone * 0.98, 0.03, def.vol * 0.6, 'sine', def.duration * 0.6);
}
