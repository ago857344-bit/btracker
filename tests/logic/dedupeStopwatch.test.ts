import { describe, expect, it } from 'vitest';
import { dedupeDuplicateStopwatchLogs, normalizeState } from '$lib/services/hydrate';
import type { StudySession } from '$lib/types/tracker';

describe('dedupeDuplicateStopwatchLogs', () => {
	it('collapses 21 identical Stopwatch entries down to 1 and reports inflated minutes', () => {
		const entry: StudySession = [29976858, 76, 'Stopwatch · Theory', null, undefined, undefined, undefined, 'P'];
		const log: StudySession[] = Array.from({ length: 21 }, () => [...entry] as StudySession);

		const res = dedupeDuplicateStopwatchLogs(log);
		expect(res.log).toHaveLength(1);
		expect(res.removedCount).toBe(20);
		expect(res.removedMinutes).toBe(20 * 76);
	});

	it('never removes distinct Stopwatch or Manual sessions', () => {
		const log: StudySession[] = [
			[29976858, 76, 'Stopwatch · Theory', null, undefined, undefined, undefined, 'P'],
			[29976950, 45, 'Stopwatch · Questions', null, undefined, undefined, undefined, 'P'],
			[29976858, 30, 'Manual', null, undefined, undefined, undefined, 'M'],
			[29976858, 30, 'Manual', null, undefined, undefined, undefined, 'M']
		];
		const res = dedupeDuplicateStopwatchLogs(log);
		expect(res.log).toHaveLength(4);
		expect(res.removedCount).toBe(0);
	});

	it('cleans duplicates and inflated XP during normalizeState', () => {
		const entry: StudySession = [29976858, 76, 'Stopwatch · Theory', null, undefined, undefined, undefined, 'P'];
		const normalized = normalizeState({
			log: Array.from({ length: 21 }, () => [...entry] as StudySession),
			gamification: { xp: 131600, level: 23, elo: { P: 300, C: 300, M: 300 }, v3_elo: true } as any
		});
		expect(normalized.log).toHaveLength(1);
		expect(normalized.gamification?.xp).toBe(131600 - 20 * 76 * 10);
	});
});
