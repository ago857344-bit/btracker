import { describe, expect, it } from 'vitest';
import {
	createDashboardDoc,
	dashboardConflict,
	findBlock,
	isDashboardCustomized,
	mergeNativeDefaults,
	mirrorWidgets,
	normalizeDashboard,
	widgetLayoutsEqual
} from '$lib/dashboard/doc';
import {
	CUSTOM_CARD_TYPE,
	NATIVE_WIDGET_REGISTRY,
	NATIVE_WIDGET_TYPES,
	needsSetup
} from '$lib/dashboard/registry';
import { createInitialTrackerState, DEFAULT_WIDGETS, getWidgetsForStudyFlow } from '$lib/state/defaults';
import type { DashboardDoc, WidgetLayout } from '$lib/types/tracker';

const sampleWidgets: WidgetLayout[] = [
	{ id: 'daily-progress', enabled: true, order: 0, span: 2 },
	{ id: 'quote', enabled: true, order: 1, span: 1, height: 'sm' },
	{ id: 'yearly-heatmap', enabled: false, order: 2, span: 2, height: 'md' }
];

describe('dashboard document', () => {
	it('builds a single Today tab from legacy widgets with stable ids', () => {
		const doc = createDashboardDoc(sampleWidgets);

		expect(doc.version).toBe(1);
		expect(doc.updatedAt).toBe(0);
		expect(doc.customized).toBe(false);
		expect(doc.tabs).toHaveLength(1);
		expect(doc.tabs[0].id).toBe(doc.activeTabId);
		expect(doc.tabs[0].sections).toHaveLength(1);

		const blocks = doc.tabs[0].sections[0].blocks;
		expect(blocks.map((block) => block.instanceId)).toEqual([
			'native:daily-progress',
			'native:quote',
			'native:yearly-heatmap'
		]);
		expect(blocks.map((block) => block.span)).toEqual([2, 1, 2]);
		expect(blocks.map((block) => block.enabled)).toEqual([true, true, false]);
		expect(blocks.map((block) => block.order)).toEqual([0, 1, 2]);
		expect(blocks[1].height).toBe('sm');
		expect(blocks[1].view).toBe(NATIVE_WIDGET_REGISTRY.quote.defaultView);
		expect(blocks[0].config).toEqual({});
	});

	it('normalizes an already valid document idempotently', () => {
		const first = normalizeDashboard(createDashboardDoc(sampleWidgets), sampleWidgets, {});
		const second = normalizeDashboard(first.doc, sampleWidgets, {});

		expect(first.migrated).toBe(false);
		expect(second.migrated).toBe(false);
		expect(second.doc).toEqual(first.doc);
	});

	it('repairs malformed documents instead of dropping the dashboard', () => {
		const repaired = normalizeDashboard(
			{
				tabs: [
					{
						id: 'tab:one',
						name: 'Today',
						icon: 'home',
						sections: [
							{
								id: 'section:one',
								columns: 9,
								blocks: [
									{ type: 'quote', span: 7, order: 'x', enabled: 'yes' },
									{ type: 'quote', instanceId: 'native:quote', config: [] }
								]
							}
						]
					}
				],
				activeTabId: 'missing'
			},
			sampleWidgets,
			{}
		);

		const section = repaired.doc.tabs[0].sections[0];
		expect(repaired.doc.activeTabId).toBe('tab:one');
		expect(section.columns).toBe(1);
		expect(repaired.doc.tabs[0].sections[0].blocks).toHaveLength(2);
		expect(section.blocks[0].instanceId).not.toBe(section.blocks[1].instanceId);
		expect(section.blocks[1].config).toEqual({});
	});

	it('filters tombstones for tabs and blocks during migration and repair', () => {
		const base = createDashboardDoc(sampleWidgets);
		const tombstoned = normalizeDashboard(base, sampleWidgets, { 'native:quote': Date.now() });
		expect(tombstoned.doc.tabs[0].sections[0].blocks.some((b) => b.instanceId === 'native:quote')).toBe(false);

		const allTabsGone = normalizeDashboard(base, sampleWidgets, { 'tab:today': Date.now() });
		expect(allTabsGone.migrated).toBe(true);
		expect(allTabsGone.doc.tabs[0].sections[0].blocks).toHaveLength(sampleWidgets.length);
	});

	it('appends newly shipped native widgets disabled', () => {
		const doc = createDashboardDoc(sampleWidgets);
		const { doc: merged, added } = mergeNativeDefaults(doc, DEFAULT_WIDGETS);
		const blocks = merged.tabs[0].sections[0].blocks;
		const addedBlocks = blocks.filter((block) => added.includes(block.type));

		expect(added.length).toBe(DEFAULT_WIDGETS.length - sampleWidgets.length);
		expect(addedBlocks.every((block) => block.enabled === false)).toBe(true);
		expect(addedBlocks.every((block) => block.instanceId.startsWith('native:'))).toBe(true);
		expect(mergeNativeDefaults(merged, DEFAULT_WIDGETS).added).toEqual([]);
	});

	it('mirrors native blocks back to the legacy widget list and skips custom cards', () => {
		const doc: DashboardDoc = createDashboardDoc(sampleWidgets);
		doc.tabs[0].sections[0].blocks.push({
			instanceId: 'block:custom1',
			type: CUSTOM_CARD_TYPE,
			span: 1,
			order: 3,
			enabled: true,
			config: {}
		});

		const widgets = mirrorWidgets(doc);
		expect(widgets.map((widget) => widget.id)).toEqual(['daily-progress', 'quote', 'yearly-heatmap']);
		expect(widgets.map((widget) => widget.order)).toEqual([0, 1, 2]);
		expect(widgets[2].height).toBe('md');
	});

	it('finds blocks and detects customization', () => {
		const doc = createDashboardDoc(sampleWidgets);
		expect(findBlock(doc, 'native:quote')?.type).toBe('quote');
		expect(findBlock(doc, 'missing')).toBeUndefined();
		expect(isDashboardCustomized(doc)).toBe(false);
		expect(isDashboardCustomized({ ...doc, customized: true })).toBe(true);
	});

	it('only reports a conflict while editing and the remote doc is newer', () => {
		expect(dashboardConflict(200, 100, true)).toBe(true);
		expect(dashboardConflict(100, 100, true)).toBe(false);
		expect(dashboardConflict(100, 100, false)).toBe(false);
		expect(dashboardConflict(200, 100, false)).toBe(false);
		expect(dashboardConflict(Number.NaN, 100, true)).toBe(false);
	});

	it('detects whether a legacy widget list still matches the active preset', () => {
		const preset = getWidgetsForStudyFlow('all-features');
		expect(widgetLayoutsEqual(preset, structuredClone(preset))).toBe(true);
		expect(widgetLayoutsEqual(preset, structuredClone(DEFAULT_WIDGETS))).toBe(true);

		const customized = structuredClone(preset);
		customized[0].span = customized[0].span === 1 ? 2 : 1;
		expect(widgetLayoutsEqual(customized, preset)).toBe(false);
	});
});

