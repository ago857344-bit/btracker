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
    if (!audioCtx) {
        audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
    }
    if (audioCtx.state === 'suspended') audioCtx.resume();
    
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
