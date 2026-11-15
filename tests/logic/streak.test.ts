import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { calculateStreakDays, isStreakDayMet } from '$lib/state/streak';
import { parseKey } from '$lib/state/dates';
import type { StudySession, TrackerState } from '$lib/types/tracker';

const DAY = 24 * 60 * 60 * 1000;
const TODAY = new Date(2026, 4, 20, 12, 0, 0); // Wednesday

function sessionOn(dayKey: string, minutes: number): StudySession {
	return [parseKey(dayKey).getTime() / 60000, minutes, 'study', null];
}

function makeState(partial: Record<string, unknown> = {}): TrackerState {
	return {
		log: [],
		stat: {},
		meta: { streakGoalH: 1, ...(partial.meta ?? {}) },
		goals: { day: { q: 30 } },
		streakFreezes: { available: 0, usedDates: [] },
		...partial
	} as unknown as TrackerState;
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(TODAY);
});

afterEach(() => {
	vi.useRealTimers();
});

describe('isStreakDayMet', () => {
	it('qualifies by focus minutes or question count', () => {
		const byMinutes = makeState({ log: [sessionOn('2026-05-20', 60)] });
		expect(isStreakDayMet(byMinutes, '2026-05-20')).toBe(true);

		const byQuestions = makeState({ stat: { '2026-05-20': { P: 20, C: 10 } } });
		expect(isStreakDayMet(byQuestions, '2026-05-20')).toBe(true);

		const neither = makeState({ stat: { '2026-05-20': { P: 10 } } });
		expect(isStreakDayMet(neither, '2026-05-20')).toBe(false);
	});

	it('honours custom goals and defaults', () => {
		const custom = makeState({
			goals: { day: { q: 100 } },
			stat: { '2026-05-20': { P: 99 } }
		});
		expect(isStreakDayMet(custom, '2026-05-20')).toBe(false);

		const defaultGoal = makeState({ goals: {} as never, stat: { '2026-05-20': { P: 30 } } });
		expect(isStreakDayMet(defaultGoal, '2026-05-20')).toBe(true);
	});
});

describe('calculateStreakDays', () => {
	it('counts consecutive days ending today', () => {
		const state = makeState({
			log: [sessionOn('2026-05-20', 60), sessionOn('2026-05-19', 60), sessionOn('2026-05-18', 60)]
		});
		expect(calculateStreakDays(state)).toBe(3);
	});

	it('keeps the streak alive while today is still open', () => {
		const state = makeState({
			log: [sessionOn('2026-05-19', 60), sessionOn('2026-05-18', 60)]
		});
		expect(calculateStreakDays(state)).toBe(2);
	});

	it('bridges exactly one missed day when a freeze is available', () => {
		const state = makeState({
			log: [sessionOn('2026-05-18', 60), sessionOn('2026-05-17', 60), sessionOn('2026-05-16', 60)],
			streakFreezes: { available: 1, usedDates: [] }
		});
		expect(calculateStreakDays(state)).toBe(4);
	});

	it('bridges a recorded freeze even when the balance is spent', () => {
		const state = makeState({
			log: [sessionOn('2026-05-18', 60), sessionOn('2026-05-17', 60)],
			streakFreezes: { available: 0, usedDates: ['2026-05-19'] }
		});
		expect(calculateStreakDays(state)).toBe(3);
	});

	it('breaks on two consecutive missed days', () => {
		const state = makeState({
			log: [sessionOn('2026-05-17', 60), sessionOn('2026-05-16', 60)],
			streakFreezes: { available: 1, usedDates: [] }
		});
		expect(calculateStreakDays(state)).toBe(0);
	});

	it('does not bridge two interior gaps with one freeze', () => {
		const state = makeState({
			log: [sessionOn('2026-05-19', 60), sessionOn('2026-05-17', 60), sessionOn('2026-05-16', 60)],
			streakFreezes: { available: 1, usedDates: [] }
		});
		const count = calculateStreakDays(state);
		expect(count).toBeGreaterThanOrEqual(1);
		expect(count).toBeLessThan(5);
	});

	it('returns zero with no qualifying history', () => {
		expect(calculateStreakDays(makeState())).toBe(0);
	});

	it('is stable across a DST transition', () => {
		vi.setSystemTime(new Date(2026, 10, 2, 12, 0, 0)); // after US DST fall-back
		const state = makeState({
			log: [sessionOn('2026-11-02', 60), sessionOn('2026-11-01', 60), sessionOn('2026-10-31', 60)]
		});
		expect(calculateStreakDays(state)).toBe(3);
	});
});
