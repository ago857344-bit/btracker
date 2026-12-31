import { writable, get, type Writable } from 'svelte/store';
import { browser } from '$app/environment';
import { tracker, hydration, updateTracker, recordFocus, celebration, type StopwatchReport } from '$lib/stores/tracker';
import { playChime } from '$lib/services/chime';
import { notifyUser } from '$lib/utils/notifications';
import { formatClock } from '$lib/state/dates';
import { DEFAULT_POMODORO } from '$lib/state/defaults';
import { applySessionBoost, setRolloverBlockProbe } from '$lib/stores/timer-bridge';
import {
	beginVerifiedFocusSession,
	endVerifiedFocusSession,
	pauseVerifiedFocusSession,
	restoreVerifiedFocusHeartbeat,
	resumeVerifiedFocusSession
} from '$lib/services/leaderboard';

function finishVerifiedWithToast() {
	void endVerifiedFocusSession().then((res) => {
		if (res?.capHit) {
			celebration.set('Daily leaderboard cap reached (10h) — great work, rest up for tomorrow!');
		}
	});
}

export type TimerTab = 'focus' | 'stopwatch' | 'short' | 'long';
export type TimerPhase = 'focus' | 'break';

export interface ActiveTimerSession {
	running: boolean;
	tab: TimerTab;
	phase: TimerPhase;
	subject: string | null;
	focusChapter: string;
	swChapter: string;
	swKind: 'questions' | 'theory' | 'revision';
	focusKind: 'questions' | 'theory' | 'revision';
	focusLen: number;
	shortLen: number;
	longLen: number;
	countdownEndsAt: number | null;
	countUpStartedAt: number | null;
	sessionStartedEpochMin: number;
	elapsed: number;
	remaining: number;
	activeLen: number;
	ringProgress: number;
	dialTime: string;
	sessionStarted: boolean;
	latestReport: StopwatchReport | null;
	reportOpen: boolean;
}

const STORAGE_KEY = 'btracker_active_timer_session';

const isTauriRuntime = () => browser && '__TAURI_INTERNALS__' in window;
// The floating HUD is a second webview mirroring the main window; it must never
// tick, persist, or log on its own or it would fork the session.
const isHudWindow = browser && new URLSearchParams(window.location.search).get('view') === 'compact-hud';

function createDefaultSession(): ActiveTimerSession {
	const focusLen = 25;
	return {
		running: false,
		tab: 'focus',
		phase: 'focus',
		subject: null,
		focusChapter: '',
		swChapter: '',
		swKind: 'questions',
		focusKind: 'questions',
		focusLen,
		shortLen: 5,
		longLen: 15,
		countdownEndsAt: null,
		countUpStartedAt: null,
		sessionStartedEpochMin: 0,
		elapsed: 0,
		remaining: focusLen * 60,
		activeLen: focusLen,
		ringProgress: 0,
		dialTime: formatClock(focusLen * 60),
		sessionStarted: false,
		latestReport: null,
		reportOpen: false
	};
}

function computeDerived(s: ActiveTimerSession): ActiveTimerSession {
	const baseLen = s.tab === 'focus' ? s.focusLen : s.tab === 'short' ? s.shortLen : s.longLen;
	// +5m can push a countdown past its configured length; keep activeLen in
	// sync with the extended session so ring progress and resets stay accurate.
	s.activeLen = s.tab === 'stopwatch' ? baseLen : Math.max(baseLen, Math.ceil(s.remaining / 60));
	s.ringProgress = s.tab === 'stopwatch'
		? (s.elapsed % 3600) / 3600
		: s.activeLen * 60 > 0 ? Math.max(0, Math.min(1, 1 - s.remaining / (s.activeLen * 60))) : 0;
	s.dialTime = s.tab === 'stopwatch' ? formatClock(s.elapsed) : formatClock(s.remaining);
	s.sessionStarted = s.running || s.elapsed > 0 || (s.tab !== 'stopwatch' && s.remaining < s.activeLen * 60);
	return s;
}

