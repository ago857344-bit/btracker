import type {
	SectionBlockChoice,
	SectionLayoutConfig,
	UiPreferences
} from '$lib/types/tracker';
import { CUSTOM_CARD_TYPE, NATIVE_WIDGET_REGISTRY, type WidgetCategory } from '$lib/dashboard/registry';

export type SectionIconName =
	| 'home'
	| 'grid'
	| 'target'
	| 'plan'
	| 'tests'
	| 'layers'
	| 'list'
	| 'focus'
	| 'revise'
	| 'stats'
	| 'reminders'
	| 'settings'
	| 'bolt'
	| 'calendar-check'
	| 'brain'
	| 'clock'
	| 'edit'
	| 'download'
	| 'sliders'
	| 'trophy'
	| 'flame'
	| 'sunrise'
	| 'pulse'
	| 'alert'
	| 'sparkles'
	| 'share'
	| 'trend'
	| 'palette'
	| 'library'
	| 'shield'
	| 'check'
	| 'plus'
	| 'info'
	| 'tv'
	| 'printer'
	| 'book'
	| 'history';

export type WidgetSpanPreset = '1x1' | '2x1' | '2x2';

export interface SectionModuleSpec {
	id: string;
	href: string;
	title: string;
	eyebrow: string;
	description: string;
	category: WidgetCategory;
	icon: SectionIconName;
	defaultSize: WidgetSpanPreset;
	/** Kept visible in live Settings so Workspace Builder stays reachable. */
	locked?: boolean;
}

export interface SectionDefinition {
	href: string;
	defaultColumns: 1 | 2 | 3 | 4;
	defaultView?: string;
	views?: Array<{ id: string; label: string }>;
	modules: SectionModuleSpec[];
}

