import { askGeminiChat, type ChatMessage } from '$lib/services/gemini';
import {
	WORKSPACE_WIDGETS,
	defaultWidgetSize,
	initialWorkspaceDraft,
	type WidgetSizePreset,
	type WorkspaceDraft
} from '$lib/state/workspace';
import { ALL_NAV_HREFS, NAV_TOOLS, isLockedNavHref } from '$lib/state/nav';
import {
	SECTION_DEFINITIONS,
	defaultSectionLayout,
	getSectionDefinition,
	getSectionModule,
	normalizeSectionLayout
} from '$lib/state/sections';
import { NATIVE_WIDGET_REGISTRY } from '$lib/dashboard/registry';
import { SEASON_START_ELO } from '$lib/state/gamification';
import type { SectionBlockChoice, SectionItemKind, TrackerState } from '$lib/types/tracker';

export type WorkspaceAiOperation =
	| { op: 'switch_section'; href: string }
	| {
			op: 'set_nav_visibility';
			visible?: string[];
			hide?: string[];
			show?: string[];
			order?: string[];
	  }
	| { op: 'set_columns'; href?: string; columns: 1 | 2 | 3 | 4 }
	| { op: 'set_default_view'; href?: string; view: string }
	| {
			op: 'set_blocks';
			href?: string;
			blocks: Array<{ kind?: SectionItemKind; id: string; size?: WidgetSizePreset }>;
	  }
	| {
			op: 'add_block';
			href?: string;
			kind?: SectionItemKind;
			id: string;
			size?: WidgetSizePreset;
			position?: 'top' | 'bottom' | number;
	  }
	| { op: 'remove_block'; href?: string; kind?: SectionItemKind; id: string }
	| { op: 'resize_block'; href?: string; id: string; size: WidgetSizePreset }
	| { op: 'move_block'; href?: string; id: string; position: 'top' | 'bottom' | number }
	| { op: 'clear_section'; href?: string }
	| { op: 'reset_section'; href?: string }
	| { op: 'set_all_columns'; columns: 1 | 2 | 3 | 4; includeHome?: boolean }
	| { op: 'remove_widget_everywhere'; id: string }
	| {
			op: 'pin_widget_to_sections';
			id: string;
			hrefs: string[];
			size?: WidgetSizePreset;
			position?: 'top' | 'bottom';
	  }
	| { op: 'reset_all_sections' };

export interface WorkspaceAiTurn {
	role: 'user' | 'assistant';
	text: string;
}

export interface WorkspaceAiPlan {
	reply: string;
	focusSection?: string;
	operations: WorkspaceAiOperation[];
	source: 'ai' | 'local';
	fallbackReason?: string;
}

export interface ApplyAiResult {
	draft: WorkspaceDraft;
	activeSectionHref: string;
	changes: string[];
	sectionsTouched: string[];
}

function clampColumns(value: unknown, fallback: 1 | 2 | 3 | 4 = 3): 1 | 2 | 3 | 4 {
	const num = Number(value);
	if (num === 1 || num === 2 || num === 3 || num === 4) return num;
	return fallback;
}

function normalizeSize(value: unknown): WidgetSizePreset | undefined {
	if (value === '1x1' || value === '2x1' || value === '2x2') return value;
	if (typeof value === 'string') {
		const cleaned = value.toLowerCase().replace('×', 'x').replace(/\s+/g, '');
		if (cleaned === '1x1' || cleaned === '2x1' || cleaned === '2x2') return cleaned;
	}
	return undefined;
}

function resolveHref(raw?: string): string | undefined {
	if (!raw || typeof raw !== 'string') return undefined;
	const trimmed = raw.trim().toLowerCase();
	if (ALL_NAV_HREFS.includes(trimmed)) return trimmed;
	const withSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
	if (ALL_NAV_HREFS.includes(withSlash)) return withSlash;
	const byTool = NAV_TOOLS.find(
		(tool) =>
			tool.label.toLowerCase() === trimmed ||
			tool.shortLabel.toLowerCase() === trimmed ||
			tool.href === withSlash
	);
	return byTool?.href;
}

function resolveBlockIdentity(
	href: string,
	rawId: string,
	hintKind?: SectionItemKind
): { kind: SectionItemKind; id: string; title: string; defaultSize: WidgetSizePreset } | null {
	if (!rawId || typeof rawId !== 'string') return null;
	const cleaned = rawId.trim().toLowerCase();

	if (href !== '/' && hintKind !== 'widget') {
		const mod = getSectionModule(href, rawId.trim()) ??
			getSectionDefinition(href)?.modules.find(
				(m) => m.id.toLowerCase() === cleaned || m.title.toLowerCase() === cleaned
			);
		if (mod) {
			return { kind: 'module', id: mod.id, title: mod.title, defaultSize: mod.defaultSize };
		}
	}

	const directWidget = NATIVE_WIDGET_REGISTRY[rawId.trim()];
	if (directWidget && directWidget.type !== 'custom-card') {
		return {
			kind: 'widget',
			id: directWidget.type,
			title: directWidget.title,
			defaultSize: defaultWidgetSize(directWidget)
		};
	}

	const fuzzyWidget = WORKSPACE_WIDGETS.find(
		(w) => w.type.toLowerCase() === cleaned || w.title.toLowerCase() === cleaned
	);
	if (fuzzyWidget) {
		return {
			kind: 'widget',
			id: fuzzyWidget.type,
			title: fuzzyWidget.title,
			defaultSize: defaultWidgetSize(fuzzyWidget)
		};
	}

	if (href !== '/') {
		const fuzzyMod = getSectionDefinition(href)?.modules.find(
			(m) =>
				m.title.toLowerCase().includes(cleaned) ||
				m.id.toLowerCase().includes(cleaned) ||
				cleaned.includes(m.id.toLowerCase())
		);
		if (fuzzyMod) {
			return {
				kind: 'module',
				id: fuzzyMod.id,
				title: fuzzyMod.title,
				defaultSize: fuzzyMod.defaultSize
			};
		}
	}

	const partialWidget = WORKSPACE_WIDGETS.find(
		(w) => w.title.toLowerCase().includes(cleaned) || w.type.toLowerCase().includes(cleaned)
	);
	if (partialWidget) {
		return {
			kind: 'widget',
			id: partialWidget.type,
			title: partialWidget.title,
			defaultSize: defaultWidgetSize(partialWidget)
		};
	}

	return null;
}

