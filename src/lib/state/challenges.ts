import { formatVerifiedDuration, type LeaderboardRow } from '$lib/state/leaderboard';

export interface WeeklyChallenge {
	id: 'active-5d' | 'q-100' | 'focus-5h' | 'rev-5';
	icon: string;
	title: string;
	description: string;
	current: number;
	target: number;
	unit: 'days' | 'Qs' | 'min' | 'revs';
	progressPct: number;
	completed: boolean;
	badge: string;
}

export function computeWeeklyChallenges(input: {
	activeDaysThisWeek: number;
	questionsThisWeek: number;
	focusMinsThisWeek: number;
	revisionsThisWeek: number;
}): WeeklyChallenge[] {
	const items: Array<Omit<WeeklyChallenge, 'progressPct' | 'completed'>> = [
		{
			id: 'active-5d',
			icon: '🔥',
			title: '5-Day Consistency',
			description: 'Log study activity on 5 different days this week.',
			current: Math.max(0, Math.floor(input.activeDaysThisWeek)),
			target: 5,
			unit: 'days',
			badge: 'Steady'
		},
		{
			id: 'q-100',
			icon: '🎯',
			title: 'Century Week',
			description: 'Solve 100 questions across P, C, and M.',
			current: Math.max(0, Math.floor(input.questionsThisWeek)),
			target: 100,
			unit: 'Qs',
			badge: 'Centurion'
		},
		{
			id: 'focus-5h',
			icon: '⏱️',
			title: 'Deep Focus Block',
			description: 'Complete 5 hours of focused study sessions.',
			current: Math.max(0, Math.floor(input.focusMinsThisWeek)),
			target: 300,
			unit: 'min',
			badge: 'Locked In'
		},
		{
			id: 'rev-5',
			icon: '🧠',
			title: 'Recall Keeper',
			description: 'Complete 5 spaced revisions before they decay.',
			current: Math.max(0, Math.floor(input.revisionsThisWeek)),
			target: 5,
			unit: 'revs',
			badge: 'Sharp'
		}
	];

	return items.map((c) => ({
		...c,
		progressPct: Math.min(100, Math.round((c.current / Math.max(1, c.target)) * 100)),
		completed: c.current >= c.target
	}));
}

export function percentile(values: number[], p: number): number {
	if (values.length === 0) return 0;
	const sorted = [...values].filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
	if (sorted.length === 0) return 0;
	const idx = (sorted.length - 1) * Math.max(0, Math.min(1, p));
	const lo = Math.floor(idx);
	const hi = Math.ceil(idx);
	if (lo === hi) return Math.round(sorted[lo]);
	return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo));
}

export interface PeerPaceStats {
	sampleSize: number;
	medianFocusMins: number;
	p75FocusMins: number;
	medianQuestions: number;
	p75Questions: number;
	medianElo: number;
	p75Elo: number;
}

export function computePeerPace(rows: LeaderboardRow[]): PeerPaceStats {
	const focus = rows.map((r) => r.verified_focus_mins || 0);
	const qs = rows.map((r) => r.questions || 0);
	const elos = rows.filter((r) => (r.avg_elo || 0) > 0).map((r) => r.avg_elo);
	return {
		sampleSize: rows.length,
		medianFocusMins: percentile(focus, 0.5),
		p75FocusMins: percentile(focus, 0.75),
		medianQuestions: percentile(qs, 0.5),
		p75Questions: percentile(qs, 0.75),
		medianElo: percentile(elos, 0.5),
		p75Elo: percentile(elos, 0.75)
	};
}

export function buildWeeklyDigestText(weekStart: string, rows: LeaderboardRow[]): string {
	const top = rows.slice(0, 3);
	const mvp = [...rows].sort(
		(a, b) => b.active_days - a.active_days || b.verified_focus_mins - a.verified_focus_mins
	)[0];
	const focusLeader = [...rows].sort((a, b) => b.verified_focus_mins - a.verified_focus_mins)[0];
	const lines = [
		`BTracker Weekly Leaderboard Digest (${weekStart})`,
		`Active learners: ${rows.length}`,
		''
	];
	if (top.length > 0) {
		lines.push('Podium:');
		for (const r of top) {
			lines.push(
				`#${r.rank} ${r.display_name} — ${Math.round(r.metric_value)} pts (${formatVerifiedDuration(r.verified_focus_mins)}, ${r.questions} Qs)`
			);
		}
	}
	if (mvp) {
		lines.push('', `Consistency MVP: ${mvp.display_name} (${mvp.active_days}d active)`);
	}
	if (focusLeader) {
		lines.push(`Focus Leader: ${focusLeader.display_name} (${formatVerifiedDuration(focusLeader.verified_focus_mins)})`);
	}
	return lines.join('\n');
}
