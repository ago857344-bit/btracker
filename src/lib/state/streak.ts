import { addDaysKey, focusMinutesOn, todayKey } from '$lib/state/dates';
import type { TrackerState } from '$lib/types/tracker';

/**
 * Daily qualification helper: checks whether focus minutes on dayKey meet
 * the daily goal hours, OR questions solved in state.stat[dayKey] meet the daily question goal.
 */
export function isStreakDayMet(state: TrackerState, dayKey: string): boolean {
	const streakNeedMinutes = (state.meta?.streakGoalH || 1) * 60;
	if (focusMinutesOn(state.log, dayKey) >= streakNeedMinutes) return true;

	const statBucket = state.stat?.[dayKey];
	if (statBucket) {
		const solvedCount = Object.values(statBucket).reduce((sum: number, n) => sum + (Number(n) || 0), 0);
		const questionTarget = state.goals?.day?.q || 30;
		if (solvedCount >= questionTarget) return true;
	}

	return false;
}

export function calculateStreakDays(state: TrackerState): number {
	const studied = (key: string) => isStreakDayMet(state, key);

	const today = todayKey();
	const yesterday = addDaysKey(today, -1);
	const dayBeforeYesterday = addDaysKey(today, -2);

	const freezes = state.streakFreezes || { available: 2, usedDates: [] };
	const usedSet = new Set(freezes.usedDates || []);
	const canUseYesterdayFreeze = (freezes.available ?? 0) > 0 || usedSet.has(yesterday);

	let cursor: string;
	if (studied(today)) {
		cursor = today;
	} else {
		// Today is open / in progress.
		// Check yesterday:
		if (studied(yesterday)) {
			cursor = yesterday;
		} else {
			// Yesterday was missed.
			// Only an isolated missed day with an available or used streak freeze is protected!
			if (canUseYesterdayFreeze && studied(dayBeforeYesterday)) {
				// Single missed day (yesterday)! Shielded by streak freeze, streak preserved
				cursor = yesterday;
			} else {
				// 2 or more consecutive missed days or no freeze protection
				return 0;
			}
		}
	}

	let count = 0;
	let lastWasFrozen = false;

	while (count < 3650) {
		if (studied(cursor)) {
			count += 1;
			lastWasFrozen = false;
			cursor = addDaysKey(cursor, -1);
		} else {
			// Current cursor was missed.
			// Can it be bridged by a streak freeze?
			// Only an actual recorded freeze in usedDates (or yesterday with available freeze protection) bridges:
			const dayBefore = addDaysKey(cursor, -1);
			const isFrozenDay = usedSet.has(cursor) || (cursor === yesterday && canUseYesterdayFreeze);
			if (!lastWasFrozen && isFrozenDay && studied(dayBefore)) {
				// Missed day shielded by Streak Freeze!
				lastWasFrozen = true;
				count += 1; // Protected day maintains streak count
				cursor = dayBefore;
			} else {
				// 2 or more consecutive missed days or unfrozen missed day -> streak terminates!
				break;
			}
		}
	}

	return count;
}
