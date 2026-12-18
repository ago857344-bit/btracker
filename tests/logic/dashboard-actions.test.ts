import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import type { TrackerState } from '$lib/types/tracker';

vi.mock('$lib/stores/tracker', async () => {
	const { writable } = await import('svelte/store');
	const { createInitialTrackerState } = await import('$lib/state/defaults');
	const tracker = writable<TrackerState>(createInitialTrackerState());
	const updateTracker = (fn: (state: TrackerState) => void) => {
		tracker.update((state) => {
			const next = structuredClone(state);
			fn(next);
			return next;
		});
	};
	return { tracker, updateTracker };
});

import { tracker } from '$lib/stores/tracker';
import { createInitialTrackerState } from '$lib/state/defaults';
import { DASHBOARD_SOFT_BLOCK_CAP, countBlocks, findBlock } from '$lib/dashboard/doc';
import { NATIVE_WIDGET_TYPES } from '$lib/dashboard/registry';
import { bentoHistory, bentoSnapshots } from '$lib/stores/bento';
import {
	addBlock,
	addSection,
	addTab,
	adoptRemoteDashboard,
	applyTemplate,
	cycleBlockSpan,
	cycleSectionColumns,
	duplicateBlock,
	moveBlock,
	moveTab,
	nudgeBlock,
	redoDashboard,
	removeBlock,
	removeSavedTemplate,
	removeSection,
	removeTab,
	resetDashboardHistory,
	restoreSnapshot,
	saveCurrentTabAsTemplate,
	saveCustomCardItems,
	setActiveTab,
	setBlockConfig,
	setBlockSizePreset,
	setBlockView,
	toggleBlockEnabled,
	toggleBlockLock,
	undoDashboard
} from '$lib/dashboard/actions';
import { CUSTOM_CARD_MAX_ITEMS, createCustomItem, customCardItems } from '$lib/dashboard/customCard';

function doc() {
	const current = get(tracker).ui.dashboard;
	if (!current) throw new Error('dashboard missing');
	return current;
}

function blocks() {
	return doc().tabs.flatMap((tab) => tab.sections.flatMap((section) => section.blocks));
}

function section() {
	return doc().tabs[0].sections[0];
}

beforeEach(() => {
	resetDashboardHistory();
	tracker.set(createInitialTrackerState());
});

describe('addBlock', () => {
	it('appends a custom block with registry defaults and marks the doc customized', () => {
		const before = countBlocks(doc());
		const id = addBlock('custom-card');

		expect(id).toBeTruthy();
		expect(countBlocks(doc())).toBe(before + 1);
		const block = findBlock(doc(), id!);
		expect(block?.span).toBe(1);
		expect(block?.enabled).toBe(true);
		expect(doc().customized).toBe(true);
		expect(doc().updatedAt).toBeGreaterThan(0);
	});

	it('seeds default config from the registry schema', () => {
		const id = addBlock('custom-card', section().id, 0);
		expect(findBlock(doc(), id!)?.config).toEqual({});
	});

	it('reuses the stable native instance id after removal', () => {
		const target = section().blocks[0];
		const type = target.type;
		removeBlock(target.instanceId);
		expect(findBlock(doc(), target.instanceId)).toBeUndefined();

		const id = addBlock(type);
		expect(id).toBe(`native:${type}`);
		expect(get(tracker).deletedIds?.[`native:${type}`]).toBeUndefined();
	});

	it('refuses to duplicate a single-instance native widget', () => {
		const target = section().blocks[0];
		expect(addBlock(target.type)).toBeNull();
	});
});

describe('history', () => {
	it('undoes and redoes an addition', () => {
		const before = countBlocks(doc());
		addBlock('custom-card');

		expect(get(bentoHistory).canUndo).toBe(true);
		expect(undoDashboard()).toBe(true);
		expect(countBlocks(doc())).toBe(before);

		expect(get(bentoHistory).canRedo).toBe(true);
		expect(redoDashboard()).toBe(true);
		expect(countBlocks(doc())).toBe(before + 1);
	});

	it('coalesces rapid edits of the same key into one undo step', () => {
		const id = addBlock('custom-card')!;
		resetDashboardHistory();

		setBlockConfig(id, 'note', 'first');
		setBlockConfig(id, 'note', 'second');

		expect(undoDashboard()).toBe(true);
		expect(findBlock(doc(), id)?.config.note).toBeUndefined();
	});

	it('captures at most five layout snapshots', () => {
		for (let index = 0; index < 7; index += 1) addBlock('custom-card');
		expect(get(bentoSnapshots).length).toBe(5);
	});

	it('restores a snapshot', () => {
		const before = countBlocks(doc());
		addBlock('custom-card');
		addBlock('custom-card');
		expect(countBlocks(doc())).toBe(before + 2);

		restoreSnapshot(0);
		expect(countBlocks(doc())).toBe(before);
	});
});