export const SECTION_DEFINITIONS: Record<string, SectionDefinition> = {
	'/log': {
		href: '/log',
		defaultColumns: 3,
		modules: [
			{
				id: 'log-summary',
				href: '/log',
				title: 'Total solved & accuracy',
				eyebrow: 'Log overview',
				description: 'Overall solved count, correct/wrong breakdown, and syllabus completion.',
				category: 'analytics',
				icon: 'stats',
				defaultSize: '2x1'
			},
			{
				id: 'log-instant',
				href: '/log',
				title: 'Instant Question Counter',
				eyebrow: 'Quick capture',
				description: 'Log solved DPPs or textbook problems in 1 tap (+1 / +5 / +10).',
				category: 'utilities',
				icon: 'bolt',
				defaultSize: '2x1'
			},
			{
				id: 'log-subjects',
				href: '/log',
				title: 'Subject Matrix (P / C / M)',
				eyebrow: 'Syllabus',
				description: 'Physics, Chemistry, and Maths progress & Elo cards.',
				category: 'progress',
				icon: 'grid',
				defaultSize: '2x2'
			},
			{
				id: 'log-legend',
				href: '/log',
				title: 'Status Legend',
				eyebrow: 'Reference',
				description: 'Color key for correct, wrong, stuck, and flagged questions.',
				category: 'utilities',
				icon: 'info',
				defaultSize: '1x1'
			}
		]
	},
	'/review': {
		href: '/review',
		defaultColumns: 2,
		modules: [
			{
				id: 'review-kpis',
				href: '/review',
				title: 'Doubt Queue KPIs',
				eyebrow: 'Queue telemetry',
				description: 'Live total, retry, and stuck counters for the active subject.',
				category: 'analytics',
				icon: 'target',
				defaultSize: '2x1'
			},
			{
				id: 'review-tabs',
				href: '/review',
				title: 'Subject Queue Tabs',
				eyebrow: 'Filter',
				description: 'Switch between Physics, Chemistry, and Maths doubt queues.',
				category: 'utilities',
				icon: 'grid',
				defaultSize: '1x1'
			},
			{
				id: 'review-queue',
				href: '/review',
				title: 'Question Review List',
				eyebrow: 'Active recall',
				description: 'Retry and stuck items with Solve, Notes, Ask Duck, and Flashcard actions.',
				category: 'revision',
				icon: 'layers',
				defaultSize: '2x2'
			}
		]
	},
	'/plan': {
		href: '/plan',
		defaultColumns: 3,
		defaultView: 'planner',
		views: [
			{ id: 'planner', label: 'Daily Planner' },
			{ id: 'goals', label: 'Goals Tracker' }
		],
		modules: [
			{
				id: 'plan-toolbar',
				href: '/plan',
				title: 'Planner Toolbar & Auto Balance',
				eyebrow: 'Controls',
				description: 'Date navigation, AI Auto Balance trigger, Guide, and Week/Month switch.',
				category: 'utilities',
				icon: 'sliders',
				defaultSize: '2x1'
			},
			{
				id: 'plan-strip',
				href: '/plan',
				title: 'Week & Month Calendar Strip',
				eyebrow: 'Calendar',
				description: 'Interactive week/month selector with drag-to-reschedule drop targets.',
				category: 'planner',
				icon: 'calendar-check',
				defaultSize: '2x1'
			},
			{
				id: 'plan-timetable',
				href: '/plan',
				title: 'Daily Coaching Timetable',
				eyebrow: 'Timetable',
				description: 'Coaching timetable periods overlaid on the selected day.',
				category: 'coaching',
				icon: 'clock',
				defaultSize: '2x1'
			},
			{
				id: 'plan-tasks',
				href: '/plan',
				title: 'Scheduled Study Blocks',
				eyebrow: 'Execution',
				description: 'Drag-reorderable study tasks, search, import to-dos, and routines.',
				category: 'planner',
				icon: 'plan',
				defaultSize: '2x2'
			},
			{
				id: 'plan-composer',
				href: '/plan',
				title: 'Add Study Block Form',
				eyebrow: 'Quick add',
				description: 'Form to schedule timed study blocks and subject sessions.',
				category: 'utilities',
				icon: 'plus',
				defaultSize: '1x1'
			},
			{
				id: 'plan-upcoming',
				href: '/plan',
				title: 'Upcoming This Week',
				eyebrow: 'Lookahead',
				description: 'Quick jump chips for upcoming days with planned tasks.',
				category: 'planner',
				icon: 'trend',
				defaultSize: '1x1'
			},
			{
				id: 'plan-reflection',
				href: '/plan',
				title: 'Daily Reflection Journal',
				eyebrow: 'Journal',
				description: 'Post-study reflection and mistake takeaways for the selected day.',
				category: 'utilities',
				icon: 'edit',
				defaultSize: '2x1'
			}
		]
	},
	'/tests': {
		href: '/tests',
		defaultColumns: 3,
		defaultView: 'mocks',
		views: [
			{ id: 'mocks', label: 'Mock Scores' },
			{ id: 'mistakes', label: 'Mistake Book' }
		],
		modules: [
			{
				id: 'tests-categories',
				href: '/tests',
				title: 'Mock Category Switcher',
				eyebrow: 'Filter',
				description: 'Switch between BTest Mocks, Alt Mocks, and CET Mocks.',
				category: 'utilities',
				icon: 'grid',
				defaultSize: '2x1'
			},
			{
				id: 'tests-kpis',
				href: '/tests',
				title: 'Score & Negative Bleed KPIs',
				eyebrow: 'Benchmarks',
				description: 'Total logged tests, personal best, accuracy, and negative penalty.',
				category: 'analytics',
				icon: 'tests',
				defaultSize: '2x1'
			},
			{
				id: 'tests-trend',
				href: '/tests',
				title: 'Score Progression & Variance',
				eyebrow: 'Progression',
				description: 'Score progression curve and Physics/Chemistry/Maths breakdowns.',
				category: 'analytics',
				icon: 'trend',
				defaultSize: '2x1'
			},
			{
				id: 'tests-list',
				href: '/tests',
				title: 'Past Mock Tests',
				eyebrow: 'History',
				description: 'Logged BTest, Alt, and CET papers with scores and tags.',
				category: 'planner',
				icon: 'layers',
				defaultSize: '2x2'
			},
			{
				id: 'tests-diagnostics',
				href: '/tests',
				title: 'Test Diagnostics',
				eyebrow: 'Error insights',
				description: 'Subject leak diagnostics and high-impact recovery estimates.',
				category: 'revision',
				icon: 'alert',
				defaultSize: '1x1'
			},
			{
				id: 'tests-mistake-sheet',
				href: '/tests',
				title: 'Test Day Paper Sheet Banner',
				eyebrow: 'Mistake book',
				description: 'Compile personal mistakes and starred formulas into a printable sheet.',
				category: 'revision',
				icon: 'printer',
				defaultSize: '2x1'
			}
		]
	},
	'/dump': {
		href: '/dump',
		defaultColumns: 2,
		modules: [
			{
				id: 'dump-stats',
				href: '/dump',
				title: 'Vault Quick Stats',
				eyebrow: 'Storage',
				description: 'Total stored study files, compressed ZIP size, and active sections.',
				category: 'analytics',
				icon: 'layers',
				defaultSize: '2x1'
			},
			{
				id: 'dump-scratchpad',
				href: '/dump',
				title: 'Quick Scratchpad & Brain Dump',
				eyebrow: 'Brain dump',
				description: 'Auto-saving notes with Copy, To-Do conversion, and Ask AI triggers.',
				category: 'utilities',
				icon: 'edit',
				defaultSize: '2x1'
			},
			{
				id: 'dump-files',
				href: '/dump',
				title: 'Files & Subject Explorer',
				eyebrow: 'Explorer',
				description: 'Section tabs, search, reader modal, and Physics/Chemistry/Maths files.',
				category: 'planner',
				icon: 'grid',
				defaultSize: '2x2'
			},
			{
				id: 'dump-archives',
				href: '/dump',
				title: 'Section Archives in Cloud Storage',
				eyebrow: 'Cloud sync',
				description: 'Downloadable ZIP archive cards for P, C, M, and Others.',
				category: 'utilities',
				icon: 'download',
				defaultSize: '1x1'
			}
		]
	},
	'/todo': {
		href: '/todo',
		defaultColumns: 2,
		defaultView: 'tasks',
		views: [
			{ id: 'tasks', label: 'Tasks' },
			{ id: 'checklist', label: 'Checklist' },
			{ id: 'btest', label: 'btest' }
		],
		modules: [
			{
				id: 'todo-quick-add',
				href: '/todo',
				title: 'Quick Task Input',
				eyebrow: 'Capture',
				description: 'Enter-to-add input bar for instant task capture.',
				category: 'utilities',
				icon: 'plus',
				defaultSize: '2x1'
			},
			{
				id: 'todo-progress',
				href: '/todo',
				title: 'Completion Progress Card',
				eyebrow: 'Completion',
				description: 'Live progress meter tracking done vs remaining tasks.',
				category: 'progress',
				icon: 'check',
				defaultSize: '1x1'
			},
			{
				id: 'todo-toolbar',
				href: '/todo',
				title: 'Filters, AI Triage & Send to Plan',
				eyebrow: 'Actions',
				description: 'Status filters, Ex 1 & Ex 2 substeps, AI ROI triage, and Plan transfer.',
				category: 'utilities',
				icon: 'sliders',
				defaultSize: '1x1'
			},
			{
				id: 'todo-list',
				href: '/todo',
				title: 'Task Board & Subtasks',
				eyebrow: 'Execution',
				description: 'Reorderable task rows, ROI tags, and expandable subtask checklists.',
				category: 'planner',
				icon: 'list',
				defaultSize: '2x2'
			}
		]
	},
	'/focus': {
		href: '/focus',
		defaultColumns: 3,
		modules: [
			{
				id: 'focus-toolbar',
				href: '/focus',
				title: 'Action & Audio Toolbar',
				eyebrow: 'Controls',
				description: 'Quick Log, Deep Work lock, Lecture Theater, Teach Duck, PiP, and Ambient noise.',
				category: 'utilities',
				icon: 'sliders',
				defaultSize: '2x1'
			},
			{
				id: 'focus-stage',
				href: '/focus',
				title: 'Timer Ring & Focus Pet',
				eyebrow: 'Deep work',
				description: 'Pomodoro & Stopwatch dial, presets, subject/chapter selector, and Focus Pet.',
				category: 'progress',
				icon: 'focus',
				defaultSize: '2x2'
			},
			{
				id: 'focus-kpis',
				href: '/focus',
				title: 'Weekly KPI Cards',
				eyebrow: 'Session stats',
				description: 'Weekly Total, Completed Sessions, Min 1h Streak, and Daily Streak Goal.',
				category: 'analytics',
				icon: 'stats',
				defaultSize: '2x1'
			},
			{
				id: 'focus-peak',
				href: '/focus',
				title: 'Peak Productivity Window',
				eyebrow: 'Chronotype',
				description: 'Identifies your highest-output focus window across the day.',
				category: 'analytics',
				icon: 'sunrise',
				defaultSize: '1x1'
			},
			{
				id: 'focus-health',
				href: '/focus',
				title: 'Subject Health Freshness',
				eyebrow: 'Subjects',
				description: 'Recency badges for Physics, Chemistry, and Maths sessions.',
				category: 'progress',
				icon: 'flame',
				defaultSize: '1x1'
			},
			{
				id: 'focus-goal',
				href: '/focus',
				title: 'Weekly Hour Goal Bar',
				eyebrow: 'Target',
				description: 'Progress meter against your weekly focus hour milestone.',
				category: 'progress',
				icon: 'target',
				defaultSize: '1x1'
			},
			{
				id: 'focus-ghost',
				href: '/focus',
				title: 'Ghost Pacer',
				eyebrow: 'Live pace',
				description: 'Real-time pacing comparison against your active focus benchmark.',
				category: 'progress',
				icon: 'pulse',
				defaultSize: '2x1'
			},
			{
				id: 'focus-daily-activity',
				href: '/focus',
				title: 'Daily Activity Timeline',
				eyebrow: 'Breakdown',
				description: 'Today’s focus timeline and recorded session log.',
				category: 'analytics',
				icon: 'clock',
				defaultSize: '2x1'
			},
			{
				id: 'focus-activity-map',
				href: '/focus',
				title: 'Focus Activity Heatmap',
				eyebrow: 'Consistency',
				description: 'Visual matrix of deep-work intensity over recent days.',
				category: 'analytics',
				icon: 'grid',
				defaultSize: '2x1'
			},
			{
				id: 'focus-leaderboard',
				href: '/focus',
				title: 'Subject Leaderboard',
				eyebrow: 'Distribution',
				description: 'Ranking of Physics, Chemistry, and Maths by time invested.',
				category: 'analytics',
				icon: 'trophy',
				defaultSize: '1x1'
			},
			{
				id: 'focus-analysis',
				href: '/focus',
				title: 'Study Analysis',
				eyebrow: 'Insights',
				description: 'Deep work patterns, focus durations, and topic breakdowns.',
				category: 'analytics',
				icon: 'brain',
				defaultSize: '2x1'
			},
			{
				id: 'focus-weekly-report',
				href: '/focus',
				title: 'Weekly Report Card',
				eyebrow: 'Summary',
				description: 'Shareable weekly deep work summary and consistency metrics.',
				category: 'analytics',
				icon: 'share',
				defaultSize: '1x1'
			}
		]
	},
	'/revise': {
		href: '/revise',
		defaultColumns: 3,
		defaultView: 'topic',
		views: [
			{ id: 'topic', label: 'Topic Decay' },
			{ id: 'flashcards', label: 'Flashcards' },
			{ id: 'stuck', label: 'Review' },
			{ id: 'reminders', label: 'Reminders' }
		],
		modules: [
			{
				id: 'revise-heatmap',
				href: '/revise',
				title: '90-Day Recall Heatmap',
				eyebrow: 'Consistency',
				description: 'Daily spaced repetition density across the past 90 days.',
				category: 'analytics',
				icon: 'grid',
				defaultSize: '2x1'
			},
			{
				id: 'revise-kpis',
				href: '/revise',
				title: 'Revision Queue KPIs',
				eyebrow: 'Queue',
				description: 'Chapters tracked, due today, and revised today counters.',
				category: 'revision',
				icon: 'revise',
				defaultSize: '1x1'
			},
			{
				id: 'revise-filters',
				href: '/revise',
				title: 'Due/Critical Tabs & Spacing Filters',
				eyebrow: 'Filter',
				description: 'Search chapters, filter by subject, and toggle Steady/Fast/Smart chips.',
				category: 'utilities',
				icon: 'sliders',
				defaultSize: '2x1'
			},
			{
				id: 'revise-chapters',
				href: '/revise',
				title: 'Active Recall Chapter Cards',
				eyebrow: 'Forgetting curve',
				description: 'FSRS decay cards with instant revise and AI Crash Course actions.',
				category: 'revision',
				icon: 'brain',
				defaultSize: '2x2'
			}
		]
	},
	'/stats': {
		href: '/stats',
		defaultColumns: 2,
		modules: [
			{
				id: 'stats-ai',
				href: '/stats',
				title: 'AI Weakness Analyzer',
				eyebrow: 'Mentor',
				description: 'Gemini strategy insights derived from Elo and mistake patterns.',
				category: 'analytics',
				icon: 'sparkles',
				defaultSize: '2x1'
			},
			{
				id: 'stats-rank',
				href: '/stats',
				title: 'Player Rank & Elo',
				eyebrow: 'Gamification',
				description: 'XP tier progress and Physics / Chemistry / Maths Elo ratings.',
				category: 'progress',
				icon: 'trophy',
				defaultSize: '2x1'
			},
			{
				id: 'stats-weekly',
				href: '/stats',
				title: 'Shareable Report Card',
				eyebrow: 'Export',
				description: 'Generate daily and weekly progress summary cards.',
				category: 'analytics',
				icon: 'share',
				defaultSize: '2x1'
			},
			{
				id: 'stats-momentum',
				href: '/stats',
				title: 'Momentum Status',
				eyebrow: 'Pace',
				description: 'Current streak pace status word and guidance.',
				category: 'progress',
				icon: 'flame',
				defaultSize: '1x1'
			},
			{
				id: 'stats-quick',
				href: '/stats',
				title: 'Quick Stats Grid',
				eyebrow: 'Summary',
				description: 'Active study days this month, streak, daily average, and best day.',
				category: 'analytics',
				icon: 'stats',
				defaultSize: '1x1'
			},
			{
				id: 'stats-yearly',
				href: '/stats',
				title: '365-Day Study Matrix',
				eyebrow: 'Matrix',
				description: 'Full-year activity heatmap and streak freeze balance.',
				category: 'analytics',
				icon: 'calendar-check',
				defaultSize: '2x1'
			},
			{
				id: 'stats-identity',
				href: '/stats',
				title: 'Identity & Milestones',
				eyebrow: 'Milestones',
				description: 'Lifetime focus hours, sessions, chapters hit, and max streak.',
				category: 'progress',
				icon: 'shield',
				defaultSize: '1x1'
			},
			{
				id: 'stats-deep',
				href: '/stats',
				title: 'Deep Work Insights',
				eyebrow: 'Chronotype',
				description: 'Peak focus hour window and 24-hour distribution chart.',
				category: 'analytics',
				icon: 'sunrise',
				defaultSize: '2x1'
			},
			{
				id: 'stats-portfolio',
				href: '/stats',
				title: 'Subject Portfolio',
				eyebrow: 'Subjects',
				description: 'Focus hours and questions solved split across P / C / M.',
				category: 'analytics',
				icon: 'layers',
				defaultSize: '1x1'
			},
			{
				id: 'stats-academic',
				href: '/stats',
				title: 'Academic Performance',
				eyebrow: 'Exams',
				description: 'Logged test count, average score %, personal best, and trend.',
				category: 'analytics',
				icon: 'tests',
				defaultSize: '1x1'
			},
			{
				id: 'stats-dna',
				href: '/stats',
				title: 'Behavioral DNA',
				eyebrow: 'Weekly rhythm',
				description: 'Day-of-week focus pattern across Sunday through Saturday.',
				category: 'analytics',
				icon: 'pulse',
				defaultSize: '1x1'
			},
			{
				id: 'stats-velocity',
				href: '/stats',
				title: 'Weekly Velocity',
				eyebrow: 'Pace delta',
				description: 'This week vs last week pace comparison at the same weekday.',
				category: 'analytics',
				icon: 'trend',
				defaultSize: '2x1'
			}
		]
	},
	'/leaderboard': {
		href: '/leaderboard',
		defaultColumns: 2,
		modules: [
			{
				id: 'leaderboard-cap',
				href: '/leaderboard',
				title: 'Verified Focus Daily Cap Bar',
				eyebrow: 'Healthy Study',
				description: 'Daily server-verified focus progress toward the 8h taper and 10h cap.',
				category: 'progress',
				icon: 'focus',
				defaultSize: '2x1'
			},
			{
				id: 'leaderboard-podium',
				href: '/leaderboard',
				title: 'Top 3 Podium',
				eyebrow: 'Leaders',
				description: 'Top three aspirants with prestige badges and verified focus.',
				category: 'analytics',
				icon: 'trophy',
				defaultSize: '2x1'
			},
			{
				id: 'leaderboard-table',
				href: '/leaderboard',
				title: 'Rankings Table',
				eyebrow: 'Standings',
				description: 'Overall and P/C/M subject rankings with your sticky rank row.',
				category: 'analytics',
				icon: 'grid',
				defaultSize: '2x2'
			}
		]
	},
	'/reminders': {
		href: '/reminders',
		defaultColumns: 2,
		modules: [
			{
				id: 'reminders-filter',
				href: '/reminders',
				title: 'Reminder Source Filter Bar',
				eyebrow: 'Filter',
				description: 'Filter alerts by Spaced Recall, Tasks, Deadlines, or Custom Nudges.',
				category: 'utilities',
				icon: 'sliders',
				defaultSize: '2x1'
			},
			{
				id: 'reminders-overdue',
				href: '/reminders',
				title: 'Overdue Alerts',
				eyebrow: 'Urgent',
				description: 'Overdue spaced revisions, tasks, and deadlines with Snooze All.',
				category: 'revision',
				icon: 'alert',
				defaultSize: '2x1'
			},
			{
				id: 'reminders-today',
				href: '/reminders',
				title: 'Due Today',
				eyebrow: 'Today',
				description: 'Deadlines, tasks, and nudges due today.',
				category: 'planner',
				icon: 'clock',
				defaultSize: '1x1'
			},
			{
				id: 'reminders-week',
				href: '/reminders',
				title: 'Later This Week',
				eyebrow: 'Horizon',
				description: 'Upcoming reminders and revision triggers across the next 7 days.',
				category: 'planner',
				icon: 'reminders',
				defaultSize: '1x1'
			}
		]
	},
	'/settings': {
		href: '/settings',
		defaultColumns: 2,
		modules: [
			{
				id: 'settings-profile',
				href: '/settings',
				title: 'Profile & Exam Targets',
				eyebrow: 'Account',
				description: 'Username, exam date countdown, weekly/streak hours, and target wizard.',
				category: 'utilities',
				icon: 'settings',
				defaultSize: '1x1'
			},
			{
				id: 'settings-coaching',
				href: '/settings',
				title: 'Coaching Profile',
				eyebrow: 'Institute',
				description: 'Switch between BT Native Sync and Universal Study Log.',
				category: 'coaching',
				icon: 'library',
				defaultSize: '1x1'
			},
			{
				id: 'settings-appearance',
				href: '/settings',
				title: 'Appearance & Themes',
				eyebrow: 'Visuals',
				description: 'Accent colors, 15+ themes, reduced motion, live wallpaper & eco mode.',
				category: 'utilities',
				icon: 'palette',
				defaultSize: '2x1'
			},
			{
				id: 'settings-wallpaper',
				href: '/settings',
				title: 'Wallpaper & Liquid Glass',
				eyebrow: 'Surfaces',
				description: 'Custom wallpapers, history gallery, glass strength, and VisionOS acrylic.',
				category: 'utilities',
				icon: 'tv',
				defaultSize: '2x1'
			},
			{
				id: 'settings-study-flow',
				href: '/settings',
				title: 'Study Flow & Experience',
				eyebrow: 'Presets',
				description: 'Choose minimalist, discipline, score-booster, command center, or custom flow.',
				category: 'planner',
				icon: 'target',
				defaultSize: '2x1'
			},
			{
				id: 'settings-dashboard-layout',
				href: '/settings',
				title: 'Dashboard Layout',
				eyebrow: 'Home studio',
				description: 'Premade layout previews and quick Bento editor launcher.',
				category: 'planner',
				icon: 'grid',
				defaultSize: '2x1'
			},
			{
				id: 'settings-workspace',
				href: '/settings',
				title: 'Sidebar & Navigation',
				eyebrow: 'Navigation',
				description: 'Sidebar width resize, icon-rail collapse, menu order, and Workspace Builder.',
				category: 'planner',
				icon: 'sliders',
				defaultSize: '2x1',
				locked: true
			},
			{
				id: 'settings-feedback',
				href: '/settings',
				title: 'Feedback & Feel',
				eyebrow: 'Tactile',
				description: 'Toggle mobile haptics and micro-sound UI feedback.',
				category: 'utilities',
				icon: 'bolt',
				defaultSize: '1x1'
			},
			{
				id: 'settings-pet',
				href: '/settings',
				title: 'Evolvable Focus Companion',
				eyebrow: 'Tamagotchi',
				description: 'Inspect companion evolution state and choose base essence (Orb/Crystal/Flame).',
				category: 'progress',
				icon: 'brain',
				defaultSize: '1x1'
			},
			{
				id: 'settings-data',
				href: '/settings',
				title: 'Data & Snapshot Vault',
				eyebrow: 'Backups',
				description: 'Export JSON/CSV backups, IndexedDB snapshots, legacy import, and reset.',
				category: 'utilities',
				icon: 'shield',
				defaultSize: '2x1'
			}
		]
	}
};

