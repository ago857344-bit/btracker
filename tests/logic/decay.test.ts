import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	DECAY_CONSTANTS,
	calculateCurrentScore,
	calculateFsrsRetrievability,
	calculateHealthStatus,
	calculatePriorityScore,
	createInitialDecayMetrics,
	daysUntilThreshold,
	gradeFromConfidence,
	halfLifeFromStability,
	initialStabilityForGrade,
	intervalDaysForRetention,
	nextStabilityOnFailure,
	nextStabilityOnSuccess,
	sortByPriority,
	stabilityFromHalfLife,
	updateDecayAfterRevision
} from '$lib/state/decay';
import type { DecayMetrics } from '$lib/types/tracker';

const NOW = new Date('2026-05-20T12:00:00.000Z').getTime();
const DAY = 24 * 60 * 60 * 1000;

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(NOW);
});

afterEach(() => {
	vi.useRealTimers();
});

describe('FSRS retrievability', () => {
	it('is 1 at exposure and strictly decreasing with time', () => {
		expect(calculateFsrsRetrievability(0, 10)).toBe(1);
		const day1 = calculateFsrsRetrievability(1, 10);
		const day10 = calculateFsrsRetrievability(10, 10);
		const day100 = calculateFsrsRetrievability(100, 10);
		expect(day1).toBeLessThan(1);
		expect(day10).toBeLessThan(day1);
		expect(day100).toBeLessThan(day10);
		expect(day100).toBeGreaterThanOrEqual(0);
	});

	it('handles invalid stability and negative elapsed days', () => {
		expect(calculateFsrsRetrievability(5, 0)).toBe(0);
		expect(calculateFsrsRetrievability(5, Number.NaN)).toBe(0);
		expect(calculateFsrsRetrievability(-5, 10)).toBe(1);
	});
});

describe('stability conversions', () => {
	it('round-trips half-life and stability', () => {
		for (const halfLife of [1.3, 7, 14, 365]) {
			const stability = stabilityFromHalfLife(halfLife);
			expect(halfLifeFromStability(stability)).toBeCloseTo(halfLife, 6);
		}
		// The 0.1-day stability floor makes sub-minimum half-lives non-representable.
		expect(halfLifeFromStability(stabilityFromHalfLife(0.1))).toBeCloseTo(1.2789, 3);
	});

	it('grows the review interval with stability and clamps it', () => {
		expect(intervalDaysForRetention(1)).toBeGreaterThanOrEqual(1);
		expect(intervalDaysForRetention(50)).toBeGreaterThan(intervalDaysForRetention(5));
		expect(intervalDaysForRetention(1e12)).toBe(3650);
	});

	it('collapses stability on a lapse and grows it on success', () => {
		const failed = nextStabilityOnFailure(30, 5, 0.9);
		const succeeded = nextStabilityOnSuccess(30, 5, 0.9, 3);
		expect(failed).toBeLessThan(30);
		expect(failed).toBeGreaterThanOrEqual(0.1);
		expect(succeeded).toBeGreaterThan(30);
	});
});

describe('decay score', () => {
	it('halves the score after one half-life', () => {
		const decay: DecayMetrics = {
			r0: 100,
			halfLife: 7,
			currentScore: 100,
			lastRevisionAt: NOW - 7 * DAY,
			history: []
		};
		expect(calculateCurrentScore(decay)).toBeCloseTo(50, 5);
	});

	it('returns zero for unset or invalid timestamps and clamps the range', () => {
		expect(calculateCurrentScore({ r0: 100, halfLife: 7 } as DecayMetrics)).toBe(0);
		expect(calculateCurrentScore({ r0: 100, halfLife: 0.01, lastRevisionAt: NOW - DAY } as DecayMetrics)).toBeLessThanOrEqual(100);
	});

	it('computes days until the critical threshold', () => {
		const decay: DecayMetrics = { r0: 100, halfLife: 7, currentScore: 100, lastRevisionAt: NOW, history: [] };
		expect(daysUntilThreshold(decay)).toBeCloseTo(12.15, 1);
		expect(daysUntilThreshold({ ...decay, r0: 20, currentScore: 20 })).toBe(0);
	});
});

describe('revision updates', () => {
	it('seeds first-review FSRS state without shrinking the earned half-life', () => {
		const base = createInitialDecayMetrics(80, 7);
		const next = updateDecayAfterRevision(base, 'good');
		expect(next.r0).toBe(DECAY_CONSTANTS.INITIAL_SCORE_MULTIPLIERS.good);
		expect(next.stability).toBeGreaterThanOrEqual(initialStabilityForGrade(3));
		expect(next.stability).toBeGreaterThanOrEqual(stabilityFromHalfLife(7));
		expect(next.difficulty).toBeGreaterThanOrEqual(1);
		expect(next.lastGrade).toBe(3);
		expect(next.nextDueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(next.nextReviewInDays).toBeGreaterThanOrEqual(1);
		expect(next.history).toHaveLength(2);
	});

	it('keeps only the last 30 history points', () => {
		const history = Array.from({ length: 35 }, (_, i) => ({ date: `2026-01-${String(i + 1).padStart(2, '0')}`, score: 50 }));
		const decay: DecayMetrics = { r0: 80, halfLife: 7, currentScore: 50, lastRevisionAt: NOW - 3 * DAY, history };
		const next = updateDecayAfterRevision(decay, 'hard');
		expect(next.history).toHaveLength(30);
		expect(next.history.at(-1)?.score).toBe(50);
	});

	it('preserves a valid explicit grade over the derived one', () => {
		const base = createInitialDecayMetrics(80, 7);
		const again = updateDecayAfterRevision(base, 'easy', 1);
		expect(again.lastGrade).toBe(1);
		expect(gradeFromConfidence('easy')).toBe(4);
	});
});

describe('health and priority', () => {
	it('classifies health at exact thresholds', () => {
		expect(calculateHealthStatus(60)).toBe('fresh');
		expect(calculateHealthStatus(59.9)).toBe('fading');
		expect(calculateHealthStatus(30)).toBe('fading');
		expect(calculateHealthStatus(29.9)).toBe('critical');
	});

	it('weights priority and sorts descending with deterministic tie-breaks', () => {
		expect(calculatePriorityScore(3, 40)).toBe(180);
		const sorted = sortByPriority([
			{ chapterKey: 'a', weightage: 1, currentScore: 90, priorityScore: 10, health: 'fresh' },
			{ chapterKey: 'b', weightage: 3, currentScore: 40, priorityScore: 180, health: 'fading' },
			{ chapterKey: 'c', weightage: 2, currentScore: 20, priorityScore: 160, health: 'critical' }
		]);
		expect(sorted.map((entry) => entry.chapterKey)).toEqual(['b', 'c', 'a']);
	});
});
