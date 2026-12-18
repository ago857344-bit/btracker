import { derived, readable, type Readable } from 'svelte/store';
import { tracker, updateTracker } from '$lib/stores/tracker';
import { createInitialTrackerState } from '$lib/state/defaults';
import type { TrackerState } from '$lib/types/tracker';

export interface DiscoveryHint {
	id: string;
	title: string;
	message: string;
	icon: string;
	actionLabel: string;
	actionHref?: string;
	actionType?: 'navigate' | 'duck' | 'custom';
	priority: number;
}

function countTotalSolved(stat: TrackerState['stat']): number {
	if (!stat) return 0;
	let sum = 0;
	for (const day of Object.values(stat)) {
		if (!day) continue;
		for (const val of Object.values(day)) {
			sum += Number(val) || 0;
		}
	}
	return sum;
}

export const DISCOVERY_RULES: Array<{
	id: string;
	title: string;
	message: string;
	icon: string;
	actionLabel: string;
	actionHref?: string;
	actionType?: 'navigate' | 'duck' | 'custom';
	priority: number;
	matches: (state: TrackerState, visits: Record<string, number>) => boolean;
}> = [
	{
		id: 'hint_10_questions',
		title: 'Track Revision Decay',
		message: "You've solved 10+ questions! Chapters you study can auto-schedule in Revise with SM-2 spaced repetition.",
		icon: '🔄',
		actionLabel: 'Open Revise →',
		actionHref: '/revise',
		actionType: 'navigate',
		priority: 90,
		matches: (state) => {
			const total = countTotalSolved(state.stat);
			return total >= 10;
		}
	},
	{
		id: 'hint_first_mock',
		title: 'Benchmark Diagnostics',
		message: 'See how your mock tests compare over time with percentiles and score progression curves.',
		icon: '📈',
		actionLabel: 'View Stats →',
		actionHref: '/stats',
		actionType: 'navigate',
		priority: 85,
		matches: (state) => {
			return (state.mocks?.length || 0) >= 1;
		}
	},
	{
		id: 'hint_focus_duck',
		title: 'Explain It to Teach Duck',
		message: 'Lock in concepts from your focus sessions by testing yourself with Feynman technique prompts.',
		icon: '🦆',
		actionLabel: 'Teach Duck 🦆',
		actionType: 'duck',
		priority: 80,
		matches: (_state, visits) => {
			return (visits['focus'] || 0) >= 5;
		}
	},
	{
		id: 'hint_stuck_review',
		title: 'Mistake Pattern Bridge',
		message: 'You have questions marked stuck or retry. Turn them into active recall flashcards before your next exam.',
		icon: '🎯',
		actionLabel: 'Review Mistakes →',
		actionHref: '/revise?view=stuck',
		actionType: 'navigate',
		priority: 75,
		matches: (state) => {
			return Object.keys(state.r || {}).length >= 3;
		}
	}
];

export function dismissDiscoveryHint(id: string) {
	updateTracker((draft) => {
		if (!draft.ui) return;
		const dismissed = draft.ui.dismissedHints || [];
		if (!dismissed.includes(id)) {
			draft.ui.dismissedHints = [...dismissed, id];
		}
	});
}

export function recordFeatureVisit(feature: string) {
	updateTracker((draft) => {
		if (!draft.ui) return;
		if (!draft.ui.featureVisits) {
			draft.ui.featureVisits = {};
		}
		draft.ui.featureVisits[feature] = (draft.ui.featureVisits[feature] || 0) + 1;
	});
}

const safeTracker = tracker ?? readable(createInitialTrackerState());

export const activeDiscoveryHint: Readable<DiscoveryHint | null> = derived(safeTracker, ($tracker) => {
	if (!$tracker || !$tracker.ui) return null;
	const dismissed = new Set($tracker.ui.dismissedHints || []);
	const visits = $tracker.ui.featureVisits || {};

	for (const rule of DISCOVERY_RULES) {
		if (dismissed.has(rule.id)) continue;
		try {
			if (rule.matches($tracker, visits)) {
				return {
					id: rule.id,
					title: rule.title,
					message: rule.message,
					icon: rule.icon,
					actionLabel: rule.actionLabel,
					actionHref: rule.actionHref,
					actionType: rule.actionType,
					priority: rule.priority
				};
			}
		} catch {
			// Defensive against partially-initialized state
		}
	}

	return null;
});
