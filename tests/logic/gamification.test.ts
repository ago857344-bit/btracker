import { describe, expect, it } from 'vitest';
import {
	ASCEND_ELO,
	LEVEL_THRESHOLDS,
	SEASON_START_ELO,
	XP_PER_LEVEL_BEYOND,
	applyEloResult,
	ascend,
	calculateEloChange,
	canAscend,
	defaultElo,
	getEloRank,
	getLevelData,
	recordPeaks,
	tierEloOf
} from '$lib/state/gamification';
import type { TrackerState } from '$lib/types/tracker';

type Gamification = NonNullable<TrackerState['gamification']>;

describe('level curve', () => {
	it('respects every explicit threshold boundary', () => {
		for (let i = 0; i < LEVEL_THRESHOLDS.length; i++) {
			const atThreshold = getLevelData(LEVEL_THRESHOLDS[i]);
			expect(atThreshold.level).toBe(i + 1);
			expect(atThreshold.currentTierXp).toBe(LEVEL_THRESHOLDS[i]);
			if (i > 0) {
				const justBelow = getLevelData(LEVEL_THRESHOLDS[i] - 1);
				expect(justBelow.level).toBe(i);
			}
		}
	});

	it('continues linearly beyond the last explicit level', () => {
		const max = LEVEL_THRESHOLDS.at(-1)!;
		const over = getLevelData(max + XP_PER_LEVEL_BEYOND * 3 + 500);
		expect(over.level).toBe(LEVEL_THRESHOLDS.length + 3);
		expect(over.currentTierXp).toBe(max + XP_PER_LEVEL_BEYOND * 3);
		expect(over.nextTierXp).toBe(over.currentTierXp + XP_PER_LEVEL_BEYOND);
		expect(over.progress).toBeCloseTo(5);
	});

	it('keeps progress bounded for negative, NaN and infinite XP', () => {
		for (const xp of [-1, -1_000_000, Number.NaN, Number.POSITIVE_INFINITY]) {
			const data = getLevelData(xp);
			expect(Number.isFinite(data.progress)).toBe(true);
			expect(data.progress).toBeGreaterThanOrEqual(0);
			expect(data.progress).toBeLessThanOrEqual(100);
		}
		expect(getLevelData(-100).level).toBe(1);
	});
});

describe('elo', () => {
	it('maps rank boundaries conservatively', () => {
		expect(getEloRank(0).name).toBe('Bronze');
		expect(getEloRank(499).name).toBe('Bronze');
		expect(getEloRank(500).name).toBe('Silver');
		expect(getEloRank(799).name).toBe('Silver');
		expect(getEloRank(800).name).toBe('Gold');
		expect(getEloRank(1199).name).toBe('Gold');
		expect(getEloRank(1200).name).toBe('Diamond');
		expect(getEloRank(1599).name).toBe('Diamond');
		expect(getEloRank(1600).name).toBe('Grandmaster');
	});

	it('clamps every rating change and never returns NaN', () => {
		for (const current of [0, SEASON_START_ELO, 1000, 1800, 5000]) {
			for (const accuracy of [0, 25, 50, 75, 100]) {
				const change = calculateEloChange(current, accuracy);
				expect(Number.isFinite(change)).toBe(true);
				expect(change).toBeGreaterThanOrEqual(-45);
				expect(change).toBeLessThanOrEqual(20);
			}
		}
		for (const accuracy of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
			expect(calculateEloChange(1000, accuracy)).toBe(0);
		}
	});

	it('applies floor, prestige mirroring and peak tracking', () => {
		const g: Gamification = {
			xp: 0,
			level: 1,
			elo: defaultElo(),
			prestige: { count: 1, seasonElo: { P: 500, C: 500, M: 500 } }
		};
		applyEloResult(g, 'P', 100, 400);
		expect(g.elo.P).toBeGreaterThan(SEASON_START_ELO);
		expect(g.prestige?.seasonElo.P).toBeGreaterThan(500);
		expect(g.peak?.subject.P).toBe(g.elo.P);

		applyEloResult(g, 'P', 0, 400);
		expect(g.elo.P).toBeGreaterThanOrEqual(400);
	});

	it('only ascends when tier Elo reaches the threshold', () => {
		const g: Gamification = {
			xp: 0,
			level: 1,
			elo: { P: ASCEND_ELO - 1, C: ASCEND_ELO - 1, M: ASCEND_ELO - 1 }
		};
		expect(canAscend(g)).toBe(false);
		expect(ascend(g)).toBe(false);
		expect(g.prestige).toBeUndefined();

		g.elo = { P: ASCEND_ELO, C: ASCEND_ELO, M: ASCEND_ELO };
		expect(canAscend(g)).toBe(true);
		expect(ascend(g)).toBe(true);
		expect(g.elo).toEqual({ P: ASCEND_ELO, C: ASCEND_ELO, M: ASCEND_ELO });
		expect(g.prestige?.count).toBe(1);
		expect(g.prestige?.seasonElo).toEqual({ P: SEASON_START_ELO, C: SEASON_START_ELO, M: SEASON_START_ELO });
		expect(g.prestige?.history).toHaveLength(1);
	});

	it('drives tier Elo from the season after prestige', () => {
		const g: Gamification = {
			xp: 0,
			level: 1,
			elo: { P: 1600, C: 1600, M: 1600 },
			prestige: { count: 1, seasonElo: { P: 300, C: 300, M: 300 } }
		};
		expect(tierEloOf(g)).toBe(300);
		recordPeaks(g);
		expect(g.peak?.tierElo).toBe(300);
	});
});