describe('widget registry', () => {
	it('registers every native widget with complete metadata', () => {
		for (const widget of DEFAULT_WIDGETS) {
			const entry = NATIVE_WIDGET_REGISTRY[widget.id];
			expect(entry, `missing registry entry for ${widget.id}`).toBeTruthy();
			expect(entry.title.length).toBeGreaterThan(0);
			expect(NATIVE_WIDGET_TYPES.has(widget.id)).toBe(true);
			expect([1, 2, 3]).toContain(entry.defaultSpan);
			expect(Array.isArray(entry.configSchema)).toBe(true);
		}
	});

	it('exposes the custom card as a multi-instance type outside native mirroring', () => {
		expect(NATIVE_WIDGET_TYPES.has(CUSTOM_CARD_TYPE)).toBe(false);
		expect(NATIVE_WIDGET_REGISTRY[CUSTOM_CARD_TYPE].multiInstance).toBe(true);
	});

	it('flags widgets that need setup without throwing on fresh state', () => {
		const state = createInitialTrackerState();
		expect(needsSetup(NATIVE_WIDGET_REGISTRY['coaching-schedule'], state)).toBe(true);
		state.timetable = { batchName: 'BT', periods: [{ subject: 'P', startTime: '09:00', endTime: '10:00' }] } as never;
		expect(needsSetup(NATIVE_WIDGET_REGISTRY['coaching-schedule'], state)).toBe(false);
		expect(needsSetup(NATIVE_WIDGET_REGISTRY.quote, state)).toBe(false);
	});
});
