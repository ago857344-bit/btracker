import { describe, expect, it } from 'vitest';
import { createInitialTrackerState } from '$lib/state/defaults';
import { ALL_NAV_HREFS } from '$lib/state/nav';
import {
	SECTION_DEFINITIONS,
	createSectionViewHelper,
	defaultSectionLayout,
	isSectionDefault,
	normalizeSectionLayout
} from '$lib/state/sections';
import { applyCustomWorkspace, initialWorkspaceDraft, workspaceSectionsChanged } from '$lib/state/workspace';

describe('SECTION_DEFINITIONS & helpers', () => {
	it('covers every non-Home sidebar route with valid module specs', () => {
		const nonHome = ALL_NAV_HREFS.filter((href) => href !== '/');
		for (const href of nonHome) {
			expect(SECTION_DEFINITIONS[href]).toBeDefined();
			expect(SECTION_DEFINITIONS[href].modules.length).toBeGreaterThan(0);
		}
		expect(SECTION_DEFINITIONS['/focus'].modules.length).toBe(12);
		expect(SECTION_DEFINITIONS['/stats'].modules.length).toBe(12);
		expect(SECTION_DEFINITIONS['/settings'].modules.length).toBe(10);
		expect(SECTION_DEFINITIONS['/plan'].modules.length).toBe(7);
	});

	it('never drops locked modules in Settings normalization', () => {
		const normalized = normalizeSectionLayout('/settings', {
			columns: 3,
			blocks: [{ id: 'settings-profile', kind: 'module', size: '1x1' }]
		});
		expect(normalized.blocks.some((b) => b.kind === 'module' && b.id === 'settings-workspace')).toBe(true);
	});

	it('splits pinned widgets before and after the first native module in createSectionViewHelper', () => {
		const state = createInitialTrackerState();
		const def = defaultSectionLayout('/log');
		state.ui.sectionLayouts = {
			'/log': {
				columns: 2,
				blocks: [
					{ id: 'quote', kind: 'widget', size: '1x1' },
					...def.blocks.filter((b) => b.id !== 'log-legend'),
					{ id: 'daily-progress', kind: 'widget', size: '2x1' }
				]
			}
		};
		const sec = createSectionViewHelper(state.ui, '/log');
		expect(sec.topWidgets.map((w) => w.id)).toEqual(['quote']);
		expect(sec.bottomWidgets.map((w) => w.id)).toEqual(['daily-progress']);
		expect(sec.has('log-legend')).toBe(false);
		expect(sec.has('log-summary')).toBe(true);
	});

	it('persists custom section layouts and clears defaults cleanly via applyCustomWorkspace', () => {
		const state = createInitialTrackerState();
		const initial = initialWorkspaceDraft(state.ui);
		const modified = structuredClone(initial);
		modified.sections!['/stats'] = {
			...modified.sections!['/stats'],
			columns: 3,
			blocks: [
				{ id: 'quote', kind: 'widget', size: '1x1' },
				...modified.sections!['/stats'].blocks.filter((b) => b.id !== 'stats-ai')
			]
		};
		expect(workspaceSectionsChanged(modified, initial)).toBe(true);

		const res = applyCustomWorkspace(state, modified, { replaceDashboard: false });
		expect(res.sectionsUpdated).toBe(true);
		expect(state.ui.sectionLayouts?.['/stats']?.columns).toBe(3);
		expect(state.ui.sectionLayouts?.['/log']).toBeUndefined();

		const reset = structuredClone(modified);
		reset.sections!['/stats'] = defaultSectionLayout('/stats');
		expect(isSectionDefault('/stats', reset.sections!['/stats'])).toBe(true);
		applyCustomWorkspace(state, reset, { replaceDashboard: false });
		expect(state.ui.sectionLayouts).toBeUndefined();
	});
});