describe('conflict adoption', () => {
	it('adopts a remote dashboard as one undoable step', () => {
		const before = structuredClone(doc());
		const remote = structuredClone(doc());
		remote.tabs[0].sections[0].blocks = remote.tabs[0].sections[0].blocks.slice(0, 1);
		remote.updatedAt = 1;

		expect(adoptRemoteDashboard(remote)).toBe(true);
		expect(doc().tabs[0].sections[0].blocks).toHaveLength(1);
		expect(doc().customized).toBe(true);
		expect(get(bentoHistory).canUndo).toBe(true);

		expect(undoDashboard()).toBe(true);
		expect(countBlocks(doc())).toBe(countBlocks(before));
	});
});

describe('block mutations', () => {
	it('removes a block, tombstones it and restores it on undo', () => {
		const id = addBlock('custom-card')!;
		removeBlock(id);
		expect(findBlock(doc(), id)).toBeUndefined();
		expect(get(tracker).deletedIds?.[id]).toBeTruthy();

		undoDashboard();
		expect(findBlock(doc(), id)).toBeTruthy();
		expect(get(tracker).deletedIds?.[id]).toBeUndefined();
	});

	it('cycles spans 1 to 2 to 3 and back to 1', () => {
		const id = addBlock('custom-card')!;
		expect(findBlock(doc(), id)?.span).toBe(1);
		cycleBlockSpan(id);
		expect(findBlock(doc(), id)?.span).toBe(2);
		cycleBlockSpan(id);
		expect(findBlock(doc(), id)?.span).toBe(3);
		cycleBlockSpan(id);
		expect(findBlock(doc(), id)?.span).toBe(1);
	});

	it('duplicates only multi-instance blocks', () => {
		const customId = addBlock('custom-card')!;
		const nativeId = section().blocks[0].instanceId;

		const copy = duplicateBlock(customId);
		expect(copy).toBeTruthy();
		expect(copy).not.toBe(customId);
		expect(blocks().filter((block) => block.type === 'custom-card')).toHaveLength(2);

		expect(duplicateBlock(nativeId)).toBeNull();
	});

	it('moves a block between sections', () => {
		const id = addBlock('custom-card')!;
		const second = addSection('Evening')!;
		moveBlock(id, second, 0);

		const target = doc().tabs[0].sections.find((candidate) => candidate.id === second);
		expect(target?.blocks[0]?.instanceId).toBe(id);
		expect(findBlock(doc(), id)?.order).toBe(0);
	});

	it('nudges a block only within its section bounds', () => {
		const first = section().blocks[0].instanceId;
		const second = section().blocks[1].instanceId;
		nudgeBlock(first, -1);
		expect(section().blocks[0].instanceId).toBe(first);
		nudgeBlock(first, 1);
		expect(section().blocks[0].instanceId).toBe(second);
		expect(section().blocks[1].instanceId).toBe(first);
	});

	it('does not record history for boundary no-ops', () => {
		const first = section().blocks[0].instanceId;
		const updatedAt = doc().updatedAt;
		nudgeBlock(first, -1);

		expect(get(bentoHistory).canUndo).toBe(false);
		expect(doc().updatedAt).toBe(updatedAt);
	});

	it('toggles view, enabled and lock state', () => {
		const id = addBlock('custom-card')!;
		setBlockView(id, 'bars');
		toggleBlockEnabled(id);
		toggleBlockLock(id);

		const block = findBlock(doc(), id)!;
		expect(block.view).toBe('bars');
		expect(block.enabled).toBe(false);
		expect(block.locked).toBe(true);
	});
});

