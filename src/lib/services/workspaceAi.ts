import { askGeminiChat, type ChatMessage } from '$lib/services/gemini';
import { buildAcademicConstraintPrompt } from '$lib/services/aiContext';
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
	| { op: 'reset_section'; href?: string };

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

	for (const op of operations) {
		if (!op || typeof op !== 'object') continue;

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
			changes.push(`Cleared ${toolLabel(targetHref)}`);
			continue;
		}

		if (op.op === 'reset_section') {
			if (targetHref === '/') {
				const baseHome = initialWorkspaceDraft();
				nextDraft = { ...nextDraft, columns: baseHome.columns, widgets: baseHome.widgets };
				changes.push('Reset Home defaults');
			} else {
				nextDraft = {
					...nextDraft,
					sections: {
						...(nextDraft.sections ?? {}),
						[targetHref]: defaultSectionLayout(targetHref)
					}
				};
				changes.push(`Reset ${toolLabel(targetHref)} defaults`);
			}
		}
	}

	return {
		draft: nextDraft,
		activeSectionHref: activeHref,
		changes: Array.from(new Set(changes))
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
	const constraints = trackerState ? buildAcademicConstraintPrompt(trackerState) : '';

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

	const currentSectionState =
		activeSectionHref === '/'
			? `Active section: / (Home), columns=${draft.columns}, widgets=${JSON.stringify(draft.widgets)}`
			: `Active section: ${activeSectionHref}, config=${JSON.stringify(normalizeSectionLayout(activeSectionHref, draft.sections?.[activeSectionHref]))}`;

	return `You are the Workspace Architect AI inside BTracker's full-screen Workspace Builder.
Your job: chat concisely with the user and emit exact JSON operations to rearrange their sidebar pages and ANY section's canvas (Home or Log/Review/Plan/Tests/Study Dump/To Do/Focus/Revise/Stats/Reminders/Settings).

USER TELEMETRY CONTEXT:
- Physics Elo ${Math.floor(elo.P ?? SEASON_START_ELO)}, Chemistry Elo ${Math.floor(elo.C ?? SEASON_START_ELO)}, Maths Elo ${Math.floor(elo.M ?? SEASON_START_ELO)}
- Active exam target: ${trackerState?.meta?.exam ?? 'Not set'}
${constraints}

CURRENT WORKSPACE STATE:
- Visible sidebar hrefs (in order): ${JSON.stringify(draft.visibleNav)}
- Hidden sidebar hrefs: ${JSON.stringify(draft.hiddenNav)}
- ${currentSectionState}

CATALOG:
- Sidebar pages: ${catalogPages}
- Pinnable Bento widgets (usable on Home '/' AND pinnable onto any other section): ${catalogWidgets}
- Non-Home section native modules:
${sectionCatalog}

RESPONSE JSON SCHEMA (return ONLY valid JSON, no markdown):
{
  "reply": "Short friendly explanation (1-2 sentences) of what you changed or suggest.",
  "focusSection": "/optional-href-to-show-on-canvas",
  "operations": [
    { "op": "switch_section", "href": "/focus" },
    { "op": "set_nav_visibility", "visible": ["/", "/focus", "/log", "/settings"], "order": ["/", "/focus", "/log", "/settings"] },
    { "op": "set_columns", "href": "/", "columns": 2 },
    { "op": "set_default_view", "href": "/plan", "view": "goals" },
    { "op": "set_blocks", "href": "/", "blocks": [{ "kind": "widget", "id": "daily-progress", "size": "2x1" }] },
    { "op": "add_block", "href": "/focus", "kind": "widget", "id": "new-target", "size": "1x1", "position": "top" },
    { "op": "remove_block", "href": "/stats", "kind": "module", "id": "stats-ai" },
    { "op": "resize_block", "href": "/", "id": "quote", "size": "2x1" },
    { "op": "move_block", "href": "/stats", "id": "stats-rank", "position": "top" },
    { "op": "clear_section", "href": "/" },
    { "op": "reset_section", "href": "/focus" }
  ]
}

RULES:
- Never try to hide "/" or "/settings" (they are locked).
- Only use valid hrefs, widget IDs, and module IDs from the catalog above.
- If the user asks about a specific section (e.g. "arrange my Focus page", "simplify Stats"), include "focusSection" (or switch_section) set to that href so the user sees it update live.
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

	// Column count requests: "2 columns", "3 cols", "make it 1 col"
	const colMatch = lower.match(/\b([1-4])\s*(?:-?\s*)?(?:col|cols|column|columns)\b/);
	if (colMatch) {
		ops.push({ op: 'set_columns', href: targetHref, columns: Number(colMatch[1]) as 1 | 2 | 3 | 4 });
	}

	// Reset or clear requests
	if (/\b(reset|restore default|defaults)\b/.test(lower) && targetHref !== '/') {
		ops.push({ op: 'reset_section', href: targetHref });
	} else if (/\bclear\b/.test(lower)) {
		ops.push({ op: 'clear_section', href: targetHref });
	}

	// Preset intents ("deep focus", "minimal", "revision", "mock", "balanced")
	if (/\b(minimal|clean|distraction[- ]?free|deep focus|focus mode)\b/.test(lower)) {
		if (lower.includes('sidebar') || /\b(pages?|only show)\b/.test(lower) || targetHref === '/') {
			ops.push({
				op: 'set_nav_visibility',
				visible: ['/', '/focus', '/log', '/todo', '/settings'],
				order: ['/', '/focus', '/log', '/todo', '/settings']
			});
		}
		if (targetHref === '/') {
			ops.push({ op: 'set_columns', href: '/', columns: 2 });
			ops.push({
				op: 'set_blocks',
				href: '/',
				blocks: [
					{ kind: 'widget', id: 'daily-progress', size: '2x1' },
					{ kind: 'widget', id: 'up-next', size: '1x1' },
					{ kind: 'widget', id: 'quote', size: '1x1' }
				]
			});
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
	} else if (/\b(revision|revise|mock|exam|test)\b/.test(lower) && /\b(layout|workspace|set up|setup|focus on|prioriti)\b/.test(lower)) {
		if (targetHref === '/') {
			ops.push({
				op: 'set_nav_visibility',
				visible: ['/', '/revise', '/review', '/tests', '/log', '/stats', '/settings']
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
		}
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
				ops.push({ op: 'remove_block', href: targetHref, kind: 'widget', id: w.type });
			} else if (wantsAdd || wantsTop || wantsBottom) {
				ops.push({
					op: 'add_block',
					href: targetHref,
					kind: 'widget',
					id: w.type,
					size: sizeWanted,
					position: wantsTop ? 'top' : wantsBottom ? 'bottom' : undefined
				});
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
			reply: `Tell me what you want to rearrange — for example, "Make Home a 2-column distraction-free setup", "Hide Tests from sidebar", or "Pin Daily progress to the top of Focus".`,
			operations: [],
			source: 'local'
		};
	}

	return {
		reply: `Updated ${toolLabel(targetHref)} based on your request.`,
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