const KNOWN_WIDGET_TYPES = new Set(
	Object.keys(NATIVE_WIDGET_REGISTRY).filter((type) => type !== CUSTOM_CARD_TYPE)
);

export function getSectionDefinition(href: string): SectionDefinition | undefined {
	return SECTION_DEFINITIONS[href];
}

export function getSectionModule(href: string, moduleId: string): SectionModuleSpec | undefined {
	return SECTION_DEFINITIONS[href]?.modules.find((mod) => mod.id === moduleId);
}

export function defaultSectionLayout(href: string): SectionLayoutConfig {
	const def = SECTION_DEFINITIONS[href];
	if (!def) {
		return { columns: 2, blocks: [] };
	}
	return {
		columns: def.defaultColumns,
		blocks: def.modules.map((mod) => ({
			id: mod.id,
			kind: 'module',
			size: mod.defaultSize
		})),
		...(def.defaultView ? { defaultView: def.defaultView } : {})
	};
}

function clampCols(cols: unknown, fallback: 1 | 2 | 3 | 4): 1 | 2 | 3 | 4 {
	return cols === 1 || cols === 2 || cols === 3 || cols === 4 ? cols : fallback;
}

function clampSize(size: unknown, fallback: WidgetSpanPreset): WidgetSpanPreset {
	return size === '1x1' || size === '2x1' || size === '2x2' ? size : fallback;
}