function getSectionBlocks(draft: WorkspaceDraft, href: string): SectionBlockChoice[] {
	if (href === '/') {
		return draft.widgets.map((w) => ({ id: w.type, kind: 'widget', size: w.size }));
	}
	return normalizeSectionLayout(href, draft.sections?.[href]).blocks;
}

function setSectionBlocks(
	draft: WorkspaceDraft,
	href: string,
	blocks: SectionBlockChoice[]
): WorkspaceDraft {
	if (href === '/') {
		const seen = new Set<string>();
		const nextWidgets = blocks
			.filter((b) => b.kind === 'widget' && Boolean(NATIVE_WIDGET_REGISTRY[b.id]))
			.filter((b) => {
				if (seen.has(b.id)) return false;
				seen.add(b.id);
				return true;
			})
			.map((b) => ({ type: b.id, size: b.size }));
		return { ...draft, widgets: nextWidgets };
	}

	const current = normalizeSectionLayout(href, draft.sections?.[href]);
	const updated = normalizeSectionLayout(href, { ...current, blocks });
	return {
		...draft,
		sections: {
			...(draft.sections ?? {}),
			[href]: updated
		}
	};
}

function toolLabel(href: string): string {
	return NAV_TOOLS.find((t) => t.href === href)?.label ?? href;
}

