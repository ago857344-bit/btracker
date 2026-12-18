import type { DashboardTab, StudyFlowMode } from '$lib/types/tracker';
import { getWidgetsForStudyFlow } from '$lib/state/defaults';
import { createDashboardDoc } from './doc';

export interface BuiltInTemplate {
	id: string;
	name: string;
	description: string;
	icon: string;
	accent: string;
	flow: StudyFlowMode;
	/** Enabled blocks in the preset, computed once at module load. */
	blockCount: number;
}

function presetBlockCount(flow: StudyFlowMode): number {
	const doc = createDashboardDoc(getWidgetsForStudyFlow(flow));
	const tab = doc.tabs[0];
	if (!tab) return 0;
	return tab.sections.reduce((total, section) => total + section.blocks.filter((block) => block.enabled).length, 0);
}

export const BUILT_IN_TEMPLATES: BuiltInTemplate[] = [
	{
		id: 'template:builtin-focus',
		name: 'Focus & Log',
		description: 'Deep-work home: daily progress, subjects, quote and the activity feed.',
		icon: 'focus',
		accent: '#5b8cff',
		flow: 'focus-log',
		blockCount: presetBlockCount('focus-log')
	},
	{
		id: 'template:builtin-planner',
		name: 'Planner routine',
		description: 'Coaching timetable, homework, up-next tasks and a scratchpad.',
		icon: 'plan',
		accent: '#22b07d',
		flow: 'planner-routine',
		blockCount: presetBlockCount('planner-routine')
	},
	{
		id: 'template:builtin-revision',
		name: 'Revision & mocks',
		description: 'Spaced revision queue, new targets and subject hubs first.',
		icon: 'revise',
		accent: '#f59e0b',
		flow: 'revision-mocks',
		blockCount: presetBlockCount('revision-mocks')
	},
	{
		id: 'template:builtin-everything',
		name: 'Everything',
		description: 'The full command centre: all widgets on one dense board.',
		icon: 'grid',
		accent: '#7c5cff',
		flow: 'all-features',
		blockCount: presetBlockCount('all-features')
	}
];

export function builtInTemplateById(id: string): BuiltInTemplate | undefined {
	return BUILT_IN_TEMPLATES.find((template) => template.id === id);
}

/** Fresh tab for a built-in preset; callers mint new ids before inserting. */
export function buildBuiltInTemplateTab(id: string): DashboardTab | null {
	const definition = builtInTemplateById(id);
	if (!definition) return null;
	const doc = createDashboardDoc(getWidgetsForStudyFlow(definition.flow));
	return doc.tabs[0] ? structuredClone(doc.tabs[0]) : null;
}

export function countEnabledBlocks(tab: DashboardTab): number {
	return tab.sections.reduce((total, section) => total + section.blocks.filter((block) => block.enabled).length, 0);
}