function loadSavedSession(): ActiveTimerSession {
	const def = createDefaultSession();
	if (!browser) return def;
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return def;
		const parsed = JSON.parse(raw);
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return def;
		const s: ActiveTimerSession = { ...def, ...parsed };
		if (!Number.isFinite(s.focusLen) || s.focusLen < 1) s.focusLen = def.focusLen;
		if (!Number.isFinite(s.shortLen) || s.shortLen < 1) s.shortLen = def.shortLen;
		if (!Number.isFinite(s.longLen) || s.longLen < 1) s.longLen = def.longLen;
		if (!Number.isFinite(s.elapsed) || s.elapsed < 0) s.elapsed = 0;
		if (!Number.isFinite(s.remaining) || s.remaining < 0) s.remaining = s.focusLen * 60;

		const now = Date.now();
		// Restore stopwatch
		if (s.tab === 'stopwatch' && s.countUpStartedAt != null) {
			if (s.running) {
				s.elapsed = Math.max(0, Math.round((now - s.countUpStartedAt) / 1000));
			}
		}
		// Restore countdown
		if (s.tab !== 'stopwatch' && s.countdownEndsAt != null && s.running) {
			const diffSeconds = Math.round((s.countdownEndsAt - now) / 1000);
			if (diffSeconds > 0) {
				s.remaining = diffSeconds;
			} else {
				// Expired while tab was closed: complete cleanly and log focus session if in focus phase
				const expiredAt = s.countdownEndsAt;
				s.running = false;
				s.countdownEndsAt = null;
				if (s.tab === 'focus' && s.phase === 'focus') {
					const completedLen = Math.max(s.focusLen, s.activeLen || s.focusLen);
					const activity = s.focusKind === 'questions' ? 'Focus · Questions' : s.focusKind === 'revision' ? 'Focus · Revision' : 'Focus · Theory';
					const startedEpochMin = s.sessionStartedEpochMin || Math.floor(expiredAt / 60000) - completedLen;
					const snap = { ...s, sessionStartedEpochMin: startedEpochMin };
					s.phase = 'break';
					s.remaining = s.shortLen * 60;
					queueMicrotask(() => {
						finishVerifiedWithToast();
						if (get(hydration) === 'ready') {
							logSession(completedLen, activity, snap);
						} else {
							let unsub: (() => void) | undefined;
							unsub = hydration.subscribe((status) => {
								if (status === 'ready') {
									unsub?.();
									logSession(completedLen, activity, snap);
								} else if (status === 'error') {
									unsub?.();
								}
							});
						}
						saveSession(get(timerSession));
					});
				} else if (s.tab === 'focus' && s.phase === 'break') {
					s.phase = 'focus';
					s.remaining = s.focusLen * 60;
				} else {
					s.remaining = s.activeLen * 60;
				}
			}
		}

		return computeDerived(s);
	} catch (e) {
		console.warn('Failed to restore active timer session:', e);
		return def;
	}
}

export const timerSession = writable<ActiveTimerSession>(loadSavedSession());

// Lets the tracker defer midnight rollover without importing this module.
setRolloverBlockProbe(() => {
	const session = get(timerSession);
	if (session.running || session.elapsed > 0) return true;
	return session.tab !== 'stopwatch' && session.remaining < session.activeLen * 60;
});

function saveSession(s: ActiveTimerSession) {
	if (!browser || isHudWindow) return;
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify({
			running: s.running,
			tab: s.tab,
			phase: s.phase,
			subject: s.subject,
			focusChapter: s.focusChapter,
			swChapter: s.swChapter,
			swKind: s.swKind,
			focusKind: s.focusKind,
			focusLen: s.focusLen,
			shortLen: s.shortLen,
			longLen: s.longLen,
			countdownEndsAt: s.countdownEndsAt,
			countUpStartedAt: s.countUpStartedAt,
			sessionStartedEpochMin: s.sessionStartedEpochMin,
			elapsed: s.elapsed,
			remaining: s.remaining
		}));
	} catch {}
}

let tickTimer: ReturnType<typeof setInterval> | undefined;
let tickWorker: Worker | null = null;
let tickWorkerUrl: string | null = null;
let visibilityBound = false;
let pendingCompleteTimer: ReturnType<typeof setTimeout> | undefined;

type TauriInvoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
let invokeTauri: TauriInvoke | null = null;
let lastTraySignature: string | null = null;

