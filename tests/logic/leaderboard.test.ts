import { describe, expect, it } from 'vitest';
import {
	HEALTHY_FOCUS_CAP_MINS,
	HEALTHY_FOCUS_FULL_MINS,
	computeWeeklyScore,
	creditDailyFocusMins,
	formatMetricValue,
	formatVerifiedDuration,
	initialsOf,
	sanitizeDisplayName,
	weeklyConsistencyMultiplier
} from '$lib/state/leaderboard';

describe('creditDailyFocusMins (healthy study caps)', () => {
	it('grants 1.0x credit up to 8 hours (480 mins)', () => {
		const res = creditDailyFocusMins(0, 120);
		expect(res).toEqual({
			creditedMins: 120,
			weightedScore: 120,
			capHit: false,
			remainingMins: HEALTHY_FOCUS_CAP_MINS - 120
		});
	});

	it('tapers credit to 0.5x between 8h and 10h', () => {
		const res = creditDailyFocusMins(HEALTHY_FOCUS_FULL_MINS - 60, 120);
		expect(res.creditedMins).toBe(120);
		expect(res.weightedScore).toBe(60 + 30); // 60m @ 1.0x + 60m @ 0.5x
		expect(res.capHit).toBe(false);
		expect(res.remainingMins).toBe(60);
	});

	it('caps competitive credit at 10 hours (600 mins) per day', () => {
		const res = creditDailyFocusMins(540, 180);
		expect(res.creditedMins).toBe(60);
		expect(res.weightedScore).toBe(30); // 60m @ 0.5x
		expect(res.capHit).toBe(true);
		expect(res.remainingMins).toBe(0);

		const beyond = creditDailyFocusMins(600, 90);
		expect(beyond.creditedMins).toBe(0);
		expect(beyond.weightedScore).toBe(0);
		expect(beyond.capHit).toBe(true);
	});

	it('handles exact boundaries, zero, negative, and non-finite inputs safely', () => {
		expect(creditDailyFocusMins(HEALTHY_FOCUS_FULL_MINS, 0)).toEqual({
			creditedMins: 0,
			weightedScore: 0,
			capHit: false,
			remainingMins: 120
		});
		expect(creditDailyFocusMins(0, HEALTHY_FOCUS_CAP_MINS)).toEqual({
			creditedMins: 600,
			weightedScore: 480 + 60,
			capHit: true,
			remainingMins: 0
		});
		expect(creditDailyFocusMins(-50, Number.NaN)).toEqual({
			creditedMins: 0,
			weightedScore: 0,
			capHit: false,
			remainingMins: HEALTHY_FOCUS_CAP_MINS
		});
	});
});

describe('weekly score & formatting', () => {
	it('applies consistency multipliers cleanly', () => {
		expect(weeklyConsistencyMultiplier(1)).toBe(1.0);
		expect(weeklyConsistencyMultiplier(3)).toBe(1.1);
		expect(weeklyConsistencyMultiplier(5)).toBe(1.25);
		expect(computeWeeklyScore(100, 50, 5)).toBe(Math.round((100 + 100) * 1.25));
		expect(computeWeeklyScore(Number.NaN, -10, 0)).toBe(0);
	});

	it('formats durations, metrics, handles, and initials cleanly', () => {
		expect(formatVerifiedDuration(45)).toBe('45m');
		expect(formatVerifiedDuration(120)).toBe('2h');
		expect(formatVerifiedDuration(135)).toBe('2h 15m');
		expect(formatMetricValue('focus', 90)).toBe('1h 30m');
		expect(formatMetricValue('score', 342)).toBe('342 pts');
		expect(formatMetricValue('streak', 12)).toBe('12d');
		expect(sanitizeDisplayName('  Aarav_P <script>  ')).toBe('Aarav_P script');
		expect(sanitizeDisplayName('!!!@@@###')).toBe('');
		expect(sanitizeDisplayName('A'.repeat(40)).length).toBe(28);
		expect(initialsOf('Aarav Sharma')).toBe('AS');
		expect(initialsOf('Zen')).toBe('ZE');
		expect(initialsOf('   ...  ')).toBe('A');
	});
});