describe('sections and tabs', () => {
	it('adds and cycles section columns 3 to 1 to 2', () => {
		const id = addSection('Night')!;
		const target = () => doc().tabs[0].sections.find((candidate) => candidate.id === id)!;
		expect(target().columns).toBe(3);
		cycleSectionColumns(id);
		expect(target().columns).toBe(1);
		cycleSectionColumns(id);
		expect(target().columns).toBe(2);
	});

	it('refuses to remove the last section', () => {
		removeSection(section().id);
		expect(doc().tabs[0].sections).toHaveLength(1);
	});

	it('removes extra sections and tombstones their blocks', () => {
		const extra = addSection('Night')!;
		const id = addBlock('custom-card', extra)!;
		removeSection(extra);		expect(doc().tabs[0].sections).toHaveLength(1);
		expect(findBlock(doc(), id)).toBeUndefined();
		expect(get(tracker).deletedIds?.[id]).toBeTruthy();
	});

	it('switches tabs without marking the layout customized', () => {
		const id = addTab('Mocks')!;
		const next = structuredClone(get(tracker));
		next.ui.dashboard!.customized = false;
		tracker.set(next);

		setActiveTab(id);
		expect(doc().activeTabId).toBe(id);
		expect(doc().customized).toBe(false);
	});

	it('removes a tab and keeps at least one', () => {
		const id = addTab('Mocks')!;
		removeTab(id);
		expect(doc().tabs.some((tab) => tab.id === id)).toBe(false);
		expect(doc().tabs[0].id).toBe('tab:today');
	});

	it('reorders tabs and refuses moves past either edge', () => {
		const mocks = addTab('Mocks')!;
		const today = doc().tabs[0].id;
		expect(doc().tabs.map((tab) => tab.id)).toEqual([today, mocks]);
		expect(moveTab(today, -1)).toBe(false);
		expect(moveTab(mocks, 1)).toBe(false);
		expect(moveTab(mocks, -1)).toBe(true);
		expect(doc().tabs.map((tab) => tab.id)).toEqual([mocks, today]);
		expect(moveTab(today, -1)).toBe(true);
		expect(doc().tabs.map((tab) => tab.id)).toEqual([today, mocks]);
		expect(moveTab('missing', 1)).toBe(false);
	});
});

describe('custom card contents', () => {
	it('stores components and live edits without adding undo steps', () => {
		const id = addBlock('custom-card')!;
		const counter = createCustomItem('counter');
		saveCustomCardItems(id, [counter]);
		expect(customCardItems(findBlock(doc(), id)!.config)).toHaveLength(1);

		resetDashboardHistory();
		saveCustomCardItems(id, [{ ...counter, value: 3 }], { history: false });

		expect(customCardItems(findBlock(doc(), id)!.config)[0].value).toBe(3);
		expect(get(bentoHistory).canUndo).toBe(false);
	});

	it('undoes structural component edits', () => {
		const id = addBlock('custom-card')!;
		const counter = createCustomItem('counter');
		saveCustomCardItems(id, [counter], { coalesce: 'seed' });
		resetDashboardHistory();

		saveCustomCardItems(id, [{ ...counter, label: 'Mocks done' }]);
		expect(customCardItems(findBlock(doc(), id)!.config)[0].label).toBe('Mocks done');

		undoDashboard();
		expect(customCardItems(findBlock(doc(), id)!.config)[0].label).toBe('Counter');
	});
});

describe('templates', () => {
	it('saves the active view and reapplies it with fresh ids', () => {
		const extra = addSection('Evening')!;
		const customId = addBlock('custom-card', extra)!;
		saveCustomCardItems(customId, [createCustomItem('counter')], { coalesce: 'seed' });
		const templateId = saveCurrentTabAsTemplate('Evening kit')!;

		expect(doc().savedTemplates?.[0]?.name).toBe('Evening kit');
		const before = blocks().map((block) => block.instanceId);

		expect(applyTemplate(templateId)).toBe(true);
		const after = blocks().map((block) => block.instanceId);

		expect(after).toHaveLength(before.length);
		expect(after.some((id) => before.includes(id))).toBe(false);
		expect(findBlock(doc(), customId)).toBeUndefined();
		const replayed = blocks().find((block) => block.type === 'custom-card');
		expect(replayed).toBeTruthy();
		expect(customCardItems(replayed!.config)[0]?.kind).toBe('counter');
	});

	it('applies a built-in preset and restores the previous layout on undo', () => {
		const beforeSection = section().id;
		expect(applyTemplate('template:builtin-focus')).toBe(true);
		expect(blocks().some((block) => block.type === 'daily-progress')).toBe(true);
		expect(section().id).not.toBe(beforeSection);

		undoDashboard();
		expect(section().id).toBe(beforeSection);
	});

	it('deletes a saved template with a tombstone', () => {
		const templateId = saveCurrentTabAsTemplate('Scratch')!;
		removeSavedTemplate(templateId);
		expect(doc().savedTemplates?.some((template) => template.id === templateId)).toBe(false);
		expect(get(tracker).deletedIds?.[templateId]).toBeTruthy();
	});

	it('ignores unknown template ids', () => {
		expect(applyTemplate('template:missing')).toBe(false);
	});
});