function trayTitle(s: ActiveTimerSession): string {
	const subject = s.subject ? ` · ${s.subject}` : '';
	if (s.tab === 'stopwatch') {
		return s.elapsed > 0 ? `⏱ ${s.dialTime}${subject}` : '';
	}
	// Idle at the top of a fresh interval — clear the menu bar text.
	if (!s.running && s.remaining >= s.activeLen * 60) return '';
	return `⏱ ${s.dialTime}${subject}`;
}

async function pushTrayStatus(s: ActiveTimerSession) {
	if (!isTauriRuntime() || isHudWindow) return;
	const title = trayTitle(s);
	const signature = `${title}|${s.running}`;
	if (signature === lastTraySignature) return;
	lastTraySignature = signature;
	try {
		if (!invokeTauri) {
			const core = await import('@tauri-apps/api/core');
			invokeTauri = core.invoke as TauriInvoke;
		}
		await invokeTauri('update_tray_status', { title, isRunning: s.running });
	} catch {
		lastTraySignature = null;
	}
}

function bindVisibilityResync() {
	if (!browser || isHudWindow || visibilityBound) return;
	visibilityBound = true;
	const resync = () => {
		if (get(timerSession).running) tick();
	};
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible') resync();
	});
	window.addEventListener('focus', resync);
}

function startTicking() {
	if (!browser || isHudWindow) return;
	stopTickWorker();
	if (tickTimer) {
		clearInterval(tickTimer);
		tickTimer = undefined;
	}
	bindVisibilityResync();
	// Web Worker intervals stay unthrottled in background browser tabs/windows.
	if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
		try {
			const url = URL.createObjectURL(
				new Blob(['let t=setInterval(()=>postMessage(0),250);onmessage=()=>clearInterval(t);'], {
					type: 'application/javascript'
				})
			);
			const worker = new Worker(url);
			tickWorker = worker;
			tickWorkerUrl = url;
			worker.onmessage = () => tick();
			return;
		} catch {}
	}
	tickTimer = setInterval(tick, 250);
}

function stopTickWorker() {
	if (tickWorker) {
		try {
			tickWorker.postMessage(1);
			tickWorker.terminate();
		} catch {}
		tickWorker = null;
	}
	if (tickWorkerUrl) {
		try { URL.revokeObjectURL(tickWorkerUrl); } catch {}
		tickWorkerUrl = null;
	}
}

function stopTicking() {
	stopTickWorker();
	if (tickTimer) {
		clearInterval(tickTimer);
		tickTimer = undefined;
	}
	if (pendingCompleteTimer) {
		clearTimeout(pendingCompleteTimer);
		pendingCompleteTimer = undefined;
	}
}

function shouldChime(kind: 'focus' | 'break') {
	const pom = get(tracker)?.pom || DEFAULT_POMODORO;
	if (pom.chime === 'both') return true;
	if (pom.chime === 'none') return false;
	return pom.chime === kind;
}

function logSession(minutes: number, activity: string, s: ActiveTimerSession) {
	recordFocus({
		startedEpochMinutes: s.sessionStartedEpochMin || Math.floor(Date.now() / 60000) - minutes,
		durationMinutes: minutes,
		activity,
		deadlineId: null,
		subject: s.subject,
		chapter: s.focusChapter || undefined
	});
	if (s.subject && s.focusChapter && minutes >= 5) {
		applySessionBoost(s.subject, s.focusChapter, minutes);
	}
	celebration.set(`${minutes} min focus logged!`);
}

