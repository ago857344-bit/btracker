import { browser } from '$app/environment';
import { getSupabase, supabaseConfigured } from '$lib/services/supabase';
import { currentUser } from '$lib/stores/auth';
import { get } from 'svelte/store';
import {
	HEALTHY_FOCUS_CAP_MINS,
	sanitizeDisplayName,
	type LeaderboardMe,
	type LeaderboardMetric,
	type LeaderboardPayload,
	type LeaderboardScope,
	type LeaderboardWindow
} from '$lib/state/leaderboard';

const CACHE_TTL_MS = 2 * 60 * 1000;
const VERIFIED_SESSION_KEY = 'btracker_active_verified_session_v1';
const HEARTBEAT_INTERVAL_MS = 60_000;
const MIN_VISIBILITY_HEARTBEAT_GAP_MS = 30_000;
const cache = new Map<string, { data: LeaderboardPayload; fetchedAt: number }>();

export function clearLeaderboardCache() {
	cache.clear();
}

function cacheKeyFor(
	scope: LeaderboardScope,
	window: LeaderboardWindow,
	metric: LeaderboardMetric
): string {
	const uid = browser ? get(currentUser)?.id ?? 'anon' : 'ssr';
	return `${uid}|${scope}|${window}|${metric}`;
}

export async function fetchLeaderboard(
	scope: LeaderboardScope = 'overall',
	window: LeaderboardWindow = 'week',
	metric: LeaderboardMetric = 'score',
	force = false
): Promise<{ data: LeaderboardPayload | null; error?: string; offline?: boolean }> {
	if (!browser) return { data: null };
	if (!supabaseConfigured) {
		return { data: null, error: 'Cloud sync is not configured.' };
	}

	const key = cacheKeyFor(scope, window, metric);
	const hit = cache.get(key);
	if (!force && hit && Date.now() - hit.fetchedAt < CACHE_TTL_MS) {
		return { data: hit.data };
	}

	if (typeof navigator !== 'undefined' && navigator.onLine === false) {
		return { data: hit?.data ?? null, offline: true, error: 'Offline — showing cached leaderboard.' };
	}

	const sb = getSupabase();
	if (!sb) return { data: null, error: 'Supabase client unavailable.' };

	try {
		const { data, error } = await sb.rpc('get_leaderboard', {
			p_scope: scope,
			p_window: window,
			p_metric: metric
		});
		if (error) {
			return { data: hit?.data ?? null, error: error.message };
		}
		const payload = (data as LeaderboardPayload) ?? {
			week_start: new Date().toISOString().slice(0, 10),
			total_players: 0,
			rows: [],
			me: null
		};
		cache.set(key, { data: payload, fetchedAt: Date.now() });
		return { data: payload };
	} catch (err) {
		return {
			data: hit?.data ?? null,
			error: err instanceof Error ? err.message : 'Could not load leaderboard.'
		};
	}
}

export async function updateLeaderboardProfile(patch: {
	displayName?: string;
	showOnLeaderboard?: boolean;
}): Promise<{ ok: boolean; profile?: LeaderboardMe; error?: string }> {
	const sb = getSupabase();
	if (!sb) return { ok: false, error: 'Sign in with cloud sync enabled to save leaderboard settings.' };

	let cleanName: string | null = null;
	if (patch.displayName !== undefined) {
		cleanName = sanitizeDisplayName(patch.displayName);
		if (cleanName.length < 2) {
			return { ok: false, error: 'Display name must be 2–28 letters, numbers, spaces, _, ., or -.' };
		}
	}

	try {
		const { data, error } = await sb.rpc('set_leaderboard_profile', {
			p_display_name: cleanName,
			p_show_on_leaderboard: patch.showOnLeaderboard ?? null
		});
		if (error) return { ok: false, error: error.message };
		const row = (data ?? {}) as {
			ok?: boolean;
			error?: string;
			display_name?: string;
			show_on_leaderboard?: boolean;
		};
		if (row.ok === false) {
			return { ok: false, error: row.error || 'Could not update leaderboard profile.' };
		}
		clearLeaderboardCache();
		return {
			ok: true,
			profile: {
				display_name: row.display_name ?? cleanName ?? 'Aspirant',
				show_on_leaderboard: row.show_on_leaderboard ?? patch.showOnLeaderboard ?? true,
				today_verified_mins: 0,
				flagged: false,
				total_questions: 0
			}
		};
	} catch (err) {
		return { ok: false, error: err instanceof Error ? err.message : 'Failed to update profile.' };
	}
}

// ── Server-Verified Focus Session Controller ────────────────────────────────
let activeSessionId: string | null = null;
let activeSessionOwnerId: string | null = null;
let sessionEpoch = 0;
type DesiredFocusState = 'active' | 'paused' | 'ended';
let pendingDesiredState: DesiredFocusState = 'ended';

