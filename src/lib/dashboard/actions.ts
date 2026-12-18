import { get } from 'svelte/store';
import { tracker, updateTracker } from '$lib/stores/tracker';
import { bentoHistory, bentoSnapshots, type SnapshotEntry } from '$lib/stores/bento';
import { DASHBOARD_SOFT_BLOCK_CAP, countBlocks, makeDashboardId, mirrorWidgets, nativeInstanceId } from './doc';
import { NATIVE_WIDGET_TYPES, getRegistryEntry, type WidgetRegistryEntry } from './registry';
import { withCustomCardItems, type CustomCardItem } from './customCard';
import { buildBuiltInTemplateTab, countEnabledBlocks } from './templates';
import type {
	DashboardBlockInstance,
	DashboardDoc,
	DashboardSection,
	DashboardTab,
	DashboardTemplate
} from '$lib/types/tracker';

interface CommitOptions {
	coalesce?: string;
	snapshot?: boolean;
	tombstone?: string | string[];
	history?: boolean;
}

interface HistoryEntry {
	doc: DashboardDoc;
	at: number;
}

const undoStack: HistoryEntry[] = [];
const redoStack: HistoryEntry[] = [];
const snapshots: SnapshotEntry[] = [];
const HISTORY_LIMIT = 50;
const SNAPSHOT_LIMIT = 5;
const COALESCE_MS = 1200;

let lastKey: string | null = null;
let lastAt = 0;

function emitHistory() {
	bentoHistory.set({
		canUndo: undoStack.length > 0,
		canRedo: redoStack.length > 0,
		snapshots: snapshots.map((entry) => ({ at: entry.at, blocks: countBlocks(entry.doc) }))
	});
	bentoSnapshots.set([...snapshots]);
}

/** Clears module-level history. Used when leaving the studio or in tests. */
export function resetDashboardHistory() {
	undoStack.length = 0;
	redoStack.length = 0;
	snapshots.length = 0;
	lastKey = null;
	lastAt = 0;
	emitHistory();
}

function readDoc(): DashboardDoc | undefined {
	return get(tracker).ui?.dashboard;
}

export function activeTabOf(doc: DashboardDoc | undefined): DashboardTab | undefined {
	if (!doc) return undefined;
	return doc.tabs.find((tab) => tab.id === doc.activeTabId) ?? doc.tabs[0];
}

function findSection(doc: DashboardDoc, sectionId: string): DashboardSection | undefined {
	for (const tab of doc.tabs) {
		const section = tab.sections.find((candidate) => candidate.id === sectionId);
		if (section) return section;
	}
	return undefined;
}

function findSectionOfBlock(doc: DashboardDoc, blockId: string): DashboardSection | undefined {
	for (const tab of doc.tabs) {
		for (const section of tab.sections) {
			if (section.blocks.some((block) => block.instanceId === blockId)) return section;
		}
	}
	return undefined;
}

function reindexSection(section: DashboardSection) {
	section.blocks.forEach((block, index) => {
		block.order = index;
	});
}

function clearTombstones(ids: string[]) {
	if (!ids.length) return;
	updateTracker((state) => {
		if (!state.deletedIds) return;
		let changed = false;
		for (const id of ids) {
			if (state.deletedIds[id]) {
				delete state.deletedIds[id];
				changed = true;
			}
		}
		if (changed) state.deletedIds = { ...state.deletedIds };
	});
}

function writeDoc(next: DashboardDoc, options: { tombstone?: string | string[]; clearTombstonesFor?: string[] } = {}) {
	const tombstoned = options.tombstone ? (Array.isArray(options.tombstone) ? options.tombstone : [options.tombstone]) : [];
	updateTracker((state) => {
		state.ui.dashboard = next;
		state.ui.widgets = mirrorWidgets(next);
		if (tombstoned.length) {
			const now = Date.now();
			const ids = { ...(state.deletedIds || {}) };
			for (const id of tombstoned) ids[id] = now;
			state.deletedIds = ids;
		}
	});
	if (options.clearTombstonesFor?.length) clearTombstones(options.clearTombstonesFor);
}

