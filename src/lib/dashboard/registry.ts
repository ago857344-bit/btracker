import type { TrackerState } from '$lib/types/tracker';

/**
 * Open widget registry for Bento Studio. Metadata only — no Svelte imports — so
 * the builder UI, tests and the migration layer can read it in Node.
 */

export type WidgetCategory =
	| 'custom'
	| 'progress'
	| 'planner'
	| 'revision'
	| 'analytics'
	| 'coaching'
	| 'utilities';

export type WidgetConfigFieldType =
	| 'toggle'
	| 'select'
	| 'multi-select'
	| 'number'
	| 'text'
	| 'date'
	| 'color'
	| 'subjects';

export interface WidgetConfigField {
	key: string;
	label: string;
	type: WidgetConfigFieldType;
	options?: Array<{ value: string; label: string }>;
	min?: number;
	max?: number;
	step?: number;
	/** Default applied when a block has no explicit value. */
	default?: unknown;
	help?: string;
}

export interface WidgetViewOption {
	id: string;
	label: string;
}

export interface WidgetRegistryEntry {
	type: string;
	title: string;
	eyebrow: string;
	description: string;
	category: WidgetCategory;
	/** NavIcon name. */
	icon: string;
	defaultSpan: 1 | 2 | 3;
	defaultHeight?: 'sm' | 'md' | 'lg';
	configSchema: WidgetConfigField[];
	views?: WidgetViewOption[];
	defaultView?: string;
	multiInstance: boolean;
	/** Data requirement for a meaningful render (not an add block). */
	requires?: (state: TrackerState) => boolean;
	setupHint?: string;
}

export const CUSTOM_CARD_TYPE = 'custom-card';

/** dataTransfer MIME used when dragging a catalog entry onto the board. */
export const BENTO_DRAG_MIME = 'application/x-bento-type';
/** dataTransfer MIME used when dragging an existing block. */
export const BENTO_BLOCK_MIME = 'application/x-bento-block';

const metric = (options: Array<{ value: string; label: string }>): WidgetConfigField => ({
	key: 'metric',
	label: 'Metric',
	type: 'select',
	options,
	default: options[0]?.value
});

