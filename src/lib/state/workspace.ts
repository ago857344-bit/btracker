import type {
	DashboardBlockInstance,
	DashboardDoc,
	SectionLayoutConfig,
	TrackerState,
	UiPreferences,
	WidgetLayout
} from '$lib/types/tracker';
import {
	CUSTOM_CARD_TYPE,
	NATIVE_WIDGET_REGISTRY,
	type WidgetRegistryEntry
} from '$lib/dashboard/registry';
import { createDashboardDoc, makeDashboardId, mirrorWidgets } from '$lib/dashboard/doc';
import { ALL_NAV_HREFS, NAV_TOOLS, isLockedNavHref } from './nav';
import { buildNavOrder, resolveVisibleNavHrefs } from './sidebar';
import {
	SECTION_DEFINITIONS,
	isSectionDefault,
	normalizeSectionLayout,
	resolveSectionLayout
} from './sections';

export type WidgetSizePreset = '1x1' | '2x1' | '2x2';

export interface WorkspaceWidgetChoice {
	type: string;
	size: WidgetSizePreset;
}

export interface WorkspaceDraft {
	visibleNav: string[];
	hiddenNav: string[];
	widgets: WorkspaceWidgetChoice[];
	columns: 1 | 2 | 3 | 4;
	sections?: Record<string, SectionLayoutConfig>;
}

export const WORKSPACE_WIDGETS: WidgetRegistryEntry[] = Object.values(NATIVE_WIDGET_REGISTRY).filter(
	(entry) => entry.type !== CUSTOM_CARD_TYPE
);

export const WIDGET_SIZE_TO_BLOCK: Record<WidgetSizePreset, { span: 1 | 2; height: 'sm' | 'md' | 'lg' }> = {
	'1x1': { span: 1, height: 'sm' },
	'2x1': { span: 2, height: 'md' },
	'2x2': { span: 2, height: 'lg' }
};

export function defaultWidgetSize(entry: WidgetRegistryEntry): WidgetSizePreset {
	if (entry.defaultHeight === 'lg') return '2x2';
	if (entry.defaultSpan >= 2) return '2x1';
	return '1x1';
}

function sizeFromBlock(block: DashboardBlockInstance): WidgetSizePreset {
	if (block.span >= 2) return block.height === 'lg' ? '2x2' : '2x1';
	return '1x1';
}

function sizeFromLegacy(widget: WidgetLayout): WidgetSizePreset {
	if (widget.span >= 2) return widget.height === 'lg' ? '2x2' : '2x1';
	return '1x1';
}

/** Current dashboard widgets + column count, used to seed the builder. */
export function selectionFromDashboard(
	doc?: DashboardDoc,
	legacyWidgets?: WidgetLayout[]
): { widgets: WorkspaceWidgetChoice[]; columns: 1 | 2 | 3 | 4 } {
	const known = new Set(WORKSPACE_WIDGETS.map((entry) => entry.type));
	const tab = doc
		? doc.tabs.find((candidate) => candidate.id === doc.activeTabId) ?? doc.tabs[0]
		: undefined;
	if (tab) {
		const blocks = tab.sections
			.flatMap((section) => section.blocks)
			.slice()
			.sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
		const seen = new Set<string>();
		const widgets: WorkspaceWidgetChoice[] = [];
		for (const block of blocks) {
			if (!block.enabled || !known.has(block.type) || seen.has(block.type)) continue;
			seen.add(block.type);
			widgets.push({ type: block.type, size: sizeFromBlock(block) });
		}
		return { widgets, columns: tab.sections[0]?.columns ?? 3 };
	}
	if (Array.isArray(legacyWidgets)) {
		const sorted = legacyWidgets
			.slice()
			.sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
		const seen = new Set<string>();
		const widgets: WorkspaceWidgetChoice[] = [];
		for (const widget of sorted) {
			if (!widget.enabled || !known.has(widget.id) || seen.has(widget.id)) continue;
			seen.add(widget.id);
			widgets.push({ type: widget.id, size: sizeFromLegacy(widget) });
		}
		return { widgets, columns: 3 };
	}
	return { widgets: [], columns: 3 };
}