function onCountdownComplete() {
	if (isHudWindow) return;
	pendingCompleteTimer = undefined;
	stopTicking();
	timerSession.update((s) => {
		s.running = false;
		s.countdownEndsAt = null;
		const pom = get(tracker)?.pom || DEFAULT_POMODORO;

		if (s.tab === 'focus' && s.phase === 'focus') {
			const completedMinutes = Math.max(s.focusLen, s.activeLen || s.focusLen);
			logSession(completedMinutes, s.focusKind === 'questions' ? 'Focus · Questions' : s.focusKind === 'revision' ? 'Focus · Revision' : 'Focus · Theory', s);
			finishVerifiedWithToast();
			if (shouldChime('focus')) playChime('up');
			if (typeof document !== 'undefined' && document.hidden) {
				notifyUser('🎯 Focus session complete!', {
					body: `Great job! ${completedMinutes} minutes of deep focus completed. Time for a break!`,
					tag: 'timer-complete'
				});
			}
			s.phase = 'break';
			s.remaining = s.shortLen * 60;
			if (pom.autoBrk) {
				s.countdownEndsAt = Date.now() + s.shortLen * 60 * 1000;
				s.running = true;
				startTicking();
			}
		} else if (s.tab === 'focus' && s.phase === 'break') {
			if (shouldChime('break')) playChime('down');
			if (typeof document !== 'undefined' && document.hidden) {
				notifyUser('☕ Break finished!', {
					body: 'Break is over. Ready to lock back into your study session?',
					tag: 'timer-complete'
				});
			}
			s.phase = 'focus';
			s.remaining = s.focusLen * 60;
			if (pom.autoFocus) {
				s.countdownEndsAt = Date.now() + s.focusLen * 60 * 1000;
				s.running = true;
				startTicking();
				void beginVerifiedFocusSession(s.subject, 'pomodoro');
			}
		} else {
			if (shouldChime('break')) playChime('down');
			if (typeof document !== 'undefined' && document.hidden) {
				notifyUser('☕ Break finished!', {
					body: s.tab === 'short' ? 'Short break finished.' : 'Long break finished.',
					tag: 'timer-complete'
				});
			}
			celebration.set(s.tab === 'short' ? 'Short break done!' : 'Long break done!');
			s.remaining = s.activeLen * 60;
		}

		computeDerived(s);
		saveSession(s);
		return s;
	});
}

function tick() {
	if (isHudWindow) return;
	const nowMs = Date.now();
	timerSession.update((s) => {
		if (!s.running) return s;

		if (s.tab === 'stopwatch') {
			const prevElapsed = s.elapsed;
			if (s.countUpStartedAt != null) {
				s.elapsed = Math.max(0, Math.round((nowMs - s.countUpStartedAt) / 1000));
			}
			if (s.elapsed !== prevElapsed) {
				computeDerived(s);
				saveSession(s);
			}
			return s;
		}

		if (s.countdownEndsAt != null) {
			const prevRemaining = s.remaining;
			s.remaining = Math.max(0, Math.round((s.countdownEndsAt - nowMs) / 1000));
			if (s.remaining !== prevRemaining || s.remaining === 0) {
				computeDerived(s);
			}
			if (s.remaining === 0) {
				s.running = false;
				s.countdownEndsAt = null;
				stopTicking();
				saveSession(s);
				pendingCompleteTimer = setTimeout(onCountdownComplete, 10);
			} else if (s.remaining !== prevRemaining) {
				saveSession(s);
			}
		}
		return s;
	});
}

function initTimer() {
	// Check if restored session should be running
	const initSession = get(timerSession);
	if (initSession.running) {
		startTicking();
	}
	if (initSession.tab === 'stopwatch' || (initSession.tab === 'focus' && initSession.phase === 'focus')) {
		void restoreVerifiedFocusHeartbeat(initSession.running);
	}

	if (typeof document !== 'undefined') {
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'visible') {
				// Background tabs throttle setInterval; tick immediately so expired
				// countdowns resolve and chime as soon as the screen unlocks.
				tick();
			}
		});
	}
}

if (browser && !isHudWindow) {
	initTimer();
}

// Every 1-second tick flows through this subscription, keeping the native tray
// title in sync with the Pomodoro countdown.
if (browser) {
	timerSession.subscribe((s) => {
		void pushTrayStatus(s);
	});
}

/* ---------------- Exported Controller Functions ---------------- */