function currentDesiredState(): DesiredFocusState {
	return pendingDesiredState;
}
let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
let lastHeartbeatSentAt = 0;
let visibilityBound = false;
let lastCapStatus: { todayVerifiedMins: number; capRemainingMins: number } | null = null;

function persistActiveSession(id: string | null, ownerId: string | null) {
	if (!browser) return;
	try {
		if (id && ownerId) {
			localStorage.setItem(VERIFIED_SESSION_KEY, JSON.stringify({ id, ownerId }));
		} else {
			localStorage.removeItem(VERIFIED_SESSION_KEY);
		}
	} catch {}
}

function readPersistedActiveSession(): { id: string; ownerId: string } | null {
	if (!browser) return null;
	try {
		const raw = localStorage.getItem(VERIFIED_SESSION_KEY);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as { id?: unknown; ownerId?: unknown } | null;
		if (typeof parsed?.id === 'string' && typeof parsed?.ownerId === 'string') {
			return { id: parsed.id, ownerId: parsed.ownerId };
		}
	} catch {}
	return null;
}

function ensureVisibilityListener() {
	if (!browser || visibilityBound || typeof document === 'undefined') return;
	visibilityBound = true;
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible' && activeSessionId && pendingDesiredState === 'active') {
			if (Date.now() - lastHeartbeatSentAt >= MIN_VISIBILITY_HEARTBEAT_GAP_MS) {
				void sendVerifiedHeartbeat();
			}
		}
	});
}

function startHeartbeatLoop() {
	clearHeartbeat();
	ensureVisibilityListener();
	heartbeatTimer = setInterval(() => {
		void sendVerifiedHeartbeat();
	}, HEARTBEAT_INTERVAL_MS);
}

function clearHeartbeat() {
	if (heartbeatTimer) {
		clearInterval(heartbeatTimer);
		heartbeatTimer = undefined;
	}
}

export function getVerifiedSessionCapStatus() {
	return lastCapStatus;
}

export function resetLeaderboardOnSignOut() {
	sessionEpoch += 1;
	pendingDesiredState = 'ended';
	clearHeartbeat();
	activeSessionId = null;
	activeSessionOwnerId = null;
	lastCapStatus = null;
	persistActiveSession(null, null);
	clearLeaderboardCache();
}

export async function getSignedInUserId(): Promise<string | null> {
	const sb = getSupabase();
	if (!sb) return null;
	if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
	try {
		const { data } = await sb.auth.getSession();
		return data.session?.user?.id ?? null;
	} catch {
		return null;
	}
}

/**
 * Restores a persisted verified focus session after a page reload so an active
 * timer keeps sending server heartbeats without dropping verified minutes.
 */
export async function restoreVerifiedFocusHeartbeat(timerRunning: boolean): Promise<void> {
	if (!browser) return;
	const saved = readPersistedActiveSession();
	if (!saved) return;
	const myEpoch = sessionEpoch;
	const uid = await getSignedInUserId();
	if (myEpoch !== sessionEpoch) return;
	if (!uid || uid !== saved.ownerId) {
		if (uid && uid !== saved.ownerId) persistActiveSession(null, null);
		return;
	}
	activeSessionId = saved.id;
	activeSessionOwnerId = saved.ownerId;
	if (timerRunning) {
		pendingDesiredState = 'active';
		startHeartbeatLoop();
		void sendVerifiedHeartbeat();
	} else {
		pendingDesiredState = 'paused';
		clearHeartbeat();
	}
}

/**
 * Non-blocking start of a server-verified focus session.
 * Silently no-ops in guest mode or offline so the local timer always works.
 * Uses sessionEpoch so rapid pause/stop while the RPC is in-flight never leaks heartbeats.
 */
