import { updateTracker } from '$lib/stores/tracker';
import type { PremadeLayoutCustomization, PremadeLayoutKey, UiPreferences } from '$lib/types/tracker';

export interface PremadeSectionDef {
	id: string;
	label: string;
	group?: string;
}

export const PREMADE_LAYOUT_SECTIONS: Record<PremadeLayoutKey, PremadeSectionDef[]> = {
	minimalist: [
		{ id: 'subjects', label: 'Core Subject Distribution' },
		{ id: 'velocity', label: 'Effort Trend (7 Days)' },
		{ id: 'activity', label: 'Activity Stream' },
		{ id: 'heatmap', label: '360-Day Study Matrix' }
	],
	focus: [
		{ id: 'hero-timer', label: 'Focus Timer', group: 'main' },
		{ id: 'action-deck', label: 'Daily Execution Deck', group: 'main' },
		{ id: 'countdown', label: 'Target Countdown', group: 'side' },
		{ id: 'quote', label: 'Daily Axiom', group: 'side' },
		{ id: 'subject-strip', label: 'Subject Hubs', group: 'side' }
	],
	compact: [
		{ id: 'kpi-hero', label: 'KPI Hero Pod' },
		{ id: 'next-action', label: 'Next Best Action' },
		{ id: 'action-dock', label: 'Rapid Action Dock' },
		{ id: 'tabs-deck', label: 'Tabbed Workspace' }
	]
};

export interface ResolvedPremadeSection {
	id: string;
	label: string;
	visible: boolean;
	order: number;
	group?: string;
}

/**
 * Resolves the ordered list of sections and their visibility for a premade layout,
 * preserving defaults when no overrides exist and safely filtering unknown IDs.
 */
export function resolvePremadeSections(
	layout: PremadeLayoutKey,
	customization?: PremadeLayoutCustomization | null
): ResolvedPremadeSection[] {
	const defs = PREMADE_LAYOUT_SECTIONS[layout];
	const defById = new Map(defs.map((d) => [d.id, d]));
	const hiddenSet = new Set(customization?.hidden ?? []);

	const orderedIds: string[] = [];
	const seen = new Set<string>();
	for (const id of customization?.order ?? []) {
		if (defById.has(id) && !seen.has(id)) {
			orderedIds.push(id);
			seen.add(id);
		}
	}
	for (const def of defs) {
		if (!seen.has(def.id)) {
			orderedIds.push(def.id);
			seen.add(def.id);
		}
	}

	return orderedIds.map((id, index) => {
		const def = defById.get(id)!;
		return {
			id,
			label: def.label,
			group: def.group,
			visible: !hiddenSet.has(id),
			order: index
		};
	});
}

export function hasPremadeCustomization(
	layout: PremadeLayoutKey,
	ui?: Pick<UiPreferences, 'premadeCustomizations'> | null
): boolean {
	const custom = ui?.premadeCustomizations?.[layout];
	if (!custom) return false;
	return Boolean(
		(custom.hidden && custom.hidden.length > 0) ||
		(custom.order && custom.order.length > 0) ||
		custom.defaultTab
	);
}

function ensurePremade(ui: UiPreferences, layout: PremadeLayoutKey): PremadeLayoutCustomization {
	ui.premadeCustomizations = { ...(ui.premadeCustomizations || {}) };
	ui.workspaceUpdatedAt = Date.now();
	const next = { ...(ui.premadeCustomizations[layout] || {}) };
	ui.premadeCustomizations[layout] = next;
	return next;
}

export function togglePremadeSection(layout: PremadeLayoutKey, sectionId: string) {
	updateTracker((s) => {
		const custom = ensurePremade(s.ui, layout);
		const hidden = new Set(custom.hidden ?? []);
		if (hidden.has(sectionId)) hidden.delete(sectionId);
		else hidden.add(sectionId);
		custom.hidden = Array.from(hidden);
	});
}

export function movePremadeSection(
	layout: PremadeLayoutKey,
	sectionId: string,
	direction: -1 | 1,
	group?: string
) {
	updateTracker((s) => {
		const custom = ensurePremade(s.ui, layout);
		const resolved = resolvePremadeSections(layout, custom);
		const groupItems = group ? resolved.filter((item) => item.group === group) : resolved;
		const idx = groupItems.findIndex((item) => item.id === sectionId);
		const swapIdx = idx + direction;
		if (idx === -1 || swapIdx < 0 || swapIdx >= groupItems.length) return;

		const neighborId = groupItems[swapIdx].id;
		const fullOrder = resolved.map((item) => item.id);
		const a = fullOrder.indexOf(sectionId);
		const b = fullOrder.indexOf(neighborId);
		if (a === -1 || b === -1) return;
		[fullOrder[a], fullOrder[b]] = [fullOrder[b], fullOrder[a]];
		custom.order = fullOrder;
	});
}

export function setCompactDefaultTab(tab: 'tasks' | 'subjects' | 'activity' | 'target') {
	updateTracker((s) => {
		const custom = ensurePremade(s.ui, 'compact');
		custom.defaultTab = tab;
	});
}

export function resetPremadeCustomization(layout: PremadeLayoutKey) {
	updateTracker((s) => {
		if (!s.ui.premadeCustomizations) return;
		delete s.ui.premadeCustomizations[layout];
		s.ui.workspaceUpdatedAt = Date.now();
	});
}
