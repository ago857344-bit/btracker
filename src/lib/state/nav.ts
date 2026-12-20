export type NavToolIcon =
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
	| 'trophy'
	| 'reminders'
	| 'settings';

export interface NavTool {
	href: string;
	label: string;
	shortLabel: string;
	icon: NavToolIcon;
	description: string;
}

export const NAV_TOOLS: readonly NavTool[] = [
	{
		href: '/',
		label: 'Home',
		shortLabel: 'Home',
		icon: 'home',
		description: 'Your dashboard canvas with the widgets you choose.'
	},
	{
		href: '/log',
		label: 'Log',
		shortLabel: 'Log',
		icon: 'grid',
		description: 'Question practice log with accuracy and solve targets.'
	},
	{
		href: '/review',
		label: 'Review',
		shortLabel: 'Review',
		icon: 'target',
		description: 'Mistakes book, starred questions and review queue.'
	},
	{
		href: '/plan',
		label: 'Plan',
		shortLabel: 'Plan',
		icon: 'plan',
		description: 'Daily planner, timetable periods and study routines.'
	},
	{
		href: '/tests',
		label: 'Tests',
		shortLabel: 'Tests',
		icon: 'tests',
		description: 'Mock test scores, trends and negative marking analysis.'
	},
	{
		href: '/dump',
		label: 'Study Dump',
		shortLabel: 'Dump',
		icon: 'layers',
		description: 'Capture notes, files and brain dumps in one place.'
	},
	{
		href: '/todo',
		label: 'To Do',
		shortLabel: 'To Do',
		icon: 'list',
		description: 'Tasks, chapter checklists and syllabus substeps.'
	},
	{
		href: '/focus',
		label: 'Focus',
		shortLabel: 'Focus',
		icon: 'focus',
		description: 'Deep work timer, stopwatch and soundscapes.'
	},
	{
		href: '/revise',
		label: 'Revise',
		shortLabel: 'Revise',
		icon: 'revise',
		description: 'Spaced revision queue powered by recall decay.'
	},
	{
		href: '/stats',
		label: 'Stats',
		shortLabel: 'Stats',
		icon: 'stats',
		description: 'Study analytics, heatmaps and progress charts.'
	},
	{
		href: '/leaderboard',
		label: 'Leaderboard',
		shortLabel: 'Ranks',
		icon: 'trophy',
		description: 'Global, seasonal and P/C/M subject rankings with verified focus.'
	},
	{
		href: '/reminders',
		label: 'Reminders',
		shortLabel: 'Reminders',
		icon: 'reminders',
		description: 'Custom reminders and study nudges.'
	},
	{
		href: '/settings',
		label: 'Settings',
		shortLabel: 'Settings',
		icon: 'settings',
		description: 'Appearance, preferences and workspace controls.'
	}
];

export const ALL_NAV_HREFS: readonly string[] = NAV_TOOLS.map((tool) => tool.href);

/** Home and Settings stay in the sidebar so a workspace can never lock the user out. */
export const LOCKED_NAV_HREFS: readonly string[] = ['/', '/settings'];

export function isLockedNavHref(href: string): boolean {
	return LOCKED_NAV_HREFS.includes(href);
}

export function navToolByHref(href: string): NavTool | undefined {
	return NAV_TOOLS.find((tool) => tool.href === href);
}