export async function beginVerifiedFocusSession(
	subject: string | null | undefined,
	mode: 'pomodoro' | 'stopwatch' | 'deep-work' = 'pomodoro'
): Promise<void> {
	if (!browser) return;
	const sb = getSupabase();
	if (!sb) return;

	const myEpoch = ++sessionEpoch;
	pendingDesiredState = 'active';
	clearHeartbeat();
	activeSessionId = null;
	activeSessionOwnerId = null;
	persistActiveSession(null, null);

	const uid = await getSignedInUserId();
	if (!uid || myEpoch !== sessionEpoch || currentDesiredState() === 'ended') return;

	const safeSub = subject === 'P' || subject === 'C' || subject === 'M' ? subject : null;
	try {
		const { data, error } = await sb.rpc('start_focus_session', {
			p_subject: safeSub,
			p_mode: mode
		});
		if (error || !data) return;
		const res = data as {
			session_id?: string;
			today_verified_mins?: number;
			cap_remaining_mins?: number;
		};
		if (!res.session_id) return;

		// If user hit Stop/Reset/Switch before start_focus_session resolved, close immediately.
		if (myEpoch !== sessionEpoch || currentDesiredState() === 'ended') {
			void sb.rpc('end_focus_session', { p_session_id: res.session_id });
			return;
		}

		activeSessionId = res.session_id;
		activeSessionOwnerId = uid;
		persistActiveSession(res.session_id, uid);
		lastHeartbeatSentAt = Date.now();
		lastCapStatus = {
			todayVerifiedMins: Number(res.today_verified_mins ?? 0),
			capRemainingMins: Number(res.cap_remaining_mins ?? HEALTHY_FOCUS_CAP_MINS)
		};

		if (currentDesiredState() === 'paused') {
			void sb.rpc('pause_focus_session', { p_session_id: res.session_id });
			return;
		}
		startHeartbeatLoop();
	} catch {
		// Keep local timer unaffected on network issues.
	}
}

export async function sendVerifiedHeartbeat(): Promise<void> {
	if (!activeSessionId) return;
	const sb = getSupabase();
	if (!sb) return;
	if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
	lastHeartbeatSentAt = Date.now();
	try {
		const { data, error } = await sb.rpc('heartbeat_focus_session', {
			p_session_id: activeSessionId
		});
		if (error || !data) return;
		const res = data as { ok?: boolean; today_verified_mins?: number; cap_remaining_mins?: number };
		if (res.ok === false) return;
		lastCapStatus = {
			todayVerifiedMins: Number(res.today_verified_mins ?? 0),
			capRemainingMins: Number(res.cap_remaining_mins ?? HEALTHY_FOCUS_CAP_MINS)
		};
	} catch {}
}

export async function pauseVerifiedFocusSession(): Promise<void> {
	pendingDesiredState = 'paused';
	clearHeartbeat();
	const id = activeSessionId ?? readPersistedActiveSession()?.id ?? null;
	if (!id) return;
	const sb = getSupabase();
	if (!sb) return;
	try {
		await sb.rpc('pause_focus_session', { p_session_id: id });
	} catch {}
}

export async function resumeVerifiedFocusSession(
	fallbackSubject?: string | null,
	fallbackMode: 'pomodoro' | 'stopwatch' | 'deep-work' = 'pomodoro'
): Promise<void> {
	pendingDesiredState = 'active';
	let id = activeSessionId;
	if (!id) {
		const saved = readPersistedActiveSession();
		const uid = await getSignedInUserId();
		if (saved && uid && saved.ownerId === uid) {
			id = saved.id;
			activeSessionId = saved.id;
			activeSessionOwnerId = uid;
		}
	}
	if (!id) {
		// Session started offline or before persistence existed — open a fresh verified session.
		await beginVerifiedFocusSession(fallbackSubject, fallbackMode);
		return;
	}
	const sb = getSupabase();
	if (!sb) return;
	try {
		const { data, error } = await sb.rpc('resume_focus_session', { p_session_id: id });
		const ok = !error && (data as { ok?: boolean } | null)?.ok !== false;
		if (!ok) {
			await beginVerifiedFocusSession(fallbackSubject, fallbackMode);
			return;
		}
		lastHeartbeatSentAt = Date.now();
		startHeartbeatLoop();
	} catch {}
}

export async function endVerifiedFocusSession(): Promise<{
	verifiedMins: number;
	capHit: boolean;
} | null> {
	sessionEpoch += 1;
	pendingDesiredState = 'ended';
	clearHeartbeat();
	const saved = readPersistedActiveSession();
	const id = activeSessionId ?? saved?.id ?? null;
	activeSessionId = null;
	activeSessionOwnerId = null;
	persistActiveSession(null, null);
	if (!id) return null;
	const sb = getSupabase();
	if (!sb) return null;
	try {
		const { data, error } = await sb.rpc('end_focus_session', { p_session_id: id });
		if (error || !data) return null;
		const res = data as {
			ok?: boolean;
			verified_mins?: number;
			cap_hit?: boolean;
			today_verified_mins?: number;
		};
		if (res.ok === false) return null;
		clearLeaderboardCache();
		if (res.today_verified_mins !== undefined) {
			lastCapStatus = {
				todayVerifiedMins: Number(res.today_verified_mins),
				capRemainingMins: Math.max(0, HEALTHY_FOCUS_CAP_MINS - Number(res.today_verified_mins))
			};
		}
		return {
			verifiedMins: Number(res.verified_mins ?? 0),
			capHit: Boolean(res.cap_hit)
		};
	} catch {
		return null;
	}
}
