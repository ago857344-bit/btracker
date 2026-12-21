import { describe, expect, it } from 'vitest';
import {
	buildWeeklyDigestText,
	computePeerPace,
	computeWeeklyChallenges,
	percentile
} from '$lib/state/challenges';
import type { LeaderboardRow } from '$lib/state/leaderboard';

const rows: LeaderboardRow[] = [
	{
		rank: 1, user_id: 'a', display_name: 'Riya', avatar_seed: 'r', prestige_count: 1, level: 10,
		metric_value: 500, avg_elo: 1400, elo_p: 1420, elo_c: 1380, elo_m: 1400,
		verified_focus_mins: 300, today_verified_mins: 60, questions: 120, best_streak: 14, active_days: 6, is_me: false
	},
	{
		rank: 2, user_id: 'b', display_name: 'Kabir', avatar_seed: 'k', prestige_count: 0, level: 8,
		metric_value: 300, avg_elo: 1200, elo_p: 1210, elo_c: 1190, elo_m: 1200,
		verified_focus_mins: 180, today_verified_mins: 40, questions: 80, best_streak: 7, active_days: 4, is_me: true
	}
];

describe('weekly challenges, peer pace, and digest', () => {
	it('computes weekly challenge progress & completion badges', () => {
		const list = computeWeeklyChallenges({
			activeDaysThisWeek: 5,
			questionsThisWeek: 50,
			focusMinsThisWeek: 320,
			revisionsThisWeek: 2
		});
		expect(list.find((c) => c.id === 'active-5d')?.completed).toBe(true);
		expect(list.find((c) => c.id === 'q-100')?.progressPct).toBe(50);
		expect(list.find((c) => c.id === 'focus-5h')?.completed).toBe(true);
		expect(list.find((c) => c.id === 'rev-5')?.completed).toBe(false);
	});

	it('computes anonymous peer pace medians and percentiles cleanly', () => {
		expect(percentile([10, 20, 30, 40], 0.5)).toBe(25);
		const pace = computePeerPace(rows);
		expect(pace.sampleSize).toBe(2);
		expect(pace.medianFocusMins).toBe(240);
		expect(pace.medianQuestions).toBe(100);
		expect(pace.medianElo).toBe(1300);
	});

	it('formats weekly digest summary text', () => {
		const text = buildWeeklyDigestText('2026-12-21', rows);
		expect(text).toContain('Riya');
		expect(text).toContain('Consistency MVP: Riya');
		expect(text).toContain('Focus Leader: Riya');
	});
});