export function normalizeSectionLayout(
	href: string,
	raw?: Partial<SectionLayoutConfig>
): SectionLayoutConfig {
	const def = SECTION_DEFINITIONS[href];
	const fallback = defaultSectionLayout(href);
	if (!def || !raw) return fallback;

	const columns = clampCols(raw.columns, def.defaultColumns);
	const knownModules = new Map(def.modules.map((mod) => [mod.id, mod]));
	const validViews = new Set((def.views ?? []).map((view) => view.id));
	const defaultView =
		def.views && def.views.length > 0
			? raw.defaultView && validViews.has(raw.defaultView)
				? raw.defaultView
				: def.defaultView
			: undefined;

	const seenModules = new Set<string>();
	const seenWidgets = new Set<string>();
	const blocks: SectionBlockChoice[] = [];

	if (Array.isArray(raw.blocks)) {
		for (const block of raw.blocks) {
			if (!block || typeof block.id !== 'string') continue;
			if (block.kind === 'module') {
				const spec = knownModules.get(block.id);
				if (!spec || seenModules.has(block.id)) continue;
				seenModules.add(block.id);
				blocks.push({ id: block.id, kind: 'module', size: clampSize(block.size, spec.defaultSize) });
			} else if (block.kind === 'widget') {
				if (!KNOWN_WIDGET_TYPES.has(block.id) || seenWidgets.has(block.id)) continue;
				seenWidgets.add(block.id);
				const entry = NATIVE_WIDGET_REGISTRY[block.id];
				const widgetFallback: WidgetSpanPreset =
					entry?.defaultHeight === 'lg' ? '2x2' : (entry?.defaultSpan ?? 1) >= 2 ? '2x1' : '1x1';
				blocks.push({ id: block.id, kind: 'widget', size: clampSize(block.size, widgetFallback) });
			}
		}
	} else {
		blocks.push(...fallback.blocks);
		for (const mod of def.modules) seenModules.add(mod.id);
	}

	for (const mod of def.modules) {
		if (mod.locked && !seenModules.has(mod.id)) {
			seenModules.add(mod.id);
			blocks.push({ id: mod.id, kind: 'module', size: mod.defaultSize });
		}
	}

	return {
		columns,
		blocks,
		...(defaultView ? { defaultView } : {})
	};
}