function allIdsIn(doc: DashboardDoc): string[] {
	return [
		...doc.tabs.flatMap((tab) => [
			tab.id,
			...tab.sections.flatMap((section) => [section.id, ...section.blocks.map((block) => block.instanceId)])
		]),
		...(doc.savedTemplates?.map((template) => template.id) ?? [])
	];
}

/** Ids present right now but absent from `next` — they must be tombstoned so merges cannot resurrect them. */
function removedIds(prev: DashboardDoc, next: DashboardDoc): string[] {
	const keep = new Set(allIdsIn(next));
	return allIdsIn(prev).filter((id) => !keep.has(id));
}

/** Compares document content, ignoring the bookkeeping fields commit() owns. */
function sameContent(a: DashboardDoc, b: DashboardDoc): boolean {
	const strip = ({ updatedAt: _u, customized: _c, ...rest }: DashboardDoc) => JSON.stringify(rest);
	return strip(a) === strip(b);
}

function commit(mutator: (draft: DashboardDoc, tab: DashboardTab) => void, options: CommitOptions = {}): boolean {
	const current = readDoc();
	if (!current) return false;
	const tab = activeTabOf(current);
	if (!tab) return false;

	const before = structuredClone(current);
	const draft = structuredClone(current);
	const draftTab = activeTabOf(draft);
	if (!draftTab) return false;

	mutator(draft, draftTab);
	// Mutations that hit a boundary (nudging an edge block, reordering past the end)
	// leave the document unchanged; recording those would pollute undo history.
	if (sameContent(current, draft)) return false;
	draft.updatedAt = Date.now();
	draft.customized = true;

	if (options.history !== false) {
		const now = Date.now();
		const key = options.coalesce ?? null;
		const coalesced = !!key && key === lastKey && now - lastAt < COALESCE_MS;
		if (!coalesced) {
			undoStack.push({ doc: before, at: now });
			if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
			redoStack.length = 0;
		}
		lastKey = key;
		lastAt = now;
		if (options.snapshot && !coalesced) {
			snapshots.push({ doc: structuredClone(before), at: now });
			if (snapshots.length > SNAPSHOT_LIMIT) snapshots.shift();
		}
	}

	writeDoc(draft, { tombstone: options.tombstone });
	emitHistory();
	return true;
}

export function undoDashboard(): boolean {
	const current = readDoc();
	const entry = undoStack.pop();
	if (!current || !entry) return false;
	redoStack.push({ doc: structuredClone(current), at: Date.now() });
	if (redoStack.length > HISTORY_LIMIT) redoStack.shift();
	const restored = { ...entry.doc, updatedAt: Date.now(), customized: true };
	writeDoc(restored, { tombstone: removedIds(current, restored), clearTombstonesFor: allIdsIn(restored) });
	lastKey = null;
	emitHistory();
	return true;
}

export function redoDashboard(): boolean {
	const current = readDoc();
	const entry = redoStack.pop();
	if (!current || !entry) return false;
	undoStack.push({ doc: structuredClone(current), at: Date.now() });
	if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
	const restored = { ...entry.doc, updatedAt: Date.now(), customized: true };
	writeDoc(restored, { tombstone: removedIds(current, restored), clearTombstonesFor: allIdsIn(restored) });
	lastKey = null;
	emitHistory();
	return true;
}

export function restoreSnapshot(index: number): boolean {
	const target = snapshots[index];
	const current = readDoc();
	if (!target || !current) return false;
	undoStack.push({ doc: structuredClone(current), at: Date.now() });
	if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
	redoStack.length = 0;
	const restored = { ...structuredClone(target.doc), updatedAt: Date.now(), customized: true };
	writeDoc(restored, { tombstone: removedIds(current, restored), clearTombstonesFor: allIdsIn(restored) });
	emitHistory();
	return true;
}

