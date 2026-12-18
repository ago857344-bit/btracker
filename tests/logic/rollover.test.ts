import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { checkDayRollover, hydration, tracker } from '$lib/stores/tracker';
import { createInitialTrackerState } from '$lib/state/defaults';
import { addDaysKey, todayKey } from '$lib/state/dates';
import type { HomeworkItem } from '$lib/types/tracker';

function task(id: string, due: string, overrides: Partial<HomeworkItem> = {}): HomeworkItem {
	return { id, title: id, kind: 'task', due, done: false, ...overrides };
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() });
	hydration.set('ready');
});

afterEach(() => {
	vi.clearAllTimers();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('day rollover', () => {
	it('carries unfinished tasks from every missed day, not just yesterday', async () => {
		const today = todayKey();
		const state = createInitialTrackerState();
		state.meta.lastActiveDay = addDaysKey(today, -3);
		state.h = [
			task('three-days-ago', addDaysKey(today, -3)),
			task('yesterday', addDaysKey(today, -1)),
			task('future', addDaysKey(today, 1)),
			task('finished', addDaysKey(today, -2), { done: true }),
			task('locked', addDaysKey(today, -2), { locked: true }),
			task('class', addDaysKey(today, -2), { kind: 'class' })
		];
		tracker.set(state);

		await expect(checkDayRollover()).resolves.toBe('rolled');

		const due = Object.fromEntries(get(tracker).h.map((item) => [item.id, item.due]));
		expect(due['three-days-ago']).toBe(today);
		expect(due.yesterday).toBe(today);
		expect(due.future).toBe(addDaysKey(today, 1));
		expect(due.finished).toBe(addDaysKey(today, -2));
		expect(due.locked).toBe(addDaysKey(today, -2));
		expect(due.class).toBe(addDaysKey(today, -2));
		expect(get(tracker).meta.lastActiveDay).toBe(today);
	});
});