export function resolveSectionLayout(ui: UiPreferences | undefined, href: string): SectionLayoutConfig {
	const raw = ui?.sectionLayouts?.[href];
	return normalizeSectionLayout(href, raw);
}

export function isSectionDefault(href: string, config: SectionLayoutConfig): boolean {
	const normalized = normalizeSectionLayout(href, config);
	const def = defaultSectionLayout(href);
	return (
		normalized.columns === def.columns &&
		(normalized.defaultView ?? undefined) === (def.defaultView ?? undefined) &&
		JSON.stringify(normalized.blocks) === JSON.stringify(def.blocks)
	);
}

export interface SectionViewHelper {
	config: SectionLayoutConfig;
	columns: 1 | 2 | 3 | 4;
	defaultView?: string;
	has: (moduleId: string) => boolean;
	orderOf: (moduleId: string) => number;
	topWidgets: SectionBlockChoice[];
	bottomWidgets: SectionBlockChoice[];
}

export function createSectionViewHelper(ui: UiPreferences | undefined, href: string): SectionViewHelper {
	const config = resolveSectionLayout(ui, href);
	const orderMap = new Map<string, number>();
	let firstModuleIdx = -1;

	config.blocks.forEach((block, idx) => {
		if (block.kind === 'module') {
			orderMap.set(block.id, idx + 1);
			if (firstModuleIdx === -1) firstModuleIdx = idx;
		}
	});

	const topWidgets: SectionBlockChoice[] = [];
	const bottomWidgets: SectionBlockChoice[] = [];
	config.blocks.forEach((block, idx) => {
		if (block.kind !== 'widget') return;
		if (firstModuleIdx !== -1 && idx < firstModuleIdx) topWidgets.push(block);
		else bottomWidgets.push(block);
	});

	return {
		config,
		columns: config.columns,
		defaultView: config.defaultView,
		has: (moduleId: string) => orderMap.has(moduleId),
		orderOf: (moduleId: string) => orderMap.get(moduleId) ?? 99,
		topWidgets,
		bottomWidgets
	};
}
