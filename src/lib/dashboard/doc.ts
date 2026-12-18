import type {
	DashboardBlockInstance,
	DashboardDoc,
	DashboardSection,
	DashboardTab,
	DashboardTemplate,
	WidgetLayout
} from '$lib/types/tracker';
import { NATIVE_WIDGET_TYPES, getRegistryEntry } from './registry';

export const DASHBOARD_VERSION = 1 as const;
export const DASHBOARD_SOFT_BLOCK_CAP = 24;
const DEFAULT_TAB_ID = 'tab:today';
const DEFAULT_SECTION_ID = 'section:today';

let fallbackCounter = 0;

/** Stable id for a legacy or freshly placed native block. */
export function nativeInstanceId(type: string): string {
	return `native:${type}`;
}

/** Unique id for user-created blocks/tabs/sections. */
export function makeDashboardId(prefix: 'block' | 'tab' | 'section' | 'template'): string {
	const cryptoRef = globalThis.crypto as Crypto | undefined;
	if (cryptoRef?.randomUUID) return `${prefix}:${cryptoRef.randomUUID()}`;
	fallbackCounter += 1;
	return `${prefix}:${Date.now().toString(36)}-${fallbackCounter}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === 'object' && !Array.isArray(value);
}

function clampSpan(value: unknown): 1 | 2 | 3 | 4 {
	const n = Number(value);
	return n === 2 ? 2 : n === 3 ? 3 : n === 4 ? 4 : 1;
}

function clampColumns(value: unknown): 1 | 2 | 3 | 4 {
	const n = Number(value);
	return n === 2 ? 2 : n === 3 ? 3 : n === 4 ? 4 : 1;
}

function cleanHeight(value: unknown): 'sm' | 'md' | 'lg' | undefined {
	return value === 'sm' || value === 'md' || value === 'lg' ? value : undefined;
}

function cleanSurface(value: unknown): DashboardBlockInstance['surface'] {
	return value === 'desktop' || value === 'mobile' || value === 'all' ? value : undefined;
}

function cleanString(value: unknown, fallback = ''): string {
	return typeof value === 'string' ? value : fallback;
}

export function blockFromWidget(widget: WidgetLayout): DashboardBlockInstance {
	return {
		instanceId: nativeInstanceId(widget.id),
		type: widget.id,
		span: widget.span,
		height: widget.height,
		order: widget.order,
		enabled: widget.enabled,
		surface: 'all',
		view: getRegistryEntry(widget.id)?.defaultView,
		config: {}
	};
}

function sortBlocks(blocks: DashboardBlockInstance[]): DashboardBlockInstance[] {
	return blocks
		.map((block, index) => ({ block, index }))
		.sort((a, b) => {
			const delta = (Number(a.block.order) || 0) - (Number(b.block.order) || 0);
			return delta !== 0 ? delta : a.index - b.index;
		})
		.map(({ block }, index) => ({ ...block, order: index }));
}

/** Build a fresh single-tab document from the legacy widget list. */
export function createDashboardDoc(widgets: WidgetLayout[], options: { customized?: boolean } = {}): DashboardDoc {
	const blocks = sortBlocks(widgets.map(blockFromWidget));
	const section: DashboardSection = {
		id: DEFAULT_SECTION_ID,
		title: 'Today',
		icon: 'home',
		collapsed: false,
		columns: 3,
		blocks
	};
	const tab: DashboardTab = {
		id: DEFAULT_TAB_ID,
		name: 'Today',
		icon: 'home',
		sections: [section]
	};
	return {
		version: DASHBOARD_VERSION,
		updatedAt: 0,
		activeTabId: tab.id,
		tabs: [tab],
		customized: options.customized ?? false
	};
}

function sanitizeBlock(raw: unknown, instanceIndex: number, seen: Set<string>): DashboardBlockInstance | null {
	if (!isRecord(raw)) return null;
	const type = cleanString(raw.type).trim();
	if (!type) return null;

	let instanceId = cleanString(raw.instanceId).trim();
	if (!instanceId) instanceId = `block:restored-${instanceIndex}`;
	if (seen.has(instanceId)) {
		let suffix = 2;
		while (seen.has(`${instanceId}:dup${suffix}`)) suffix += 1;
		instanceId = `${instanceId}:dup${suffix}`;
	}
	seen.add(instanceId);

	const entry = getRegistryEntry(type);
	const height = cleanHeight(raw.height);
	return {
		instanceId,
		type,
		span: clampSpan(raw.span ?? entry?.defaultSpan),
		height: height ?? entry?.defaultHeight,
		order: Number.isFinite(Number(raw.order)) ? Number(raw.order) : instanceIndex,
		enabled: raw.enabled === undefined ? true : raw.enabled !== false,
		...(raw.locked === true ? { locked: true } : {}),
		surface: cleanSurface(raw.surface),
		view: typeof raw.view === 'string' ? raw.view : entry?.defaultView,
		config: isRecord(raw.config) ? { ...raw.config } : {}
	};
}

function sanitizeSection(raw: unknown, index: number, seen: Set<string>, seenBlocks: Set<string>): DashboardSection | null {
	if (!isRecord(raw)) return null;
	let id = cleanString(raw.id).trim() || `section:restored-${index}`;
	if (seen.has(id)) {
		let suffix = 2;
		while (seen.has(`${id}:dup${suffix}`)) suffix += 1;
		id = `${id}:dup${suffix}`;
	}
	seen.add(id);

	const rawBlocks = Array.isArray(raw.blocks) ? raw.blocks : [];
	const blocks = rawBlocks
		.map((block, blockIndex) => sanitizeBlock(block, blockIndex, seenBlocks))
		.filter((block): block is DashboardBlockInstance => !!block);

	return {
		id,
		title: typeof raw.title === 'string' ? raw.title : undefined,
		icon: typeof raw.icon === 'string' ? raw.icon : undefined,
		collapsed: raw.collapsed === true,
		columns: clampColumns(raw.columns),
		blocks: sortBlocks(blocks)
	};
}

function sanitizeTab(raw: unknown, index: number, seen: Set<string>, seenBlocks: Set<string>): DashboardTab | null {
	if (!isRecord(raw)) return null;
	let id = cleanString(raw.id).trim() || `tab:restored-${index}`;
	if (seen.has(id)) {
		let suffix = 2;
		while (seen.has(`${id}:dup${suffix}`)) suffix += 1;
		id = `${id}:dup${suffix}`;
	}
	seen.add(id);

	const seenSections = new Set<string>();
	const rawSections = Array.isArray(raw.sections) ? raw.sections : [];
	const sections = rawSections
		.map((section, sectionIndex) => sanitizeSection(section, sectionIndex, seenSections, seenBlocks))
		.filter((section): section is DashboardSection => !!section);

	return {
		id,
		name: cleanString(raw.name, index === 0 ? 'Today' : `View ${index + 1}`),
		icon: cleanString(raw.icon, 'home') || 'home',
		accent: typeof raw.accent === 'string' ? raw.accent : undefined,
		sections: sections.length ? sections : [{ id: `${id}:section`, title: 'Today', collapsed: false, columns: 3, blocks: [] }]
	};
}

function sanitizeTemplate(raw: unknown, index: number): DashboardTemplate | null {
	if (!isRecord(raw)) return null;
	const seenTabs = new Set<string>();
	const seenBlocks = new Set<string>();
	const tabs = (Array.isArray(raw.tabs) ? raw.tabs : [])
		.map((tab, tabIndex) => sanitizeTab(tab, tabIndex, seenTabs, seenBlocks))
		.filter((tab): tab is DashboardTab => !!tab);
	if (!tabs.length) return null;
	return {
		id: cleanString(raw.id).trim() || `template:restored-${index}`,
		name: cleanString(raw.name, `Template ${index + 1}`),
		icon: typeof raw.icon === 'string' ? raw.icon : undefined,
		description: typeof raw.description === 'string' ? raw.description : undefined,
		accent: typeof raw.accent === 'string' ? raw.accent : undefined,
		tabs,
		builtIn: raw.builtIn === true,
		createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : undefined
	};
}

/**
 * Validate and repair a persisted dashboard document. Falls back to a lossless
 * migration of `legacyWidgets` when the document is missing or unusable.
 */
export function normalizeDashboard(
	saved: unknown,
	legacyWidgets: WidgetLayout[],
	tombstones: Record<string, number> = {}
): { doc: DashboardDoc; migrated: boolean } {
	if (isRecord(saved) && Array.isArray(saved.tabs)) {
		const alive = (id: string) => !tombstones[id];
		const seenTabs = new Set<string>();
		const seenBlocks = new Set<string>();
		const tabs = (saved.tabs as unknown[])
			.map((tab, index) => sanitizeTab(tab, index, seenTabs, seenBlocks))
			.filter((tab): tab is DashboardTab => !!tab)
			.filter((tab) => alive(tab.id))
			.map((tab) => ({
				...tab,
				sections: tab.sections
					.filter((section) => alive(section.id))
					.map((section) => ({
						...section,
						blocks: section.blocks.filter((block) => alive(block.instanceId))
					}))
			}));

		if (tabs.length) {
			for (const tab of tabs) {
				for (const section of tab.sections) section.blocks = sortBlocks(section.blocks);
			}
			const activeTabId = tabs.some((tab) => tab.id === saved.activeTabId)
				? (saved.activeTabId as string)
				: tabs[0].id;
			const savedTemplates = Array.isArray(saved.savedTemplates)
				? (saved.savedTemplates as unknown[])
						.map((template, index) => sanitizeTemplate(template, index))
						.filter((template): template is DashboardTemplate => !!template)
						.filter((template) => alive(template.id))
				: undefined;

			return {
				doc: {
					version: DASHBOARD_VERSION,
					updatedAt: Number.isFinite(Number(saved.updatedAt)) ? Number(saved.updatedAt) : 0,
					activeTabId,
					tabs,
					savedTemplates,
					customized: saved.customized === true
				},
				migrated: false
			};
		}
	}

	const doc = createDashboardDoc(legacyWidgets);
	for (const tab of doc.tabs) {
		tab.sections = tab.sections.map((section) => ({
			...section,
			blocks: section.blocks.filter((block) => !tombstones[block.instanceId])
		}));
	}
	return { doc, migrated: true };
}

/**
 * Append native widgets introduced by newer builds as disabled blocks so they
 * surface in the Add/Layers rail instead of hijacking a custom layout.
 */
export function mergeNativeDefaults(
	doc: DashboardDoc,
	defaults: WidgetLayout[],
	tombstones: Record<string, number> = {}
): { doc: DashboardDoc; added: string[] } {
	const known = new Set<string>();
	for (const tab of doc.tabs) {
		for (const section of tab.sections) {
			for (const block of section.blocks) known.add(block.type);
		}
	}

	const targetTab = doc.tabs.find((tab) => tab.id === doc.activeTabId) ?? doc.tabs[0];
	if (!targetTab) return { doc, added: [] };
	const targetSection = targetTab.sections[0];
	if (!targetSection) return { doc, added: [] };

	const added: string[] = [];
	const newBlocks = [...targetSection.blocks];
	let nextOrder = newBlocks.length;
	for (const widget of defaults) {
		if (!NATIVE_WIDGET_TYPES.has(widget.id) || known.has(widget.id)) continue;
		// Respect a deletion tombstone — never resurrect a removed block as "new".
		if (tombstones[nativeInstanceId(widget.id)]) continue;
		newBlocks.push({
			...blockFromWidget(widget),
			instanceId: nativeInstanceId(widget.id),
			enabled: false,
			order: nextOrder++
		});
		known.add(widget.id);
		added.push(widget.id);
	}

	if (!added.length) return { doc, added };
	const tabs = doc.tabs.map((tab) =>
		tab.id !== targetTab.id
			? tab
			: {
					...tab,
					sections: tab.sections.map((section) =>
						section.id !== targetSection.id ? section : { ...section, blocks: newBlocks }
					)
				}
	);
	return { doc: { ...doc, tabs }, added };
}

/**
 * Flatten the document back into the legacy `ui.widgets` shape for older Tauri
 * builds. Only native blocks are representable; custom cards are skipped.
 */
export function mirrorWidgets(doc: DashboardDoc): WidgetLayout[] {
	const tab =
		doc.tabs.find((candidate) => candidate.id === DEFAULT_TAB_ID) ??
		doc.tabs.find((candidate) => candidate.id === doc.activeTabId) ??
		doc.tabs[0];
	if (!tab) return [];
	const widgets: WidgetLayout[] = [];
	for (const section of tab.sections) {
		for (const block of section.blocks) {
			if (!NATIVE_WIDGET_TYPES.has(block.type)) continue;
			widgets.push({
				id: block.type as WidgetLayout['id'],
				enabled: block.enabled,
				order: widgets.length,
				span: Math.min(3, block.span) as 1 | 2 | 3,
				height: block.height
			});
		}
	}
	return widgets;
}

export function findBlock(doc: DashboardDoc, instanceId: string): DashboardBlockInstance | undefined {
	for (const tab of doc.tabs) {
		for (const section of tab.sections) {
			const block = section.blocks.find((candidate) => candidate.instanceId === instanceId);
			if (block) return block;
		}
	}
	return undefined;
}

export function countBlocks(doc: DashboardDoc): number {
	return doc.tabs.reduce(
		(total, tab) => total + tab.sections.reduce((sum, section) => sum + section.blocks.length, 0),
		0
	);
}

/**
 * A remote dashboard only interrupts the user when they are actively editing
 * and the remote document is genuinely newer. Ordinary question logging bumps
 * `meta.updatedAt`, never `dashboard.updatedAt`, so it cannot trigger this.
 */
export function dashboardConflict(remoteUpdatedAt: number, localUpdatedAt: number, editing: boolean): boolean {
	return editing && Number.isFinite(remoteUpdatedAt) && remoteUpdatedAt > localUpdatedAt;
}

export function isDashboardCustomized(doc: DashboardDoc | undefined): boolean {
	return doc?.customized === true;
}

/** Compare a legacy widget list to a preset to detect pre-existing customization. */
export function widgetLayoutsEqual(a: WidgetLayout[], b: WidgetLayout[]): boolean {
	if (a.length !== b.length) return false;
	for (let index = 0; index < a.length; index += 1) {
		const left = a[index];
		const right = b[index];
		if (
			left.id !== right.id ||
			left.enabled !== right.enabled ||
			left.order !== right.order ||
			left.span !== right.span ||
			(left.height ?? 'md') !== (right.height ?? 'md')
		) {
			return false;
		}
	}
	return true;
}