export function applyWorkspaceAiOperations(
	currentDraft: WorkspaceDraft,
	currentSectionHref: string,
	operations: readonly WorkspaceAiOperation[],
	explicitFocusSection?: string
): ApplyAiResult {
	let nextDraft: WorkspaceDraft = structuredClone(currentDraft);
	let activeHref = resolveHref(explicitFocusSection) ?? currentSectionHref;
	const changes: string[] = [];
	const touched = new Set<string>();
	const touch = (href: string) => {
		if (ALL_NAV_HREFS.includes(href)) touched.add(href);
	};

	for (const op of operations) {
		if (!op || typeof op !== 'object') continue;

		if (op.op === 'reset_all_sections') {
			const baseHome = initialWorkspaceDraft();
			const resetSections: WorkspaceDraft['sections'] = {};
			for (const href of Object.keys(SECTION_DEFINITIONS)) {
				resetSections[href] = defaultSectionLayout(href);
				touch(href);
			}
			touch('/');
			nextDraft = {
				...nextDraft,
				visibleNav: [...ALL_NAV_HREFS],
				hiddenNav: [],
				columns: baseHome.columns,
				widgets: baseHome.widgets,
				sections: resetSections
			};
			changes.push('Reset all 12 pages to defaults');
			continue;
		}

		if (op.op === 'set_all_columns') {
			const cols = clampColumns(op.columns, 2);
			const nextSections = { ...(nextDraft.sections ?? {}) };
			if (op.includeHome !== false) {
				nextDraft = { ...nextDraft, columns: cols };
				touch('/');
			}
			for (const href of Object.keys(SECTION_DEFINITIONS)) {
				const cur = normalizeSectionLayout(href, nextSections[href]);
				nextSections[href] = { ...cur, columns: cols };
				touch(href);
			}
			nextDraft = { ...nextDraft, sections: nextSections };
			changes.push(`All pages: ${cols}-col grid`);
			continue;
		}

		if (op.op === 'remove_widget_everywhere') {
			const widgetId = resolveBlockIdentity('/', op.id, 'widget')?.id;
			if (!widgetId) continue;
			let count = 0;
			const nextWidgets = nextDraft.widgets.filter((w) => w.type !== widgetId);
			if (nextWidgets.length !== nextDraft.widgets.length) {
				nextDraft = { ...nextDraft, widgets: nextWidgets };
				touch('/');
				count += 1;
			}
			const nextSections = { ...(nextDraft.sections ?? {}) };
			for (const href of Object.keys(SECTION_DEFINITIONS)) {
				const cur = normalizeSectionLayout(href, nextSections[href]);
				const filtered = cur.blocks.filter((b) => !(b.kind === 'widget' && b.id === widgetId));
				if (filtered.length !== cur.blocks.length) {
					nextSections[href] = { ...cur, blocks: filtered };
					touch(href);
					count += 1;
				}
			}
			nextDraft = { ...nextDraft, sections: nextSections };
			if (count > 0) {
				const title = NATIVE_WIDGET_REGISTRY[widgetId]?.title ?? widgetId;
				changes.push(`Removed ${title} (${count} pages)`);
			}
			continue;
		}

		if (op.op === 'pin_widget_to_sections') {
			const resolved = resolveBlockIdentity('/', op.id, 'widget');
			if (!resolved || resolved.kind !== 'widget') continue;
			const size = normalizeSize(op.size) ?? resolved.defaultSize;
			const rawTargets = Array.isArray(op.hrefs) ? op.hrefs : [];
			const targets = rawTargets.some((h) => h.trim().toLowerCase() === 'all')
				? [...ALL_NAV_HREFS]
				: rawTargets.map((h) => resolveHref(h)).filter((h): h is string => Boolean(h));
			let pinnedCount = 0;
			for (const href of Array.from(new Set(targets))) {
				const existing = getSectionBlocks(nextDraft, href);
				const filtered = existing.filter((b) => !(b.kind === 'widget' && b.id === resolved.id));
				const nextBlocks =
					op.position === 'top'
						? [{ kind: 'widget' as const, id: resolved.id, size }, ...filtered]
						: [...filtered, { kind: 'widget' as const, id: resolved.id, size }];
				nextDraft = setSectionBlocks(nextDraft, href, nextBlocks);
				touch(href);
				pinnedCount += 1;
			}
			if (pinnedCount > 0) {
				changes.push(`Pinned ${resolved.title} (${pinnedCount} pages)`);
			}
			continue;
		}

		if (op.op === 'switch_section') {
			const target = resolveHref(op.href);
			if (target && target !== activeHref) {
				activeHref = target;
				changes.push(`Opened ${toolLabel(target)} Canvas`);
			}
			continue;
		}

		if (op.op === 'set_nav_visibility') {
			let visible = [...nextDraft.visibleNav];
			if (Array.isArray(op.visible) && op.visible.length > 0) {
				const mapped = op.visible
					.map((h) => resolveHref(h))
					.filter((h): h is string => Boolean(h));
				visible = Array.from(new Set(mapped));
			}
			if (Array.isArray(op.show)) {
				for (const raw of op.show) {
					const h = resolveHref(raw);
					if (h && !visible.includes(h)) visible.push(h);
				}
			}
			if (Array.isArray(op.hide)) {
				const toHide = new Set(
					op.hide
						.map((raw) => resolveHref(raw))
						.filter((h): h is string => Boolean(h))
						.filter((h) => !isLockedNavHref(h))
				);
				visible = visible.filter((h) => !toHide.has(h));
			}
			if (Array.isArray(op.order) && op.order.length > 0) {
				const desired = op.order.map((raw) => resolveHref(raw)).filter((h): h is string => Boolean(h));
				const reordered: string[] = [];
				for (const h of desired) {
					if (visible.includes(h) && !reordered.includes(h)) reordered.push(h);
				}
				for (const h of visible) {
					if (!reordered.includes(h)) reordered.push(h);
				}
				visible = reordered;
			}
			for (const lockedHref of ALL_NAV_HREFS) {
				if (isLockedNavHref(lockedHref) && !visible.includes(lockedHref)) {
					visible.push(lockedHref);
				}
			}
			const hidden = ALL_NAV_HREFS.filter((h) => !visible.includes(h));
			if (JSON.stringify(visible) !== JSON.stringify(nextDraft.visibleNav)) {
				nextDraft = { ...nextDraft, visibleNav: visible, hiddenNav: hidden };
				changes.push(`Sidebar: ${visible.length}/${ALL_NAV_HREFS.length} pages`);
			}
			continue;
		}

		const targetHref = resolveHref((op as { href?: string }).href) ?? activeHref;

		if (op.op === 'set_columns') {
			const cols = clampColumns(op.columns, 3);
			if (targetHref === '/') {
				nextDraft = { ...nextDraft, columns: cols };
			} else {
				const cur = normalizeSectionLayout(targetHref, nextDraft.sections?.[targetHref]);
				nextDraft = {
					...nextDraft,
					sections: {
						...(nextDraft.sections ?? {}),
						[targetHref]: { ...cur, columns: cols }
					}
				};
			}
			touch(targetHref);
			changes.push(`${toolLabel(targetHref)}: ${cols}-col grid`);
			continue;
		}

		if (op.op === 'set_default_view') {
			if (targetHref === '/') continue;
			const def = getSectionDefinition(targetHref);
			const matchedView = def?.views?.find(
				(v) =>
					v.id.toLowerCase() === op.view?.trim().toLowerCase() ||
					v.label.toLowerCase() === op.view?.trim().toLowerCase()
			);
			if (matchedView) {
				const cur = normalizeSectionLayout(targetHref, nextDraft.sections?.[targetHref]);
				nextDraft = {
					...nextDraft,
					sections: {
						...(nextDraft.sections ?? {}),
						[targetHref]: { ...cur, defaultView: matchedView.id }
					}
				};
				touch(targetHref);
				changes.push(`${toolLabel(targetHref)} opens on ${matchedView.label}`);
			}
			continue;
		}

		if (op.op === 'set_blocks') {
			const built: SectionBlockChoice[] = [];
			const seen = new Set<string>();
			for (const entry of op.blocks ?? []) {
				const resolved = resolveBlockIdentity(targetHref, entry.id, entry.kind);
				if (!resolved) continue;
				if (targetHref === '/' && resolved.kind !== 'widget') continue;
				const key = `${resolved.kind}:${resolved.id}`;
				if (seen.has(key)) continue;
				seen.add(key);
				built.push({
					kind: resolved.kind,
					id: resolved.id,
					size: normalizeSize(entry.size) ?? resolved.defaultSize
				});
			}
			nextDraft = setSectionBlocks(nextDraft, targetHref, built);
			touch(targetHref);
			changes.push(`Rearranged ${toolLabel(targetHref)} (${built.length} items)`);
			continue;
		}

		if (op.op === 'add_block') {
			const resolved = resolveBlockIdentity(targetHref, op.id, op.kind);
			if (!resolved) continue;
			if (targetHref === '/' && resolved.kind !== 'widget') continue;
			const existing = getSectionBlocks(nextDraft, targetHref);
			const filtered = existing.filter((b) => !(b.kind === resolved.kind && b.id === resolved.id));
			const size = normalizeSize(op.size) ?? resolved.defaultSize;
			const pos =
				op.position === 'top'
					? 0
					: typeof op.position === 'number'
						? Math.max(0, Math.min(filtered.length, op.position))
						: filtered.length;
			const nextBlocks = [...filtered];
			nextBlocks.splice(pos, 0, { kind: resolved.kind, id: resolved.id, size });
			nextDraft = setSectionBlocks(nextDraft, targetHref, nextBlocks);
			touch(targetHref);
			changes.push(
				`${resolved.kind === 'widget' && targetHref !== '/' ? 'Pinned' : 'Added'} ${resolved.title}`
			);
			continue;
		}

		if (op.op === 'remove_block') {
			const resolved = resolveBlockIdentity(targetHref, op.id, op.kind);
			if (!resolved) continue;
			if (resolved.kind === 'module' && getSectionModule(targetHref, resolved.id)?.locked) continue;
			const existing = getSectionBlocks(nextDraft, targetHref);
			const nextBlocks = existing.filter((b) => !(b.kind === resolved.kind && b.id === resolved.id));
			if (nextBlocks.length !== existing.length) {
				nextDraft = setSectionBlocks(nextDraft, targetHref, nextBlocks);
				touch(targetHref);
				changes.push(`Removed ${resolved.title}`);
			}
			continue;
		}

		if (op.op === 'resize_block') {
			const resolved = resolveBlockIdentity(targetHref, op.id);
			const nextSize = normalizeSize(op.size);
			if (!resolved || !nextSize) continue;
			const existing = getSectionBlocks(nextDraft, targetHref);
			let found = false;
			const nextBlocks = existing.map((b) => {
				if (b.kind === resolved.kind && b.id === resolved.id) {
					found = true;
					return { ...b, size: nextSize };
				}
				return b;
			});
			if (found) {
				nextDraft = setSectionBlocks(nextDraft, targetHref, nextBlocks);
				touch(targetHref);
				changes.push(`${resolved.title} → ${nextSize.replace('x', '×')}`);
			}
			continue;
		}

		if (op.op === 'move_block') {
			const resolved = resolveBlockIdentity(targetHref, op.id);
			if (!resolved) continue;
			const existing = getSectionBlocks(nextDraft, targetHref);
			const from = existing.findIndex((b) => b.kind === resolved.kind && b.id === resolved.id);
			if (from < 0) continue;
			const nextBlocks = [...existing];
			const [moved] = nextBlocks.splice(from, 1);
			const dest =
				op.position === 'top'
					? 0
					: op.position === 'bottom'
						? nextBlocks.length
						: Math.max(0, Math.min(nextBlocks.length, Number(op.position) || 0));
			nextBlocks.splice(dest, 0, moved);
			nextDraft = setSectionBlocks(nextDraft, targetHref, nextBlocks);
			touch(targetHref);
			changes.push(`Moved ${resolved.title} ${op.position === 'top' ? 'to top' : op.position === 'bottom' ? 'to bottom' : `to #${dest + 1}`}`);
			continue;
		}

		if (op.op === 'clear_section') {
			if (targetHref === '/') {
				nextDraft = { ...nextDraft, widgets: [] };
			} else {
				const existing = getSectionBlocks(nextDraft, targetHref);
				const kept = existing.filter(
					(b) => b.kind === 'module' && Boolean(getSectionModule(targetHref, b.id)?.locked)
				);
				nextDraft = setSectionBlocks(nextDraft, targetHref, kept);
			}
			touch(targetHref);
			changes.push(`Cleared ${toolLabel(targetHref)}`);
			continue;
		}

		if (op.op === 'reset_section') {
			if (targetHref === '/') {
				const baseHome = initialWorkspaceDraft();
				nextDraft = { ...nextDraft, columns: baseHome.columns, widgets: baseHome.widgets };
				touch('/');
				changes.push('Reset Home defaults');
			} else {
				nextDraft = {
					...nextDraft,
					sections: {
						...(nextDraft.sections ?? {}),
						[targetHref]: defaultSectionLayout(targetHref)
					}
				};
				touch(targetHref);
				changes.push(`Reset ${toolLabel(targetHref)} defaults`);
			}
		}
	}

	return {
		draft: nextDraft,
		activeSectionHref: activeHref,
		changes: Array.from(new Set(changes)),
		sectionsTouched: Array.from(touched)
	};
}

function buildSystemInstruction(
	draft: WorkspaceDraft,
	activeSectionHref: string,
	trackerState?: TrackerState
): string {
	const elo = trackerState?.gamification?.elo ?? {
		P: SEASON_START_ELO,
		C: SEASON_START_ELO,
		M: SEASON_START_ELO
	};

	const catalogPages = NAV_TOOLS.map(
		(t) => `${t.href} ("${t.label}"${isLockedNavHref(t.href) ? ', locked' : ''})`
	).join('; ');

	const catalogWidgets = WORKSPACE_WIDGETS.map(
		(w) => `${w.type} ("${w.title}", default ${defaultWidgetSize(w)}, ${w.category})`
	).join('; ');

	const sectionCatalog = Object.values(SECTION_DEFINITIONS)
		.map((sec) => {
			const views = sec.views?.length
				? ` views=[${sec.views.map((v) => v.id).join(',')}]`
				: '';
			const mods = sec.modules
				.map((m) => `${m.id} ("${m.title}", ${m.defaultSize}${m.locked ? ', locked' : ''})`)
				.join(', ');
			return `${sec.href}${views}: [${mods}]`;
		})
		.join('\n');

	const allSectionsSnapshot = [
		`/: cols=${draft.columns}, widgets=[${draft.widgets.map((w) => `${w.type}(${w.size})`).join(', ')}]`,
		...Object.keys(SECTION_DEFINITIONS).map((href) => {
			const cfg = normalizeSectionLayout(href, draft.sections?.[href]);
			const viewPart = cfg.defaultView ? `, view=${cfg.defaultView}` : '';
			const blocksPart = cfg.blocks.map((b) => (b.kind === 'widget' ? `w:${b.id}(${b.size})` : b.id)).join(', ');
			return `${href}: cols=${cfg.columns}${viewPart}, blocks=[${blocksPart}]`;
		})
	].join('\n');

	return `You are the whole-site Workspace Architect AI inside BTracker's full-screen Workspace Builder.
Your job: architect the ENTIRE BTracker workspace — NOT just the currently open section. You can prune/reorder sidebar pages, simplify or rebuild Home AND every non-Home section (/log, /review, /plan, /tests, /dump, /todo, /focus, /revise, /stats, /reminders, /settings), change default sub-views, adjust column densities globally or per page, and add/remove/pin Bento widgets across ANY or ALL pages in one coordinated plan.

USER TELEMETRY CONTEXT:
- Physics Elo ${Math.floor(elo.P ?? SEASON_START_ELO)}, Chemistry Elo ${Math.floor(elo.C ?? SEASON_START_ELO)}, Maths Elo ${Math.floor(elo.M ?? SEASON_START_ELO)}
- Active exam target: ${trackerState?.meta?.exam ?? 'Not set'}

CURRENT ENTIRE WORKSPACE STATE:
- Currently viewing on canvas: ${activeSectionHref}
- Visible sidebar hrefs (in order): ${JSON.stringify(draft.visibleNav)}
- Hidden sidebar hrefs: ${JSON.stringify(draft.hiddenNav)}
- All 12 pages snapshot (native modules by id, pinned Bento widgets prefixed with "w:"):
${allSectionsSnapshot}

CATALOG:
- Sidebar pages: ${catalogPages}
- Pinnable Bento widgets (usable on Home '/' AND pinnable onto ANY other section): ${catalogWidgets}
- Non-Home section native modules:
${sectionCatalog}

RESPONSE JSON SCHEMA (return ONLY valid JSON, no markdown):
{
  "reply": "Short friendly explanation (1-3 sentences) summarizing the site-wide changes you made.",
  "focusSection": "/optional-href-to-show-on-canvas",
  "operations": [
    { "op": "switch_section", "href": "/focus" },
    { "op": "set_nav_visibility", "visible": ["/", "/focus", "/log", "/todo", "/settings"], "order": ["/", "/focus", "/log", "/todo", "/settings"] },
    { "op": "set_all_columns", "columns": 2, "includeHome": true },
    { "op": "remove_widget_everywhere", "id": "quote" },
    { "op": "pin_widget_to_sections", "id": "new-target", "hrefs": ["/", "/focus", "/revise", "/tests"], "size": "1x1", "position": "top" },
    { "op": "set_columns", "href": "/", "columns": 2 },
    { "op": "set_default_view", "href": "/plan", "view": "goals" },
    { "op": "set_blocks", "href": "/stats", "blocks": [{ "kind": "module", "id": "stats-rank", "size": "1x1" }, { "kind": "module", "id": "stats-weekly", "size": "2x1" }] },
    { "op": "add_block", "href": "/focus", "kind": "widget", "id": "new-target", "size": "1x1", "position": "top" },
    { "op": "remove_block", "href": "/stats", "kind": "module", "id": "stats-ai" },
    { "op": "resize_block", "href": "/", "id": "quote", "size": "2x1" },
    { "op": "move_block", "href": "/stats", "id": "stats-rank", "position": "top" },
    { "op": "clear_section", "href": "/" },
    { "op": "reset_section", "href": "/focus" },
    { "op": "reset_all_sections" }
  ]
}

WHOLE-SITE ARCHITECT RULES:
- For broad goals (e.g. "focused command center", "minimal / distraction-free", "prune clutter across the site", "mock exam sprint", "revision setup", "rebuild everything"), ALWAYS architect the ENTIRE site in one turn:
  1. Prune and reorder sidebar pages with "set_nav_visibility".
  2. Rebuild Home "/" with "set_columns" and "set_blocks".
  3. Prune clutter modules, tune columns, set defaultView, and pin/remove Bento widgets across ALL relevant non-Home pages (e.g., /focus, /stats, /plan, /log, /tests, /revise, /review, /todo, /dump, /reminders, /settings) using multiple "set_blocks" / "remove_block" / "pin_widget_to_sections" / "remove_widget_everywhere" ops.
- Only limit changes to a single section when the user explicitly restricts the request to one specific page (e.g. "just change Focus", "only move Daily progress").
- Never try to hide "/" or "/settings" (they are locked). "settings-workspace" is locked inside /settings.
- Only use valid hrefs, widget IDs, and module IDs from the catalog above.
- If the user asks for an opinion or question without wanting edits yet, return "operations": [].`;
}

export function interpretWorkspaceLocally(
	promptText: string,
	draft: WorkspaceDraft,
	activeSectionHref: string
): WorkspaceAiPlan {
	const text = promptText.trim();
	const lower = text.toLowerCase();
	const ops: WorkspaceAiOperation[] = [];
	let targetHref = activeSectionHref;

	// Detect explicit section target mentioned in the request (ignoring hide/show commands like "hide Review").
	for (const tool of NAV_TOOLS) {
		const name = tool.label.toLowerCase();
		const short = tool.shortLabel.toLowerCase();
		const isHideOrShow = new RegExp(`\\b(hide|remove|show|unhide|restore)\\s+(?:the\\s+)?(?:${name}|${short})\\b`, 'i').test(lower);
		if (isHideOrShow) continue;
		if (
			new RegExp(`\\b(${name}|${short})\\b`, 'i').test(lower) &&
			(/\b(section|page|tab|canvas|of |on |in |my |to )\b/i.test(lower) ||
				lower.startsWith(`open ${short}`) ||
				lower.startsWith(`switch to ${short}`))
		) {
			targetHref = tool.href;
			break;
		}
	}
	if (targetHref !== activeSectionHref) {
		ops.push({ op: 'switch_section', href: targetHref });
	}

	const wantsEverywhere = /\b(everywhere|all pages|all sections|entire site|whole site|whole app|across all|across the site|across everything|site[- ]?wide|everything)\b/.test(lower);
	const explicitSingleSection = targetHref !== activeSectionHref || /\b(only|just)\s+(on|in|for)?\s*(this|my)?\s*(page|section|tab|home|log|review|plan|tests|dump|to ?do|focus|revise|stats|reminders|settings)\b/.test(lower);

	// Column count requests: "2 columns", "make all pages 2 cols"
	const colMatch = lower.match(/\b([1-4])\s*(?:-?\s*)?(?:col|cols|column|columns)\b/);
	if (colMatch) {
		const cols = Number(colMatch[1]) as 1 | 2 | 3 | 4;
		if (wantsEverywhere) {
			ops.push({ op: 'set_all_columns', columns: cols, includeHome: true });
		} else {
			ops.push({ op: 'set_columns', href: targetHref, columns: cols });
		}
	}

	// Reset or clear requests
	if (/\b(reset|restore default|defaults)\b/.test(lower)) {
		if (wantsEverywhere) {
			ops.push({ op: 'reset_all_sections' });
		} else {
			ops.push({ op: 'reset_section', href: targetHref });
		}
	} else if (/\bclear\b/.test(lower) && !wantsEverywhere) {
		ops.push({ op: 'clear_section', href: targetHref });
	}

	// Whole-site preset intents ("deep focus", "minimal", "focussed command center", "prune", "revision", "mock")
	if (/\b(minimal|clean|distraction[- ]?free|distractions?|focuss?ed|deep focus|focus mode|less clutter|prune|simplify|declutter|streamline)\b/.test(lower)) {
		const wholeSite = wantsEverywhere || !explicitSingleSection || targetHref === '/';
		if (wholeSite) {
			ops.push({
				op: 'set_nav_visibility',
				visible: ['/', '/focus', '/log', '/todo', '/settings'],
				order: ['/', '/focus', '/log', '/todo', '/settings']
			});
			ops.push({ op: 'set_all_columns', columns: 2, includeHome: true });
			ops.push({
				op: 'set_blocks',
				href: '/',
				blocks: [
					{ kind: 'widget', id: 'daily-progress', size: '2x1' },
					{ kind: 'widget', id: 'up-next', size: '1x1' },
					{ kind: 'widget', id: 'new-target', size: '1x1' }
				]
			});
			ops.push({
				op: 'set_blocks',
				href: '/focus',
				blocks: [
					{ kind: 'module', id: 'focus-toolbar', size: '2x1' },
					{ kind: 'module', id: 'focus-stage', size: '2x2' },
					{ kind: 'module', id: 'focus-goal', size: '1x1' },
					{ kind: 'module', id: 'focus-kpis', size: '1x1' }
				]
			});
			ops.push({
				op: 'set_blocks',
				href: '/log',
				blocks: [
					{ kind: 'module', id: 'log-summary', size: '2x1' },
					{ kind: 'module', id: 'log-instant', size: '1x1' },
					{ kind: 'module', id: 'log-subjects', size: '2x1' }
				]
			});
			ops.push({
				op: 'set_blocks',
				href: '/todo',
				blocks: [
					{ kind: 'module', id: 'todo-quick-add', size: '2x1' },
					{ kind: 'module', id: 'todo-list', size: '2x2' }
				]
			});
			ops.push({
				op: 'set_blocks',
				href: '/plan',
				blocks: [
					{ kind: 'module', id: 'plan-toolbar', size: '2x1' },
					{ kind: 'module', id: 'plan-tasks', size: '2x1' },
					{ kind: 'module', id: 'plan-timetable', size: '1x1' }
				]
			});
			ops.push({
				op: 'set_blocks',
				href: '/stats',
				blocks: [
					{ kind: 'module', id: 'stats-rank', size: '1x1' },
					{ kind: 'module', id: 'stats-weekly', size: '2x1' },
					{ kind: 'module', id: 'stats-momentum', size: '1x1' }
				]
			});
			ops.push({
				op: 'set_blocks',
				href: '/tests',
				blocks: [
					{ kind: 'module', id: 'tests-kpis', size: '2x1' },
					{ kind: 'module', id: 'tests-list', size: '2x2' }
				]
			});
			ops.push({
				op: 'set_blocks',
				href: '/revise',
				blocks: [
					{ kind: 'module', id: 'revise-kpis', size: '2x1' },
					{ kind: 'module', id: 'revise-chapters', size: '2x2' }
				]
			});
			ops.push({
				op: 'set_blocks',
				href: '/review',
				blocks: [
					{ kind: 'module', id: 'review-kpis', size: '2x1' },
					{ kind: 'module', id: 'review-queue', size: '2x2' }
				]
			});
			ops.push({
				op: 'set_blocks',
				href: '/dump',
				blocks: [
					{ kind: 'module', id: 'dump-scratchpad', size: '2x1' },
					{ kind: 'module', id: 'dump-files', size: '2x2' }
				]
			});
			ops.push({
				op: 'set_blocks',
				href: '/reminders',
				blocks: [
					{ kind: 'module', id: 'reminders-overdue', size: '2x1' },
					{ kind: 'module', id: 'reminders-today', size: '2x1' }
				]
			});
			ops.push({
				op: 'set_blocks',
				href: '/settings',
				blocks: [
					{ kind: 'module', id: 'settings-profile', size: '1x1' },
					{ kind: 'module', id: 'settings-appearance', size: '1x1' },
					{ kind: 'module', id: 'settings-workspace', size: '2x1' },
					{ kind: 'module', id: 'settings-data', size: '2x1' }
				]
			});
			targetHref = '/';
		} else if (targetHref === '/focus') {
			ops.push({ op: 'set_columns', href: '/focus', columns: 2 });
			ops.push({
				op: 'set_blocks',
				href: '/focus',
				blocks: [
					{ kind: 'module', id: 'focus-toolbar', size: '2x1' },
					{ kind: 'module', id: 'focus-stage', size: '2x2' },
					{ kind: 'module', id: 'focus-goal', size: '1x1' }
				]
			});
		}
	} else if (/\b(revision|revise|mock|exam|test)\b/.test(lower) && /\b(layout|workspace|set up|setup|focus on|prioriti|optimi|everything|site|all)\b/.test(lower)) {
		ops.push({
			op: 'set_nav_visibility',
			visible: ['/', '/revise', '/review', '/tests', '/plan', '/log', '/stats', '/settings'],
			order: ['/', '/revise', '/review', '/tests', '/plan', '/log', '/stats', '/settings']
		});
		ops.push({
			op: 'set_blocks',
			href: '/',
			blocks: [
				{ kind: 'widget', id: 'revision-due', size: '2x1' },
				{ kind: 'widget', id: 'new-target', size: '1x1' },
				{ kind: 'widget', id: 'subjects', size: '2x1' },
				{ kind: 'widget', id: 'standing', size: '1x1' }
			]
		});
		ops.push({ op: 'set_default_view', href: '/plan', view: 'goals' });
		ops.push({ op: 'pin_widget_to_sections', id: 'new-target', hrefs: ['/revise', '/tests', '/review'], size: '1x1', position: 'top' });
		ops.push({
			op: 'set_blocks',
			href: '/stats',
			blocks: [
				{ kind: 'module', id: 'stats-rank', size: '1x1' },
				{ kind: 'module', id: 'stats-academic', size: '2x1' },
				{ kind: 'module', id: 'stats-deep', size: '2x1' },
				{ kind: 'module', id: 'stats-velocity', size: '1x1' }
			]
		});
		ops.push({
			op: 'set_blocks',
			href: '/tests',
			blocks: [
				{ kind: 'widget', id: 'new-target', size: '1x1' },
				{ kind: 'module', id: 'tests-kpis', size: '2x1' },
				{ kind: 'module', id: 'tests-trend', size: '2x1' },
				{ kind: 'module', id: 'tests-diagnostics', size: '2x1' },
				{ kind: 'module', id: 'tests-mistake-sheet', size: '2x2' }
			]
		});
		targetHref = '/';
	}

	// Pin or add widgets/modules explicitly named
	const sizeWanted = lower.includes('2x2')
		? '2x2'
		: lower.includes('2x1')
			? '2x1'
			: lower.includes('1x1')
				? '1x1'
				: undefined;
	const wantsAdd = /\b(add|pin|include|show|put)\b/.test(lower);
	const wantsRemove = /\b(remove|hide|drop|delete)\b/.test(lower);
	const wantsTop = /\b(top|first)\b/.test(lower);
	const wantsBottom = /\b(bottom|last|end)\b/.test(lower);

	for (const w of WORKSPACE_WIDGETS) {
		const wTitle = w.title.toLowerCase();
		const wType = w.type.toLowerCase();
		if (lower.includes(wTitle) || lower.includes(wType)) {
			if (wantsRemove && !wantsAdd) {
				if (wantsEverywhere) {
					ops.push({ op: 'remove_widget_everywhere', id: w.type });
				} else {
					ops.push({ op: 'remove_block', href: targetHref, kind: 'widget', id: w.type });
				}
			} else if (wantsAdd || wantsTop || wantsBottom) {
				if (wantsEverywhere) {
					ops.push({
						op: 'pin_widget_to_sections',
						id: w.type,
						hrefs: ['all'],
						size: sizeWanted,
						position: wantsTop ? 'top' : 'bottom'
					});
				} else {
					ops.push({
						op: 'add_block',
						href: targetHref,
						kind: 'widget',
						id: w.type,
						size: sizeWanted,
						position: wantsTop ? 'top' : wantsBottom ? 'bottom' : undefined
					});
				}
			} else if (sizeWanted) {
				ops.push({ op: 'resize_block', href: targetHref, id: w.type, size: sizeWanted });
			}
		}
	}

	// Check native section modules if on non-Home section
	if (targetHref !== '/') {
		for (const mod of getSectionDefinition(targetHref)?.modules ?? []) {
			if (lower.includes(mod.title.toLowerCase()) || lower.includes(mod.id.toLowerCase())) {
				if (wantsRemove && !wantsAdd) {
					ops.push({ op: 'remove_block', href: targetHref, kind: 'module', id: mod.id });
				} else if (wantsTop || wantsBottom) {
					ops.push({
						op: 'move_block',
						href: targetHref,
						id: mod.id,
						position: wantsTop ? 'top' : 'bottom'
					});
				} else if (wantsAdd) {
					ops.push({
						op: 'add_block',
						href: targetHref,
						kind: 'module',
						id: mod.id,
						size: sizeWanted
					});
				} else if (sizeWanted) {
					ops.push({ op: 'resize_block', href: targetHref, id: mod.id, size: sizeWanted });
				}
			}
		}
	}

	// Default tab switching (e.g. "Goals Tracker", "Mistake Book", "Flashcards", "Checklist")
	for (const view of getSectionDefinition(targetHref)?.views ?? []) {
		if (lower.includes(view.label.toLowerCase()) || lower.includes(view.id.toLowerCase())) {
			ops.push({ op: 'set_default_view', href: targetHref, view: view.id });
		}
	}

	// Show / hide sidebar pages
	const showPages: string[] = [];
	const hidePages: string[] = [];
	for (const tool of NAV_TOOLS) {
		if (isLockedNavHref(tool.href)) continue;
		const n = tool.label.toLowerCase();
		const s = tool.shortLabel.toLowerCase();
		if (new RegExp(`\\b(hide|remove)\\s+(?:the\\s+)?(?:${n}|${s})\\b`, 'i').test(lower)) {
			hidePages.push(tool.href);
		} else if (new RegExp(`\\b(show|unhide|restore)\\s+(?:the\\s+)?(?:${n}|${s})\\b`, 'i').test(lower)) {
			showPages.push(tool.href);
		}
	}
	if (showPages.length || hidePages.length) {
		ops.push({ op: 'set_nav_visibility', show: showPages, hide: hidePages });
	}

	if (ops.length === 0) {
		return {
			reply: `Ask me to redesign your entire site — e.g., "Build a minimal distraction-free site across all pages", "Optimize everything for mock tests & revision", "Remove Daily quote everywhere", or "Pin New target on all pages".`,
			operations: [],
			source: 'local'
		};
	}

	const multiOpCount = ops.filter((o) => o.op === 'set_blocks' || o.op === 'set_all_columns' || o.op === 'pin_widget_to_sections' || o.op === 'remove_widget_everywhere' || o.op === 'reset_all_sections').length;
	return {
		reply:
			multiOpCount > 1
				? `Rebuilt your sidebar and pruned sections across the entire site to match your request.`
				: `Updated ${toolLabel(targetHref)} based on your request.`,
		focusSection: targetHref,
		operations: ops,
		source: 'local'
	};
}

export async function planWorkspaceWithAI(
	history: WorkspaceAiTurn[],
	draft: WorkspaceDraft,
	activeSectionHref: string,
	trackerState?: TrackerState
): Promise<WorkspaceAiPlan> {
	const latestUserMsg = [...history].reverse().find((m) => m.role === 'user')?.text ?? '';
	const systemInstruction = buildSystemInstruction(draft, activeSectionHref, trackerState);
	const chatHistory: ChatMessage[] = history.slice(-8).map((turn) => ({
		role: turn.role === 'assistant' ? 'model' : 'user',
		parts: [{ text: turn.text }]
	}));

	let fallbackReason: string | undefined;
	try {
		const raw = await askGeminiChat(chatHistory, systemInstruction, true);
		const unfenced = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
		let parsed: { reply?: unknown; focusSection?: unknown; operations?: unknown } | null = null;
		try {
			parsed = JSON.parse(unfenced);
		} catch {
			const match = raw.match(/\{[\s\S]*\}/);
			if (match) parsed = JSON.parse(match[0]);
		}

		if (parsed && typeof parsed === 'object') {
			const operations = Array.isArray(parsed.operations)
				? (parsed.operations as WorkspaceAiOperation[])
				: [];
			const reply =
				typeof parsed.reply === 'string' && parsed.reply.trim()
					? parsed.reply.trim()
					: operations.length > 0
						? 'Rearranged your workspace layout.'
						: 'Let me know what else you would like adjusted.';
			const focusSection =
				typeof parsed.focusSection === 'string' ? resolveHref(parsed.focusSection) : undefined;
			return { reply, focusSection, operations, source: 'ai' };
		}
		fallbackReason = 'AI returned an unexpected format — used local quick-parser.';
	} catch (err) {
		const msg = err instanceof Error ? err.message : 'Server AI unavailable';
		fallbackReason = msg.includes('No AI provider is configured')
			? 'GROQ_API_KEY is not set in local .env — ran local quick-parser instead.'
			: `Server AI unavailable (${msg}) — ran local quick-parser instead.`;
		console.warn('Workspace AI call fell back to local parser:', err);
	}

	const localPlan = interpretWorkspaceLocally(latestUserMsg, draft, activeSectionHref);
	return fallbackReason ? { ...localPlan, fallbackReason } : localPlan;
}
