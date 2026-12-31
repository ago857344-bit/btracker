export type LeaderboardScope = 'overall' | 'P' | 'C' | 'M';
export type LeaderboardWindow = 'week' | 'season' | 'all';
export type LeaderboardMetric = 'score' | 'focus' | 'manual' | 'elo' | 'questions' | 'solved' | 'streak';

export const HEALTHY_FOCUS_FULL_MINS = 480; // 8 hours @ 1.0x
export const HEALTHY_FOCUS_CAP_MINS = 600; // 10 hours hard cap (0x beyond)
export const HEALTHY_QUESTIONS_CAP_PER_DAY = 250;
export const MAX_SINGLE_SESSION_MINS = 180; // 3 hours
export const MIN_VERIFIED_SESSION_MINS = 5;
export const MIN_ELO_RANK_QUESTIONS = 30;
export const MIN_ACTIVE_DAYS_7D = 2;

export interface LeaderboardRow {
	rank: number;
	user_id: string;
	display_name: string;
	avatar_seed: string;
	prestige_count: number;
	level: number;
	metric_value: number;
	avg_elo: number;
	elo_p: number;
	elo_c: number;
	elo_m: number;
	verified_focus_mins: number;
	manual_focus_mins?: number;
	today_verified_mins: number;
	today_manual_mins?: number;
	questions: number;
	best_streak: number;
	active_days: number;
	is_me: boolean;
}

export interface LeaderboardMe {
	display_name: string;
	show_on_leaderboard: boolean;
	today_verified_mins: number;
	today_manual_mins?: number;
	flagged: boolean;
	total_questions: number;
	recent_active_days?: number;
}

export interface LeaderboardPayload {
	week_start: string;
	total_players: number;
	rows: LeaderboardRow[];
	me: LeaderboardMe | null;
}

export interface FocusCreditResult {
	creditedMins: number;
	weightedScore: number;
	capHit: boolean;
	remainingMins: number;
}

/**
 * Mirrors public.btracker_credit_focus_mins in supabase/leaderboard.sql.
 * Full credit (1.0x) up to 8h/day, tapered (0.5x) from 8-10h, 0x past 10h.
 */
export function creditDailyFocusMins(alreadyTodayMins: number, addMins: number): FocusCreditResult {
	const start = Math.max(0, Math.floor(Number.isFinite(alreadyTodayMins) ? alreadyTodayMins : 0));
	const add = Math.max(0, Math.floor(Number.isFinite(addMins) ? addMins : 0));
	const end = Math.min(HEALTHY_FOCUS_CAP_MINS, start + add);
	const full = Math.max(0, Math.min(end, HEALTHY_FOCUS_FULL_MINS) - Math.min(start, HEALTHY_FOCUS_FULL_MINS));
	const half = Math.max(0, Math.min(end, HEALTHY_FOCUS_CAP_MINS) - Math.max(start, HEALTHY_FOCUS_FULL_MINS));
	const creditedMins = full + half;
	const weightedScore = full * 1.0 + half * 0.5;
	return {
		creditedMins,
		weightedScore,
		capHit: start + add >= HEALTHY_FOCUS_CAP_MINS,
		remainingMins: Math.max(0, HEALTHY_FOCUS_CAP_MINS - (start + creditedMins))
	};
}

export function weeklyConsistencyMultiplier(activeDays: number): number {
	if (activeDays >= 5) return 1.25;
	if (activeDays >= 3) return 1.1;
	return 1.0;
}

export function computeWeeklyScore(
	weightedFocusScore: number,
	cappedWeekQuestions: number,
	activeDays: number
): number {
	const safeFocus = Math.max(0, Number.isFinite(weightedFocusScore) ? weightedFocusScore : 0);
	const safeQs = Math.max(0, Math.floor(Number.isFinite(cappedWeekQuestions) ? cappedWeekQuestions : 0));
	const mult = weeklyConsistencyMultiplier(activeDays);
	return Math.round((safeFocus + safeQs * 2.0) * mult);
}

export function formatVerifiedDuration(mins: number): string {
	const safe = Math.max(0, Math.floor(mins || 0));
	const h = Math.floor(safe / 60);
	const m = safe % 60;
	if (h === 0) return `${m}m`;
	if (m === 0) return `${h}h`;
	return `${h}h ${m}m`;
}

export function formatMetricValue(metric: LeaderboardMetric, value: number): string {
	if (metric === 'focus' || metric === 'manual') return formatVerifiedDuration(value);
	if (metric === 'streak') return `${Math.max(0, Math.floor(value || 0))}d`;
	if (metric === 'elo') return `${Math.round(value || 0)}`;
	if (metric === 'questions' || metric === 'solved') return `${Math.max(0, Math.floor(value || 0))}`;
	return `${Math.round(value || 0)} pts`;
}

export function sanitizeDisplayName(raw: string): string {
	return raw.trim().replace(/[^a-zA-Z0-9 _.-]/g, '').slice(0, 28);
}

export function avatarHue(seed: string): number {
	let hash = 0;
	for (let i = 0; i < seed.length; i++) {
		hash = (hash * 31 + seed.charCodeAt(i)) | 0;
	}
	return Math.abs(hash) % 360;
}

export function initialsOf(name: string): string {
	const parts = name.trim().split(/[\s_.-]+/).filter(Boolean);
	if (parts.length === 0) return 'A';
	if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
	return (parts[0][0] + parts[1][0]).toUpperCase();
}
