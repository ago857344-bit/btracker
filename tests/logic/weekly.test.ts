import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildWeekReport, rolloverWeekSnapshot } from '$lib/state/weekly';
import { SEASON_START_ELO } from '$lib/state/gamification';
import { parseKey } from '$lib/state/dates';
import type { StudySession, TrackerState } from '$lib/types/tracker';

const WEDNESDAY = new Date(2026, 4, 20, 12, 0, 0); // Mon 2026-05-18 .. Sun 2026-05-24

function sessionOn(dayKey: string, minutes: number): StudySession {
	return [parseKey(dayKey).getTime() / 60000, minutes, 'study', null];
}

function makeState(partial: Record<string, unknown> = {}): TrackerState {
	return {
		log: [],
		stat: {},
		rev: { items: {} },
		mocks: [],
		mistakes: [],
		meta: { name: 'Test Grinder', streakGoalH: 1 },
		gamification: { xp: 1200, level: 3, elo: { P: 400, C: 500, M: 600 } },
		...partial
	} as unknown as TrackerState;
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.setSystemTime(WEDNESDAY);
});

afterEach(() => {
	vi.useRealTimers();
});

describe('rolloverWeekSnapshot', () => {
	it('captures the baseline once per Monday week', () => {
		const state = makeState();
		rolloverWeekSnapshot(state);
		expect(state.gamification?.week).toEqual({
			start: '2026-05-18',
			xp: 1200,
			elo: { P: 400, C: 500, M: 600 }
		});

		state.gamification!.xp = 1300;
		rolloverWeekSnapshot(state);
		expect(state.gamification?.week?.xp).toBe(1200);

		vi.setSystemTime(new Date(2026, 4, 25, 12, 0, 0));
		rolloverWeekSnapshot(state);
		expect(state.gamification?.week).toEqual({
			start: '2026-05-25',
			xp: 1300,
			elo: { P: 400, C: 500, M: 600 }
		});
	});
});

describe('buildWeekReport', () => {
	it('aggregates the current week and stops at today', () => {
		const state = makeState({
			log: [
				sessionOn('2026-05-18', 60),
				sessionOn('2026-05-19', 30),
				sessionOn('2026-05-20', 45),
				sessionOn('2026-05-25', 999)
			],
			stat: {
				'2026-05-18': { P: 10 },
				'2026-05-20': { C: 15, M: 5 },
				'2026-05-25': { P: 999 }
			},
			gamification: {
				xp: 1500,
				level: 3,
				elo: { P: 400, C: 500, M: 600 },
				week: { start: '2026-05-18', xp: 1200, elo: { P: 400, C: 500, M: 600 } }
			}
		});

		const report = buildWeekReport(state);
		expect(report.startKey).toBe('2026-05-18');
		expect(report.endKey).toBe('2026-05-24');
		expect(report.minutes).toBe(135);
		expect(report.sessions).toBe(3);
		expect(report.solved).toBe(30);
		expect(report.xpGained).toBe(300);
		expect(report.level).toBe(3);
		expect(report.avgElo).toBe(500);
		expect(report.daily).toHaveLength(7);
		expect(report.daily[0].isToday).toBe(false);
		expect(report.daily[2].isToday).toBe(true);
		expect(report.daily[4].isFuture).toBe(true);
		expect(report.activeDays).toBe(3);
		expect(report.subjects.map((row) => row.code)).toEqual(['P', 'C', 'M']);
	});

	it('reports zero delta when no baseline exists yet', () => {
		const state = makeState();
		const report = buildWeekReport(state);
		expect(report.xpGained).toBe(0);
		expect(report.daily.every((day) => day.minutes === 0)).toBe(true);
		expect(report.avgElo).toBe(500);
		expect(report.name).toBe('Test Grinder');
	});

	it('uses the season baseline for a fresh prestige', () => {
		const state = makeState({
			gamification: {
				xp: 0,
				level: 1,
				elo: { P: 1600, C: 1600, M: 1600 },
				prestige: { count: 1, seasonElo: { P: SEASON_START_ELO, C: SEASON_START_ELO, M: SEASON_START_ELO } }
			}
		});
		const report = buildWeekReport(state);
		expect(report.avgElo).toBe(SEASON_START_ELO);
		expect(report.prestige).toBe(1);
		expect(report.tier.name).toBe('Bronze');
	});
});