/** Draft seeded from the user's current sidebar and dashboard. */
export function initialWorkspaceDraft(ui?: UiPreferences): WorkspaceDraft {
	const all = [...ALL_NAV_HREFS];
	const visible = resolveVisibleNavHrefs(all, ui?.navOrder, ui?.hiddenNav).filter((href) =>
		NAV_TOOLS.some((tool) => tool.href === href)
	);
	for (const href of all) {
		if (isLockedNavHref(href) && !visible.includes(href)) visible.push(href);
	}
	const hidden = all.filter((href) => !visible.includes(href));
	const dashboard = selectionFromDashboard(ui?.dashboard, ui?.widgets);
	const sections: Record<string, SectionLayoutConfig> = {};
	for (const href of Object.keys(SECTION_DEFINITIONS)) {
		sections[href] = resolveSectionLayout(ui, href);
	}
	return {
		visibleNav: visible,
		hiddenNav: hidden,
		widgets: dashboard.widgets,
		columns: dashboard.columns,
		sections
	};
}

/** Fresh single-section dashboard from the builder's widget picks. */
export function buildWorkspaceDoc(
	widgets: readonly WorkspaceWidgetChoice[],
	columns: 1 | 2 | 3 | 4
): DashboardDoc {
	const known = new Set(WORKSPACE_WIDGETS.map((entry) => entry.type));
	const seen = new Set<string>();
	const layouts: WidgetLayout[] = [];
	for (const choice of widgets) {
		if (!known.has(choice.type) || seen.has(choice.type)) continue;
		seen.add(choice.type);
		const blockSize = WIDGET_SIZE_TO_BLOCK[choice.size] ?? WIDGET_SIZE_TO_BLOCK['1x1'];
		layouts.push({
			id: choice.type as WidgetLayout['id'],
			enabled: true,
			order: layouts.length,
			span: blockSize.span,
			height: blockSize.height
		});
	}
	const doc = createDashboardDoc(layouts, { customized: true });
	const now = Date.now();
	doc.updatedAt = now;
	const section = doc.tabs[0]?.sections[0];
	if (section) section.columns = columns;
	return doc;
}

function collectDocIds(doc: DashboardDoc): string[] {
	return [
		...doc.tabs.flatMap((tab) => [
			tab.id,
			...tab.sections.flatMap((section) => [
				section.id,
				...section.blocks.map((block) => block.instanceId)
			])
		]),
		...(doc.savedTemplates ?? []).map((template) => template.id)
	];
}

/** True when the dashboard half of the draft differs from the seeded snapshot. */
export function workspaceDashboardChanged(draft: WorkspaceDraft, initial: WorkspaceDraft): boolean {
	if (draft.columns !== initial.columns) return true;
	return JSON.stringify(draft.widgets) !== JSON.stringify(initial.widgets);
}

/** True when any non-Home section layout differs from the seeded snapshot. */
export function workspaceSectionsChanged(draft: WorkspaceDraft, initial: WorkspaceDraft): boolean {
	const hrefs = Object.keys(SECTION_DEFINITIONS);
	for (const href of hrefs) {
		const a = normalizeSectionLayout(href, draft.sections?.[href]);
		const b = normalizeSectionLayout(href, initial.sections?.[href]);
		if (
			a.columns !== b.columns ||
			(a.defaultView ?? undefined) !== (b.defaultView ?? undefined) ||
			JSON.stringify(a.blocks) !== JSON.stringify(b.blocks)
		) {
			return true;
		}
	}
	return false;
}

export interface ApplyWorkspaceResult {
	dashboardRebuilt: boolean;
	backupSaved: boolean;
	sectionsUpdated: boolean;
	visibleCount: number;
	hiddenCount: number;
}

