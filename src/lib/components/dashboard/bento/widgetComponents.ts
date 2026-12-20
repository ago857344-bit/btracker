import type { Component } from 'svelte';
import DailyProgressWidget from '$lib/components/widgets/DailyProgressWidget.svelte';
import QuoteWidget from '$lib/components/widgets/QuoteWidget.svelte';
import WeeklyStandingWidget from '$lib/components/widgets/WeeklyStandingWidget.svelte';
import NewTargetWidget from '$lib/components/widgets/NewTargetWidget.svelte';
import DueHomeworkWidget from '$lib/components/widgets/DueHomeworkWidget.svelte';
import SubjectCardsWidget from '$lib/components/widgets/SubjectCardsWidget.svelte';
import DailyStandingWidget from '$lib/components/widgets/DailyStandingWidget.svelte';
import UpNextWidget from '$lib/components/widgets/UpNextWidget.svelte';
import RecentActivityWidget from '$lib/components/widgets/RecentActivityWidget.svelte';
import YearlyHeatmapWidget from '$lib/components/widgets/YearlyHeatmapWidget.svelte';
import BrainDumpWidget from '$lib/components/widgets/BrainDumpWidget.svelte';
import CoachingScheduleWidget from '$lib/components/widgets/CoachingScheduleWidget.svelte';
import RevisionDueWidget from '$lib/components/widgets/RevisionDueWidget.svelte';
import LeaderboardRankWidget from '$lib/components/widgets/LeaderboardRankWidget.svelte';
import { CUSTOM_CARD_TYPE } from '$lib/dashboard/registry';

const map: Record<string, Component> = {
	'daily-progress': DailyProgressWidget,
	quote: QuoteWidget,
	'weekly-standing': WeeklyStandingWidget,
	'new-target': NewTargetWidget,
	'due-homework': DueHomeworkWidget,
	subjects: SubjectCardsWidget,
	standing: DailyStandingWidget,
	'up-next': UpNextWidget,
	'coaching-schedule': CoachingScheduleWidget,
	'brain-dump': BrainDumpWidget,
	'revision-due': RevisionDueWidget,
	activity: RecentActivityWidget,
	'yearly-heatmap': YearlyHeatmapWidget,
	'leaderboard-rank': LeaderboardRankWidget
};

export function widgetComponent(type: string): Component | undefined {
	return map[type];
}

export function isCustomCard(type: string): boolean {
	return type === CUSTOM_CARD_TYPE;
}