/** Applies a dashboard snapshot pushed from another device as one undoable step. */
export function adoptRemoteDashboard(remote: DashboardDoc): boolean {
	const current = readDoc();
	if (!current) return false;
	const before = structuredClone(current);
	const next: DashboardDoc = {
		...structuredClone(remote),
		updatedAt: Date.now(),
		customized: true
	};
	undoStack.push({ doc: before, at: Date.now() });
	if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
	redoStack.length = 0;
	lastKey = null;
	lastAt = 0;
	writeDoc(next, { tombstone: removedIds(current, next), clearTombstonesFor: allIdsIn(next) });
	emitHistory();
	return true;
}

function defaultConfig(entry: WidgetRegistryEntry): Record<string, unknown> {
	const config: Record<string, unknown> = {};
	for (const field of entry.configSchema) {
		if (field.default !== undefined) config[field.key] = structuredClone(field.default);
	}
	return config;
}

/** Adds a block; returns its instance id (or null when the doc is missing). */
export function addBlock(
	type: string,
	sectionId?: string,
	index?: number,
	overrides?: { span?: 1 | 2 | 3 | 4; height?: 'sm' | 'md' | 'lg' }
): string | null {
	const entry = getRegistryEntry(type);
	if (!entry) return null;
	const current = readDoc();
	if (!current) return null;
	if (countBlocks(current) >= DASHBOARD_SOFT_BLOCK_CAP) return null;
	const docBlocks = current.tabs.flatMap((tab) => tab.sections.flatMap((section) => section.blocks));
	const alreadyNative = NATIVE_WIDGET_TYPES.has(type) && docBlocks.some((block) => block.type === type);
	if (NATIVE_WIDGET_TYPES.has(type) && !entry.multiInstance && alreadyNative) return null;
	const instanceId = !alreadyNative && NATIVE_WIDGET_TYPES.has(type) ? nativeInstanceId(type) : makeDashboardId('block');

	commit((draft, tab) => {
		const target = (sectionId && findSection(draft, sectionId)) || tab.sections[0];
		if (!target) return;
		const block: DashboardBlockInstance = {
			instanceId,
			type,
			span: overrides?.span ?? entry.defaultSpan,
			height: overrides?.height ?? entry.defaultHeight,
			order: target.blocks.length,
			enabled: true,
			surface: 'all',
			view: entry.defaultView,
			config: defaultConfig(entry)
		};
		const at = typeof index === 'number' ? Math.max(0, Math.min(index, target.blocks.length)) : target.blocks.length;
		target.blocks.splice(at, 0, block);
		reindexSection(target);
	}, { snapshot: true });
	clearTombstones([instanceId]);

	return instanceId;
}

export function removeBlock(blockId: string) {
	commit((draft) => {
		for (const tab of draft.tabs) {
			for (const section of tab.sections) {
				const index = section.blocks.findIndex((block) => block.instanceId === blockId);
				if (index !== -1) {
					section.blocks.splice(index, 1);
					reindexSection(section);
					return;
				}
			}
		}
	}, { tombstone: blockId, snapshot: true });
}

export function duplicateBlock(blockId: string): string | null {
	const current = readDoc();
	if (!current || countBlocks(current) >= DASHBOARD_SOFT_BLOCK_CAP) return null;
	const source = current ? blockIn(current, blockId) : undefined;
	const entry = getRegistryEntry(source?.type ?? '');
	if (!entry?.multiInstance) return null;

	let newId: string | null = null;
	commit((draft) => {
		for (const tab of draft.tabs) {
			for (const section of tab.sections) {
				const index = section.blocks.findIndex((block) => block.instanceId === blockId);
				if (index === -1) continue;
				const original = section.blocks[index];
				newId = makeDashboardId('block');
				section.blocks.splice(index + 1, 0, {
					...structuredClone(original),
					instanceId: newId,
					order: index + 1,
					locked: false
				});
				reindexSection(section);
				return;
			}
		}
	}, { snapshot: true });
	return newId;
}