export function primaryTimerAction() {
	const holder: {
		action:
			| { kind: 'start'; subject: string | null; mode: 'pomodoro' | 'stopwatch' }
			| { kind: 'resume'; subject: string | null; mode: 'pomodoro' | 'stopwatch' }
			| { kind: 'pause' }
			| null;
	} = { action: null };
	timerSession.update((s) => {
		if (s.tab === 'stopwatch') {
			if (s.running) {
				s.running = false;
				stopTicking();
				s.countUpStartedAt = null;
				holder.action = { kind: 'pause' };
			} else {
				const isFresh = s.elapsed === 0 && !s.sessionStartedEpochMin;
				s.sessionStartedEpochMin = s.sessionStartedEpochMin || Math.floor(Date.now() / 60000);
				s.countUpStartedAt = Date.now() - s.elapsed * 1000;
				s.running = true;
				startTicking();
				holder.action = isFresh
					? { kind: 'start', subject: s.subject, mode: 'stopwatch' }
					: { kind: 'resume', subject: s.subject, mode: 'stopwatch' };
			}
		} else {
			if (s.running) {
				s.running = false;
				stopTicking();
				s.countdownEndsAt = null;
				if (s.tab === 'focus' && s.phase === 'focus') holder.action = { kind: 'pause' };
			} else {
				const isFresh = !s.sessionStartedEpochMin;
				s.sessionStartedEpochMin = s.sessionStartedEpochMin || Math.floor(Date.now() / 60000);
				if (s.remaining <= 0) s.remaining = s.activeLen * 60;
				s.countdownEndsAt = Date.now() + s.remaining * 1000;
				s.running = true;
				startTicking();
				if (s.tab === 'focus' && s.phase === 'focus') {
					holder.action = isFresh
						? { kind: 'start', subject: s.subject, mode: 'pomodoro' }
						: { kind: 'resume', subject: s.subject, mode: 'pomodoro' };
				}
			}
		}
		computeDerived(s);
		saveSession(s);
		return s;
	});
	const action = holder.action;
	if (action) {
		if (action.kind === 'start') void beginVerifiedFocusSession(action.subject, action.mode);
		else if (action.kind === 'resume') void resumeVerifiedFocusSession(action.subject, action.mode);
		else void pauseVerifiedFocusSession();
	}
}

export function startFocusSession(minutes = 25) {
	if (!Number.isFinite(minutes)) return;
	stopTicking();
	let startedSubject: string | null = null;
	timerSession.update((s) => {
		const length = Math.max(1, Math.min(240, Math.round(minutes)));
		s.tab = 'focus';
		s.phase = 'focus';
		s.focusLen = length;
		s.remaining = length * 60;
		s.elapsed = 0;
		s.sessionStartedEpochMin = Math.floor(Date.now() / 60000);
		s.countdownEndsAt = Date.now() + length * 60 * 1000;
		s.running = true;
		startedSubject = s.subject;
		startTicking();
		computeDerived(s);
		saveSession(s);
		return s;
	});
	void beginVerifiedFocusSession(startedSubject, 'deep-work');
}

export function beginCountdown(seconds: number) {
	if (!Number.isFinite(seconds) || seconds <= 0) return;
	timerSession.update((s) => {
		const safeSecs = Math.max(1, Math.round(seconds));
		s.sessionStartedEpochMin = s.sessionStartedEpochMin || Math.floor(Date.now() / 60000);
		s.remaining = safeSecs;
		s.countdownEndsAt = Date.now() + safeSecs * 1000;
		s.running = true;
		startTicking();
		computeDerived(s);
		saveSession(s);
		return s;
	});
}

export function addFiveMinutes() {
	timerSession.update((s) => {
		if (s.tab === 'stopwatch') {
			// Fast-forward elapsed time while preserving the running anchor.
			if (s.countUpStartedAt != null) s.countUpStartedAt -= 300000;
			s.elapsed += 300;
			computeDerived(s);
			saveSession(s);
			return s;
		}

		s.remaining += 300;
		s.activeLen = Math.ceil(s.remaining / 60);
		if (s.countdownEndsAt != null) {
			s.countdownEndsAt += 300000;
		}
		computeDerived(s);
		saveSession(s);
		return s;
	});
}

export function stopSessionAction() {
	stopTicking();
	finishVerifiedWithToast();
	timerSession.update((s) => {
		s.running = false;
		s.countdownEndsAt = null;
		s.countUpStartedAt = null;

		if (s.tab === 'stopwatch') {
			if (s.elapsed >= 1) {
				s.latestReport = {
					sub: s.subject ?? 'X',
					kind: s.swKind,
					at: Date.now(),
					seconds: s.elapsed,
					done: 0,
					correct: 0,
					mistakes: 0
				};
				s.reportOpen = true;
			}
			s.elapsed = 0;
			s.sessionStartedEpochMin = 0;
		} else {
			if (s.tab === 'focus' && s.phase === 'focus') {
				const doneMinutes = Math.round(((s.activeLen * 60) - s.remaining) / 60);
				if (doneMinutes >= 1) {
					logSession(doneMinutes, s.focusKind === 'questions' ? 'Focus · Questions' : s.focusKind === 'revision' ? 'Focus · Revision' : 'Focus · Theory', s);
				}
			}
			s.sessionStartedEpochMin = 0;
			s.phase = 'focus';
			s.remaining = s.activeLen * 60;
			s.elapsed = 0;
		}

		computeDerived(s);
		saveSession(s);
		return s;
	});
}