describe('history tombstones', () => {
	it('tombstones a block removed by redoing a delete', () => {
		const id = addBlock('custom-card')!;
		removeBlock(id);
		undoDashboard();
		expect(findBlock(doc(), id)).toBeTruthy();
		redoDashboard();
		expect(findBlock(doc(), id)).toBeUndefined();
		expect(get(tracker).deletedIds?.[id]).toBeTruthy();
	});

	it('tombstones a native block removed by redoing a delete', () => {
		const nativeBlock = blocks().find((block) => NATIVE_WIDGET_TYPES.has(block.type));
		expect(nativeBlock).toBeTruthy();
		removeBlock(nativeBlock!.instanceId);
		undoDashboard();
		expect(findBlock(doc(), nativeBlock!.instanceId)).toBeTruthy();
		redoDashboard();
		expect(findBlock(doc(), nativeBlock!.instanceId)).toBeUndefined();
		expect(get(tracker).deletedIds?.[nativeBlock!.instanceId]).toBeTruthy();
	});

	it('tombstones a block removed by undoing an add', () => {
		const id = addBlock('custom-card')!;
		undoDashboard();
		expect(findBlock(doc(), id)).toBeUndefined();
		expect(get(tracker).deletedIds?.[id]).toBeTruthy();
	});

	it('clears the tombstone again when undo restores a deleted block', () => {
		const id = addBlock('custom-card')!;
		removeBlock(id);
		expect(get(tracker).deletedIds?.[id]).toBeTruthy();
		undoDashboard();
		expect(findBlock(doc(), id)).toBeTruthy();
		expect(get(tracker).deletedIds?.[id]).toBeFalsy();
	});
});

describe('block cap', () => {
	it('refuses new blocks past the soft cap', () => {
		while (countBlocks(doc()) < DASHBOARD_SOFT_BLOCK_CAP) {
			expect(addBlock('custom-card')).toBeTruthy();
		}
		expect(addBlock('custom-card')).toBeNull();
		expect(countBlocks(doc())).toBe(DASHBOARD_SOFT_BLOCK_CAP);
	});

	it('refuses duplicates past the soft cap', () => {
		const first = addBlock('custom-card');
		expect(first).toBeTruthy();
		while (countBlocks(doc()) < DASHBOARD_SOFT_BLOCK_CAP) addBlock('custom-card');
		expect(duplicateBlock(first!)).toBeNull();
		expect(countBlocks(doc())).toBe(DASHBOARD_SOFT_BLOCK_CAP);
	});
});

describe('custom card write caps', () => {
	it('clamps oversized writes to the reader limits', () => {
		const id = addBlock('custom-card')!;
		saveCustomCardItems(id, Array.from({ length: CUSTOM_CARD_MAX_ITEMS + 2 }, () => createCustomItem('counter')));
		expect(customCardItems(findBlock(doc(), id)!.config)).toHaveLength(CUSTOM_CARD_MAX_ITEMS);

		saveCustomCardItems(id, [{ ...createCustomItem('counter'), label: 'y'.repeat(90) }]);
		expect(customCardItems(findBlock(doc(), id)!.config)[0].label).toHaveLength(60);
	});
});

describe('size presets and overrides', () => {
	it('places a block with explicit span/height overrides and snaps size presets in one undoable step', () => {
		const id = addBlock('custom-card', undefined, undefined, { span: 2, height: 'lg' })!;
		expect(findBlock(doc(), id)?.span).toBe(2);
		expect(findBlock(doc(), id)?.height).toBe('lg');

		setBlockSizePreset(id, 1, 'sm');
		expect(findBlock(doc(), id)?.span).toBe(1);
		expect(findBlock(doc(), id)?.height).toBe('sm');

		undoDashboard();
		expect(findBlock(doc(), id)?.span).toBe(2);
		expect(findBlock(doc(), id)?.height).toBe('lg');
	});
});