export function moveBlock(blockId: string, toSectionId: string, toIndex: number) {
	commit((draft) => {
		let moving: DashboardBlockInstance | null = null;
		let sourceSection: DashboardSection | null = null;
		for (const tab of draft.tabs) {
			for (const section of tab.sections) {
				const index = section.blocks.findIndex((block) => block.instanceId === blockId);
				if (index !== -1) {
					moving = section.blocks[index];
					sourceSection = section;
					section.blocks.splice(index, 1);
					reindexSection(section);
					break;
				}
			}
			if (moving) break;
		}
		const target = findSection(draft, toSectionId);
		if (!moving || !target) {
			if (moving && sourceSection) {
				sourceSection.blocks.push(moving);
				reindexSection(sourceSection);
			}
			return;
		}
		const at = Math.max(0, Math.min(toIndex, target.blocks.length));
		target.blocks.splice(at, 0, moving);
		reindexSection(target);
	}, { snapshot: true });
}

export function nudgeBlock(blockId: string, direction: -1 | 1) {
	commit((draft) => {
		for (const tab of draft.tabs) {
			for (const section of tab.sections) {
				const index = section.blocks.findIndex((block) => block.instanceId === blockId);
				if (index === -1) continue;
				const swap = index + direction;
				if (swap < 0 || swap >= section.blocks.length) return;
				const [block] = section.blocks.splice(index, 1);
				section.blocks.splice(swap, 0, block);
				reindexSection(section);
				return;
			}
		}
	});
}

export function cycleBlockSpan(blockId: string, maxCols: 1 | 2 | 3 | 4 = 3) {
	commit((draft) => {
		const block = blockIn(draft, blockId);
		if (block) block.span = (block.span >= maxCols ? 1 : block.span + 1) as 1 | 2 | 3 | 4;
	});
}

export function setBlockSpan(blockId: string, span: 1 | 2 | 3 | 4) {
	commit((draft) => {
		const block = blockIn(draft, blockId);
		if (block) block.span = span;
	});
}

export function setBlockHeight(blockId: string, height: 'sm' | 'md' | 'lg') {
	commit((draft) => {
		const block = blockIn(draft, blockId);
		if (block) block.height = height;
	});
}

export function setBlockSizePreset(blockId: string, span: 1 | 2 | 3 | 4, height: 'sm' | 'md' | 'lg') {
	commit((draft) => {
		const block = blockIn(draft, blockId);
		if (block) {
			block.span = span;
			block.height = height;
		}
	});
}

export function setBlockView(blockId: string, view: string) {
	commit((draft) => {
		const block = blockIn(draft, blockId);
		if (block) block.view = view;
	});
}

export function setBlockSurface(blockId: string, surface: 'all' | 'desktop' | 'mobile') {
	commit((draft) => {
		const block = blockIn(draft, blockId);
		if (block) block.surface = surface;
	});
}

export function toggleBlockLock(blockId: string) {
	commit((draft) => {
		const block = blockIn(draft, blockId);
		if (block) block.locked = !block.locked;
	});
}

export function toggleBlockEnabled(blockId: string) {
	commit((draft) => {
		const block = blockIn(draft, blockId);
		if (block) block.enabled = !block.enabled;
	});
}

export function setAppearance(blockId: string, patch: { title?: string; accent?: string; showHeader?: boolean }) {
	commit(
		(draft) => {
			const block = blockIn(draft, blockId);
			if (!block) return;
			const appearance = { ...((block.config.appearance as Record<string, unknown>) || {}) };
			for (const [key, value] of Object.entries(patch)) {
				if (value === undefined || value === '') delete appearance[key];
				else appearance[key] = value;
			}
			block.config = { ...block.config, appearance };
		},
		{ coalesce: `appearance:${blockId}` }
	);
}

export function setBlockConfig(blockId: string, key: string, value: unknown) {
	commit(
		(draft) => {
			const block = blockIn(draft, blockId);
			if (!block) return;
			block.config = { ...block.config, [key]: value };
		},
		{ coalesce: `config:${blockId}:${key}` }
	);
}

export interface CustomCardSaveOptions {
	/** Pass false for live interaction state (typing, ticking) that should not spam undo. */
	history?: boolean;
	coalesce?: string;
}