export const NATIVE_WIDGET_REGISTRY: Record<string, WidgetRegistryEntry> = {
	'daily-progress': {
		type: 'daily-progress',
		title: 'Daily progress',
		eyebrow: 'Today',
		description: 'Questions solved, focus minutes and streak against your daily goal.',
		category: 'progress',
		icon: 'focus',
		defaultSpan: 2,
		configSchema: [
			metric([
				{ value: 'questions', label: 'Questions' },
				{ value: 'hours', label: 'Focus hours' },
				{ value: 'combined', label: 'Combined' }
			]),
			{ key: 'target', label: 'Target', type: 'select', options: [
				{ value: 'day', label: 'Daily goal' },
				{ value: 'week', label: 'Weekly goal share' }
			], default: 'day' },
			{ key: 'showStreak', label: 'Show streak flame', type: 'toggle', default: true },
			{ key: 'chart', label: 'Chart', type: 'select', options: [
				{ value: 'ring', label: 'Ring' },
				{ value: 'bar', label: 'Bar' }
			], default: 'ring' }
		],
		views: [{ id: 'ring', label: 'Ring' }, { id: 'bar', label: 'Bar' }],
		defaultView: 'ring',
		multiInstance: false
	},
	quote: {
		type: 'quote',
		title: 'Daily quote',
		eyebrow: 'Motivation',
		description: 'A daily line of exam grit, rotated on your schedule.',
		category: 'utilities',
		icon: 'quote',
		defaultSpan: 1,
		configSchema: [
			{ key: 'pack', label: 'Pack', type: 'select', options: [
				{ value: 'exam-grit', label: 'Exam grit' },
				{ value: 'stoic', label: 'Stoic' },
				{ value: 'mixed', label: 'Mixed' }
			], default: 'exam-grit' },
			{ key: 'rotate', label: 'Rotate', type: 'select', options: [
				{ value: 'day', label: 'Every day' },
				{ value: 'session', label: 'Every session' }
			], default: 'day' }
		],
		multiInstance: false
	},
	'weekly-standing': {
		type: 'weekly-standing',
		title: 'Last 7 days',
		eyebrow: 'Consistency',
		description: 'Seven-day output against your weekly goal and streak.',
		category: 'progress',
		icon: 'stats',
		defaultSpan: 1,
		configSchema: [
			metric([
				{ value: 'questions', label: 'Questions' },
				{ value: 'hours', label: 'Focus hours' }
			]),
			{ key: 'compare', label: 'Compare to', type: 'select', options: [
				{ value: 'goal', label: 'Weekly goal' },
				{ value: 'streak', label: 'Streak' }
			], default: 'goal' },
			{ key: 'chart', label: 'Chart', type: 'select', options: [
				{ value: 'bars', label: 'Bars' },
				{ value: 'ring', label: 'Ring' },
				{ value: 'list', label: 'List' }
			], default: 'bars' }
		],
		views: [{ id: 'bars', label: 'Bars' }, { id: 'ring', label: 'Ring' }, { id: 'list', label: 'List' }],
		defaultView: 'bars',
		multiInstance: false
	},
	'new-target': {
		type: 'new-target',
		title: 'New target',
		eyebrow: 'Exam countdown',
		description: 'Countdown to your primary exam or every saved target.',
		category: 'progress',
		icon: 'target',
		defaultSpan: 1,
		configSchema: [
			{ key: 'source', label: 'Target', type: 'select', options: [
				{ value: 'primary', label: 'Primary exam' },
				{ value: 'all', label: 'All targets' }
			], default: 'primary' },
			{ key: 'showDays', label: 'Show days remaining', type: 'toggle', default: true }
		],
		multiInstance: false
	},
	'due-homework': {
		type: 'due-homework',
		title: 'Due homework',
		eyebrow: 'Deadlines',
		description: 'Homework and planner tasks approaching their due date.',
		category: 'planner',
		icon: 'plan',
		defaultSpan: 2,
		configSchema: [
			{ key: 'horizon', label: 'Horizon', type: 'select', options: [
				{ value: 'today', label: 'Today' },
				{ value: '3days', label: 'Next 3 days' },
				{ value: 'week', label: 'This week' }
			], default: '3days' },
			{ key: 'includeDone', label: 'Include completed', type: 'toggle', default: false }
		],
		multiInstance: false
	},
	subjects: {
		type: 'subjects',
		title: 'Subject hubs',
		eyebrow: 'Questions solved',
		description: 'Physics, Chemistry and Maths progress with drill-down hubs.',
		category: 'progress',
		icon: 'layers',
		defaultSpan: 3,
		configSchema: [
			{ key: 'subjects', label: 'Subjects', type: 'subjects', default: ['P', 'C', 'M'] },
			metric([
				{ value: 'solved', label: 'Solved' },
				{ value: 'accuracy', label: 'Accuracy' },
				{ value: 'minutes', label: 'Focus minutes' }
			]),
			{ key: 'layout', label: 'Layout', type: 'select', options: [
				{ value: 'cards', label: 'Cards' },
				{ value: 'bars', label: 'Bars' },
				{ value: 'heat', label: 'Heat' }
			], default: 'cards' }
		],
		views: [{ id: 'cards', label: 'Cards' }, { id: 'bars', label: 'Bars' }, { id: 'heat', label: 'Heat' }],
		defaultView: 'cards',
		multiInstance: true
	},
	standing: {
		type: 'standing',
		title: 'Daily standing',
		eyebrow: 'Output',
		description: 'Your Elo, tier and output for today.',
		category: 'analytics',
		icon: 'trophy',
		defaultSpan: 1,
		configSchema: [
			metric([
				{ value: 'elo', label: 'Elo' },
				{ value: 'xp', label: 'XP' },
				{ value: 'questions', label: 'Questions' }
			]),
			{ key: 'showTier', label: 'Show tier badge', type: 'toggle', default: true }
		],
		multiInstance: false
	},
	'up-next': {
		type: 'up-next',
		title: 'Up next',
		eyebrow: 'Planner',
		description: 'The next periods, tasks and to-dos in your day.',
		category: 'planner',
		icon: 'list',
		defaultSpan: 1,
		configSchema: [
			{ key: 'source', label: 'Source', type: 'select', options: [
				{ value: 'planner', label: 'Planner' },
				{ value: 'todos', label: 'To-dos' },
				{ value: 'timetable', label: 'Class timetable' }
			], default: 'planner' },
			{ key: 'count', label: 'Items', type: 'number', min: 1, max: 10, step: 1, default: 4 }
		],
		multiInstance: false
	},
	'coaching-schedule': {
		type: 'coaching-schedule',
		title: 'Batch Timetable',
		eyebrow: "Next Day's Periods",
		description: 'Coaching periods for today or tomorrow.',
		category: 'coaching',
		icon: 'clock',
		defaultSpan: 2,
		configSchema: [
			{ key: 'day', label: 'Day', type: 'select', options: [
				{ value: 'today', label: 'Today' },
				{ value: 'tomorrow', label: 'Tomorrow' }
			], default: 'tomorrow' },
			{ key: 'compact', label: 'Compact rows', type: 'toggle', default: false }
		],
		multiInstance: false,
		requires: (state) => (state.timetable?.periods?.length ?? 0) > 0,
		setupHint: 'Add your coaching timetable to populate this block.'
	},
	'brain-dump': {
		type: 'brain-dump',
		title: 'Brain Dump & Scratchpad',
		eyebrow: 'Quick Notes',
		description: 'A quick capture pad for doubts, formulas and stray tasks.',
		category: 'utilities',
		icon: 'edit',
		defaultSpan: 2,
		configSchema: [
			{ key: 'autosave', label: 'Autosave', type: 'toggle', default: true }
		],
		multiInstance: false
	},
	'revision-due': {
		type: 'revision-due',
		title: 'Revision & Mock Queue',
		eyebrow: 'Active Recall',
		description: 'Chapters due for spaced revision plus upcoming mocks.',
		category: 'revision',
		icon: 'revise',
		defaultSpan: 2,
		configSchema: [
			{ key: 'horizon', label: 'Horizon', type: 'select', options: [
				{ value: 'today', label: 'Due today' },
				{ value: '3days', label: 'Next 3 days' },
				{ value: 'week', label: 'This week' }
			], default: '3days' },
			{ key: 'includeMocks', label: 'Include mocks', type: 'toggle', default: true },
			{ key: 'showDecay', label: 'Show decay chips', type: 'toggle', default: true }
		],
		multiInstance: false
	},
	activity: {
		type: 'activity',
		title: 'Recent activity',
		eyebrow: 'Feed',
		description: 'A feed or timeline of your latest study actions.',
		category: 'analytics',
		icon: 'history',
		defaultSpan: 3,
		defaultHeight: 'lg',
		configSchema: [
			{ key: 'range', label: 'Range', type: 'select', options: [
				{ value: '7', label: 'Last 7 days' },
				{ value: '14', label: 'Last 14 days' },
				{ value: '30', label: 'Last 30 days' }
			], default: '7' },
			{ key: 'mode', label: 'Mode', type: 'select', options: [
				{ value: 'feed', label: 'Feed' },
				{ value: 'timeline', label: 'Timeline' }
			], default: 'feed' }
		],
		views: [{ id: 'feed', label: 'Feed' }, { id: 'timeline', label: 'Timeline' }],
		defaultView: 'feed',
		multiInstance: false
	},
	'yearly-heatmap': {
		type: 'yearly-heatmap',
		title: '365-Day Study Matrix',
		eyebrow: 'Yearly Consistency',
		description: 'A GitHub-style consistency matrix for the year.',
		category: 'analytics',
		icon: 'history',
		defaultSpan: 2,
		defaultHeight: 'md',
		configSchema: [
			{ key: 'range', label: 'Range', type: 'select', options: [
				{ value: '90', label: '90 days' },
				{ value: '180', label: '180 days' },
				{ value: '365', label: '365 days' }
			], default: '365' },
			metric([
				{ value: 'minutes', label: 'Focus minutes' },
				{ value: 'questions', label: 'Questions' }
			]),
			{ key: 'weekStart', label: 'Week starts', type: 'select', options: [
				{ value: 'monday', label: 'Monday' },
				{ value: 'sunday', label: 'Sunday' }
			], default: 'monday' }
		],
		multiInstance: false
	},
	'leaderboard-rank': {
		type: 'leaderboard-rank',
		title: 'Leaderboard Rank',
		eyebrow: 'Weekly Standing',
		description: 'Your live weekly rank, nearby competitors, and verified daily focus cap.',
		category: 'progress',
		icon: 'trophy',
		defaultSpan: 1,
		configSchema: [],
		multiInstance: false
	},
	[CUSTOM_CARD_TYPE]: {
		type: CUSTOM_CARD_TYPE,
		title: 'Custom feature card',
		eyebrow: 'Build your own',
		description: 'Compose your own mini-feature from notes, checklists, counters, countdowns and live metrics.',
		category: 'custom',
		icon: 'sparkles',
		defaultSpan: 1,
		configSchema: [],
		multiInstance: true
	}
};

export const NATIVE_WIDGET_TYPES = new Set(
	Object.keys(NATIVE_WIDGET_REGISTRY).filter((type) => type !== CUSTOM_CARD_TYPE)
);

export const DASHBOARD_CATEGORIES: Array<{ id: WidgetCategory; label: string }> = [
	{ id: 'custom', label: 'Custom blocks' },
	{ id: 'progress', label: 'Progress' },
	{ id: 'planner', label: 'Planner' },
	{ id: 'revision', label: 'Revision' },
	{ id: 'analytics', label: 'Analytics' },
	{ id: 'coaching', label: 'Coaching' },
	{ id: 'utilities', label: 'Utilities' }
];

export function getRegistryEntry(type: string): WidgetRegistryEntry | undefined {
	return NATIVE_WIDGET_REGISTRY[type];
}

/** True when a block cannot show meaningful data until the student sets something up. */
export function needsSetup(entry: WidgetRegistryEntry | undefined, state: TrackerState): boolean {
	if (!entry?.requires) return false;
	try {
		return !entry.requires(state);
	} catch {
		return false;
	}
}