export function resetTimerAction(skipLog = false) {
	stopTicking();
	if (skipLog) void endVerifiedFocusSession();
	else finishVerifiedWithToast();
	timerSession.update((s) => {
		s.running = false;
		s.countdownEndsAt = null;
		s.countUpStartedAt = null;

		if (!skipLog && s.tab === 'focus' && s.phase === 'focus') {
			const doneMinutes = Math.round(((s.activeLen * 60) - s.remaining) / 60);
			if (doneMinutes >= 1) {
				logSession(doneMinutes, s.focusKind === 'questions' ? 'Focus · Questions' : s.focusKind === 'revision' ? 'Focus · Revision' : 'Focus · Theory', s);
			}
		}

		s.sessionStartedEpochMin = 0;
		s.phase = 'focus';
		s.remaining = s.activeLen * 60;
		s.elapsed = 0;

		computeDerived(s);
		saveSession(s);
		return s;
	});
}

export function aiStart(subject: string, seconds: number, chapter: string, mode: 'timer' | 'stopwatch' = 'timer') {
	stopTicking();
	timerSession.update((s) => {
		s.running = false;
		s.countdownEndsAt = null;
		s.countUpStartedAt = null;
		s.subject = subject;
		s.sessionStartedEpochMin = Math.floor(Date.now() / 60000);

		if (mode === 'stopwatch') {
			s.tab = 'stopwatch';
			s.swChapter = chapter;
			s.elapsed = 0;
			s.countUpStartedAt = Date.now();
			s.running = true;
			startTicking();
		} else {
			const safeSeconds = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 25 * 60;
			s.tab = 'focus';
			s.phase = 'focus';
			s.focusChapter = chapter;
			s.focusLen = Math.max(1, Math.round(safeSeconds / 60));
			s.remaining = safeSeconds;
			s.countdownEndsAt = Date.now() + safeSeconds * 1000;
			s.running = true;
			startTicking();
		}

		computeDerived(s);
		saveSession(s);
		return s;
	});
	void beginVerifiedFocusSession(subject, mode === 'stopwatch' ? 'stopwatch' : 'deep-work');
}

export function switchTimerTab(next: TimerTab) {
	let endedFocus = false;
	timerSession.update((s) => {
		if (next === s.tab) return s;
		if (
			(s.tab === 'stopwatch' && (s.running || s.elapsed > 0 || s.sessionStartedEpochMin > 0)) ||
			(s.tab === 'focus' && s.phase === 'focus' && (s.running || s.sessionStartedEpochMin > 0))
		) {
			endedFocus = true;
		}
		if (s.running) {
			s.running = false;
			stopTicking();
			s.countdownEndsAt = null;
			s.countUpStartedAt = null;
		}

		if (s.tab === 'focus' && s.phase === 'focus') {
			const doneMinutes = Math.round(((s.activeLen * 60) - s.remaining) / 60);
			if (doneMinutes >= 1) {
				logSession(doneMinutes, s.focusKind === 'questions' ? 'Focus · Questions' : s.focusKind === 'revision' ? 'Focus · Revision' : 'Focus · Theory', s);
			}
		}

		s.tab = next;
		s.phase = 'focus';
		s.sessionStartedEpochMin = 0;
		s.remaining = (next === 'focus' ? s.focusLen : next === 'short' ? s.shortLen : s.longLen) * 60;
		s.elapsed = 0;

		computeDerived(s);
		saveSession(s);
		return s;
	});
	if (endedFocus) finishVerifiedWithToast();
}

export function setTimerSubject(sub: string | null) {
	timerSession.update((s) => {
		s.subject = sub;
		saveSession(s);
		return s;
	});
}