export function saveCustomCardItems(blockId: string, items: CustomCardItem[], options: CustomCardSaveOptions = {}) {
	if (options.history === false) {
		updateTracker((state) => {
			const doc = state.ui?.dashboard;
			if (!doc) return;
			const draft = structuredClone(doc);
			const target = blockIn(draft, blockId);
			if (!target) return;
			target.config = withCustomCardItems(target.config, items);
			draft.updatedAt = Date.now();
			state.ui.dashboard = draft;
		});
		return;
	}
	commit(
		(draft) => {
			const block = blockIn(draft, blockId);
			if (block) block.config = withCustomCardItems(block.config, items);
		},
		{ coalesce: options.coalesce ?? `custom-card:${blockId}` }
	);
}

export function blockIn(doc: DashboardDoc, blockId: string): DashboardBlockInstance | undefined {
	for (const tab of doc.tabs) {
		for (const section of tab.sections) {
			const block = section.blocks.find((candidate) => candidate.instanceId === blockId);
			if (block) return block;
		}
	}
	return undefined;
}

/* ----------------------------- sections ----------------------------- */

export function addSection(title = 'New section'): string | null {
	let id: string | null = null;
	commit(
		(draft, tab) => {
			id = makeDashboardId('section');
			tab.sections.push({ id, title, collapsed: false, columns: 3, blocks: [] });
		},
		{ snapshot: true }
	);
	return id;
}

export function renameSection(sectionId: string, title: string) {
	commit(
		(draft) => {
			const section = findSection(draft, sectionId);
			if (section) section.title = title;
		},
		{ coalesce: `section-title:${sectionId}` }
	);
}

export function cycleSectionColumns(sectionId: string) {
	commit((draft) => {
		const section = findSection(draft, sectionId);
		if (section) section.columns = section.columns === 1 ? 2 : section.columns === 2 ? 3 : 1;
	});
}

export function setSectionColumns(sectionId: string, columns: 1 | 2 | 3 | 4) {
	commit((draft) => {
		const section = findSection(draft, sectionId);
		if (section) section.columns = columns;
	});
}

export function toggleSectionCollapsed(sectionId: string) {
	commit((draft) => {
		const section = findSection(draft, sectionId);
		if (section) section.collapsed = !section.collapsed;
	});
}

export function removeSection(sectionId: string) {
	const current = readDoc();
	const tab = activeTabOf(current);
	if (!current || !tab || tab.sections.length <= 1) return;
	const section = findSection(current, sectionId);
	if (!section) return;
	commit(
		(draft, tabDraft) => {
			const index = tabDraft.sections.findIndex((candidate) => candidate.id === sectionId);
			if (index === -1) return;
			tabDraft.sections.splice(index, 1);
		},
		{ tombstone: [sectionId, ...section.blocks.map((block) => block.instanceId)], snapshot: true }
	);
}

/* ------------------------------- tabs ------------------------------- */

export function setActiveTab(tabId: string) {
	updateTracker((state) => {
		const doc = state.ui.dashboard;
		if (!doc || !doc.tabs.some((tab) => tab.id === tabId)) return;
		state.ui.dashboard = { ...doc, activeTabId: tabId, updatedAt: Date.now() };
	});
}

export function renameTab(tabId: string, name: string) {
	commit(
		(draft) => {
			const tab = draft.tabs.find((candidate) => candidate.id === tabId);
			if (tab) tab.name = name;
		},
		{ coalesce: `tab-name:${tabId}` }
	);
}

export function setTabIcon(tabId: string, icon: string) {
	commit((draft) => {
		const tab = draft.tabs.find((candidate) => candidate.id === tabId);
		if (tab) tab.icon = icon;
	});
}

