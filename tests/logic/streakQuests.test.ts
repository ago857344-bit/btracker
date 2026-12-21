import { describe, expect, it } from 'vitest';
import { evaluateFreezeQuests } from '$lib/state/streakQuests';
import { dayKeyOf } from '$lib/state/dates';
import type { TrackerState } from '$lib/types/tracker';

const NOW = new Date(2026, 11, 21, 14, 0, 0).getTime();
const TODAY = dayKeyOf(new Date(NOW));

function makeState(overrides: Partial<TrackerState> = {}): TrackerState {
	return {
		streakFreezes: { available: 1, usedDates: [] },
		rev: { items: {}, decayDays: 7, chapters: {}, dailyHeatmap: {}, studyBlocks: [], focusSessions: [] },
		...overrides
	} as TrackerState;
}

describe('earned freeze quests', () => {
	it('unlocks 5-day momentum quest every 5 streak days', () => {
		const s1 = evaluateFreezeQuests(makeState(), 4, 0, TODAY);
		expect(s1.streakQuest.claimable).toBe(false);
		expect(s1.streakQuest.target).toBe(5);
		expect(s1.streakQuest.progressPct).toBe(80);

		const s2 = evaluateFreezeQuests(makeState(), 5, 0, TODAY);
		expect(s2.streakQuest.claimable).toBe(true);

		const claimed = evaluateFreezeQuests(
			makeState({ streakFreezes: { available: 2, usedDates: [], lastFreezeClaimStreak: 5 } }),
			6,
			0,
			TODAY
		);
		expect(claimed.streakQuest.claimable).toBe(false);
		expect(claimed.streakQuest.target).toBe(10);
	});

	it('unlocks zero-debt revision quest only when due is 0 and at least 1 done today', () => {
		const revWithDone = {
			items: { a: { last: NOW } as any },
			decayDays: 7,
			chapters: {},
			dailyHeatmap: {},
			studyBlocks: [],
			focusSessions: []
		};
		const pending = evaluateFreezeQuests(makeState({ rev: revWithDone }), 2, 1, TODAY);
		expect(pending.revisionQuest.claimable).toBe(false);

		const ready = evaluateFreezeQuests(makeState({ rev: revWithDone }), 2, 0, TODAY);
		expect(ready.revisionQuest.claimable).toBe(true);

		const alreadyClaimed = evaluateFreezeQuests(
			makeState({
				streakFreezes: { available: 2, usedDates: [], lastRevisionFreezeDay: TODAY },
				rev: revWithDone
			}),
			2,
			0,
			TODAY
		);
		expect(alreadyClaimed.revisionQuest.claimable).toBe(false);
		expect(alreadyClaimed.revisionQuest.claimedToday).toBe(true);
	});

	it('caps quest claims when inventory is full (4 freezes)', () => {
		const full = evaluateFreezeQuests(
			makeState({
				streakFreezes: { available: 4, usedDates: [] },
				rev: {
					items: { a: { last: NOW } as any },
					decayDays: 7,
					chapters: {},
					dailyHeatmap: {},
					studyBlocks: [],
					focusSessions: []
				}
			}),
			10,
			0,
			TODAY
		);
		expect(full.full).toBe(true);
		expect(full.streakQuest.claimable).toBe(false);
		expect(full.revisionQuest.claimable).toBe(false);
	});
});