export function setFocusChapter(ch: string) {
	timerSession.update((s) => {
		s.focusChapter = ch;
		saveSession(s);
		return s;
	});
}

export function setSwChapter(ch: string) {
	timerSession.update((s) => {
		s.swChapter = ch;
		saveSession(s);
		return s;
	});
}

export function setSwKind(kind: 'questions' | 'theory' | 'revision') {
	timerSession.update((s) => {
		s.swKind = kind;
		saveSession(s);
		return s;
	});
}

export function setFocusKind(kind: 'questions' | 'theory' | 'revision') {
	timerSession.update((s) => {
		s.focusKind = kind;
		saveSession(s);
		return s;
	});
}

export function setPomodoroMinutes(minutes: number) {
	if (!Number.isFinite(minutes)) return;
	timerSession.update((s) => {
		if (s.running) return s;
		const mins = Math.max(1, Math.min(240, Math.round(minutes)));
		s.focusLen = mins;
		if (s.phase === 'focus') {
			s.remaining = mins * 60;
			s.countdownEndsAt = null;
		}
		updateTracker((st) => {
			if (!st.pom) st.pom = { ...DEFAULT_POMODORO };
			st.pom.focus = mins;
		});
		computeDerived(s);
		saveSession(s);
		return s;
	});
}

export function skipBreakAction() {
	timerSession.update((s) => {
		s.running = false;
		s.countdownEndsAt = null;
		s.phase = 'focus';
		s.remaining = s.focusLen * 60;
		s.activeLen = s.focusLen;
		s.ringProgress = 0;
		s.dialTime = formatClock(s.remaining);
		saveSession(s);
		return s;
	});
}

export function closeReportModal() {
	timerSession.update((s) => {
		s.reportOpen = false;
		s.latestReport = null;
		saveSession(s);
		return s;
	});
}

/* ---------------- Backwards Compatible globalTimer Store ---------------- */

export interface GlobalTimerState {
	running: boolean;
	remaining: number;
	elapsed: number;
	tab: TimerTab;
	phase: TimerPhase;
	subject: string | null;
	chapter: string;
	activeLen: number;
	ringProgress: number;
	dialTime: string;
	sessionStarted: boolean;
	toggle: () => void;
	addFive: () => void;
	stop: () => void;
	start: (subject: string, seconds: number, chapter: string, mode?: 'timer' | 'stopwatch') => void;
	setTime: (minutes: number) => void;
}

export interface GlobalTimerStore extends Writable<GlobalTimerState> {
	start: (subject: string, seconds: number, chapter: string, mode?: 'timer' | 'stopwatch') => void;
	toggle: () => void;
	addFive: () => void;
	stop: () => void;
	setTime: (minutes: number) => void;
}

const baseGlobalTimer = writable<GlobalTimerState>({
	running: false,
	remaining: 25 * 60,
	elapsed: 0,
	tab: 'focus',
	phase: 'focus',
	subject: null,
	chapter: '',
	activeLen: 25,
	ringProgress: 0,
	dialTime: '25:00',
	sessionStarted: false,
	toggle: primaryTimerAction,
	addFive: addFiveMinutes,
	stop: stopSessionAction,
	start: aiStart,
	setTime: setPomodoroMinutes
});

export const globalTimer: GlobalTimerStore = {
	subscribe: baseGlobalTimer.subscribe,
	set: baseGlobalTimer.set,
	update: baseGlobalTimer.update,
	start: aiStart,
	toggle: primaryTimerAction,
	addFive: addFiveMinutes,
	stop: stopSessionAction,
	setTime: setPomodoroMinutes
};

// Sync timerSession -> globalTimer
timerSession.subscribe((s) => {
	baseGlobalTimer.set({
		running: s.running,
		remaining: s.remaining,
		elapsed: s.elapsed,
		tab: s.tab,
		phase: s.phase,
		subject: s.subject,
		chapter: s.tab === 'stopwatch' ? s.swChapter : s.focusChapter,
		activeLen: s.activeLen,
		ringProgress: s.ringProgress,
		dialTime: s.dialTime,
		sessionStarted: s.sessionStarted,
		toggle: primaryTimerAction,
		addFive: addFiveMinutes,
		stop: stopSessionAction,
		start: aiStart,
		setTime: setPomodoroMinutes
	});
});