/**
 * Writes a custom workspace into the tracker draft: sidebar visibility/order,
 * custom layout markers, and (optionally) a freshly built dashboard document.
 */
export function applyCustomWorkspace(
	state: TrackerState,
	draft: WorkspaceDraft,
	options: { replaceDashboard?: boolean } = {}
): ApplyWorkspaceResult {
	const ui = state.ui;
	const all = [...ALL_NAV_HREFS];

	const selected: string[] = [];
	for (const href of draft.visibleNav) {
		if (all.includes(href) && !selected.includes(href)) selected.push(href);
	}
	for (const href of all) {
		if (isLockedNavHref(href) && !selected.includes(href)) selected.push(href);
	}
	const hidden = all.filter((href) => !selected.includes(href));
	if (hidden.length) ui.hiddenNav = hidden;
	else delete ui.hiddenNav;

	const order = buildNavOrder(selected, ui.navOrder, all);
	if (order.length === all.length && order.every((href, index) => href === all[index])) {
		delete ui.navOrder;
	} else {
		ui.navOrder = order;
	}

	ui.dashboardLayout = 'custom';
	ui.studyFlowMode = 'custom';
	ui.workspaceUpdatedAt = Date.now();
	state.onboarded = true;
	delete ui.pinnedNav;

	let dashboardRebuilt = false;
	let backupSaved = false;
	const shouldRebuild = options.replaceDashboard === true || !ui.dashboard;
	if (shouldRebuild) {
		const previous = ui.dashboard;
		const next = buildWorkspaceDoc(draft.widgets, draft.columns);
		if (previous) {
			const nextIds = new Set(collectDocIds(next));
			const tombstones = { ...(state.deletedIds || {}) };
			for (const id of collectDocIds(previous)) {
				if (!nextIds.has(id)) tombstones[id] = next.updatedAt;
			}
			for (const id of nextIds) {
				if (tombstones[id]) delete tombstones[id];
			}
			state.deletedIds = tombstones;

			const previousTab =
				previous.tabs.find((tab) => tab.id === previous.activeTabId) ?? previous.tabs[0];
			if (previous.customized && previousTab) {
				const enabledCount = previousTab.sections.reduce(
					(sum, section) => sum + section.blocks.filter((block) => block.enabled).length,
					0
				);
				const templates = [...(previous.savedTemplates ?? [])];
				templates.push({
					id: makeDashboardId('template'),
					name: 'Previous dashboard',
					icon: previousTab.icon,
					description: `${enabledCount} widgets saved before switching workspace`,
					tabs: [structuredClone(previousTab)],
					createdAt: next.updatedAt
				});
				next.savedTemplates = templates;
				backupSaved = true;
			} else if (previous.savedTemplates?.length) {
				next.savedTemplates = structuredClone(previous.savedTemplates);
			}
		}
		ui.dashboard = next;
		ui.widgets = mirrorWidgets(next);
		dashboardRebuilt = true;
	}

	let sectionsUpdated = false;
	if (draft.sections) {
		const nextSections: Record<string, SectionLayoutConfig> = {};
		for (const href of Object.keys(SECTION_DEFINITIONS)) {
			const candidate = normalizeSectionLayout(href, draft.sections[href]);
			if (!isSectionDefault(href, candidate)) {
				nextSections[href] = candidate;
			}
		}
		const prevJson = JSON.stringify(ui.sectionLayouts ?? {});
		const nextJson = JSON.stringify(nextSections);
		sectionsUpdated = prevJson !== nextJson;
		if (Object.keys(nextSections).length > 0) {
			ui.sectionLayouts = nextSections;
		} else {
			delete ui.sectionLayouts;
		}
	}

	return {
		dashboardRebuilt,
		backupSaved,
		sectionsUpdated,
		visibleCount: selected.length,
		hiddenCount: hidden.length
	};
}
