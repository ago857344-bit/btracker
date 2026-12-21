import { dayKeyOf, todayKey } from '$lib/state/dates';
import type { TrackerState } from '$lib/types/tracker';

export const MAX_FREEZES = 4;
export const STREAK_QUEST_STEP = 5;

export interface FreezeQuestStatus {
	available: number;
	full: boolean;
	streakQuest: {
		current: number;
		target: number;
		progressPct: number;
		claimable: boolean;
	};
	revisionQuest: {
		completedToday: number;
		dueRemaining: number;
		claimedToday: boolean;
		claimable: boolean;
	};
}

export function evaluateFreezeQuests(
	state: TrackerState,
	currentStreak: number,
	dueCount: number,
	today = todayKey()
): FreezeQuestStatus {
	const available = Math.max(0, Math.min(MAX_FREEZES, state.streakFreezes?.available ?? 2));
	const full = available >= MAX_FREEZES;

	const lastClaim = Math.max(0, state.streakFreezes?.lastFreezeClaimStreak ?? 0);
	const target = Math.floor(lastClaim / STREAK_QUEST_STEP) * STREAK_QUEST_STEP + STREAK_QUEST_STEP;
	const safeStreak = Math.max(0, currentStreak);
	const withinStep = safeStreak >= target ? STREAK_QUEST_STEP : safeStreak % STREAK_QUEST_STEP;
	const streakClaimable = !full && safeStreak >= STREAK_QUEST_STEP && safeStreak >= target;

	const items = Object.values(state.rev?.items ?? {});
	const completedToday = items.filter(
		(item) => typeof item?.last === 'number' && Number.isFinite(item.last) && dayKeyOf(new Date(item.last)) === today
	).length;
	const claimedToday = state.streakFreezes?.lastRevisionFreezeDay === today;
	const dueRemaining = Math.max(0, dueCount);
	const revisionClaimable = !full && !claimedToday && completedToday > 0 && dueRemaining === 0;

	return {
		available,
		full,
		streakQuest: {
			current: safeStreak,
			target,
			progressPct: safeStreak >= target ? 100 : Math.min(100, Math.round((withinStep / STREAK_QUEST_STEP) * 100)),
			claimable: streakClaimable
		},
		revisionQuest: {
			completedToday,
			dueRemaining,
			claimedToday,
			claimable: revisionClaimable
		}
	};
}
