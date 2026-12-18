import { describe, expect, it } from 'vitest';
import { createInitialTrackerState } from '$lib/state/defaults';
import { ALL_NAV_HREFS } from '$lib/state/nav';
import {
	applyCustomWorkspace,
	buildWorkspaceDoc,
	initialWorkspaceDraft,
	selectionFromDashboard,
	WORKSPACE_WIDGETS,
	workspaceDashboardChanged
} from '$lib/state/workspace';
import { createDashboardDoc } from '$lib/dashboard/doc';
import { mergeTrackerStates } from '$lib/services/sync';
import type { TrackerState } from '$lib/types/tracker';

function customDraft(overrides: Partial<ReturnType<typeof initialWorkspaceDraft>> = {}) {
	const base = initialWorkspaceDraft();
	return {
		visibleNav: ['/', '/plan', '/tests', '/settings'],
		hiddenNav: [],
		widgets: [
			{ type: 'daily-progress', size: '2x1' as const },
			{ type: 'quote', size: '1x1' as const },
			{ type: 'activity', size: '2x2' as const }
		],
		columns: 2 as const,
		...overrides
	};
}

describe('initialWorkspaceDraft', () => {
	it('starts from all pages and the current dashboard widgets', () => {
		const state = createInitialTrackerState();
		const draft = initialWorkspaceDraft(state.ui);
		expect(draft.visibleNav).toEqual([...ALL_NAV_HREFS]);
		expect(draft.hiddenNav).toEqual([]);
		expect(draft.widgets.length).toBeGreaterThan(0);
		expect(draft.widgets.every((widget) => WORKSPACE_WIDGETS.some((entry) => entry.type === widget.type))).toBe(
			true
		);
	});

	it('reflects hidden pages and saved order without ever dropping locked pages', () => {
		const state = createInitialTrackerState();
		state.ui.hiddenNav = ['/dump', '/tests', '/'];
		state.ui.navOrder = ['/settings', '/plan', '/tests', '/dump'];
		const draft = initialWorkspaceDraft(state.ui);
		expect(draft.visibleNav.slice(0, 2)).toEqual(['/settings', '/plan']);
		expect(draft.visibleNav).toContain('/');
		expect(draft.hiddenNav).toEqual(expect.arrayContaining(['/tests', '/dump']));
		expect(draft.hiddenNav).not.toContain('/');
	});

	it('falls back to legacy widgets when there is no dashboard document', () => {
		const state = createInitialTrackerState();
		state.ui.dashboard = undefined;
		const selection = selectionFromDashboard(undefined, state.ui.widgets);
		expect(selection.widgets.length).toBeGreaterThan(0);
		expect(selection.columns).toBe(3);
	});

	it('ignores unknown and disabled widgets from the dashboard', () => {
		const state = createInitialTrackerState();
		const doc = createDashboardDoc([
			{ id: 'quote', enabled: true, order: 0, span: 1 },
			{ id: 'subjects', enabled: false, order: 1, span: 2 }
		]);
		const docWithJunk = structuredClone(doc);
		docWithJunk.tabs[0].sections[0].blocks.push({
			...docWithJunk.tabs[0].sections[0].blocks[0],
			instanceId: 'custom:junk',
			type: 'not-a-widget',
			order: 2,
			enabled: true
		});
		const selection = selectionFromDashboard(docWithJunk);
		expect(selection.widgets).toEqual([{ type: 'quote', size: '1x1' }]);
	});
});

describe('buildWorkspaceDoc', () => {
	it('maps sizes and columns in selection order and dedupes', () => {
		const doc = buildWorkspaceDoc(
			[
				{ type: 'activity', size: '2x2' },
				{ type: 'quote', size: '1x1' },
				{ type: 'quote', size: '2x1' },
				{ type: 'ghost-widget', size: '2x1' }
			],
			2
		);
		const section = doc.tabs[0].sections[0];
		expect(section.columns).toBe(2);
		expect(section.blocks.map((block) => block.type)).toEqual(['activity', 'quote']);
		expect(section.blocks[0]).toMatchObject({ span: 2, height: 'lg' });
		expect(section.blocks[1]).toMatchObject({ span: 1, height: 'sm' });
		expect(doc.customized).toBe(true);
	});
});