export function moveTab(tabId: string, direction: -1 | 1): boolean {
	const current = readDoc();
	const index = current?.tabs.findIndex((candidate) => candidate.id === tabId) ?? -1;
	if (!current || index < 0) return false;
	const target = index + direction;
	if (target < 0 || target >= current.tabs.length) return false;
	commit(
		(draft) => {
			const from = draft.tabs.findIndex((candidate) => candidate.id === tabId);
			if (from < 0) return;
			const [moved] = draft.tabs.splice(from, 1);
			draft.tabs.splice(target, 0, moved);
		},
		{ coalesce: `tab-move:${tabId}` }
	);
	return true;
}

export function addTab(name = 'New view'): string | null {
	let id: string | null = null;
	commit((draft) => {
		id = makeDashboardId('tab');
		draft.tabs.push({
			id,
			name,
			icon: 'layers',
			sections: [{ id: makeDashboardId('section'), title: 'Today', collapsed: false, columns: 3, blocks: [] }]
		});
		draft.activeTabId = id;
	}, { snapshot: true });
	return id;
}

export function removeTab(tabId: string) {
	const current = readDoc();
	if (!current || current.tabs.length <= 1) return;
	const tab = current.tabs.find((candidate) => candidate.id === tabId);
	if (!tab) return;
	const tombstoned = [tabId, ...tab.sections.flatMap((section) => [section.id, ...section.blocks.map((block) => block.instanceId)])];
	commit((draft) => {
		const index = draft.tabs.findIndex((candidate) => candidate.id === tabId);
		if (index === -1) return;
		draft.tabs.splice(index, 1);
		if (draft.activeTabId === tabId) draft.activeTabId = draft.tabs[Math.max(0, index - 1)].id;
	}, { tombstone: tombstoned, snapshot: true });
}

/* ----------------------------- templates ----------------------------- */

function freshTabIds(tab: DashboardTab): DashboardTab {
	const clone = structuredClone(tab);
	return {
		...clone,
		id: makeDashboardId('tab'),
		sections: clone.sections.map((section) => ({
			...section,
			id: makeDashboardId('section'),
			blocks: section.blocks.map((block) => ({ ...block, instanceId: makeDashboardId('block') }))
		}))
	};
}

/** Saves the active view (sections + blocks + custom-card contents) as a reusable template. */
export function saveCurrentTabAsTemplate(name = ''): string | null {
	const current = readDoc();
	const tab = activeTabOf(current);
	if (!current || !tab) return null;
	const template: DashboardTemplate = {
		id: makeDashboardId('template'),
		name: name.trim().slice(0, 60) || `${tab.name || 'View'} template`,
		icon: tab.icon,
		description: `${countEnabledBlocks(tab)} blocks · ${tab.sections.length} section${tab.sections.length === 1 ? '' : 's'}`,
		tabs: [structuredClone(tab)],
		createdAt: Date.now()
	};
	commit((draft) => {
		draft.savedTemplates = [...(draft.savedTemplates ?? []), template];
	});
	return template.id;
}

export function removeSavedTemplate(templateId: string) {
	commit(
		(draft) => {
			draft.savedTemplates = (draft.savedTemplates ?? []).filter((template) => template.id !== templateId);
		},
		{ tombstone: templateId }
	);
}

/** Applies a saved or built-in template to the active view, replacing its sections. */
export function applyTemplate(templateId: string): boolean {
	const current = readDoc();
	const tab = activeTabOf(current);
	if (!current || !tab) return false;
	const saved = current.savedTemplates?.find((candidate) => candidate.id === templateId);
	const source = saved?.tabs[0] ?? buildBuiltInTemplateTab(templateId);
	if (!source) return false;
	const next = freshTabIds(source);
	const tabBlocks = tab.sections.reduce((sum, section) => sum + section.blocks.length, 0);
	const nextBlocks = next.sections.reduce((sum, section) => sum + section.blocks.length, 0);
	if (countBlocks(current) - tabBlocks + nextBlocks > DASHBOARD_SOFT_BLOCK_CAP) return false;
	const tombstoned = tab.sections.flatMap((section) => [section.id, ...section.blocks.map((block) => block.instanceId)]);
	commit(
		(draft, draftTab) => {
			draftTab.sections = next.sections;
		},
		{ tombstone: tombstoned, snapshot: true }
	);
	return true;
}
