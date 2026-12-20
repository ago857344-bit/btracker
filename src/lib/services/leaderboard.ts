import { browser } from '$app/environment';
import { getSupabase, supabaseConfigured } from '$lib/services/supabase';
import {
	sanitizeDisplayName,
	type LeaderboardMe,
	type LeaderboardMetric,
	type LeaderboardPayload,
	type LeaderboardScope,
	type LeaderboardWindow
} from '$lib/state/leaderboard';

const CACHE_TTL_MS = 2 * 60 * 1000;
const cache = new Map<string, { data: LeaderboardPayload; fetchedAt: number }>();

export function clearLeaderboardCache() {
	cache.clear();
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

	const key = `${scope}|${window}|${metric}`;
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

	const cleanName = patch.displayName !== undefined ? sanitizeDisplayName(patch.displayName) : null;
	try {
		const { data, error } = await sb.rpc('set_leaderboard_profile', {
			p_display_name: cleanName && cleanName.length >= 2 ? cleanName : null,
			p_show_on_leaderboard: patch.showOnLeaderboard ?? null
		});
		if (error) return { ok: false, error: error.message };
		clearLeaderboardCache();
		const row = (data ?? {}) as {
			display_name?: string;
			show_on_leaderboard?: boolean;
		};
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
let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
let lastCapStatus: { todayVerifiedMins: number; capRemainingMins: number } | null = null;

function clearHeartbeat() {
	if (heartbeatTimer) {
		clearInterval(heartbeatTimer);
		heartbeatTimer = undefined;
	}
}

export function getVerifiedSessionCapStatus() {
	return lastCapStatus;
}

export async function isSignedInForVerifiedFocus(): Promise<boolean> {
	const sb = getSupabase();
	if (!sb) return false;
	if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
	try {
		const { data } = await sb.auth.getSession();
		return Boolean(data.session?.user?.id);
	} catch {
		return false;
	}
}

/**
 * Non-blocking start of a server-verified focus session.
 * Silently no-ops in guest mode or offline so the local timer always works.
 */
export async function beginVerifiedFocusSession(
	subject: string | null | undefined,
	mode: 'pomodoro' | 'stopwatch' | 'deep-work' = 'pomodoro'
): Promise<void> {
	if (!browser) return;
	const sb = getSupabase();
	if (!sb) return;
	if (!(await isSignedInForVerifiedFocus())) return;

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
		activeSessionId = res.session_id;
		lastCapStatus = {
			todayVerifiedMins: Number(res.today_verified_mins ?? 0),
			capRemainingMins: Number(res.cap_remaining_mins ?? 600)
		};
		clearHeartbeat();
		heartbeatTimer = setInterval(() => {
			void sendVerifiedHeartbeat();
		}, 60_000);
	} catch {
		// Keep local timer unaffected on network issues.
	}
}

export async function sendVerifiedHeartbeat(): Promise<void> {
	if (!activeSessionId) return;
	const sb = getSupabase();
	if (!sb) return;
	try {
		const { data, error } = await sb.rpc('heartbeat_focus_session', {
			p_session_id: activeSessionId
		});
		if (error || !data) return;
		const res = data as { today_verified_mins?: number; cap_remaining_mins?: number };
		lastCapStatus = {
			todayVerifiedMins: Number(res.today_verified_mins ?? 0),
			capRemainingMins: Number(res.cap_remaining_mins ?? 600)
		};
	} catch {}
}

export async function pauseVerifiedFocusSession(): Promise<void> {
	clearHeartbeat();
	if (!activeSessionId) return;
	const sb = getSupabase();
	if (!sb) return;
	try {
		await sb.rpc('pause_focus_session', { p_session_id: activeSessionId });
	} catch {}
}

export async function resumeVerifiedFocusSession(): Promise<void> {
	if (!activeSessionId) return;
	const sb = getSupabase();
	if (!sb) return;
	try {
		await sb.rpc('resume_focus_session', { p_session_id: activeSessionId });
		clearHeartbeat();
		heartbeatTimer = setInterval(() => {
			void sendVerifiedHeartbeat();
		}, 60_000);
	} catch {}
}

export async function endVerifiedFocusSession(): Promise<{
	verifiedMins: number;
	capHit: boolean;
} | null> {
	clearHeartbeat();
	const id = activeSessionId;
	activeSessionId = null;
	if (!id) return null;
	const sb = getSupabase();
	if (!sb) return null;
	try {
		const { data, error } = await sb.rpc('end_focus_session', { p_session_id: id });
		if (error || !data) return null;
		const res = data as { verified_mins?: number; cap_hit?: boolean; today_verified_mins?: number };
		clearLeaderboardCache();
		if (res.today_verified_mins !== undefined) {
			lastCapStatus = {
				todayVerifiedMins: Number(res.today_verified_mins),
				capRemainingMins: Math.max(0, 600 - Number(res.today_verified_mins))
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