describe('applyCustomWorkspace', () => {
	it('hides unselected pages, keeps locked pages, and marks the workspace custom', () => {
		const state = createInitialTrackerState();
		const draft = customDraft({ widgets: [], columns: 3 });
		// Even if a locked page is omitted, it must be restored as visible.
		draft.visibleNav = ['/plan', '/tests'];
		const result = applyCustomWorkspace(state, draft, { replaceDashboard: false });

		expect(result.visibleCount).toBe(4);
		expect(result.hiddenCount).toBe(ALL_NAV_HREFS.length - 4);
		expect(state.ui.hiddenNav).not.toContain('/');
		expect(state.ui.hiddenNav).not.toContain('/settings');
		expect(state.ui.hiddenNav).not.toContain('/plan');
		expect(state.ui.hiddenNav).toContain('/dump');
		expect(state.ui.navOrder?.slice(0, 4)).toEqual(['/plan', '/tests', '/', '/settings']);
		expect(state.ui.dashboardLayout).toBe('custom');
		expect(state.ui.studyFlowMode).toBe('custom');
		expect(state.onboarded).toBe(true);
		expect(result.dashboardRebuilt).toBe(false);
	});

	it('clears hiddenNav and navOrder when every page stays visible in default order', () => {
		const state = createInitialTrackerState();
		state.ui.hiddenNav = ['/dump'];
		state.ui.navOrder = ['/settings', '/'];
		const draft = customDraft({ visibleNav: [...ALL_NAV_HREFS] });
		applyCustomWorkspace(state, draft, { replaceDashboard: false });
		expect(state.ui.hiddenNav).toBeUndefined();
		expect(state.ui.navOrder).toBeUndefined();
	});

	it('rebuilds the dashboard, tombstones old ids and saves a backup template', () => {
		const state = createInitialTrackerState();
		state.ui.dashboard = createDashboardDoc(
			[
				{ id: 'quote', enabled: true, order: 0, span: 1 },
				{ id: 'subjects', enabled: true, order: 1, span: 2 }
			],
			{ customized: true }
		);
		const previousIds = state.ui.dashboard.tabs[0].sections[0].blocks.map((block) => block.instanceId);
		const result = applyCustomWorkspace(state, customDraft(), { replaceDashboard: true });

		expect(result.dashboardRebuilt).toBe(true);
		expect(result.backupSaved).toBe(true);
		const doc = state.ui.dashboard!;
		expect(doc.tabs[0].sections[0].columns).toBe(2);
		expect(doc.tabs[0].sections[0].blocks.map((block) => block.type)).toEqual([
			'daily-progress',
			'quote',
			'activity'
		]);
		for (const id of previousIds) {
			if (id !== 'native:quote') expect(state.deletedIds?.[id]).toBeTruthy();
		}
		expect(state.deletedIds?.['native:quote']).toBeUndefined();
		expect(doc.savedTemplates?.[0]?.name).toBe('Previous dashboard');
		expect(doc.savedTemplates?.[0]?.tabs[0].sections[0].blocks).toHaveLength(2);
	});

	it('does not save a backup template when the previous dashboard was untouched', () => {
		const state = createInitialTrackerState();
		state.ui.dashboard!.customized = false;
		const result = applyCustomWorkspace(state, customDraft(), { replaceDashboard: true });
		expect(result.dashboardRebuilt).toBe(true);
		expect(result.backupSaved).toBe(false);
		expect(state.ui.dashboard?.savedTemplates ?? []).toHaveLength(0);
	});

	it('rebuilds when no dashboard exists yet', () => {
		const state = createInitialTrackerState();
		delete state.ui.dashboard;
		const result = applyCustomWorkspace(state, customDraft(), { replaceDashboard: false });
		const rebuilt = (state as TrackerState).ui.dashboard;
		expect(result.dashboardRebuilt).toBe(true);
		expect(rebuilt?.tabs[0].sections[0].blocks).toHaveLength(3);
		expect(state.ui.widgets.find((widget) => widget.id === 'activity')?.enabled).toBe(true);
	});
});

describe('workspaceDashboardChanged', () => {
	it('detects widget and column changes but not nav changes', () => {
		const initial = customDraft();
		expect(workspaceDashboardChanged({ ...initial, visibleNav: ['/'] }, initial)).toBe(false);
		expect(workspaceDashboardChanged({ ...initial, columns: 3 }, initial)).toBe(true);
		expect(
			workspaceDashboardChanged(
				{ ...initial, widgets: [...initial.widgets, { type: 'subjects', size: '2x1' }] },
				initial
			)
		).toBe(true);
	});
});

describe('cross-device custom workspace sync merge', () => {
	it('preserves newer custom dashboard, sectionLayouts, and hiddenNav across devices even if another device logged questions later', () => {
		const deviceA = createInitialTrackerState();
		const draft = customDraft();
		draft.sections = {
			'/focus': {
				columns: 2,
				blocks: [
					{ kind: 'widget', id: 'daily-progress', size: '2x1' },
					{ kind: 'module', id: 'focus-timer', size: '2x1' }
				]
			}
		};
		applyCustomWorkspace(deviceA, draft, { replaceDashboard: true });
		deviceA.ui.workspaceUpdatedAt = 2_000_000;
		deviceA.ui.dashboard!.updatedAt = 2_000_000;
		deviceA.savedAt = '2026-12-18T10:00:00.000Z';

		// Device B only solved a question later (newer savedAt), with stale workspace layout timestamps.
		const deviceB = createInitialTrackerState();
		deviceB.savedAt = '2026-12-18T10:05:00.000Z';
		deviceB.ui.workspaceUpdatedAt = 1_000_000;
		deviceB.ui.dashboard!.updatedAt = 1_000_000;

		const merged = mergeTrackerStates(deviceB, deviceA);
		expect(merged.ui.dashboardLayout).toBe('custom');
		expect(merged.ui.studyFlowMode).toBe('custom');
		expect(merged.ui.hiddenNav).toEqual(deviceA.ui.hiddenNav);
		expect(merged.ui.navOrder).toEqual(deviceA.ui.navOrder);
		expect(merged.ui.sectionLayouts?.['/focus']).toEqual(deviceA.ui.sectionLayouts?.['/focus']);
		expect(merged.ui.dashboard?.tabs[0].sections[0].columns).toBe(2);
		expect(merged.ui.dashboard?.tabs[0].sections[0].blocks.map((b) => b.type)).toEqual([
			'daily-progress',
			'quote',
			'activity'
		]);
	});
});
