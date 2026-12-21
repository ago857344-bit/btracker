<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import { createEventDispatcher, onDestroy, onMount, tick } from 'svelte';
	import { flip } from 'svelte/animate';
	import { fade, fly } from 'svelte/transition';
	import { goto } from '$app/navigation';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import SegmentedGlass from '$lib/components/dashboard/bento/SegmentedGlass.svelte';
	import WidgetMiniPreview from '$lib/components/dashboard/bento/WidgetMiniPreview.svelte';
	import WorkspaceShareModal from '$lib/components/workspace/WorkspaceShareModal.svelte';
	import {
		animateSpring,
		glassSheen,
		iosSpringEasing,
		prefersReducedMotion
	} from '$lib/dashboard/spring';
	import { glassCue } from '$lib/utils/feedback';
	import {
		dailyProgress,
		dueHomework,
		flushSave,
		recentActivity,
		streakDays,
		subjectSolvedTotals,
		tracker,
		updateTracker,
		upNextTasks,
		weeklyStanding
	} from '$lib/stores/tracker';
	import { chaptersDueToday } from '$lib/stores/recall-selectors';
	import { getEloRank, tierEloOf } from '$lib/state/gamification';
	import { NATIVE_WIDGET_REGISTRY, type WidgetCategory } from '$lib/dashboard/registry';
	import { resetDashboardHistory } from '$lib/dashboard/actions';
	import { ALL_NAV_HREFS, NAV_TOOLS, isLockedNavHref, type NavTool } from '$lib/state/nav';
	import type { SectionBlockChoice, SectionItemKind, SectionLayoutConfig } from '$lib/types/tracker';
	import {
		applyWorkspaceAiOperations,
		planWorkspaceWithAI,
		type WorkspaceAiTurn
	} from '$lib/services/workspaceAi';
	import {
		defaultSectionLayout,
		getSectionDefinition,
		getSectionModule,
		isSectionDefault,
		normalizeSectionLayout
	} from '$lib/state/sections';
	import {
		WORKSPACE_WIDGETS,
		applyCustomWorkspace,
		defaultWidgetSize,
		initialWorkspaceDraft,
		workspaceDashboardChanged,
		workspaceSectionsChanged,
		type ApplyWorkspaceResult,
		type WidgetSizePreset,
		type WorkspaceDraft,
		type WorkspaceWidgetChoice
	} from '$lib/state/workspace';

	export let open = false;
	export let zIndex = 9999;
	export let openEditorOption = true;

	const dispatch = createEventDispatcher<{
		saved: { draft: WorkspaceDraft; result: ApplyWorkspaceResult };
	}>();

	const SIZE_OPTIONS: WidgetSizePreset[] = ['1x1', '2x1', '2x2'];
	const COLUMN_OPTIONS: Array<1 | 2 | 3 | 4> = [1, 2, 3, 4];
	const COLUMN_SEGMENTS = COLUMN_OPTIONS.map((cols) => ({
		value: String(cols),
		label: String(cols),
		aria: `${cols} column${cols === 1 ? '' : 's'}`
	}));
	const PREVIEW_MODE_SEGMENTS = [
		{ value: 'blueprint', label: 'Blueprint', icon: 'grid' as const },
		{ value: 'live', label: 'Live', icon: 'pulse' as const }
	];
	const DRAWER_TAB_SEGMENTS = [
		{ value: 'available', label: 'Available' },
		{ value: 'on-canvas', label: 'On Canvas' },
		{ value: 'pages', label: 'Pages' }
	];

	const CATEGORY_ACCENT: Record<WidgetCategory, string> = {
		progress: 'var(--accent)',
		planner: '#3b82f6',
		revision: '#f59e0b',
		analytics: '#10b981',
		coaching: '#8b5cf6',
		utilities: '#06b6d4',
		custom: 'var(--accent)'
	};

	type PaletteFilter = 'all' | 'progress' | 'planner' | 'revision' | 'analytics' | 'tools';
	type DrawerTab = 'available' | 'on-canvas' | 'pages';
	type PreviewMode = 'blueprint' | 'live';
	type SheetDetent = 'closed' | 'half' | 'full';
	type RightPanelMode = 'additions' | 'ai';

	interface AiChatEntry {
		id: string;
		role: 'user' | 'assistant';
		text: string;
		changes?: string[];
		sectionsTouched?: string[];
		source?: 'ai' | 'local';
		fallbackReason?: string;
	}

	const PANEL_MODE_SEGMENTS = [
		{ value: 'additions', label: 'Additions', icon: 'plus' as const },
		{ value: 'ai', label: 'AI Architect', icon: 'sparkles' as const }
	];

	interface CanvasBlockItem {
		key: string;
		id: string;
		kind: SectionItemKind;
		size: WidgetSizePreset;
		title: string;
		eyebrow: string;
		description: string;
		category: WidgetCategory;
		icon: ComponentProps<NavIcon>['name'];
		locked?: boolean;
	}

	const PALETTE_FILTERS: Array<{ id: PaletteFilter; label: string }> = [
		{ id: 'all', label: 'All' },
		{ id: 'progress', label: 'Progress' },
		{ id: 'planner', label: 'Plan' },
		{ id: 'revision', label: 'Revise' },
		{ id: 'analytics', label: 'Stats' },
		{ id: 'tools', label: 'Tools' }
	];

	interface StarterRecipe {
		id: string;
		label: string;
		tagline: string;
		icon: ComponentProps<NavIcon>['name'];
		columns: 1 | 2 | 3 | 4;
		visibleNav: string[];
		widgets: WorkspaceWidgetChoice[];
	}

	const STARTER_RECIPES: StarterRecipe[] = [
		{
			id: 'balanced',
			label: 'Balanced',
			tagline: 'All core tools & 3-column bento overview',
			icon: 'grid',
			columns: 3,
			visibleNav: ['/', '/log', '/review', '/plan', '/tests', '/todo', '/focus', '/revise', '/stats', '/settings'],
			widgets: [
				{ type: 'daily-progress', size: '2x1' },
				{ type: 'quote', size: '1x1' },
				{ type: 'due-homework', size: '2x1' },
				{ type: 'weekly-standing', size: '1x1' },
				{ type: 'subjects', size: '2x1' },
				{ type: 'new-target', size: '1x1' }
			]
		},
		{
			id: 'focus-pack',
			label: 'Deep Focus',
			tagline: 'Minimal distractions for long study blocks',
			icon: 'focus',
			columns: 2,
			visibleNav: ['/', '/focus', '/log', '/todo', '/stats', '/settings'],
			widgets: [
				{ type: 'daily-progress', size: '2x1' },
				{ type: 'up-next', size: '1x1' },
				{ type: 'quote', size: '1x1' },
				{ type: 'brain-dump', size: '2x1' }
			]
		},
		{
			id: 'mock-revise',
			label: 'Mock & Revise',
			tagline: 'Spaced recall, decay matrix & exam countdown',
			icon: 'revise',
			columns: 3,
			visibleNav: ['/', '/revise', '/review', '/tests', '/log', '/stats', '/settings'],
			widgets: [
				{ type: 'revision-due', size: '2x1' },
				{ type: 'new-target', size: '1x1' },
				{ type: 'subjects', size: '2x1' },
				{ type: 'standing', size: '1x1' },
				{ type: 'yearly-heatmap', size: '2x1' }
			]
		},
		{
			id: 'clean-slate',
			label: 'Clean Slate',
			tagline: 'Blank canvas with only Home & Settings',
			icon: 'sparkles',
			columns: 2,
			visibleNav: ['/', '/settings'],
			widgets: []
		}
	];

	let draft: WorkspaceDraft = { visibleNav: [], hiddenNav: [], widgets: [], columns: 3 };
	let initialDraft: WorkspaceDraft = structuredClone(draft);
	let past: WorkspaceDraft[] = [];
	let future: WorkspaceDraft[] = [];

	let hydratedForOpen = false;
	let isMobile = false;
	let activeSectionHref = '/';
	let previewMode: PreviewMode = 'blueprint';
	let drawerTab: DrawerTab = 'available';
	let activeFilter: PaletteFilter = 'all';
	let widgetQuery = '';
	let additionsOpen = true;
	let panelMode: RightPanelMode = 'additions';
	let templatesOpen = false;
	let sidebarRailCompact = false;
	let sidebarAnimating = false;
	let sidebarAnimTimer: ReturnType<typeof setTimeout> | undefined;
	let sheetDetent: SheetDetent = 'closed';
	let selectedBlockKey: string | null = null;

	let aiMessages: AiChatEntry[] = [];
	let aiInput = '';
	let aiBusy = false;
	let aiMessagesEl: HTMLElement | null = null;
	let aiInputEl: HTMLTextAreaElement | null = null;
	let aiBtnEl: HTMLButtonElement | null = null;

	let toastMessage = '';
	let toastUndoable = false;
	let toastTimer: ReturnType<typeof setTimeout> | undefined;

	let rootEl: HTMLElement | null = null;
	let canvasEl: HTMLElement | null = null;
	let bentoEl: HTMLElement | null = null;
	let sheetEl: HTMLElement | null = null;
	let scrimEl: HTMLElement | null = null;
	let additionsBtnEl: HTMLButtonElement | null = null;
	let shareOpen = false;
	let templatesWrapEl: HTMLElement | null = null;
	let previouslyFocused: HTMLElement | null = null;

	let draggedNavHref: string | null = null;
	let dropNavHref: string | null = null;
	let draggedBlockKey: string | null = null;
	let draggedPaletteItem: { kind: SectionItemKind; id: string } | null = null;
	let dropBlockKey: string | null = null;
	let canvasDropActive = false;
	let dragTilt = 0;
	let lastDragClientX = 0;

	let hoveredRecipe: StarterRecipe | null = null;
	let recipeHoverTimer: ReturnType<typeof setTimeout> | undefined;

	let resizing: {
		key: string;
		pointerId: number;
		startX: number;
		startY: number;
		initialSize: WidgetSizePreset;
		columnWidth: number;
		columnGap: number;
		baseHeight: number;
		cardEl: HTMLElement;
	} | null = null;
	let previewSize: WidgetSizePreset = '1x1';
	let previewBox = { width: 0, height: 0 };

	let sheetDrag: { startY: number; detent: SheetDetent; raw: number; startTime: number } | null = null;
	let spotlightFrame = 0;
	let lastSpotlight: { x: number; y: number } | null = null;
	let recentlyInsertedKey: string | null = null;

	onMount(() => {
		const query = window.matchMedia('(max-width: 960px)');
		const sync = () => {
			isMobile = query.matches;
			if (!isMobile && sheetDetent !== 'closed') {
				sheetDetent = 'closed';
			}
		};
		sync();
		query.addEventListener('change', sync);
		return () => query.removeEventListener('change', sync);
	});

	$: if (open && !hydratedForOpen) {
		hydratedForOpen = true;
		draft = initialWorkspaceDraft($tracker.ui);
		initialDraft = structuredClone(draft);
		past = [];
		future = [];
		activeSectionHref = '/';
		activeFilter = 'all';
		drawerTab = 'available';
		widgetQuery = '';
		selectedBlockKey = null;
		templatesOpen = false;
		sidebarRailCompact = false;
		panelMode = 'additions';
		aiMessages = [];
		aiInput = '';
		aiBusy = false;
		additionsOpen = !isMobile;
		sheetDetent = 'closed';
		toastMessage = '';
		toastUndoable = false;
		glassCue('enter-edit');
		if (typeof document !== 'undefined') {
			previouslyFocused = document.activeElement as HTMLElement | null;
			document.body.dataset.sheetOpen = 'true';
			requestAnimationFrame(() => rootEl?.focus());
		}
	}
	$: if (!open && hydratedForOpen) {
		hydratedForOpen = false;
		templatesOpen = false;
		detachResize();
		clearToast();
		clearRecipeIntent();
		if (typeof document !== 'undefined') {
			cleanupSheetOpen();
			if (previouslyFocused?.isConnected) {
				try {
					previouslyFocused.focus();
				} catch {}
			}
			previouslyFocused = null;
		}
	}

	function cleanupSheetOpen() {
		if (typeof document === 'undefined') return;
		const otherBackdrops = Array.from(
			document.querySelectorAll('.modal-backdrop, .sheet-modal-backdrop, .preview-modal-backdrop, .wb-root')
		).filter((el) => el !== rootEl && !el.classList.contains('outro'));
		if (otherBackdrops.length === 0) {
			delete document.body.dataset.sheetOpen;
		}
	}

	onDestroy(() => {
		detachResize();
		clearToast();
		clearRecipeIntent();
		if (sidebarAnimTimer) clearTimeout(sidebarAnimTimer);
		if (typeof window !== 'undefined') {
			cancelAnimationFrame(spotlightFrame);
			window.removeEventListener('pointermove', onSheetGrabberMove);
			window.removeEventListener('pointerup', onSheetGrabberUp);
			window.removeEventListener('pointercancel', onSheetGrabberUp);
		}
		cleanupSheetOpen();
	});

	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return {
			destroy() {
				if (node.parentNode) node.parentNode.removeChild(node);
				cleanupSheetOpen();
			}
		};
	}

	$: toolsByHref = new Map<string, NavTool>(NAV_TOOLS.map((tool) => [tool.href, tool]));
	$: visibleTools = draft.visibleNav
		.map((href) => toolsByHref.get(href))
		.filter((tool): tool is NavTool => Boolean(tool));
	$: hiddenTools = draft.hiddenNav
		.map((href) => toolsByHref.get(href))
		.filter((tool): tool is NavTool => Boolean(tool));

	$: activeTool = toolsByHref.get(activeSectionHref) ?? NAV_TOOLS[0];
	$: isHomeSection = activeSectionHref === '/';
	$: activeSectionDef = isHomeSection ? undefined : getSectionDefinition(activeSectionHref);
	$: activeSectionConfig = isHomeSection
		? null
		: normalizeSectionLayout(activeSectionHref, draft.sections?.[activeSectionHref]);
	$: activeColumns = isHomeSection ? draft.columns : (activeSectionConfig?.columns ?? 2);
	$: activeViewSegments = (activeSectionDef?.views ?? []).map((v) => ({ value: v.id, label: v.label }));

	function blockKey(kind: SectionItemKind, id: string): string {
		return `${kind}:${id}`;
	}

	function resolveHomeCanvasBlocks(widgets: readonly WorkspaceWidgetChoice[]): CanvasBlockItem[] {
		const items: CanvasBlockItem[] = [];
		for (const choice of widgets) {
			const entry = NATIVE_WIDGET_REGISTRY[choice.type];
			if (!entry) continue;
			items.push({
				key: blockKey('widget', choice.type),
				id: choice.type,
				kind: 'widget',
				size: choice.size,
				title: entry.title,
				eyebrow: entry.eyebrow,
				description: entry.description,
				category: entry.category,
				icon: entry.icon as ComponentProps<NavIcon>['name']
			});
		}
		return items;
	}

	function resolveSectionCanvasBlocks(href: string, config: SectionLayoutConfig | null): CanvasBlockItem[] {
		if (!config) return [];
		const items: CanvasBlockItem[] = [];
		for (const block of config.blocks) {
			if (block.kind === 'module') {
				const mod = getSectionModule(href, block.id);
				if (!mod) continue;
				items.push({
					key: blockKey('module', mod.id),
					id: mod.id,
					kind: 'module',
					size: block.size,
					title: mod.title,
					eyebrow: mod.eyebrow,
					description: mod.description,
					category: mod.category,
					icon: mod.icon as ComponentProps<NavIcon>['name'],
					locked: mod.locked
				});
			} else {
				const entry = NATIVE_WIDGET_REGISTRY[block.id];
				if (!entry) continue;
				items.push({
					key: blockKey('widget', entry.type),
					id: entry.type,
					kind: 'widget',
					size: block.size,
					title: entry.title,
					eyebrow: entry.eyebrow,
					description: entry.description,
					category: entry.category,
					icon: entry.icon as ComponentProps<NavIcon>['name']
				});
			}
		}
		return items;
	}

	$: activeCanvasBlocks = isHomeSection
		? resolveHomeCanvasBlocks(draft.widgets)
		: resolveSectionCanvasBlocks(activeSectionHref, activeSectionConfig);
	$: selectedBlockKeys = new Set(activeCanvasBlocks.map((item) => item.key));
	$: selectedWidgets = new Set(
		activeCanvasBlocks.filter((item) => item.kind === 'widget').map((item) => item.id)
	);
	$: removableCount = activeCanvasBlocks.filter((item) => !item.locked).length;
	$: activeSectionCustomized =
		!isHomeSection && activeSectionConfig
			? !isSectionDefault(activeSectionHref, activeSectionConfig)
			: false;
	$: dashboardChanged = workspaceDashboardChanged(draft, initialDraft);
	$: sectionsChanged = workspaceSectionsChanged(draft, initialDraft);
	$: lockedCount = ALL_NAV_HREFS.filter(isLockedNavHref).length;
	$: availableWidgetCount = WORKSPACE_WIDGETS.filter((w) => !selectedWidgets.has(w.type)).length;
	$: showLaneGuides = Boolean(draggedBlockKey || draggedPaletteItem || resizing);

	$: activeStarter = STARTER_RECIPES.find(
		(recipe) =>
			draft.columns === recipe.columns &&
			draft.visibleNav.length === recipe.visibleNav.length &&
			draft.visibleNav.every((href, idx) => href === recipe.visibleNav[idx]) &&
			draft.widgets.length === recipe.widgets.length &&
			draft.widgets.every(
				(w, idx) => w.type === recipe.widgets[idx]?.type && w.size === recipe.widgets[idx]?.size
			)
	);

	$: hoveredRecipeSet = hoveredRecipe ? new Set(hoveredRecipe.widgets.map((w) => w.type)) : null;

	function matchesCategoryAndQuery(
		entry: { category: WidgetCategory; title: string; description: string; eyebrow: string },
		catFilter: PaletteFilter,
		queryText: string
	): boolean {
		const matchesCat =
			catFilter === 'all'
				? true
				: catFilter === 'tools'
					? entry.category === 'coaching' || entry.category === 'utilities'
					: entry.category === (catFilter as WidgetCategory);
		if (!matchesCat) return false;
		if (!queryText) return true;
		return (
			entry.title.toLowerCase().includes(queryText) ||
			entry.description.toLowerCase().includes(queryText) ||
			entry.eyebrow.toLowerCase().includes(queryText)
		);
	}

	$: normalizedQuery = widgetQuery.trim().toLowerCase();
	$: filteredSectionModules = (activeSectionDef?.modules ?? []).filter((mod) => {
		const isSelected = selectedBlockKeys.has(blockKey('module', mod.id));
		if (drawerTab === 'available' && isSelected) return false;
		if (drawerTab === 'on-canvas' && !isSelected) return false;
		return matchesCategoryAndQuery(mod, activeFilter, normalizedQuery);
	});
	$: availableModuleCount = (activeSectionDef?.modules ?? []).filter(
		(mod) => !selectedBlockKeys.has(blockKey('module', mod.id))
	).length;
	$: filteredWidgets = WORKSPACE_WIDGETS.filter((entry) => {
		const isSelected = selectedWidgets.has(entry.type);
		if (drawerTab === 'available' && isSelected) return false;
		if (drawerTab === 'on-canvas' && !isSelected) return false;
		return matchesCategoryAndQuery(entry, activeFilter, normalizedQuery);
	});

	/* Live telemetry derivations from $tracker (no fabricated fallback numbers). */
	$: examDaysLeft = (() => {
		const exam = $tracker.meta?.exam;
		if (!exam) return null;
		const ms = new Date(exam.includes('T') ? exam : `${exam}T09:00:00`).getTime();
		if (!Number.isFinite(ms)) return null;
		return Math.max(0, Math.ceil((ms - Date.now()) / 86400000));
	})();
	$: liveElo = Math.round(tierEloOf($tracker.gamification));
	$: liveEloRank = getEloRank(liveElo);
	$: liveDueFlashcards = ($tracker.flashcards || []).filter((c) => (c.nextReviewAt || 0) <= Date.now()).length;
	$: liveHeatActiveDays = Object.values($tracker.stat || {}).filter(
		(bucket) => Object.values(bucket || {}).reduce<number>((s, n) => s + (Number(n) || 0), 0) > 0
	).length;
	$: liveNoteCount = $tracker.notes?.length ?? 0;
	$: livePeriodsCount = $tracker.timetable?.periods?.length ?? 0;
	$: liveTodosOpen = ($tracker.todos || []).filter((t) => !t.done).length;
	$: liveTodosDone = ($tracker.todos || []).filter((t) => t.done).length;
	$: liveMocksCount = $tracker.mocks?.length ?? 0;
	$: liveMistakesCount = ($tracker.mistakes || []).filter((m) => !m.resolved).length;
	$: liveFilesCount = ($tracker.studyDump?.files || []).length;
	$: liveCustomRemindersCount = ($tracker.customReminders || []).filter((r) => !r.dismissed).length;

	/* Undo / Redo & Toast */
	function clearToast() {
		if (toastTimer) clearTimeout(toastTimer);
		toastTimer = undefined;
	}

	function showToast(message: string, undoable = false) {
		clearToast();
		toastMessage = message;
		toastUndoable = undoable && past.length > 0;
		if (message) {
			toastTimer = setTimeout(() => {
				toastMessage = '';
				toastUndoable = false;
			}, toastUndoable ? 4400 : 2800);
		}
	}

	function commitDraft(
		next: WorkspaceDraft,
		options: {
			toast?: string;
			undoable?: boolean;
			cue?: Parameters<typeof glassCue>[0];
			cueStep?: 1 | 2 | 3;
		} = {}
	) {
		if (JSON.stringify(next) === JSON.stringify(draft)) return;
		past = [...past.slice(-39), structuredClone(draft)];
		future = [];
		draft = next;
		if (options.cue) glassCue(options.cue, { step: options.cueStep });
		if (options.toast) showToast(options.toast, options.undoable);
	}

	function undo() {
		if (!past.length) return;
		const previous = past[past.length - 1];
		past = past.slice(0, -1);
		future = [structuredClone(draft), ...future.slice(0, 39)];
		draft = previous;
		glassCue('detent');
		showToast('Undone.', false);
	}

	function redo() {
		if (!future.length) return;
		const next = future[0];
		future = future.slice(1);
		past = [...past.slice(-39), structuredClone(draft)];
		draft = next;
		glassCue('detent');
		showToast('Redone.', false);
	}

	function close() {
		glassCue('exit-edit');
		open = false;
	}

	/* Sidebar mutations */
	function hideNav(href: string) {
		if (isLockedNavHref(href) || !draft.visibleNav.includes(href)) return;
		const label = toolsByHref.get(href)?.label ?? 'Page';
		commitDraft(
			{
				...draft,
				visibleNav: draft.visibleNav.filter((item) => item !== href),
				hiddenNav: [...draft.hiddenNav, href]
			},
			{ cue: 'remove', toast: `Hid ${label} from sidebar.`, undoable: true }
		);
	}

	function showNav(href: string) {
		if (!draft.hiddenNav.includes(href)) return;
		const label = toolsByHref.get(href)?.label ?? 'Page';
		commitDraft(
			{
				...draft,
				hiddenNav: draft.hiddenNav.filter((item) => item !== href),
				visibleNav: [...draft.visibleNav, href]
			},
			{ cue: 'drop', toast: `Added ${label} to sidebar.` }
		);
	}

	function toggleNavVisibility(href: string) {
		if (isLockedNavHref(href)) return;
		if (draft.visibleNav.includes(href)) hideNav(href);
		else showNav(href);
	}

	function moveNav(href: string, direction: -1 | 1) {
		const index = draft.visibleNav.indexOf(href);
		const target = index + direction;
		if (index < 0 || target < 0 || target >= draft.visibleNav.length) return;
		const next = [...draft.visibleNav];
		[next[index], next[target]] = [next[target], next[index]];
		commitDraft({ ...draft, visibleNav: next }, { cue: 'insert' });
	}

	function reorderNav(sourceHref: string, targetHref: string) {
		if (sourceHref === targetHref) return;
		const from = draft.visibleNav.indexOf(sourceHref);
		const to = draft.visibleNav.indexOf(targetHref);
		if (from < 0 || to < 0) return;
		const next = [...draft.visibleNav];
		const [item] = next.splice(from, 1);
		next.splice(to, 0, item);
		commitDraft({ ...draft, visibleNav: next }, { cue: 'drop' });
	}

	function showAllNav() {
		const visible = [...draft.visibleNav];
		for (const href of ALL_NAV_HREFS) {
			if (!visible.includes(href)) visible.push(href);
		}
		commitDraft(
			{ ...draft, visibleNav: visible, hiddenNav: [] },
			{ cue: 'drop', toast: 'Showing all sidebar pages.', undoable: true }
		);
	}

	function minimalNav() {
		const visible = ALL_NAV_HREFS.filter((href) => isLockedNavHref(href));
		commitDraft(
			{
				...draft,
				visibleNav: visible,
				hiddenNav: ALL_NAV_HREFS.filter((href) => !isLockedNavHref(href))
			},
			{ cue: 'detent', toast: 'Sidebar set to Minimal.', undoable: true }
		);
	}

	function selectSection(href: string) {
		if (activeSectionHref === href) return;
		activeSectionHref = href;
		selectedBlockKey = null;
		activeFilter = 'all';
		glassCue('detent');
	}

	function withActiveSection(
		updater: (section: SectionLayoutConfig) => SectionLayoutConfig
	): WorkspaceDraft {
		const current = normalizeSectionLayout(activeSectionHref, draft.sections?.[activeSectionHref]);
		const updated = normalizeSectionLayout(activeSectionHref, updater(current));
		return {
			...draft,
			sections: {
				...(draft.sections ?? {}),
				[activeSectionHref]: updated
			}
		};
	}

	/* Block & Canvas mutations (unified across Home & all sections) */
	function addBlockAt(kind: SectionItemKind, id: string, insertAt?: number) {
		const itemKey = blockKey(kind, id);
		if (isHomeSection) {
			if (kind !== 'widget') return;
			const entry = NATIVE_WIDGET_REGISTRY[id];
			if (!entry) return;
			const existingIndex = draft.widgets.findIndex((item) => item.type === id);
			const size = existingIndex >= 0 ? draft.widgets[existingIndex].size : defaultWidgetSize(entry);
			const filtered = draft.widgets.filter((item) => item.type !== id);
			const targetIndex =
				insertAt !== undefined ? Math.max(0, Math.min(filtered.length, insertAt)) : filtered.length;
			const next = [...filtered];
			next.splice(targetIndex, 0, { type: id, size });
			recentlyInsertedKey = itemKey;
			commitDraft(
				{ ...draft, widgets: next },
				{
					cue: 'drop',
					toast: existingIndex >= 0 ? `Moved ${entry.title}.` : `Added ${entry.title}.`,
					undoable: true
				}
			);
		} else {
			const title =
				kind === 'module'
					? getSectionModule(activeSectionHref, id)?.title
					: NATIVE_WIDGET_REGISTRY[id]?.title;
			const defaultSize: WidgetSizePreset =
				kind === 'module'
					? (getSectionModule(activeSectionHref, id)?.defaultSize ?? '2x1')
					: NATIVE_WIDGET_REGISTRY[id]
						? defaultWidgetSize(NATIVE_WIDGET_REGISTRY[id])
						: '1x1';
			if (!title) return;
			const cur = activeSectionConfig ?? defaultSectionLayout(activeSectionHref);
			const existingIndex = cur.blocks.findIndex((b) => b.kind === kind && b.id === id);
			const size = existingIndex >= 0 ? cur.blocks[existingIndex].size : defaultSize;
			const filtered = cur.blocks.filter((b) => !(b.kind === kind && b.id === id));
			const targetIndex =
				insertAt !== undefined ? Math.max(0, Math.min(filtered.length, insertAt)) : filtered.length;
			const nextBlocks = [...filtered];
			nextBlocks.splice(targetIndex, 0, { id, kind, size });
			recentlyInsertedKey = itemKey;
			commitDraft(
				withActiveSection((sec) => ({ ...sec, blocks: nextBlocks })),
				{
					cue: 'drop',
					toast:
						existingIndex >= 0
							? `Moved ${title}.`
							: `${kind === 'widget' ? 'Pinned' : 'Added'} ${title} to ${activeTool.shortLabel}.`,
					undoable: true
				}
			);
		}
		tick().then(() => {
			if (recentlyInsertedKey === itemKey) {
				const card = bentoEl?.querySelector<HTMLElement>(`[data-block-key="${itemKey}"]`);
				animateSpring(
					card,
					(p) => ({
						opacity: Math.min(1, 0.4 + p * 0.6),
						transform: `scale(${0.92 + p * 0.08}) translateY(${(1 - p) * 10}px)`
					}),
					'bouncy'
				);
				recentlyInsertedKey = null;
			}
		});
	}

	function toggleBlock(kind: SectionItemKind, id: string) {
		const itemKey = blockKey(kind, id);
		if (isHomeSection) {
			if (kind !== 'widget') return;
			const entry = NATIVE_WIDGET_REGISTRY[id];
			if (!entry) return;
			if (draft.widgets.some((item) => item.type === id)) {
				if (selectedBlockKey === itemKey) selectedBlockKey = null;
				commitDraft(
					{ ...draft, widgets: draft.widgets.filter((item) => item.type !== id) },
					{ cue: 'remove', toast: `Removed ${entry.title}.`, undoable: true }
				);
			} else {
				addBlockAt('widget', id);
			}
			return;
		}
		const mod = kind === 'module' ? getSectionModule(activeSectionHref, id) : undefined;
		const entry = kind === 'widget' ? NATIVE_WIDGET_REGISTRY[id] : undefined;
		const title = mod?.title ?? entry?.title;
		if (!title) return;
		const cur = activeSectionConfig ?? defaultSectionLayout(activeSectionHref);
		if (cur.blocks.some((b) => b.kind === kind && b.id === id)) {
			if (mod?.locked) return;
			if (selectedBlockKey === itemKey) selectedBlockKey = null;
			commitDraft(
				withActiveSection((sec) => ({
					...sec,
					blocks: sec.blocks.filter((b) => !(b.kind === kind && b.id === id))
				})),
				{ cue: 'remove', toast: `Removed ${title} from ${activeTool.shortLabel}.`, undoable: true }
			);
		} else {
			addBlockAt(kind, id);
		}
	}

	function setBlockSize(itemKey: string, size: WidgetSizePreset) {
		const step = (size === '1x1' ? 1 : size === '2x1' ? 2 : 3) as 1 | 2 | 3;
		if (isHomeSection) {
			const type = itemKey.replace(/^widget:/, '');
			commitDraft(
				{
					...draft,
					widgets: draft.widgets.map((item) => (item.type === type ? { ...item, size } : item))
				},
				{ cue: 'span', cueStep: step }
			);
		} else {
			commitDraft(
				withActiveSection((sec) => ({
					...sec,
					blocks: sec.blocks.map((b) => (blockKey(b.kind, b.id) === itemKey ? { ...b, size } : b))
				})),
				{ cue: 'span', cueStep: step }
			);
		}
	}

	function cycleBlockSize(item: CanvasBlockItem) {
		const idx = SIZE_OPTIONS.indexOf(item.size);
		const next = SIZE_OPTIONS[(idx + 1) % SIZE_OPTIONS.length];
		setBlockSize(item.key, next);
	}

	function moveBlock(itemKey: string, direction: -1 | 1) {
		if (isHomeSection) {
			const type = itemKey.replace(/^widget:/, '');
			const index = draft.widgets.findIndex((item) => item.type === type);
			const target = index + direction;
			if (index < 0 || target < 0 || target >= draft.widgets.length) return;
			const next = [...draft.widgets];
			[next[index], next[target]] = [next[target], next[index]];
			commitDraft({ ...draft, widgets: next }, { cue: 'drop' });
		} else {
			const cur = activeSectionConfig ?? defaultSectionLayout(activeSectionHref);
			const index = cur.blocks.findIndex((b) => blockKey(b.kind, b.id) === itemKey);
			const target = index + direction;
			if (index < 0 || target < 0 || target >= cur.blocks.length) return;
			const next = [...cur.blocks];
			[next[index], next[target]] = [next[target], next[index]];
			commitDraft(withActiveSection((sec) => ({ ...sec, blocks: next })), { cue: 'drop' });
		}
	}

	function reorderBlock(sourceKey: string, targetKey: string) {
		if (sourceKey === targetKey) return;
		if (isHomeSection) {
			const sourceType = sourceKey.replace(/^widget:/, '');
			const targetType = targetKey.replace(/^widget:/, '');
			const from = draft.widgets.findIndex((item) => item.type === sourceType);
			const to = draft.widgets.findIndex((item) => item.type === targetType);
			if (from < 0 || to < 0) return;
			const next = [...draft.widgets];
			const [item] = next.splice(from, 1);
			next.splice(to, 0, item);
			commitDraft({ ...draft, widgets: next }, { cue: 'drop' });
		} else {
			const cur = activeSectionConfig ?? defaultSectionLayout(activeSectionHref);
			const from = cur.blocks.findIndex((b) => blockKey(b.kind, b.id) === sourceKey);
			const to = cur.blocks.findIndex((b) => blockKey(b.kind, b.id) === targetKey);
			if (from < 0 || to < 0) return;
			const next = [...cur.blocks];
			const [item] = next.splice(from, 1);
			next.splice(to, 0, item);
			commitDraft(withActiveSection((sec) => ({ ...sec, blocks: next })), { cue: 'drop' });
		}
	}

	function clearActiveCanvas() {
		if (removableCount === 0) return;
		selectedBlockKey = null;
		if (isHomeSection) {
			commitDraft(
				{ ...draft, widgets: [] },
				{ cue: 'remove', toast: 'Canvas cleared.', undoable: true }
			);
		} else {
			commitDraft(
				withActiveSection((sec) => ({
					...sec,
					blocks: sec.blocks.filter(
						(b) => b.kind === 'module' && Boolean(getSectionModule(activeSectionHref, b.id)?.locked)
					)
				})),
				{ cue: 'remove', toast: `Cleared ${activeTool.shortLabel} blocks.`, undoable: true }
			);
		}
	}

	function resetActiveSection() {
		if (isHomeSection) return;
		selectedBlockKey = null;
		const def = defaultSectionLayout(activeSectionHref);
		commitDraft(
			withActiveSection(() => def),
			{ cue: 'detent', toast: `Reset ${activeTool.label} to defaults.`, undoable: true }
		);
	}

	function setActiveColumns(cols: 1 | 2 | 3 | 4) {
		if (activeColumns === cols) return;
		if (isHomeSection) {
			commitDraft(
				{ ...draft, columns: cols },
				{ cue: 'detent', toast: `Grid set to ${cols} column${cols === 1 ? '' : 's'}.` }
			);
		} else {
			commitDraft(
				withActiveSection((sec) => ({ ...sec, columns: cols })),
				{ cue: 'detent', toast: `${activeTool.shortLabel} grid set to ${cols} column${cols === 1 ? '' : 's'}.` }
			);
		}
	}

	function setSectionDefaultView(viewId: string) {
		if (isHomeSection) return;
		const viewLabel = activeSectionDef?.views?.find((v) => v.id === viewId)?.label ?? viewId;
		commitDraft(
			withActiveSection((sec) => ({ ...sec, defaultView: viewId })),
			{ cue: 'detent', toast: `${activeTool.shortLabel} opens on ${viewLabel}.` }
		);
	}

	function applyRecipe(recipe: StarterRecipe) {
		clearRecipeIntent();
		templatesOpen = false;
		const validVisible = recipe.visibleNav.filter((href) => ALL_NAV_HREFS.includes(href));
		for (const href of ALL_NAV_HREFS) {
			if (isLockedNavHref(href) && !validVisible.includes(href)) validVisible.push(href);
		}
		commitDraft(
			{
				visibleNav: validVisible,
				hiddenNav: ALL_NAV_HREFS.filter((href) => !validVisible.includes(href)),
				widgets: recipe.widgets.filter((w) => Boolean(NATIVE_WIDGET_REGISTRY[w.type])),
				columns: recipe.columns,
				sections: draft.sections
			},
			{ cue: 'drop', toast: `Applied ${recipe.label} preset.`, undoable: true }
		);
	}

	function startRecipeIntent(recipe: StarterRecipe) {
		clearRecipeIntent();
		recipeHoverTimer = setTimeout(() => {
			hoveredRecipe = recipe;
		}, 300);
	}

	function clearRecipeIntent() {
		if (recipeHoverTimer) clearTimeout(recipeHoverTimer);
		recipeHoverTimer = undefined;
		hoveredRecipe = null;
	}

	function tileCols(size: WidgetSizePreset, columns: number): number {
		return Math.min(size === '1x1' ? 1 : 2, columns);
	}

	function tileColPosition(index: number, columns: number): number {
		let col = 0;
		for (let i = 0; i < index; i++) {
			const block = activeCanvasBlocks[i];
			if (!block) continue;
			const span = tileCols(block.size, columns);
			if (col + span > columns) col = 0;
			col += span;
			if (col >= columns) col = 0;
		}
		const currentSpan = tileCols(activeCanvasBlocks[index]?.size ?? '1x1', columns);
		if (col + currentSpan > columns) col = 0;
		return col + 1;
	}

	/* Pointer-tracking canvas spotlight */
	function onCanvasPointerMove(event: PointerEvent) {
		if (!canvasEl || prefersReducedMotion()) return;
		if (document.documentElement.getAttribute('data-eco') === 'true') return;
		if (!window.matchMedia('(hover: hover)').matches) return;
		const rect = canvasEl.getBoundingClientRect();
		lastSpotlight = { x: event.clientX - rect.left, y: event.clientY - rect.top };
		if (!spotlightFrame) {
			spotlightFrame = requestAnimationFrame(() => {
				spotlightFrame = 0;
				if (!canvasEl || !lastSpotlight) return;
				canvasEl.style.setProperty('--spot-x', `${lastSpotlight.x}px`);
				canvasEl.style.setProperty('--spot-y', `${lastSpotlight.y}px`);
			});
		}
	}

	function onCanvasPointerLeave() {
		lastSpotlight = null;
	}

	/* Corner drag-to-resize (BentoBlockShell parity) */
	function gridMetrics() {
		const fallback = { columnWidth: 220, columnGap: 14 };
		if (!bentoEl) return fallback;
		const styles = getComputedStyle(bentoEl);
		const columns = styles.gridTemplateColumns
			.split(' ')
			.map((value) => Number.parseFloat(value))
			.filter((value) => Number.isFinite(value) && value > 0);
		const gap = Number.parseFloat(styles.columnGap);
		return {
			columnWidth: columns[0] ?? 220,
			columnGap: Number.isFinite(gap) ? gap : 14
		};
	}

	function refreshResizePreview() {
		if (!resizing || !bentoEl) return;
		const span = tileCols(previewSize, activeColumns);
		const width = span * resizing.columnWidth + (span - 1) * resizing.columnGap;
		const gridRect = bentoEl.getBoundingClientRect();
		const cardRect = resizing.cardEl.getBoundingClientRect();
		const maxWidth = gridRect.right - cardRect.left;
		const targetHeight = previewSize === '2x2' ? Math.max(resizing.baseHeight * 1.85, 290) : resizing.baseHeight;
		previewBox = {
			width: Math.round(Math.max(80, Math.min(width, maxWidth))),
			height: Math.round(Math.max(96, Math.min(targetHeight, 520)))
		};
	}

	function onResizeDown(event: PointerEvent, item: CanvasBlockItem) {
		if (event.button !== 0) return;
		event.preventDefault();
		event.stopPropagation();
		const handle = event.currentTarget as HTMLElement;
		const cardEl = handle.closest('.bare-tile') as HTMLElement | null;
		if (!cardEl) return;
		handle.setPointerCapture?.(event.pointerId);
		const metrics = gridMetrics();
		const baseHeight = cardEl.getBoundingClientRect().height || 160;
		resizing = {
			key: item.key,
			pointerId: event.pointerId,
			startX: event.clientX,
			startY: event.clientY,
			initialSize: item.size,
			columnWidth: metrics.columnWidth,
			columnGap: metrics.columnGap,
			baseHeight,
			cardEl
		};
		previewSize = item.size;
		selectedBlockKey = item.key;
		refreshResizePreview();
		glassCue('detent');
		window.addEventListener('pointermove', onResizeMove);
		window.addEventListener('pointerup', onResizeUp);
		window.addEventListener('pointercancel', cancelResize);
		window.addEventListener('keydown', onResizeKey, true);
		document.body.classList.add('bento-resizing');
	}

	function onResizeMove(event: PointerEvent) {
		if (!resizing || event.pointerId !== resizing.pointerId) return;
		const dx = event.clientX - resizing.startX;
		const dy = event.clientY - resizing.startY;
		const baseCols = resizing.initialSize === '1x1' ? 1 : 2;
		const baseRows = resizing.initialSize === '2x2' ? 2 : 1;
		const nextCols = activeColumns === 1 ? 1 : dx > resizing.columnWidth * 0.4 ? 2 : dx < -resizing.columnWidth * 0.4 ? 1 : baseCols;
		const nextRows = dy > 56 ? 2 : dy < -56 ? 1 : baseRows;
		const next: WidgetSizePreset =
			nextRows === 2 ? '2x2' : nextCols >= 2 && activeColumns > 1 ? '2x1' : '1x1';
		if (next !== previewSize) {
			previewSize = next;
			refreshResizePreview();
			glassCue('span', { step: next === '1x1' ? 1 : next === '2x1' ? 2 : 3 });
		}
	}

	function detachResize() {
		if (typeof window === 'undefined') return;
		window.removeEventListener('pointermove', onResizeMove);
		window.removeEventListener('pointerup', onResizeUp);
		window.removeEventListener('pointercancel', cancelResize);
		window.removeEventListener('keydown', onResizeKey, true);
		document.body.classList.remove('bento-resizing');
		resizing = null;
	}

	function onResizeUp() {
		const state = resizing;
		if (!state) return;
		const next = previewSize;
		detachResize();
		if (next !== state.initialSize) {
			setBlockSize(state.key, next);
			glassCue('drop');
		}
	}

	function cancelResize() {
		if (!resizing) return;
		previewSize = resizing.initialSize;
		detachResize();
	}

	function onResizeKey(event: KeyboardEvent) {
		if (!resizing) return;
		if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			cancelResize();
		}
	}

	/** ResizeObserver FLIP settle when a tile morphs between 1x1 / 2x1 / 2x2. */
	function sizeMorph(node: HTMLElement) {
		let last: { width: number; height: number } | null = null;
		const observer = new ResizeObserver(() => {
			const rect = node.getBoundingClientRect();
			const width = Math.round(rect.width);
			const height = Math.round(rect.height);
			if (!width || !height) return;
			if (last && !sidebarAnimating && !prefersReducedMotion() && document.documentElement.getAttribute('data-eco') !== 'true') {
				const changed = Math.abs(width - last.width) > 2 || Math.abs(height - last.height) > 2;
				if (changed) {
					node.animate(
						[
							{
								transform: `scale(${last.width / width}, ${last.height / height})`,
								transformOrigin: 'top left'
							},
							{ transform: 'none', transformOrigin: 'top left' }
						],
						{ duration: 380, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
					);
				}
			}
			last = { width, height };
		});
		observer.observe(node);
		return {
			destroy() {
				observer.disconnect();
			}
		};
	}

	function animateDrawerFrom(trigger: HTMLButtonElement | null) {
		if (!trigger || prefersReducedMotion()) return;
		const origin = trigger.getBoundingClientRect();
		tick().then(() => {
			if (!sheetEl) return;
			const target = sheetEl.getBoundingClientRect();
			const dx = origin.left + origin.width / 2 - (target.left + target.width / 2);
			const dy = origin.top + origin.height / 2 - (target.top + target.height / 2);
			animateSpring(
				sheetEl,
				(p) => ({
					opacity: Math.min(1, 0.35 + p * 0.65),
					transform: `translate(${(1 - p) * dx * 0.45}px, ${(1 - p) * dy * 0.35}px) scale(${0.88 + p * 0.12})`
				}),
				'snappy'
			);
		});
	}

	function openPanelMode(mode: RightPanelMode, trigger: HTMLButtonElement | null = null) {
		const isOpenNow = isMobile ? sheetDetent !== 'closed' : additionsOpen;
		if (isOpenNow && panelMode === mode) {
			if (isMobile) closeSheet();
			else additionsOpen = false;
			glassCue('detent');
			return;
		}
		panelMode = mode;
		if (isMobile) {
			sheetDetent = sheetDetent === 'closed' ? (mode === 'ai' ? 'full' : 'half') : sheetDetent;
			additionsOpen = true;
		} else {
			const wasClosed = !additionsOpen;
			additionsOpen = true;
			if (wasClosed) animateDrawerFrom(trigger);
		}
		if (mode === 'ai') {
			tick().then(() => {
				aiInputEl?.focus();
				scrollAiFeed();
			});
		}
		glassCue('detent');
	}

	/* Mobile Bottom Sheet & Desktop Morph */
	function toggleAdditions() {
		openPanelMode('additions', additionsBtnEl);
	}

	function toggleAiPanel() {
		openPanelMode('ai', aiBtnEl);
	}

	function scrollAiFeed() {
		if (!aiMessagesEl) return;
		requestAnimationFrame(() => {
			if (aiMessagesEl) aiMessagesEl.scrollTop = aiMessagesEl.scrollHeight;
		});
	}

	$: aiSuggestions = isHomeSection
		? [
				'Build a minimal distraction-free site across all pages',
				'Optimize every section for mock tests & revision',
				'Remove Daily quote everywhere & set all pages to 2 cols'
			]
		: [
				`Prune clutter across all pages & focus ${activeTool.shortLabel}`,
				`Pin New target across all core sections`,
				`Reset all pages to defaults`
			];

	async function sendAiPrompt(override?: string) {
		const text = (override ?? aiInput).trim();
		if (!text || aiBusy) return;
		if (!override) aiInput = '';
		const userEntry: AiChatEntry = { id: `u-${Date.now()}`, role: 'user', text };
		aiMessages = [...aiMessages, userEntry];
		aiBusy = true;
		glassCue('detent');
		scrollAiFeed();

		const history: WorkspaceAiTurn[] = aiMessages.map((m) => ({
			role: m.role,
			text: m.text
		}));

		try {
			const plan = await planWorkspaceWithAI(history, draft, activeSectionHref, $tracker);
			const applied = applyWorkspaceAiOperations(
				draft,
				activeSectionHref,
				plan.operations,
				plan.focusSection
			);
			const changed = JSON.stringify(applied.draft) !== JSON.stringify(draft);
			if (applied.activeSectionHref !== activeSectionHref) {
				activeSectionHref = applied.activeSectionHref;
				selectedBlockKey = null;
			}
			if (changed) {
				commitDraft(applied.draft, {
					cue: 'drop',
					toast:
						applied.sectionsTouched.length > 1
							? `Rebuilt ${applied.sectionsTouched.length} pages across your site`
							: (applied.changes[0] ?? 'AI rearranged workspace.'),
					undoable: true
				});
			} else if (applied.changes.length > 0) {
				glassCue('detent');
			}
			aiMessages = [
				...aiMessages,
				{
					id: `a-${Date.now()}`,
					role: 'assistant',
					text: plan.reply,
					changes: applied.changes,
					sectionsTouched: applied.sectionsTouched,
					source: plan.source,
					fallbackReason: plan.fallbackReason
				}
			];
		} catch (err) {
			aiMessages = [
				...aiMessages,
				{
					id: `a-${Date.now()}`,
					role: 'assistant',
					text: 'Could not reach the AI planner right now. Try a prompt like "2 columns" or "Pin Daily progress".',
					source: 'local',
					fallbackReason: err instanceof Error ? err.message : 'Unexpected planner error.'
				}
			];
		} finally {
			aiBusy = false;
			scrollAiFeed();
			tick().then(() => aiInputEl?.focus());
		}
	}

	function closeSheet() {
		sheetDetent = 'closed';
		if (isMobile) additionsOpen = false;
	}

	function onSheetGrabberDown(event: PointerEvent) {
		if (!isMobile || sheetDetent === 'closed' || event.button > 0) return;
		event.preventDefault();
		sheetDrag = {
			startY: event.clientY,
			detent: sheetDetent,
			raw: 0,
			startTime: performance.now()
		};
		(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
		window.addEventListener('pointermove', onSheetGrabberMove, { passive: false });
		window.addEventListener('pointerup', onSheetGrabberUp);
		window.addEventListener('pointercancel', onSheetGrabberUp);
	}

	function onSheetGrabberMove(event: PointerEvent) {
		if (!sheetDrag || !sheetEl) return;
		event.preventDefault();
		const raw = event.clientY - sheetDrag.startY;
		const shift = raw < 0 ? -48 * (1 - Math.exp(raw / 90)) : raw;
		sheetDrag.raw = raw;
		sheetEl.style.transform = `translateY(${shift}px)`;
		if (scrimEl) {
			scrimEl.style.opacity = String(Math.min(1, Math.max(0, 1 - shift / 240)));
		}
	}

	function onSheetGrabberUp(event?: PointerEvent) {
		const drag = sheetDrag;
		if (!drag) return;
		window.removeEventListener('pointermove', onSheetGrabberMove);
		window.removeEventListener('pointerup', onSheetGrabberUp);
		window.removeEventListener('pointercancel', onSheetGrabberUp);
		if (sheetEl) sheetEl.style.transform = '';
		if (scrimEl) scrimEl.style.opacity = '';
		sheetDrag = null;
		const raw = drag.raw;
		const elapsed = performance.now() - drag.startTime;
		if (event?.type !== 'pointercancel' && Math.abs(raw) < 6 && elapsed < 250) {
			sheetDetent = drag.detent === 'half' ? 'full' : 'half';
			glassCue('detent');
			return;
		}
		const velocity = raw / Math.max(1, elapsed);
		if (drag.detent === 'full') {
			sheetDetent = raw > 96 || velocity > 0.5 ? 'half' : 'full';
		} else if (raw < -64 || velocity < -0.5) {
			sheetDetent = 'full';
		} else if (raw > 72 || velocity > 0.5) {
			closeSheet();
		} else {
			sheetDetent = 'half';
		}
		additionsOpen = sheetDetent !== 'closed';
	}

	/* Drag helpers */
	function handleTileDragOver(event: DragEvent, targetKey: string) {
		if (!draggedBlockKey && !draggedPaletteItem) return;
		event.preventDefault();
		dropBlockKey = targetKey;
		const dx = event.clientX - lastDragClientX;
		lastDragClientX = event.clientX;
		dragTilt = Math.max(-1.5, Math.min(1.5, dx * 0.14));
	}

	function handleTileDrop(event: DragEvent, targetKey: string, targetIndex: number) {
		event.preventDefault();
		event.stopPropagation();
		if (draggedPaletteItem) {
			addBlockAt(draggedPaletteItem.kind, draggedPaletteItem.id, targetIndex);
		} else if (draggedBlockKey) {
			reorderBlock(draggedBlockKey, targetKey);
		}
		draggedBlockKey = null;
		draggedPaletteItem = null;
		dropBlockKey = null;
		canvasDropActive = false;
		dragTilt = 0;
	}

	function handleCanvasDrop(event: DragEvent) {
		if (!draggedPaletteItem) return;
		event.preventDefault();
		addBlockAt(draggedPaletteItem.kind, draggedPaletteItem.id);
		draggedPaletteItem = null;
		dropBlockKey = null;
		canvasDropActive = false;
		dragTilt = 0;
	}

	/* Keyboard shortcuts */
	function isTypingTarget(target: EventTarget | null): boolean {
		const el = target as HTMLElement | null;
		if (!el) return false;
		if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
		if (el.tagName === 'INPUT') {
			const type = (el as HTMLInputElement).type;
			return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color'].includes(type);
		}
		return false;
	}

	function onKeyDown(event: KeyboardEvent) {
		if (!open) return;
		if (event.key === 'Escape') {
			if (resizing) return;
			if (templatesOpen) {
				templatesOpen = false;
				return;
			}
			if (selectedBlockKey) {
				selectedBlockKey = null;
				return;
			}
			if (isMobile && sheetDetent !== 'closed') {
				closeSheet();
				return;
			}
			if (widgetQuery && document.activeElement?.classList.contains('popup-search')) {
				widgetQuery = '';
				return;
			}
			close();
			return;
		}
		const key = event.key.toLowerCase();
		if ((event.metaKey || event.ctrlKey) && key === 'k') {
			event.preventDefault();
			openPanelMode('ai', aiBtnEl);
			return;
		}
		if (isTypingTarget(event.target)) return;
		if ((event.metaKey || event.ctrlKey) && key === 'z') {
			event.preventDefault();
			event.shiftKey ? redo() : undo();
			return;
		}
		if (!event.metaKey && !event.ctrlKey && !event.altKey && ['1', '2', '3', '4'].includes(event.key)) {
			setActiveColumns(Number(event.key) as 1 | 2 | 3 | 4);
		}
	}

	function save(openEditor: boolean) {
		const replaceDashboard = dashboardChanged || !$tracker.ui?.dashboard;
		let result: ApplyWorkspaceResult | undefined;
		updateTracker((state) => {
			result = applyCustomWorkspace(state, draft, { replaceDashboard });
		});
		if (result?.dashboardRebuilt) resetDashboardHistory();
		void flushSave();
		const snapshot = structuredClone(draft);
		const targetRoute = activeSectionHref === '/' ? '/?customize=1' : activeSectionHref;
		glassCue('exit-edit');
		open = false;
		dispatch('saved', {
			draft: snapshot,
			result: result ?? {
				dashboardRebuilt: false,
				backupSaved: false,
				sectionsUpdated: false,
				visibleCount: 0,
				hiddenCount: 0
			}
		});
		if (openEditor) void goto(targetRoute);
	}
</script>

<svelte:window
	on:keydown={onKeyDown}
	on:click={(e) => {
		if (templatesOpen && templatesWrapEl && !templatesWrapEl.contains(e.target as Node)) {
			templatesOpen = false;
		}
	}}
/>

{#if open}
	<div
		use:portal
		bind:this={rootEl}
		class="wb wb-root"
		style="z-index: {zIndex};"
		role="dialog"
		aria-modal="true"
		aria-label="Workspace Builder"
		tabindex="-1"
		transition:fade={{ duration: 160 }}
	>
		<!-- Ambient Multi-Layer Spatial Backdrop -->
		<div class="wb-aura" aria-hidden="true"></div>

		<!-- Dynamic Island Undo / Status Toast -->
		{#if toastMessage}
			<div class="studio-toast" class:has-undo={toastUndoable} role="status" aria-live="polite">
				<NavIcon name="info" size={14} />
				<span>{toastMessage}</span>
				{#if toastUndoable}
					<button type="button" class="toast-undo" aria-label="Undo last change" on:click={undo}>
						Undo
					</button>
				{/if}
			</div>
		{/if}

		<!-- Single-Row Detached Floating Command Capsule -->
		<div class="wb-bar-wrap">
			<div class="wb-bar lg-chrome" use:glassSheen>
				<div class="wb-bar-left">
					<div class="wb-brand">
						<span class="wb-brand-badge">
							<NavIcon name="sparkles" size={14} />
						</span>
						<div class="brand-copy">
							<div class="brand-title-row">
								<h3>Workspace Builder</h3>
								<span class="studio-pill"><i aria-hidden="true"></i> LIVE</span>
							</div>
							<p>
								{visibleTools.length} pages · {activeCanvasBlocks.length} {isHomeSection ? 'widgets' : 'blocks'} · {activeColumns} col{activeColumns === 1 ? '' : 's'}
							</p>
						</div>
					</div>

					<div class="history-group">
						<button
							type="button"
							class="bar-icon-btn"
							title="Undo (Ctrl+Z)"
							aria-label="Undo"
							disabled={past.length === 0}
							on:click={undo}
						>
							<NavIcon name="undo" size={14} />
						</button>
						<button
							type="button"
							class="bar-icon-btn"
							title="Redo (Ctrl+Shift+Z)"
							aria-label="Redo"
							disabled={future.length === 0}
							on:click={redo}
						>
							<NavIcon name="redo" size={14} />
						</button>
					</div>

					<!-- Templates Popover Trigger -->
					<div class="templates-wrap" bind:this={templatesWrapEl}>
						<button
							type="button"
							class="bar-btn templates-btn"
							class:active={templatesOpen || Boolean(activeStarter)}
							aria-expanded={templatesOpen}
							aria-haspopup="menu"
							on:click={() => {
								templatesOpen = !templatesOpen;
								glassCue('detent');
							}}
						>
							<NavIcon name="layers" size={13} />
							<span>{activeStarter ? activeStarter.label : 'Templates'}</span>
							<NavIcon name="chevron-down" size={12} />
						</button>

						{#if templatesOpen}
							<div
								class="templates-popover lg-popover"
								role="menu"
								aria-label="Starter templates"
								use:glassSheen
								transition:fly={{ y: -6, duration: 180, easing: iosSpringEasing }}
							>
								<div class="tp-head">
									<span>Starter templates</span>
									<small>Hover to preview diff</small>
								</div>
								{#each STARTER_RECIPES as recipe (recipe.id)}
									<button
										type="button"
										role="menuitem"
										class="tp-item"
										class:active={activeStarter?.id === recipe.id}
										on:click={() => applyRecipe(recipe)}
										on:mouseenter={() => startRecipeIntent(recipe)}
										on:mouseleave={clearRecipeIntent}
										on:blur={clearRecipeIntent}
									>
										<span class="tp-icon"><NavIcon name={recipe.icon} size={14} /></span>
										<span class="tp-copy">
											<b>{recipe.label}</b>
											<small>{recipe.tagline}</small>
										</span>
										<span class="tp-meta">{recipe.columns}c · {recipe.widgets.length}w</span>
									</button>
								{/each}
							</div>
						{/if}
					</div>
				</div>

				<div class="wb-bar-right">
					<div class="col-group">
						<span class="bar-label">Cols</span>
						<SegmentedGlass
							compact
							ariaLabel="Canvas columns"
							value={String(activeColumns)}
							options={COLUMN_SEGMENTS}
							on:change={(e) => setActiveColumns(Number(e.detail) as 1 | 2 | 3 | 4)}
						/>
					</div>

					<button
						type="button"
						class="ghost-btn"
						title="Export or import a shareable workspace template"
						on:click={() => (shareOpen = true)}
					>
						Share
					</button>

					<button
						type="button"
						class="ghost-btn"
						on:click={clearActiveCanvas}
						disabled={removableCount === 0}
					>
						Clear
					</button>

					<button
						type="button"
						class="bar-btn ai-toggle"
						class:active={(isMobile ? sheetDetent !== 'closed' : additionsOpen) && panelMode === 'ai'}
						aria-expanded={(isMobile ? sheetDetent !== 'closed' : additionsOpen) && panelMode === 'ai'}
						title="AI Workspace Architect (Ctrl/Cmd+K)"
						bind:this={aiBtnEl}
						on:click={toggleAiPanel}
					>
						<NavIcon name="sparkles" size={13} />
						<span>Ask AI</span>
					</button>

					<button
						type="button"
						class="bar-btn additions-toggle"
						class:active={(isMobile ? sheetDetent !== 'closed' : additionsOpen) && panelMode === 'additions'}
						aria-expanded={(isMobile ? sheetDetent !== 'closed' : additionsOpen) && panelMode === 'additions'}
						bind:this={additionsBtnEl}
						on:click={toggleAdditions}
					>
						<NavIcon name="plus" size={13} />
						<span>Additions</span>
						{#if hiddenTools.length > 0}
							<span class="additions-badge">{hiddenTools.length}</span>
						{/if}
					</button>

					<span class="bar-sep" aria-hidden="true"></span>

					<button type="button" class="btn-secondary" on:click={close}>Cancel</button>
					{#if openEditorOption}
						<button type="button" class="btn-secondary" on:click={() => save(false)}>Save workspace</button>
						<button type="button" class="btn-primary" on:click={() => save(true)}>
							<span>{isHomeSection ? 'Save & open editor' : `Save & open ${activeTool.shortLabel}`}</span>
							<NavIcon name="chevron-right" size={13} />
						</button>
					{:else}
						<button type="button" class="btn-primary" on:click={() => save(false)}>
							<span>Use this workspace</span>
							<NavIcon name="chevron-right" size={13} />
						</button>
					{/if}
				</div>
			</div>
		</div>

		<!-- Full-Screen Bare Workspace Shell -->
		<div class="wb-shell" class:rail-collapsed={!isMobile && sidebarRailCompact}>
			<!-- Left Liquid Glass Sidebar -->
			<aside class="wb-sidebar lg-rail" class:is-compact={!isMobile && sidebarRailCompact} aria-label="Sidebar pages">
				<div class="sidebar-top">
					{#if !sidebarRailCompact || isMobile}
						<div class="sidebar-title">
							<span>Sidebar</span>
							<small>{visibleTools.length}/{NAV_TOOLS.length}</small>
						</div>
					{/if}
					<div class="sidebar-quick">
						{#if !sidebarRailCompact || isMobile}
							<button type="button" class="quick-btn" on:click={showAllNav} disabled={hiddenTools.length === 0}>
								Show all
							</button>
							<button
								type="button"
								class="quick-btn"
								on:click={minimalNav}
								disabled={visibleTools.length <= lockedCount}
							>
								Minimal
							</button>
						{/if}
						{#if !isMobile}
							<button
								type="button"
								class="rail-collapse-btn"
								title={sidebarRailCompact ? 'Expand sidebar preview' : 'Preview collapsed icon rail'}
								aria-label={sidebarRailCompact ? 'Expand sidebar preview' : 'Preview collapsed icon rail'}
								on:click={() => {
									sidebarAnimating = true;
									if (sidebarAnimTimer) clearTimeout(sidebarAnimTimer);
									sidebarAnimTimer = setTimeout(() => {
										sidebarAnimating = false;
									}, 320);
									sidebarRailCompact = !sidebarRailCompact;
									glassCue('detent');
								}}
							>
								<NavIcon name={sidebarRailCompact ? 'chevron-right' : 'chevron-left'} size={12} />
							</button>
						{/if}
					</div>
				</div>

				<ul class="nav-list">
					{#each visibleTools as tool, index (tool.href)}
						{@const locked = isLockedNavHref(tool.href)}
						{@const isSelectedSection = activeSectionHref === tool.href}
						{@const sectionCount =
							tool.href === '/'
								? draft.widgets.length
								: normalizeSectionLayout(tool.href, draft.sections?.[tool.href]).blocks.length}
						{@const sectionEdited =
							tool.href !== '/' &&
							!isSectionDefault(tool.href, normalizeSectionLayout(tool.href, draft.sections?.[tool.href]))}
						<!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -->
						<li
							animate:flip={{ duration: 320, easing: iosSpringEasing }}
							class="nav-row"
							class:locked
							class:is-editing={isSelectedSection}
							class:section-customized={sectionEdited}
							class:dragging={draggedNavHref === tool.href}
							class:drop-target={dropNavHref === tool.href && draggedNavHref !== tool.href}
							title="{tool.label} — Click to edit {tool.label} contents"
							draggable={!locked}
							role="button"
							tabindex="0"
							aria-current={isSelectedSection ? 'page' : undefined}
							aria-label="Edit {tool.label} section"
							on:click={() => selectSection(tool.href)}
							on:keydown={(e) => {
								if (e.key === 'Enter' || e.key === ' ') {
									e.preventDefault();
									selectSection(tool.href);
								}
							}}
							on:dragstart={() => {
								if (!locked) {
									draggedNavHref = tool.href;
									glassCue('pickup');
								}
							}}
							on:dragover={(e) => {
								if (draggedNavHref) {
									e.preventDefault();
									dropNavHref = tool.href;
									glassCue('insert');
								}
							}}
							on:dragleave={() => {
								if (dropNavHref === tool.href) dropNavHref = null;
							}}
							on:drop={(e) => {
								e.preventDefault();
								if (draggedNavHref) reorderNav(draggedNavHref, tool.href);
								draggedNavHref = null;
								dropNavHref = null;
							}}
							on:dragend={() => {
								draggedNavHref = null;
								dropNavHref = null;
							}}
						>
							{#if dropNavHref === tool.href && draggedNavHref && draggedNavHref !== tool.href}
								<span class="nav-insert lg-insert-pill" aria-hidden="true"></span>
							{/if}
							<span class="drag-grip" aria-hidden="true">{locked ? '·' : '⋮⋮'}</span>
							<span class="nav-icon"><NavIcon name={tool.icon} size={14} /></span>
							<span class="nav-copy">
								<b>{tool.label}</b>
							</span>
							<span class="nav-count" class:edited={sectionEdited} aria-hidden="true">
								{sectionCount}
							</span>
							<span class="row-actions">
								{#if locked}
									<span class="lock-tag" title="Home and Settings stay in the sidebar">
										<NavIcon name="lock" size={11} />
									</span>
								{:else}
									<button
										type="button"
										class="icon-btn"
										title="Move {tool.label} up"
										aria-label="Move {tool.label} up"
										disabled={index === 0}
										on:click|stopPropagation={() => moveNav(tool.href, -1)}
									>
										<span class="glyph" aria-hidden="true">↑</span>
									</button>
									<button
										type="button"
										class="icon-btn"
										title="Move {tool.label} down"
										aria-label="Move {tool.label} down"
										disabled={index === visibleTools.length - 1}
										on:click|stopPropagation={() => moveNav(tool.href, 1)}
									>
										<span class="glyph" aria-hidden="true">↓</span>
									</button>
									<button
										type="button"
										class="hide-btn"
										title="Hide {tool.label} from sidebar"
										aria-label="Hide {tool.label} from sidebar"
										on:click|stopPropagation={() => hideNav(tool.href)}
									>
										×
									</button>
								{/if}
							</span>
						</li>
					{/each}
				</ul>

				{#if hiddenTools.length > 0 && (!sidebarRailCompact || isMobile)}
					<button
						type="button"
						class="sidebar-hidden-hint"
						on:click={() => {
							drawerTab = 'pages';
							if (isMobile) {
								sheetDetent = 'half';
								additionsOpen = true;
							} else {
								additionsOpen = true;
							}
						}}
					>
						<NavIcon name="plus" size={12} />
						<span>{hiddenTools.length} hidden in Additions</span>
					</button>
				{/if}
			</aside>

			<!-- Full-Screen Spatial Bento Canvas -->
			<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_noninteractive_element_interactions -->
			<main
				class="wb-canvas"
				class:with-popup={!isMobile && additionsOpen}
				class:canvas-drop={canvasDropActive}
				aria-label="{activeTool.label} canvas"
				bind:this={canvasEl}
				on:pointermove={onCanvasPointerMove}
				on:pointerleave={onCanvasPointerLeave}
				on:click={(e) => {
					if (e.target === canvasEl || e.target === bentoEl) selectedBlockKey = null;
				}}
				on:dragover={(e) => {
					if (draggedPaletteItem) {
						e.preventDefault();
						canvasDropActive = true;
					}
				}}
				on:dragleave={(e) => {
					if (e.currentTarget === e.target) canvasDropActive = false;
				}}
				on:drop={handleCanvasDrop}
			>
				<div class="canvas-head">
					<div>
						<span class="canvas-eyebrow">SPATIAL CANVAS // {activeColumns}-COLUMN GRID · {activeTool.label.toUpperCase()}</span>
						<div class="canvas-title-row">
							<h2>{activeTool.label} Canvas</h2>
							{#if isHomeSection && dashboardChanged && $tracker.ui?.dashboard?.customized}
								<span class="rebuild-pill" title="Previous layout is backed up as Previous dashboard">
									Rebuilds custom view · backup saved
								</span>
							{:else if !isHomeSection && activeSectionCustomized}
								<span class="rebuild-pill">Customized</span>
								<button type="button" class="reset-sec-btn" on:click={resetActiveSection}>
									Reset defaults
								</button>
							{/if}
						</div>
						<p class="canvas-hint">
							{#if isHomeSection}
								Hover a card to resize or reorder · Double-click to cycle size · Click any page on left to edit it
							{:else}
								Reorder or toggle {activeTool.label} modules · Drag widgets from Additions to pin them here
							{/if}
						</p>
					</div>

					<div class="canvas-head-right">
						{#if !isHomeSection && activeViewSegments.length > 0 && activeSectionConfig?.defaultView}
							<div class="view-defaults-wrap">
								<span class="view-def-label">Default tab</span>
								<SegmentedGlass
									compact
									ariaLabel="{activeTool.label} default view"
									value={activeSectionConfig.defaultView}
									options={activeViewSegments}
									on:change={(e) => setSectionDefaultView(e.detail)}
								/>
							</div>
						{/if}

						<SegmentedGlass
							compact
							ariaLabel="Preview mode"
							value={previewMode}
							options={PREVIEW_MODE_SEGMENTS}
							on:change={(e) => {
								previewMode = e.detail as PreviewMode;
								glassCue('detent');
							}}
						/>
					</div>
				</div>

				{#if activeCanvasBlocks.length === 0}
					<div class="canvas-empty" transition:fade={{ duration: 180 }}>
						<div class="empty-icon"><NavIcon name={activeTool.icon} size={24} /></div>
						<h4>Blank {activeTool.shortLabel} canvas</h4>
						<p>
							{#if isHomeSection}
								Drag or click widgets from the Additions drawer, or choose a Template above.
							{:else}
								Drag modules or dashboard widgets from Additions, or restore default {activeTool.label} blocks.
							{/if}
						</p>
						<div class="empty-actions">
							{#if !isHomeSection}
								<button type="button" class="btn-secondary" on:click={resetActiveSection}>
									Restore defaults
								</button>
							{/if}
							{#if isMobile ? sheetDetent === 'closed' : !additionsOpen}
								<button type="button" class="btn-primary" on:click={toggleAdditions}>
									Open Additions
								</button>
							{/if}
						</div>
					</div>
				{:else}
					<div class="bento-stage">
						<!-- Column Track Guides (revealed when dragging/resizing) -->
						<div
							class="lane-guides"
							class:visible={showLaneGuides}
							style="grid-template-columns: repeat({activeColumns}, minmax(0, 1fr));"
							aria-hidden="true"
						>
							{#each COLUMN_OPTIONS.slice(0, activeColumns) as colIdx}
								<div class="lane-col"><span>COL {colIdx}</span></div>
							{/each}
						</div>

						<div
							class="wb-bento"
							bind:this={bentoEl}
							style="grid-template-columns: repeat({activeColumns}, minmax(0, 1fr));"
						>
							{#each activeCanvasBlocks as item, index (item.key)}
								{@const span = tileCols(item.size, activeColumns)}
								{@const colCoord = tileColPosition(index, activeColumns)}
								{@const isSelected = selectedBlockKey === item.key}
								{@const isResizingThis = resizing?.key === item.key}
								{@const tileAccent = CATEGORY_ACCENT[item.category] ?? 'var(--accent)'}
								{@const isDropTarget =
									dropBlockKey === item.key &&
									((draggedBlockKey && draggedBlockKey !== item.key) || draggedPaletteItem)}
								<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
								<article
									animate:flip={{ duration: 360, easing: iosSpringEasing }}
									in:fly={{ y: 14, duration: 240, easing: iosSpringEasing }}
									class="bare-tile"
									class:tall={item.size === '2x2'}
									class:wide={item.size === '2x1'}
									class:is-selected={isSelected}
									class:is-dragging={draggedBlockKey === item.key}
									class:is-resizing={isResizingThis}
									class:is-drop-target={Boolean(isDropTarget)}
									class:recipe-stay={Boolean(isHomeSection && hoveredRecipeSet && hoveredRecipeSet.has(item.id))}
									class:recipe-leave={Boolean(isHomeSection && hoveredRecipeSet && !hoveredRecipeSet.has(item.id))}
									data-block-key={item.key}
									data-widget-type={item.kind === 'widget' ? item.id : undefined}
									data-module-id={item.kind === 'module' ? item.id : undefined}
									style="grid-column: span {span}; grid-row: span {item.size === '2x2' ? 2 : 1}; --tile-accent: {tileAccent}; --drag-tilt: {draggedBlockKey === item.key ? dragTilt : 0}deg;"
									draggable="true"
									use:glassSheen
									use:sizeMorph
									on:click|stopPropagation={() => {
										selectedBlockKey = isSelected ? null : item.key;
									}}
									on:dblclick|stopPropagation={() => cycleBlockSize(item)}
									on:dragstart={(e) => {
										draggedBlockKey = item.key;
										lastDragClientX = e.clientX;
										dragTilt = 0;
										glassCue('pickup');
									}}
									on:dragover={(e) => handleTileDragOver(e, item.key)}
									on:dragleave={() => {
										if (dropBlockKey === item.key) dropBlockKey = null;
									}}
									on:drop={(e) => handleTileDrop(e, item.key, index)}
									on:dragend={() => {
										draggedBlockKey = null;
										dropBlockKey = null;
										dragTilt = 0;
									}}
								>
									<!-- Animated Drop Target Corner Brackets & Coordinate HUD -->
									{#if isDropTarget}
										<span class="drop-insert lg-insert-pill" aria-hidden="true"></span>
										<span class="drop-brackets" aria-hidden="true">
											<i class="c tl"></i><i class="c tr"></i><i class="c bl"></i><i class="c br"></i>
										</span>
										<span class="drop-coord lg-popover" aria-hidden="true">
											COL {colCoord} · {span}×{item.size === '2x2' ? 2 : 1}
										</span>
									{/if}

									<!-- Corner Drag-to-Resize Rubber-band Preview -->
									{#if isResizingThis}
										<div
											class="resize-preview"
											aria-hidden="true"
											style="width: {previewBox.width}px; height: {previewBox.height}px"
										></div>
										<span class="resize-readout lg-popover" aria-live="polite">
											{previewSize.replace('x', '×')}
										</span>
									{/if}

									<!-- Whisper-quiet resting size pill (fades out when hover dock appears) -->
									<span class="tile-size-badge" aria-hidden="true">
										{#if !isHomeSection}{item.kind === 'widget' ? 'PIN · ' : ''}{/if}{item.size.replace('x', '×')}
									</span>

									<!-- Hover / Selected Floating Liquid Glass Dock -->
									<!-- svelte-ignore a11y_no_static_element_interactions -->
									<div class="tile-dock lg-chrome" on:click|stopPropagation>
										<div class="dock-sizes" role="group" aria-label="{item.title} size">
											{#each SIZE_OPTIONS as size (size)}
												<button
													type="button"
													class="dock-size-btn"
													class:active={item.size === size}
													aria-pressed={item.size === size}
													aria-label="{item.title} size {size.replace('x', ' by ')}"
													on:click={() => setBlockSize(item.key, size)}
												>
													{size.replace('x', '×')}
												</button>
											{/each}
										</div>
										<span class="dock-sep" aria-hidden="true"></span>
										<button
											type="button"
											class="dock-btn"
											title="Move {item.title} earlier"
											aria-label="Move {item.title} up"
											disabled={index === 0}
											on:click={() => moveBlock(item.key, -1)}
										>
											←
										</button>
										<button
											type="button"
											class="dock-btn"
											title="Move {item.title} later"
											aria-label="Move {item.title} down"
											disabled={index === activeCanvasBlocks.length - 1}
											on:click={() => moveBlock(item.key, 1)}
										>
											→
										</button>
										{#if !item.locked}
											<button
												type="button"
												class="dock-btn danger"
												title="Remove {item.title} from canvas"
												aria-label="Drop {item.title}"
												on:click={() => toggleBlock(item.kind, item.id)}
											>
												×
											</button>
										{:else}
											<span class="dock-lock" title="Core settings panel stays visible">
												<NavIcon name="lock" size={11} />
											</span>
										{/if}
									</div>

									<!-- Card Header -->
									<div class="tile-top">
										<div class="tile-title">
											<span class="tile-icon">
												<NavIcon name={item.icon} size={15} />
											</span>
											<div class="tile-headings">
												<span class="tile-eyebrow">{item.eyebrow}</span>
												<b>{item.title}</b>
											</div>
										</div>
									</div>

									<!-- Blueprint OR Live Telemetry Preview -->
									{#if previewMode === 'blueprint'}
										{#if item.kind === 'widget'}
											<WidgetMiniPreview type={item.id} size={item.size} />
										{:else}
											<div class="module-blueprint size-{item.size}" aria-hidden="true">
												<div class="mb-bars">
													<span class="mb-bar strong"></span>
													<span class="mb-bar"></span>
													{#if item.size !== '1x1'}
														<span class="mb-bar short"></span>
													{/if}
												</div>
												<span class="mb-desc">{item.description}</span>
											</div>
										{/if}
									{:else if item.kind === 'widget'}
										<div class="live-telemetry size-{item.size}">
											{#if item.id === 'daily-progress'}
												<div class="lt-row">
													<svg class="lt-ring" viewBox="0 0 36 36" aria-hidden="true">
														<circle cx="18" cy="18" r="14" class="ring-track" />
														<circle
															cx="18"
															cy="18"
															r="14"
															class="ring-fill"
															stroke-dasharray="{Math.round($dailyProgress.questionPct * 88)} 88"
														/>
													</svg>
													<div class="lt-stack">
														<strong class="lt-num">{$dailyProgress.solved} / {$dailyProgress.questionGoal} Qs</strong>
														<span class="lt-sub">
															{($dailyProgress.minutes / 60).toFixed(1)}h focus · {$streakDays}d streak
														</span>
													</div>
												</div>
											{:else if item.id === 'weekly-standing'}
												<div class="lt-spark-wrap">
													<div class="lt-spark">
														{#each $weeklyStanding.solved as count}
															{@const pct = $weeklyStanding.peak > 0 ? Math.max(12, Math.round((count / $weeklyStanding.peak) * 100)) : 12}
															<span class:peak={count > 0 && count === $weeklyStanding.peak} style="height: {pct}%"></span>
														{/each}
													</div>
													<span class="lt-sub lt-num">{$weeklyStanding.totalSolved} Qs in 7d</span>
												</div>
											{:else if item.id === 'subjects'}
												<div class="lt-subjects">
													<div><span>P</span><strong class="lt-num">{$subjectSolvedTotals.P ?? 0}</strong></div>
													<div><span>C</span><strong class="lt-num">{$subjectSolvedTotals.C ?? 0}</strong></div>
													<div><span>M</span><strong class="lt-num">{$subjectSolvedTotals.M ?? 0}</strong></div>
												</div>
											{:else if item.id === 'new-target'}
												{#if examDaysLeft !== null}
													<strong class="lt-hero lt-num">{examDaysLeft}d</strong>
													<span class="lt-sub">{$tracker.meta?.exam}</span>
												{:else}
													<span class="lt-empty">No exam target set yet</span>
												{/if}
											{:else if item.id === 'standing'}
												<span class="lt-pill">{liveEloRank.name}</span>
												<strong class="lt-hero lt-num">{liveElo} Elo</strong>
											{:else if item.id === 'due-homework'}
												{#if $dueHomework.length === 0}
													<span class="lt-empty">Nothing due today</span>
												{:else}
													<strong class="lt-num">{$dueHomework.length} due today</strong>
													<span class="lt-sub">{$dueHomework[0]?.title || 'Homework task'}</span>
												{/if}
											{:else if item.id === 'up-next'}
												{#if $upNextTasks.length === 0}
													<span class="lt-empty">No upcoming tasks</span>
												{:else}
													<strong class="lt-num">{$upNextTasks.length} queued</strong>
													<span class="lt-sub">{$upNextTasks[0]?.title || 'Planned block'}</span>
												{/if}
											{:else if item.id === 'revision-due'}
												<strong class="lt-num">{$chaptersDueToday.length} chapters due</strong>
												<span class="lt-sub">{liveDueFlashcards} flashcards ready</span>
											{:else if item.id === 'coaching-schedule'}
												{#if livePeriodsCount === 0}
													<span class="lt-empty">No timetable periods added</span>
												{:else}
													<strong class="lt-num">{livePeriodsCount} periods saved</strong>
													<span class="lt-sub">Coaching schedule active</span>
												{/if}
											{:else if item.id === 'brain-dump'}
												{#if liveNoteCount === 0}
													<span class="lt-empty">Empty scratchpad</span>
												{:else}
													<strong class="lt-num">{liveNoteCount} saved note{liveNoteCount === 1 ? '' : 's'}</strong>
													<span class="lt-sub">Quick capture ready</span>
												{/if}
											{:else if item.id === 'activity'}
												{#if $recentActivity.length === 0}
													<span class="lt-empty">No activity logged yet</span>
												{:else}
													<strong class="lt-num">{$recentActivity.length} recent entries</strong>
													<span class="lt-sub">{$recentActivity[0]?.title}</span>
												{/if}
											{:else if item.id === 'yearly-heatmap'}
												<strong class="lt-num">{liveHeatActiveDays} active day{liveHeatActiveDays === 1 ? '' : 's'}</strong>
												<span class="lt-sub">{liveHeatActiveDays === 0 ? 'Log sessions to fill matrix' : 'Consistency matrix live'}</span>
											{:else}
												<span class="lt-empty">Daily focus quote</span>
											{/if}
										</div>
									{:else}
										<div class="live-telemetry size-{item.size}">
											{#if item.id.startsWith('log-')}
												<div class="lt-subjects">
													<div><span>P</span><strong class="lt-num">{$subjectSolvedTotals.P ?? 0}</strong></div>
													<div><span>C</span><strong class="lt-num">{$subjectSolvedTotals.C ?? 0}</strong></div>
													<div><span>M</span><strong class="lt-num">{$subjectSolvedTotals.M ?? 0}</strong></div>
												</div>
											{:else if item.id.startsWith('review-')}
												<strong class="lt-num">{liveMistakesCount} active mistake{liveMistakesCount === 1 ? '' : 's'}</strong>
												<span class="lt-sub">Doubt &amp; retry queue ready</span>
											{:else if item.id.startsWith('plan-')}
												<strong class="lt-num">{$upNextTasks.length} scheduled · {livePeriodsCount} classes</strong>
												<span class="lt-sub">{$upNextTasks[0]?.title || 'Ready for study blocks'}</span>
											{:else if item.id.startsWith('tests-')}
												<strong class="lt-num">{liveMocksCount} mock{liveMocksCount === 1 ? '' : 's'} logged</strong>
												<span class="lt-sub">{liveMistakesCount} logged mistakes</span>
											{:else if item.id.startsWith('dump-')}
												<strong class="lt-num">{liveFilesCount} file{liveFilesCount === 1 ? '' : 's'} in vault</strong>
												<span class="lt-sub">{liveNoteCount} scratchpad note{liveNoteCount === 1 ? '' : 's'}</span>
											{:else if item.id.startsWith('todo-')}
												<strong class="lt-num">{liveTodosOpen} open · {liveTodosDone} done</strong>
												<span class="lt-sub">{liveTodosOpen + liveTodosDone === 0 ? 'Task board empty' : 'Task execution active'}</span>
											{:else if item.id.startsWith('focus-')}
												<strong class="lt-num">{($dailyProgress.minutes / 60).toFixed(1)}h today · {$streakDays}d streak</strong>
												<span class="lt-sub">{$dailyProgress.solved} questions solved today</span>
											{:else if item.id.startsWith('revise-')}
												<strong class="lt-num">{$chaptersDueToday.length} chapters due</strong>
												<span class="lt-sub">{liveDueFlashcards} flashcards due</span>
											{:else if item.id.startsWith('stats-')}
												<span class="lt-pill">{liveEloRank.name}</span>
												<strong class="lt-num">{liveElo} Elo · {$streakDays}d streak</strong>
											{:else if item.id.startsWith('reminders-')}
												<strong class="lt-num">{liveCustomRemindersCount + $dueHomework.length} active alert{liveCustomRemindersCount + $dueHomework.length === 1 ? '' : 's'}</strong>
												<span class="lt-sub">{$chaptersDueToday.length} spaced recalls due</span>
											{:else}
												<strong class="lt-num">{$tracker.theme} theme · {visibleTools.length} pages</strong>
												<span class="lt-sub">{$tracker.coaching_type || 'BT'} profile active</span>
											{/if}
										</div>
									{/if}

									<!-- Bottom-Right Corner Drag-to-Resize Handle -->
									<button
										type="button"
										class="resize-handle"
										aria-label="Resize {item.title}"
										title="Drag corner to resize"
										on:pointerdown={(e) => onResizeDown(e, item)}
										on:click|stopPropagation
									>
										<svg viewBox="0 0 22 22" aria-hidden="true">
											<path d="M21 9v10.5A1.5 1.5 0 0 1 19.5 21H9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
											<path d="M21 15v4.5a1.5 1.5 0 0 1-1.5 1.5H15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" opacity="0.55" />
										</svg>
									</button>
								</article>
							{/each}
						</div>
					</div>
				{/if}
			</main>

			<!-- Mobile Scrim when Bottom Sheet is Open -->
			{#if isMobile && sheetDetent !== 'closed'}
				<button
					type="button"
					class="rail-scrim"
					bind:this={scrimEl}
					aria-label="Close additions sheet"
					on:click={closeSheet}
				></button>
			{/if}

			<!-- Floating Liquid Glass Additions Drawer (Auto-Sized on Desktop / Sheet on Mobile) -->
			{#if isMobile || additionsOpen}
				<aside
					class="additions-popup lg-rail"
					class:is-mobile={isMobile}
					class:sheet-half={isMobile && sheetDetent === 'half'}
					class:sheet-full={isMobile && sheetDetent === 'full'}
					class:sheet-closed={isMobile && sheetDetent === 'closed'}
					aria-label="Workspace additions"
					aria-hidden={isMobile && sheetDetent === 'closed'}
					inert={isMobile && sheetDetent === 'closed'}
					bind:this={sheetEl}
					use:glassSheen
					transition:fly={{ x: isMobile ? 0 : 20, y: isMobile ? 20 : 0, duration: 220, easing: iosSpringEasing }}
				>
					{#if isMobile}
						<button
							type="button"
							class="sheet-grabber"
							aria-label="Resize additions panel"
							on:pointerdown={onSheetGrabberDown}
						>
							<span aria-hidden="true"></span>
						</button>
					{/if}

					<div class="popup-head">
						<div>
							<h4>{panelMode === 'ai' ? 'AI Architect' : 'Additions'}</h4>
							<p>{panelMode === 'ai' ? 'Chat to rearrange sidebar, sections & cards' : 'Drag onto canvas or click to add'}</p>
						</div>
						<div class="popup-head-actions">
							{#if panelMode === 'ai' && aiMessages.length > 0}
								<button
									type="button"
									class="popup-clear-chat"
									title="Clear conversation"
									aria-label="Clear AI chat"
									on:click={() => {
										aiMessages = [];
										glassCue('detent');
									}}
								>
									Clear
								</button>
							{/if}
							<button
								type="button"
								class="popup-close"
								aria-label="Hide additions popup"
								title="Minimize panel"
								on:click={() => (isMobile ? closeSheet() : (additionsOpen = false))}
							>
								<NavIcon name="x" size={14} />
							</button>
						</div>
					</div>

					<div class="popup-controls">
						<SegmentedGlass
							compact
							ariaLabel="Drawer mode"
							value={panelMode}
							options={PANEL_MODE_SEGMENTS}
							on:change={(e) => {
								panelMode = e.detail as RightPanelMode;
								if (panelMode === 'ai') tick().then(() => aiInputEl?.focus());
								glassCue('detent');
							}}
						/>

						{#if panelMode === 'additions'}
						<SegmentedGlass
							compact
							ariaLabel="Additions view"
							value={drawerTab}
							options={DRAWER_TAB_SEGMENTS}
							on:change={(e) => {
								drawerTab = e.detail as DrawerTab;
								glassCue('detent');
							}}
						/>

						{#if drawerTab !== 'pages'}
							<div class="search-wrap">
								<NavIcon name="search" size={13} />
								<input
									type="search"
									class="popup-search"
									placeholder={isHomeSection ? 'Filter widgets...' : 'Filter modules & widgets...'}
									aria-label="Search widgets"
									bind:value={widgetQuery}
								/>
							</div>

							<div class="filter-bar" role="tablist" aria-label="Filter widgets">
								{#each PALETTE_FILTERS as filter (filter.id)}
									<button
										type="button"
										role="tab"
										aria-selected={activeFilter === filter.id}
										class="filter-pill"
										class:active={activeFilter === filter.id}
										on:click={() => {
											activeFilter = filter.id;
											glassCue('detent');
										}}
									>
										{filter.label}
									</button>
								{/each}
							</div>
						{/if}
						{/if}
					</div>

					{#if panelMode === 'ai'}
						<div class="ai-panel">
							<div class="ai-feed" bind:this={aiMessagesEl}>
								{#if aiMessages.length === 0}
									<div class="ai-welcome">
										<span class="ai-welcome-orb"><NavIcon name="sparkles" size={18} /></span>
										<h5>Workspace AI Architect</h5>
										<p>
											Tell me your workflow — I architect the entire site: pruning sidebar pages, stripping clutter across all 12 sections, and adding or removing widgets everywhere live.
										</p>
									</div>
								{/if}

								{#each aiMessages as msg (msg.id)}
									<div class="ai-msg {msg.role}">
										<div class="ai-bubble">
											{#if msg.role === 'assistant' && msg.source}
												<span class="ai-source-pill" class:live={msg.source === 'ai'}>
													<i class="ai-source-dot" aria-hidden="true"></i>
													{msg.source === 'ai' ? 'Groq / Server AI' : 'Local Quick-Parser'}
												</span>
											{/if}
											<p>{msg.text}</p>
											{#if msg.role === 'assistant' && msg.fallbackReason}
												<small class="ai-fallback-note">{msg.fallbackReason}</small>
											{/if}
											{#if msg.changes && msg.changes.length > 0}
												<div class="ai-changes">
													{#each msg.changes.slice(0, 6) as ch}
														<span class="ai-change-chip">{ch}</span>
													{/each}
													{#if msg.changes.length > 6}
														<span class="ai-change-chip">+{msg.changes.length - 6} more</span>
													{/if}
												</div>
											{/if}
											{#if msg.role === 'assistant' && msg.sectionsTouched && msg.sectionsTouched.length > 1}
												<div class="ai-touched-row" aria-label="Jump to updated pages">
													<span class="ai-touched-label">Updated pages:</span>
													{#each msg.sectionsTouched as href}
														{@const touchedTool = NAV_TOOLS.find((t) => t.href === href)}
														<button
															type="button"
															class="ai-touched-chip"
															class:active={activeSectionHref === href}
															on:click={() => {
																activeSectionHref = href;
																selectedBlockKey = null;
																glassCue('detent');
															}}
														>
															{touchedTool?.shortLabel ?? href}
														</button>
													{/each}
												</div>
											{/if}
											{#if msg.role === 'assistant' && msg.changes && msg.changes.length > 0 && past.length > 0}
												<button type="button" class="ai-undo-inline" on:click={undo}>
													<NavIcon name="undo" size={11} />
													<span>Undo change</span>
												</button>
											{/if}
										</div>
									</div>
								{/each}

								{#if aiBusy}
									<div class="ai-msg assistant">
										<div class="ai-bubble thinking">
											<span class="ai-dots" aria-label="AI is rearranging workspace">
												<i></i><i></i><i></i>
											</span>
											<small>Arranging workspace…</small>
										</div>
									</div>
								{/if}
							</div>

							<div class="ai-suggestions" aria-label="AI prompt suggestions">
								{#each aiSuggestions as suggestion}
									<button
										type="button"
										class="ai-chip"
										disabled={aiBusy}
										on:click={() => sendAiPrompt(suggestion)}
									>
										{suggestion}
									</button>
								{/each}
							</div>

							<form class="ai-composer" on:submit|preventDefault={() => sendAiPrompt()}>
								<textarea
									bind:this={aiInputEl}
									bind:value={aiInput}
									rows="2"
									class="ai-input"
									placeholder="e.g. Make Home 2-col minimal, or pin Daily progress to Focus…"
									aria-label="Ask AI to arrange workspace"
									disabled={aiBusy}
									on:keydown={(e) => {
										if (e.key === 'Enter' && !e.shiftKey) {
											e.preventDefault();
											sendAiPrompt();
										}
									}}
								></textarea>
								<button
									type="submit"
									class="ai-send-btn"
									disabled={aiBusy || !aiInput.trim()}
									aria-label="Send AI prompt"
									title="Send (Enter)"
								>
									<NavIcon name="arrow-right" size={14} />
								</button>
							</form>
						</div>
					{:else}
					<div class="popup-body">
						{#if drawerTab !== 'pages' && hiddenTools.length > 0}
							<div class="popup-section">
								<div class="popup-section-head">
									<span>Hidden pages</span>
									<small>{hiddenTools.length}</small>
								</div>
								<div class="hidden-chips">
									{#each hiddenTools as tool (tool.href)}
										<button
											type="button"
											class="hidden-chip"
											title="Show {tool.label} in sidebar"
											aria-label="Show {tool.label} in sidebar"
											on:click={() => showNav(tool.href)}
										>
											<NavIcon name="plus" size={11} />
											<span>{tool.label}</span>
										</button>
									{/each}
								</div>
							</div>
						{/if}

						{#if drawerTab === 'pages'}
							<div class="popup-section">
								<div class="popup-section-head">
									<span>All sidebar pages</span>
									<small>{visibleTools.length}/{NAV_TOOLS.length}</small>
								</div>
								<ul class="widget-palette">
									{#each NAV_TOOLS as tool (tool.href)}
										{@const locked = isLockedNavHref(tool.href)}
										{@const isShown = draft.visibleNav.includes(tool.href)}
										<li>
											<button
												type="button"
												class="palette-card"
												class:is-added={isShown}
												disabled={locked}
												aria-pressed={isShown}
												aria-label={locked ? `${tool.label} always shown` : `${isShown ? 'Hide' : 'Show'} ${tool.label} in sidebar`}
												on:click={() => toggleNavVisibility(tool.href)}
											>
												<span class="widget-icon"><NavIcon name={tool.icon} size={15} /></span>
												<span class="widget-copy">
													<b>{tool.label}</b>
													<small>{tool.description}</small>
												</span>
												<span class="palette-pill" class:added={isShown}>
													{#if locked}
														Locked
													{:else if isShown}
														Shown
													{:else}
														<NavIcon name="plus" size={11} /> Show
													{/if}
												</span>
											</button>
										</li>
									{/each}
								</ul>
							</div>
						{:else}
							{#if !isHomeSection && activeSectionDef}
								<div class="popup-section">
									<div class="popup-section-head">
										<span>{activeTool.shortLabel} modules</span>
										<small>{drawerTab === 'available' ? availableModuleCount : activeSectionDef.modules.length - availableModuleCount}</small>
									</div>

									{#if filteredSectionModules.length === 0}
										<p class="drawer-empty">
											{#if drawerTab === 'available' && availableModuleCount === 0}
												All {activeTool.shortLabel} modules are on the canvas.
											{:else if drawerTab === 'on-canvas' && activeSectionDef.modules.length - availableModuleCount === 0}
												No native {activeTool.shortLabel} modules on canvas.
											{:else}
												No modules match your filter.
											{/if}
										</p>
									{:else}
										<ul class="widget-palette">
											{#each filteredSectionModules as mod (mod.id)}
												{@const selected = selectedBlockKeys.has(blockKey('module', mod.id))}
												{@const catAccent = CATEGORY_ACCENT[mod.category] ?? 'var(--accent)'}
												<li>
													<button
														type="button"
														class="palette-card lg-tile"
														class:is-added={selected}
														style="--tile-accent: {catAccent};"
														draggable={!mod.locked}
														disabled={Boolean(mod.locked && selected)}
														aria-pressed={selected}
														aria-label={mod.locked ? `${mod.title} core module` : `${selected ? 'Remove' : 'Add'} ${mod.title}`}
														on:click={() => toggleBlock('module', mod.id)}
														on:dragstart={(e) => {
															draggedPaletteItem = { kind: 'module', id: mod.id };
															e.dataTransfer?.setData('text/plain', mod.id);
															glassCue('pickup');
														}}
														on:dragend={() => {
															draggedPaletteItem = null;
															dropBlockKey = null;
															canvasDropActive = false;
														}}
													>
														<span class="widget-icon">
															<NavIcon name={mod.icon} size={15} />
														</span>
														<span class="widget-copy">
															<b>{mod.title}</b>
															<small>{mod.description}</small>
														</span>
														<span class="palette-size" aria-hidden="true">{mod.defaultSize.replace('x', '×')}</span>
														<span class="palette-pill" class:added={selected}>
															{#if mod.locked && selected}
																Locked
															{:else if selected}
																Added
															{:else}
																<NavIcon name="plus" size={11} />
															{/if}
														</span>
													</button>
												</li>
											{/each}
										</ul>
									{/if}
								</div>
							{/if}

							<div class="popup-section">
								<div class="popup-section-head">
									<span>
										{#if isHomeSection}
											{drawerTab === 'available' ? 'Available widgets' : 'Widgets on canvas'}
										{:else}
											{drawerTab === 'available' ? `Pin widgets to ${activeTool.shortLabel}` : 'Pinned widgets'}
										{/if}
									</span>
									<small>{drawerTab === 'available' ? availableWidgetCount : selectedWidgets.size}</small>
								</div>

								{#if filteredWidgets.length === 0}
									<p class="drawer-empty">
										{#if drawerTab === 'available' && availableWidgetCount === 0}
											All {WORKSPACE_WIDGETS.length} widgets are already on this canvas.
										{:else if drawerTab === 'on-canvas' && selectedWidgets.size === 0}
											{isHomeSection ? 'Your canvas is blank — switch to Available to add widgets.' : `No dashboard widgets pinned to ${activeTool.shortLabel} yet.`}
										{:else}
											No widgets match your filter.
										{/if}
									</p>
								{:else}
									<ul class="widget-palette">
										{#each filteredWidgets as entry (entry.type)}
											{@const selected = selectedWidgets.has(entry.type)}
											{@const catAccent = CATEGORY_ACCENT[entry.category] ?? 'var(--accent)'}
											{@const defSize = defaultWidgetSize(entry).replace('x', '×')}
											<li>
												<button
													type="button"
													class="palette-card lg-tile"
													class:is-added={selected}
													style="--tile-accent: {catAccent};"
													draggable="true"
													aria-pressed={selected}
													aria-label="{selected ? 'Remove' : 'Add'} {entry.title}"
													on:click={() => toggleBlock('widget', entry.type)}
													on:dragstart={(e) => {
														draggedPaletteItem = { kind: 'widget', id: entry.type };
														e.dataTransfer?.setData('text/plain', entry.type);
														glassCue('pickup');
													}}
													on:dragend={() => {
														draggedPaletteItem = null;
														dropBlockKey = null;
														canvasDropActive = false;
													}}
												>
													<span class="widget-icon">
														<NavIcon name={entry.icon as ComponentProps<NavIcon>['name']} size={15} />
													</span>
													<span class="widget-copy">
														<b>{entry.title}</b>
														<small>{entry.description}</small>
													</span>
													<span class="palette-size" aria-hidden="true">{defSize}</span>
													<span class="palette-pill" class:added={selected}>
														{#if selected}
															Added
														{:else}
															<NavIcon name="plus" size={11} />
														{/if}
													</span>
												</button>
											</li>
										{/each}
									</ul>
								{/if}
							</div>
						{/if}
					</div>
					{/if}
				</aside>
			{/if}
		</div>
	</div>
	<WorkspaceShareModal
		bind:open={shareOpen}
		{draft}
		on:import={(e) => {
			commitDraft(e.detail.draft, {
				toast: e.detail.name ? `Imported "${e.detail.name}"` : 'Workspace template imported',
				undoable: true,
				cue: 'drop'
			});
		}}
	/>
{/if}

<style>
	.wb-root {
		position: fixed;
		inset: 0;
		display: flex;
		flex-direction: column;
		width: 100vw;
		height: 100dvh;
		background: var(--surface-canvas);
		color: var(--text-primary);
		overflow: hidden;
		outline: none;
	}

	/* Ambient Multi-Layer Spatial Backdrop */
	.wb-aura {
		position: absolute;
		inset: 0;
		pointer-events: none;
		background:
			radial-gradient(680px circle at 18% 12%, color-mix(in srgb, var(--accent) 12%, transparent), transparent 68%),
			radial-gradient(560px circle at 82% 82%, color-mix(in srgb, #3b82f6 8%, transparent), transparent 70%),
			linear-gradient(to right, color-mix(in srgb, var(--text-secondary) 5%, transparent) 1px, transparent 1px),
			linear-gradient(to bottom, color-mix(in srgb, var(--text-secondary) 5%, transparent) 1px, transparent 1px),
			radial-gradient(circle, color-mix(in srgb, var(--text-secondary) 16%, transparent) 1px, transparent 1px);
		background-size: auto, auto, 88px 88px, 88px 88px, 22px 22px;
		z-index: 0;
	}

	/* Dynamic Island Toast (BentoStudio parity) */
	.studio-toast {
		position: fixed;
		top: max(4.6rem, env(safe-area-inset-top, 0px));
		left: 50%;
		transform: translateX(-50%);
		z-index: 25;
		pointer-events: none;
		display: flex;
		align-items: center;
		gap: 0.45rem;
		max-width: min(92vw, 460px);
		padding: 0.5rem 0.9rem;
		border-radius: 999px;
		background: color-mix(in srgb, #0b0c12 92%, transparent);
		border: 1px solid rgba(255, 255, 255, 0.14);
		box-shadow: inset 0 1px 0.5px rgba(255, 255, 255, 0.22), 0 14px 34px -10px rgba(0, 0, 0, 0.55);
		color: #f5f6fa;
		font-size: 0.74rem;
		font-weight: 600;
		white-space: nowrap;
		overflow: hidden;
		animation: islandIn 380ms var(--ease-ios-spring, cubic-bezier(0.34, 1.56, 0.64, 1));
	}
	.studio-toast :global(svg) {
		color: color-mix(in srgb, var(--accent) 82%, #ffffff);
		flex: 0 0 auto;
	}
	.studio-toast.has-undo {
		padding-right: 0.5rem;
		gap: 0.55rem;
	}
	.toast-undo {
		pointer-events: auto;
		flex: 0 0 auto;
		padding: 0.26rem 0.6rem;
		border-radius: 999px;
		border: 1px solid color-mix(in srgb, var(--accent) 55%, transparent);
		background: color-mix(in srgb, var(--accent) 24%, transparent);
		color: #ffffff;
		font-size: 0.7rem;
		font-weight: 800;
		cursor: pointer;
	}
	.toast-undo:hover {
		background: color-mix(in srgb, var(--accent) 36%, transparent);
	}
	@keyframes islandIn {
		from {
			opacity: 0;
			transform: translateX(-50%) translateY(-16px) scale(0.84);
		}
		to {
			opacity: 1;
			transform: translateX(-50%) translateY(0) scale(1);
		}
	}

	/* Single-Row Detached Floating Command Capsule */
	.wb-bar-wrap {
		position: relative;
		z-index: 10;
		padding: 0.65rem 0.85rem 0;
		flex-shrink: 0;
	}
	.wb-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.6rem;
		padding: 0.48rem 0.75rem;
		border-radius: 16px;
		flex-wrap: wrap;
	}
	.wb-bar-left,
	.wb-bar-right {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	.wb-brand {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.wb-brand-badge {
		display: grid;
		place-items: center;
		width: 29px;
		height: 29px;
		border-radius: 9px;
		background: linear-gradient(135deg, var(--accent), color-mix(in srgb, var(--accent) 68%, #1e1b4b));
		color: var(--accent-contrast, #fff);
		box-shadow: 0 6px 16px -4px color-mix(in srgb, var(--accent) 55%, transparent);
		flex-shrink: 0;
	}
	.brand-copy {
		min-width: 0;
	}
	.brand-title-row {
		display: flex;
		align-items: center;
		gap: 0.38rem;
	}
	.wb-brand h3 {
		margin: 0;
		font-size: 0.84rem;
		font-weight: 820;
		letter-spacing: -0.025em;
		line-height: 1.15;
		white-space: nowrap;
	}
	.studio-pill {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		padding: 0.08rem 0.38rem;
		border-radius: 99px;
		border: 1px solid color-mix(in srgb, var(--accent) 30%, var(--border-subtle));
		background: color-mix(in srgb, var(--accent) 10%, transparent);
		color: var(--accent);
		font-size: 0.52rem;
		font-weight: 850;
		letter-spacing: 0.06em;
	}
	.studio-pill i {
		width: 5px;
		height: 5px;
		border-radius: 50%;
		background: #22c55e;
		box-shadow: 0 0 6px #22c55e;
	}
	.wb-brand p {
		margin: 0.06rem 0 0;
		font-size: 0.62rem;
		font-weight: 650;
		color: var(--text-secondary);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}
	.history-group {
		display: inline-flex;
		align-items: center;
		gap: 0.14rem;
		padding-left: 0.45rem;
		border-left: 1px solid var(--border-subtle);
	}
	.bar-icon-btn {
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		border-radius: 8px;
		border: 1px solid transparent;
		background: transparent;
		color: var(--text-secondary);
		cursor: pointer;
	}
	.bar-icon-btn:hover:not(:disabled) {
		color: var(--accent);
		border-color: color-mix(in srgb, var(--accent) 35%, var(--border-subtle));
		background: color-mix(in srgb, var(--accent) 10%, transparent);
	}
	.bar-icon-btn:disabled {
		opacity: 0.32;
		cursor: default;
	}

	/* Templates Popover */
	.templates-wrap {
		position: relative;
	}
	.templates-popover {
		position: absolute;
		top: calc(100% + 8px);
		left: 0;
		z-index: 30;
		width: 280px;
		padding: 0.55rem;
		border-radius: 16px;
		display: flex;
		flex-direction: column;
		gap: 0.28rem;
	}
	.tp-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0.15rem 0.35rem 0.28rem;
		font-size: 0.62rem;
		font-weight: 800;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--text-secondary);
	}
	.tp-head small {
		font-size: 0.58rem;
		font-weight: 600;
		text-transform: none;
		letter-spacing: 0;
		opacity: 0.8;
	}
	.tp-item {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		width: 100%;
		padding: 0.45rem 0.5rem;
		border-radius: 11px;
		border: 1px solid transparent;
		background: color-mix(in srgb, var(--surface-panel) 50%, transparent);
		color: inherit;
		font-family: inherit;
		text-align: left;
		cursor: pointer;
	}
	.tp-item:hover {
		border-color: color-mix(in srgb, var(--accent) 45%, var(--border-subtle));
		background: color-mix(in srgb, var(--accent) 8%, var(--surface-panel));
	}
	.tp-item.active {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 12%, var(--surface-panel));
	}
	.tp-icon {
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		border-radius: 8px;
		background: color-mix(in srgb, var(--accent) 12%, var(--surface-panel));
		color: var(--accent);
		flex-shrink: 0;
	}
	.tp-copy {
		display: flex;
		flex-direction: column;
		min-width: 0;
		flex: 1;
	}
	.tp-copy b {
		font-size: 0.74rem;
		font-weight: 750;
		color: var(--text-primary);
	}
	.tp-copy small {
		font-size: 0.6rem;
		color: var(--text-secondary);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.tp-meta {
		font-size: 0.58rem;
		font-weight: 750;
		color: var(--text-secondary);
		font-variant-numeric: tabular-nums;
		flex-shrink: 0;
	}

	.bar-label {
		font-size: 0.61rem;
		font-weight: 800;
		color: var(--text-secondary);
		text-transform: uppercase;
		letter-spacing: 0.05em;
	}
	.col-group {
		display: flex;
		align-items: center;
		gap: 0.32rem;
	}
	.ghost-btn {
		padding: 0.34rem 0.54rem;
		border-radius: 9px;
		border: 1px solid transparent;
		background: transparent;
		color: var(--text-secondary);
		font-size: 0.7rem;
		font-weight: 700;
		font-family: inherit;
		cursor: pointer;
	}
	.ghost-btn:hover:not(:disabled) {
		color: var(--text-primary);
		background: color-mix(in srgb, var(--text-secondary) 10%, transparent);
	}
	.ghost-btn:disabled {
		opacity: 0.35;
		cursor: default;
	}
	.bar-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		padding: 0.34rem 0.62rem;
		border-radius: 10px;
		border: 1px solid var(--border-subtle);
		background: color-mix(in srgb, var(--surface-canvas) 45%, transparent);
		color: var(--text-secondary);
		font-size: 0.7rem;
		font-weight: 750;
		font-family: inherit;
		cursor: pointer;
		white-space: nowrap;
	}
	.bar-btn:hover {
		color: var(--text-primary);
		border-color: color-mix(in srgb, var(--accent) 45%, var(--border-subtle));
	}
	.bar-btn.active {
		border-color: color-mix(in srgb, var(--accent) 55%, var(--border-subtle));
		background: color-mix(in srgb, var(--accent) 12%, transparent);
		color: var(--accent);
	}
	.additions-badge {
		padding: 0.04rem 0.34rem;
		border-radius: 99px;
		background: var(--accent);
		color: var(--accent-contrast, #fff);
		font-size: 0.59rem;
		font-weight: 800;
	}
	.bar-sep {
		width: 1px;
		height: 20px;
		background: var(--border-subtle);
	}
	.btn-secondary,
	.btn-primary {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		padding: 0.38rem 0.78rem;
		border-radius: 10px;
		font-size: 0.72rem;
		font-weight: 750;
		font-family: inherit;
		cursor: pointer;
		white-space: nowrap;
	}
	.btn-secondary {
		border: 1px solid var(--border-subtle);
		background: transparent;
		color: var(--text-secondary);
	}
	.btn-secondary:hover {
		color: var(--text-primary);
		border-color: color-mix(in srgb, var(--accent) 45%, var(--border-subtle));
	}
	.btn-primary {
		border: 1px solid var(--accent);
		background: var(--accent);
		color: var(--accent-contrast, #fff);
		box-shadow: 0 6px 18px -5px color-mix(in srgb, var(--accent) 55%, transparent);
	}
	.btn-primary:hover {
		filter: brightness(1.08);
	}

	/* Full-Screen Bare Shell */
	.wb-shell {
		position: relative;
		z-index: 1;
		display: grid;
		grid-template-columns: 272px minmax(0, 1fr);
		flex: 1;
		min-height: 0;
		padding: 0.65rem 0.85rem 0.85rem;
		gap: 0.85rem;
		transition: grid-template-columns 260ms var(--ease-ios, cubic-bezier(0.32, 0.72, 0, 1));
	}
	.wb-shell.rail-collapsed {
		grid-template-columns: 74px minmax(0, 1fr);
	}

	/* Left Liquid Glass Sidebar Rail */
	.wb-sidebar {
		display: flex;
		flex-direction: column;
		gap: 0.52rem;
		padding: 0.75rem 0.65rem;
		border-radius: 18px;
		min-height: 0;
		overflow: hidden;
	}
	.sidebar-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.35rem;
		padding: 0 0.1rem;
	}
	.wb-sidebar.is-compact .sidebar-top {
		justify-content: center;
	}
	.sidebar-title {
		display: flex;
		align-items: center;
		gap: 0.32rem;
		font-size: 0.68rem;
		font-weight: 800;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--text-secondary);
		white-space: nowrap;
	}
	.sidebar-title small {
		font-size: 0.6rem;
		padding: 0.05rem 0.32rem;
		border-radius: 99px;
		background: color-mix(in srgb, var(--text-secondary) 12%, transparent);
	}
	.sidebar-quick {
		display: flex;
		align-items: center;
		gap: 0.2rem;
		flex-shrink: 0;
	}
	.quick-btn,
	.rail-collapse-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 0.19rem 0.36rem;
		border-radius: 7px;
		border: 1px solid var(--border-subtle);
		background: color-mix(in srgb, var(--surface-canvas) 45%, transparent);
		color: var(--text-secondary);
		font-size: 0.59rem;
		font-weight: 750;
		font-family: inherit;
		white-space: nowrap;
		cursor: pointer;
	}
	.rail-collapse-btn {
		width: 22px;
		height: 22px;
		padding: 0;
	}
	.quick-btn:hover:not(:disabled),
	.rail-collapse-btn:hover {
		color: var(--text-primary);
		border-color: color-mix(in srgb, var(--accent) 45%, var(--border-subtle));
	}
	.quick-btn:disabled {
		opacity: 0.38;
		cursor: default;
	}
	.nav-list {
		list-style: none;
		margin: 0;
		padding: 0 2px 0 0;
		display: flex;
		flex-direction: column;
		gap: 0.22rem;
		overflow-y: auto;
		flex: 1;
	}
	.nav-row {
		position: relative;
		display: flex;
		align-items: center;
		gap: 0.38rem;
		padding: 0.32rem 0.4rem;
		border-radius: 10px;
		border: 1px solid transparent;
		background: color-mix(in srgb, var(--surface-subtle) 42%, transparent);
		cursor: pointer;
		transition: border-color 0.16s ease, background 0.16s ease, transform 0.16s ease, opacity 0.16s ease;
	}
	.wb-sidebar.is-compact .nav-row {
		justify-content: center;
		padding: 0.36rem;
	}
	.wb-sidebar.is-compact .drag-grip,
	.wb-sidebar.is-compact .nav-copy,
	.wb-sidebar.is-compact .nav-count,
	.wb-sidebar.is-compact .row-actions {
		display: none;
	}
	.nav-insert {
		position: absolute;
		left: 8px;
		right: 8px;
		top: -2px;
		height: 3px;
	}
	.nav-row:hover {
		background: color-mix(in srgb, var(--surface-panel) 88%, transparent);
		border-color: color-mix(in srgb, var(--accent) 28%, var(--border-subtle));
	}
	.nav-row.is-editing {
		background: color-mix(in srgb, var(--accent) 13%, var(--surface-panel));
		border-color: color-mix(in srgb, var(--accent) 44%, transparent);
		box-shadow: inset 2px 0 0 var(--accent);
	}
	.nav-row.is-editing .nav-copy b {
		color: var(--accent);
	}
	.nav-row.dragging {
		opacity: 0.4;
	}
	.nav-row.drop-target {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 14%, var(--surface-panel));
	}
	.drag-grip {
		font-size: 0.68rem;
		letter-spacing: -1px;
		color: var(--text-secondary);
		opacity: 0.4;
		width: 10px;
		text-align: center;
		flex-shrink: 0;
		user-select: none;
	}
	.nav-row:not(.locked):hover .drag-grip {
		opacity: 0.9;
		color: var(--accent);
		cursor: grab;
	}
	.nav-icon {
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		flex-shrink: 0;
		border-radius: 7px;
		background: color-mix(in srgb, var(--accent) 12%, var(--surface-panel));
		color: var(--accent);
	}
	.nav-copy {
		display: flex;
		align-items: center;
		min-width: 0;
		flex: 1;
	}
	.nav-copy b {
		font-size: 0.75rem;
		font-weight: 700;
		color: var(--text-primary);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.nav-count {
		font-size: 0.57rem;
		font-weight: 800;
		font-variant-numeric: tabular-nums;
		padding: 0.08rem 0.34rem;
		border-radius: 99px;
		background: color-mix(in srgb, var(--text-secondary) 11%, transparent);
		color: var(--text-secondary);
		flex-shrink: 0;
		transition: opacity 140ms ease;
	}
	.nav-count.edited {
		background: color-mix(in srgb, var(--accent) 18%, transparent);
		color: var(--accent);
	}
	.nav-row:hover .nav-count,
	.nav-row:focus-within .nav-count {
		display: none;
	}
	.row-actions {
		display: flex;
		align-items: center;
		gap: 0.16rem;
		flex-shrink: 0;
		opacity: 0;
		transition: opacity 140ms ease;
	}
	.nav-row.locked .row-actions,
	.nav-row:hover .row-actions,
	.nav-row:focus-within .row-actions {
		opacity: 1;
	}
	.icon-btn {
		display: grid;
		place-items: center;
		width: 21px;
		height: 21px;
		border: 1px solid var(--border-subtle);
		border-radius: 6px;
		background: transparent;
		color: var(--text-secondary);
		font-family: inherit;
		cursor: pointer;
		padding: 0;
	}
	.icon-btn:hover:not(:disabled) {
		color: var(--text-primary);
		border-color: color-mix(in srgb, var(--accent) 45%, var(--border-subtle));
	}
	.icon-btn:disabled {
		opacity: 0.28;
		cursor: default;
	}
	.glyph {
		font-size: 0.68rem;
		line-height: 1;
		font-weight: 800;
	}
	.hide-btn {
		display: grid;
		place-items: center;
		width: 21px;
		height: 21px;
		padding: 0;
		border-radius: 6px;
		border: 1px solid var(--border-subtle);
		background: transparent;
		color: var(--text-secondary);
		font-size: 0.8rem;
		line-height: 1;
		font-weight: 700;
		font-family: inherit;
		cursor: pointer;
	}
	.hide-btn:hover {
		color: #e0455a;
		border-color: color-mix(in srgb, #e0455a 45%, var(--border-subtle));
		background: color-mix(in srgb, #e0455a 10%, transparent);
	}
	.lock-tag {
		display: grid;
		place-items: center;
		width: 21px;
		height: 21px;
		color: var(--text-secondary);
		opacity: 0.6;
	}
	.sidebar-hidden-hint {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.35rem;
		padding: 0.45rem 0.6rem;
		border-radius: 10px;
		border: 1px dashed var(--border-subtle);
		background: transparent;
		color: var(--text-secondary);
		font-size: 0.68rem;
		font-weight: 700;
		font-family: inherit;
		cursor: pointer;
	}
	.sidebar-hidden-hint:hover {
		color: var(--accent);
		border-color: color-mix(in srgb, var(--accent) 45%, var(--border-subtle));
	}

	/* Spatial Bento Canvas + Cursor Spotlight */
	.wb-canvas {
		position: relative;
		padding: 0.55rem 0.9rem 3.5rem;
		overflow-y: auto;
		min-width: 0;
		border-radius: 18px;
		transition: padding-right 0.25s cubic-bezier(0.22, 1, 0.36, 1);
	}
	:global(:root[data-cursor-halo='true']) .wb-canvas {
		background:
			radial-gradient(
				460px circle at var(--spot-x, 50%) var(--spot-y, 35%),
				color-mix(in srgb, var(--accent) 7%, transparent),
				transparent 70%
			);
	}
	.wb-canvas.with-popup {
		padding-right: min(392px, 33vw);
	}
	.wb-canvas.canvas-drop {
		box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--accent) 36%, transparent);
	}
	.canvas-head {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 1rem;
		margin-bottom: 1rem;
		flex-wrap: wrap;
	}
	.canvas-eyebrow {
		display: block;
		font-size: 0.59rem;
		font-weight: 850;
		letter-spacing: 0.09em;
		color: var(--accent);
		margin-bottom: 0.14rem;
	}
	.canvas-title-row {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		flex-wrap: wrap;
	}
	.canvas-head h2 {
		margin: 0;
		font-size: 1.24rem;
		font-weight: 850;
		letter-spacing: -0.03em;
	}
	.canvas-hint {
		margin: 0.18rem 0 0;
		font-size: 0.67rem;
		color: var(--text-secondary);
	}
	.rebuild-pill {
		padding: 0.16rem 0.5rem;
		border-radius: 999px;
		border: 1px solid color-mix(in srgb, var(--accent) 30%, var(--border-subtle));
		background: color-mix(in srgb, var(--accent) 9%, transparent);
		color: var(--text-secondary);
		font-size: 0.61rem;
		font-weight: 700;
	}
	.reset-sec-btn {
		padding: 0.16rem 0.52rem;
		border-radius: 999px;
		border: 1px solid var(--border-subtle);
		background: color-mix(in srgb, var(--surface-panel) 70%, transparent);
		color: var(--text-secondary);
		font-size: 0.61rem;
		font-weight: 750;
		font-family: inherit;
		cursor: pointer;
	}
	.reset-sec-btn:hover {
		color: var(--accent);
		border-color: color-mix(in srgb, var(--accent) 45%, var(--border-subtle));
	}
	.canvas-head-right {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		flex-wrap: wrap;
	}
	.view-defaults-wrap {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
	}
	.view-def-label {
		font-size: 0.6rem;
		font-weight: 800;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--text-secondary);
	}
	.empty-actions {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: wrap;
		justify-content: center;
	}
	.dock-lock {
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		color: var(--text-secondary);
		opacity: 0.6;
	}
	.module-blueprint {
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		gap: 0.45rem;
		min-height: 62px;
		padding: 0.55rem 0.65rem;
		border-radius: 10px;
		border: 1px solid color-mix(in srgb, var(--tile-accent, var(--accent)) 18%, var(--border-subtle));
		background: color-mix(in srgb, var(--surface-canvas, var(--surface-subtle)) 60%, transparent);
	}
	.module-blueprint.size-2x1 {
		min-height: 70px;
	}
	.module-blueprint.size-2x2 {
		min-height: 96px;
	}
	.mb-bars {
		display: flex;
		flex-direction: column;
		gap: 0.28rem;
	}
	.mb-bar {
		display: block;
		height: 7px;
		width: 78%;
		border-radius: 99px;
		background: color-mix(in srgb, var(--tile-accent, var(--accent)) 22%, var(--surface-subtle));
	}
	.mb-bar.strong {
		width: 54%;
		background: color-mix(in srgb, var(--tile-accent, var(--accent)) 52%, transparent);
	}
	.mb-bar.short {
		width: 64%;
	}
	.mb-desc {
		font-size: 0.61rem;
		line-height: 1.35;
		color: var(--text-secondary);
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	.canvas-empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 0.6rem;
		min-height: 360px;
		padding: 2rem;
		border-radius: 22px;
		border: 1.5px dashed color-mix(in srgb, var(--accent) 26%, var(--border-subtle));
		background: color-mix(in srgb, var(--surface-panel) 55%, transparent);
		backdrop-filter: blur(12px);
		text-align: center;
	}
	.empty-icon {
		display: grid;
		place-items: center;
		width: 48px;
		height: 48px;
		border-radius: 14px;
		background: color-mix(in srgb, var(--accent) 14%, var(--surface-panel));
		color: var(--accent);
	}
	.canvas-empty h4 {
		margin: 0;
		font-size: 0.96rem;
		font-weight: 800;
	}
	.canvas-empty p {
		margin: 0;
		max-width: 300px;
		font-size: 0.76rem;
		line-height: 1.45;
		color: var(--text-secondary);
	}

	/* Bento Stage + Column Lane Guides */
	.bento-stage {
		position: relative;
	}
	.lane-guides {
		position: absolute;
		inset: -6px;
		display: grid;
		gap: 0.9rem;
		pointer-events: none;
		z-index: 0;
		opacity: 0;
		transition: opacity 200ms ease;
	}
	.lane-guides.visible {
		opacity: 1;
	}
	.lane-col {
		border-radius: 18px;
		border: 1px dashed color-mix(in srgb, var(--accent) 26%, transparent);
		background: color-mix(in srgb, var(--accent) 3%, transparent);
		padding: 0.35rem 0.55rem;
		display: flex;
		align-items: flex-start;
		justify-content: flex-end;
	}
	.lane-col span {
		font-size: 0.55rem;
		font-weight: 850;
		letter-spacing: 0.08em;
		color: color-mix(in srgb, var(--accent) 70%, var(--text-secondary));
	}

	.wb-bento {
		position: relative;
		z-index: 1;
		display: grid;
		gap: 0.9rem;
		grid-auto-rows: minmax(138px, auto);
		grid-auto-flow: dense;
	}

	/* VisionOS Specular Widget Card with Category Color Coding */
	.bare-tile {
		position: relative;
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		gap: 0.6rem;
		padding: 0.9rem 0.98rem;
		border-radius: var(--bento-card-radius, 18px);
		border: 1px solid var(--vision-bevel-border, var(--border-subtle));
		background: var(--vision-glass-bg, var(--surface-panel));
		backdrop-filter: var(--vision-glass-blur, blur(20px));
		-webkit-backdrop-filter: var(--vision-glass-blur, blur(20px));
		box-shadow: var(--shadow-card), var(--vision-bevel-inner, inset 0 1px 0 rgba(255, 255, 255, 0.14));
		cursor: grab;
		min-width: 0;
		overflow: hidden;
		container-type: inline-size;
		transition:
			border-color 0.2s ease,
			box-shadow 0.22s ease,
			transform 0.22s var(--ease-ios-spring, cubic-bezier(0.22, 1, 0.36, 1)),
			opacity 0.18s ease,
			filter 0.18s ease;
	}
	.bare-tile::before {
		content: '';
		position: absolute;
		top: 0;
		left: 10%;
		right: 10%;
		height: 1px;
		background: var(--vision-specular-rim, linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.65), transparent));
		pointer-events: none;
		z-index: 2;
	}
	.bare-tile::after {
		content: '';
		position: absolute;
		inset: 0;
		border-radius: inherit;
		pointer-events: none;
		opacity: 0;
		background: radial-gradient(
			260px circle at var(--mouse-x, -500px) var(--mouse-y, -500px),
			color-mix(in srgb, var(--tile-accent, var(--accent)) 14%, rgba(255, 255, 255, 0.08)),
			transparent 65%
		);
		transition: opacity 0.2s ease;
	}
	:global(:root[data-cursor-halo='true']) .bare-tile:hover::after {
		opacity: var(--lg-sheen-opacity, 1);
	}
	.bare-tile:hover {
		border-color: color-mix(in srgb, var(--tile-accent, var(--accent)) 55%, var(--border-subtle));
	}
	.bare-tile.is-selected {
		border-color: var(--tile-accent, var(--accent));
		box-shadow:
			0 0 0 2px color-mix(in srgb, var(--tile-accent, var(--accent)) 45%, transparent),
			var(--shadow-card);
	}
	.bare-tile.is-dragging {
		opacity: 0.28;
		border-style: dashed;
		transform: rotate(var(--drag-tilt, 0deg)) scale(0.985);
	}
	.bare-tile.is-resizing {
		overflow: visible;
		z-index: 12;
		border-color: color-mix(in srgb, var(--tile-accent, var(--accent)) 80%, transparent);
	}
	.bare-tile.is-drop-target {
		border-color: color-mix(in srgb, var(--accent) 75%, transparent);
		box-shadow: var(--lg-lifted-shadow), var(--lg-lifted-rim);
	}
	.bare-tile.recipe-stay {
		border-color: color-mix(in srgb, var(--tile-accent, var(--accent)) 65%, transparent);
	}
	.bare-tile.recipe-leave {
		opacity: 0.4;
		filter: saturate(0.5);
	}

	/* Resting subtle size badge (fades out when hover dock appears) */
	.tile-size-badge {
		position: absolute;
		top: 0.62rem;
		right: 0.68rem;
		font-size: 0.56rem;
		font-weight: 800;
		letter-spacing: 0.03em;
		color: var(--text-secondary);
		opacity: 0.55;
		padding: 0.1rem 0.36rem;
		border-radius: 99px;
		background: color-mix(in srgb, var(--text-secondary) 10%, transparent);
		pointer-events: none;
		transition: opacity 140ms ease;
	}
	.bare-tile:hover .tile-size-badge,
	.bare-tile:focus-within .tile-size-badge,
	.bare-tile.is-selected .tile-size-badge {
		opacity: 0;
	}

	/* Drop Target Corner Brackets & Coordinate HUD */
	.drop-insert {
		position: absolute;
		top: 0;
		left: 16%;
		right: 16%;
		height: 3px;
		z-index: 10;
	}
	.drop-brackets {
		position: absolute;
		inset: 4px;
		pointer-events: none;
		z-index: 9;
	}
	.drop-brackets .c {
		position: absolute;
		width: 12px;
		height: 12px;
		border-color: var(--accent);
		border-style: solid;
		border-width: 0;
	}
	.drop-brackets .tl { top: 0; left: 0; border-top-width: 2px; border-left-width: 2px; border-top-left-radius: 6px; }
	.drop-brackets .tr { top: 0; right: 0; border-top-width: 2px; border-right-width: 2px; border-top-right-radius: 6px; }
	.drop-brackets .bl { bottom: 0; left: 0; border-bottom-width: 2px; border-left-width: 2px; border-bottom-left-radius: 6px; }
	.drop-brackets .br { bottom: 0; right: 0; border-bottom-width: 2px; border-right-width: 2px; border-bottom-right-radius: 6px; }
	.drop-coord {
		position: absolute;
		top: 50%;
		left: 50%;
		transform: translate(-50%, -50%);
		z-index: 10;
		padding: 0.22rem 0.6rem;
		border-radius: 999px;
		font-size: 0.64rem;
		font-weight: 850;
		letter-spacing: 0.05em;
		color: var(--accent);
		pointer-events: none;
		white-space: nowrap;
	}

	/* Hover / Selected Floating Glass Dock */
	.tile-dock {
		position: absolute;
		top: 0.44rem;
		right: 0.44rem;
		z-index: 8;
		display: inline-flex;
		align-items: center;
		gap: 0.16rem;
		padding: 0.18rem 0.24rem;
		border-radius: 999px;
		opacity: 0;
		transform: translateY(-4px) scale(0.95);
		pointer-events: none;
		transition:
			opacity 160ms var(--ease-ios-spring, cubic-bezier(0.22, 1, 0.36, 1)),
			transform 160ms var(--ease-ios-spring, cubic-bezier(0.22, 1, 0.36, 1));
	}
	.bare-tile:hover .tile-dock,
	.bare-tile:focus-within .tile-dock,
	.bare-tile.is-selected .tile-dock {
		opacity: 1;
		transform: none;
		pointer-events: auto;
	}
	.dock-sizes {
		display: inline-flex;
		align-items: center;
		gap: 1px;
	}
	.dock-size-btn {
		padding: 0.16rem 0.36rem;
		border: 0;
		border-radius: 999px;
		background: transparent;
		color: var(--text-secondary);
		font-size: 0.6rem;
		font-weight: 800;
		font-family: inherit;
		cursor: pointer;
	}
	.dock-size-btn:hover {
		color: var(--text-primary);
	}
	.dock-size-btn.active {
		background: var(--tile-accent, var(--accent));
		color: #fff;
	}
	.dock-sep {
		width: 1px;
		height: 14px;
		background: var(--border-subtle);
		margin: 0 0.08rem;
	}
	.dock-btn {
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		border: 0;
		border-radius: 999px;
		background: transparent;
		color: var(--text-secondary);
		font-size: 0.72rem;
		font-weight: 800;
		font-family: inherit;
		cursor: pointer;
		padding: 0;
	}
	.dock-btn:hover:not(:disabled) {
		color: var(--text-primary);
		background: color-mix(in srgb, var(--tile-accent, var(--accent)) 14%, transparent);
	}
	.dock-btn.danger:hover:not(:disabled) {
		color: #e0455a;
		background: color-mix(in srgb, #e0455a 12%, transparent);
	}
	.dock-btn:disabled {
		opacity: 0.3;
		cursor: default;
	}

	/* Card Header & Container-Query Typography */
	.tile-top {
		display: flex;
		align-items: flex-start;
		gap: 0.5rem;
		min-width: 0;
		padding-right: 1.75rem;
	}
	.tile-title {
		display: flex;
		align-items: center;
		gap: 0.55rem;
		min-width: 0;
		flex: 1;
	}
	.tile-icon {
		display: grid;
		place-items: center;
		width: 30px;
		height: 30px;
		flex-shrink: 0;
		border-radius: 9px;
		background: color-mix(in srgb, var(--tile-accent, var(--accent)) 14%, var(--surface-subtle));
		border: 1px solid color-mix(in srgb, var(--tile-accent, var(--accent)) 22%, transparent);
		color: var(--tile-accent, var(--accent));
	}
	.tile-headings {
		display: flex;
		flex-direction: column;
		min-width: 0;
		flex: 1;
	}
	.tile-eyebrow {
		font-size: 0.58rem;
		font-weight: 850;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--text-secondary);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.tile-title b {
		font-size: 0.84rem;
		font-weight: 780;
		letter-spacing: -0.02em;
		color: var(--text-primary);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	@container (max-width: 215px) {
		.tile-top {
			padding-right: 1.35rem;
		}
		.tile-title {
			gap: 0.42rem;
		}
		.tile-icon {
			width: 26px;
			height: 26px;
		}
		.tile-eyebrow {
			font-size: 0.53rem;
			letter-spacing: 0.04em;
		}
		.tile-title b {
			font-size: 0.76rem;
			letter-spacing: -0.03em;
		}
		.dock-btn {
			width: 20px;
			height: 20px;
		}
	}

	/* Corner Drag-to-Resize Handle & Rubber-band Frame */
	.resize-handle {
		position: absolute;
		right: 0.18rem;
		bottom: 0.18rem;
		z-index: 8;
		display: grid;
		place-items: center;
		width: 32px;
		height: 32px;
		padding: 0;
		border: 0;
		background: transparent;
		color: color-mix(in srgb, var(--tile-accent, var(--accent)) 75%, var(--text-secondary));
		cursor: nwse-resize;
		touch-action: none;
		opacity: 0.28;
		transition: opacity 160ms ease, color 160ms ease;
	}
	.bare-tile:hover .resize-handle,
	.bare-tile:focus-within .resize-handle,
	.bare-tile.is-selected .resize-handle {
		opacity: 0.95;
	}
	.resize-handle:hover {
		opacity: 1 !important;
		color: var(--tile-accent, var(--accent));
	}
	.resize-handle svg {
		width: 100%;
		height: 100%;
	}
	.resize-preview {
		position: absolute;
		top: 0;
		left: 0;
		z-index: 7;
		pointer-events: none;
		border-radius: var(--bento-card-radius, 18px);
		border: 1.5px dashed color-mix(in srgb, var(--tile-accent, var(--accent)) 65%, transparent);
		background: color-mix(in srgb, var(--tile-accent, var(--accent)) 10%, var(--lg-popover-bg));
		-webkit-backdrop-filter: var(--lg-blur);
		backdrop-filter: var(--lg-blur);
		transition: width 220ms var(--ease-ios), height 220ms var(--ease-ios);
	}
	.resize-readout {
		position: absolute;
		left: 50%;
		bottom: 0.55rem;
		transform: translateX(-50%);
		z-index: 9;
		padding: 0.2rem 0.58rem;
		border-radius: 999px;
		font-size: 0.66rem;
		font-weight: 850;
		color: var(--tile-accent, var(--accent));
		pointer-events: none;
	}

	/* Live Telemetry Micro-Previews */
	.live-telemetry {
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 0.28rem;
		min-height: 62px;
		padding: 0.55rem 0.65rem;
		border-radius: 10px;
		border: 1px solid color-mix(in srgb, var(--border-subtle) 85%, transparent);
		background: color-mix(in srgb, var(--surface-canvas, var(--surface-subtle)) 64%, transparent);
	}
	.live-telemetry.size-2x1 {
		min-height: 70px;
	}
	.live-telemetry.size-2x2 {
		min-height: 92px;
	}
	.lt-num {
		font-variant-numeric: tabular-nums;
	}
	.lt-row {
		display: flex;
		align-items: center;
		gap: 0.55rem;
	}
	.lt-ring {
		width: 32px;
		height: 32px;
		flex: 0 0 32px;
		transform: rotate(-90deg);
	}
	.lt-ring .ring-track {
		fill: none;
		stroke: color-mix(in srgb, var(--border-subtle) 80%, transparent);
		stroke-width: 4;
	}
	.lt-ring .ring-fill {
		fill: none;
		stroke: var(--tile-accent, var(--accent));
		stroke-width: 4;
		stroke-linecap: round;
	}
	.lt-stack {
		display: flex;
		flex-direction: column;
		gap: 0.14rem;
		min-width: 0;
	}
	.lt-stack strong,
	.live-telemetry strong {
		font-size: 0.74rem;
		font-weight: 800;
		color: var(--text-primary);
	}
	.lt-hero {
		font-size: 1.05rem !important;
		font-weight: 900 !important;
		color: var(--tile-accent, var(--accent)) !important;
		line-height: 1.1;
	}
	.lt-sub,
	.lt-empty {
		font-size: 0.62rem;
		color: var(--text-secondary);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.lt-pill {
		align-self: flex-start;
		padding: 0.08rem 0.4rem;
		border-radius: 999px;
		background: color-mix(in srgb, var(--tile-accent, var(--accent)) 16%, transparent);
		color: var(--tile-accent, var(--accent));
		font-size: 0.56rem;
		font-weight: 850;
		text-transform: uppercase;
	}
	.lt-spark-wrap {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}
	.lt-spark {
		display: flex;
		align-items: flex-end;
		gap: 3px;
		height: 30px;
	}
	.lt-spark span {
		flex: 1;
		border-radius: 3px;
		background: color-mix(in srgb, var(--tile-accent, var(--accent)) 34%, var(--surface-subtle));
	}
	.lt-spark span.peak {
		background: var(--tile-accent, var(--accent));
	}
	.lt-subjects {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 0.4rem;
	}
	.lt-subjects > div {
		display: flex;
		align-items: center;
		gap: 0.28rem;
		padding: 0.25rem 0.35rem;
		border-radius: 7px;
		background: color-mix(in srgb, var(--surface-panel) 70%, transparent);
	}
	.lt-subjects span {
		font-size: 0.6rem;
		font-weight: 850;
		color: var(--tile-accent, var(--accent));
	}

	/* Auto-Sized Floating Liquid Glass Additions Drawer */
	.additions-popup {
		position: fixed;
		right: 1.05rem;
		top: 4.55rem;
		width: min(358px, calc(100vw - 2rem));
		height: auto;
		max-height: calc(100dvh - 5.5rem);
		display: flex;
		flex-direction: column;
		border-radius: 20px;
		overflow: hidden;
		z-index: 15;
		box-shadow: 0 28px 64px -14px rgba(15, 23, 42, 0.28), var(--lg-bevel);
	}
	.popup-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.78rem 0.92rem 0.62rem;
		border-bottom: 1px solid var(--border-subtle);
		flex-shrink: 0;
	}
	.popup-head h4 {
		margin: 0;
		font-size: 0.85rem;
		font-weight: 820;
		letter-spacing: -0.02em;
	}
	.popup-head p {
		margin: 0.06rem 0 0;
		font-size: 0.63rem;
		color: var(--text-secondary);
	}
	.popup-close {
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		border-radius: 50%;
		border: 1px solid var(--border-subtle);
		background: color-mix(in srgb, var(--surface-canvas) 55%, transparent);
		color: var(--text-secondary);
		cursor: pointer;
	}
	.popup-close:hover {
		color: var(--text-primary);
		border-color: var(--accent);
	}
	.popup-controls {
		display: flex;
		flex-direction: column;
		gap: 0.48rem;
		padding: 0.6rem 0.92rem 0.5rem;
		border-bottom: 1px solid color-mix(in srgb, var(--border-subtle) 65%, transparent);
		flex-shrink: 0;
	}
	.popup-body {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		padding: 0.65rem 0.92rem 0.92rem;
		overflow-y: auto;
		flex: 0 1 auto;
		min-height: 0;
	}
	.popup-section {
		display: flex;
		flex-direction: column;
		gap: 0.42rem;
	}
	.popup-section-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		font-size: 0.61rem;
		font-weight: 850;
		letter-spacing: 0.07em;
		text-transform: uppercase;
		color: var(--text-secondary);
	}
	.popup-section-head small {
		font-size: 0.6rem;
		padding: 0.05rem 0.36rem;
		border-radius: 99px;
		background: color-mix(in srgb, var(--text-secondary) 12%, transparent);
	}
	.hidden-chips {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
	}
	.hidden-chip {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		padding: 0.26rem 0.55rem;
		border-radius: 99px;
		border: 1px solid var(--border-subtle);
		background: color-mix(in srgb, var(--surface-canvas) 65%, transparent);
		color: var(--text-secondary);
		font-size: 0.67rem;
		font-weight: 700;
		font-family: inherit;
		cursor: pointer;
	}
	.hidden-chip:hover {
		color: var(--accent);
		border-color: color-mix(in srgb, var(--accent) 45%, var(--border-subtle));
		background: color-mix(in srgb, var(--accent) 10%, transparent);
	}
	.search-wrap {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.35rem 0.58rem;
		border-radius: 10px;
		border: 1px solid var(--border-subtle);
		background: color-mix(in srgb, var(--surface-canvas) 60%, transparent);
		color: var(--text-secondary);
	}
	.search-wrap:focus-within {
		border-color: var(--accent);
		color: var(--accent);
	}
	.popup-search {
		border: 0;
		outline: none;
		background: transparent;
		color: var(--text-primary);
		font-size: 0.72rem;
		font-family: inherit;
		width: 100%;
	}
	.filter-bar {
		display: flex;
		flex-wrap: nowrap;
		gap: 0.2rem;
		overflow-x: auto;
	}
	.filter-pill {
		padding: 0.2rem 0.45rem;
		border-radius: 99px;
		border: 1px solid var(--border-subtle);
		background: transparent;
		color: var(--text-secondary);
		font-size: 0.61rem;
		font-weight: 700;
		font-family: inherit;
		white-space: nowrap;
		cursor: pointer;
	}
	.filter-pill.active {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 14%, transparent);
		color: var(--accent);
	}
	.widget-palette {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.28rem;
	}
	.palette-card {
		display: flex;
		align-items: center;
		gap: 0.46rem;
		width: 100%;
		padding: 0.46rem 0.52rem;
		border-radius: 12px;
		border: 1px solid color-mix(in srgb, var(--border-subtle) 75%, transparent);
		background: color-mix(in srgb, var(--surface-panel) 84%, transparent);
		color: inherit;
		font-family: inherit;
		cursor: grab;
		text-align: left;
		transition: transform 0.18s var(--ease-ios-spring), border-color 0.16s ease, box-shadow 0.16s ease;
	}
	.palette-card:hover:not(:disabled) {
		border-color: color-mix(in srgb, var(--tile-accent, var(--accent)) 55%, var(--border-subtle));
		transform: translateY(-1px);
		box-shadow: 0 8px 20px -10px color-mix(in srgb, var(--tile-accent, var(--accent)) 30%, rgba(0, 0, 0, 0.2));
	}
	.palette-card.is-added {
		opacity: 0.72;
		background: color-mix(in srgb, var(--surface-subtle) 45%, transparent);
		border-color: transparent;
		cursor: pointer;
	}
	.palette-card.is-added:hover:not(:disabled) {
		opacity: 1;
		transform: none;
		box-shadow: none;
		border-color: color-mix(in srgb, #e0455a 35%, var(--border-subtle));
	}
	.widget-icon {
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		flex-shrink: 0;
		border-radius: 8px;
		background: color-mix(in srgb, var(--tile-accent, var(--accent)) 14%, var(--surface-panel));
		color: var(--tile-accent, var(--accent));
	}
	.widget-copy {
		display: flex;
		flex-direction: column;
		gap: 0.04rem;
		min-width: 0;
		flex: 1;
	}
	.widget-copy b {
		font-size: 0.74rem;
		font-weight: 750;
		color: var(--text-primary);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.widget-copy small {
		font-size: 0.61rem;
		line-height: 1.3;
		color: var(--text-secondary);
		display: -webkit-box;
		-webkit-line-clamp: 1;
		line-clamp: 1;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.palette-size {
		font-size: 0.58rem;
		font-weight: 800;
		color: var(--text-secondary);
		padding: 0.12rem 0.34rem;
		border-radius: 6px;
		background: color-mix(in srgb, var(--text-secondary) 10%, transparent);
		flex-shrink: 0;
	}
	.palette-pill {
		display: inline-flex;
		align-items: center;
		gap: 0.2rem;
		padding: 0.2rem 0.48rem;
		border-radius: 999px;
		background: var(--tile-accent, var(--accent));
		color: #fff;
		font-size: 0.61rem;
		font-weight: 800;
		flex-shrink: 0;
	}
	.palette-pill.added {
		background: color-mix(in srgb, var(--text-secondary) 14%, transparent);
		color: var(--text-secondary);
	}
	.drawer-empty {
		margin: 0;
		padding: 0.9rem;
		border-radius: 12px;
		border: 1px dashed var(--border-subtle);
		font-size: 0.7rem;
		color: var(--text-secondary);
		text-align: center;
	}

	/* AI Workspace Architect Panel & Command Button */
	.bar-btn.ai-toggle {
		border-color: color-mix(in srgb, var(--accent) 32%, var(--border-subtle));
		background: linear-gradient(
			135deg,
			color-mix(in srgb, var(--accent) 12%, transparent),
			color-mix(in srgb, #3b82f6 8%, var(--surface-canvas))
		);
		color: var(--text-primary);
	}
	.bar-btn.ai-toggle :global(svg) {
		color: var(--accent);
	}
	.bar-btn.ai-toggle.active {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 18%, var(--surface-panel));
		color: var(--accent);
		box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 35%, transparent);
	}
	.popup-head-actions {
		display: flex;
		align-items: center;
		gap: 0.35rem;
	}
	.popup-clear-chat {
		padding: 0.18rem 0.5rem;
		border-radius: 999px;
		border: 1px solid var(--border-subtle);
		background: transparent;
		color: var(--text-secondary);
		font-size: 0.6rem;
		font-weight: 700;
		font-family: inherit;
		cursor: pointer;
	}
	.popup-clear-chat:hover {
		color: var(--text-primary);
		border-color: color-mix(in srgb, var(--accent) 45%, var(--border-subtle));
	}
	.ai-panel {
		display: flex;
		flex-direction: column;
		gap: 0.58rem;
		padding: 0.68rem 0.92rem 0.85rem;
		flex: 1 1 auto;
		min-height: 300px;
		max-height: calc(100dvh - 13.5rem);
		overflow: hidden;
	}
	.ai-feed {
		flex: 1 1 auto;
		min-height: 0;
		overflow-y: auto;
		display: flex;
		flex-direction: column;
		gap: 0.52rem;
		padding-right: 0.15rem;
	}
	.ai-welcome {
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		gap: 0.35rem;
		padding: 0.95rem 0.75rem;
		border-radius: 14px;
		border: 1px dashed color-mix(in srgb, var(--accent) 28%, var(--border-subtle));
		background: color-mix(in srgb, var(--accent) 5%, var(--surface-panel));
	}
	.ai-welcome-orb {
		display: grid;
		place-items: center;
		width: 34px;
		height: 34px;
		border-radius: 11px;
		background: linear-gradient(135deg, var(--accent), color-mix(in srgb, var(--accent) 62%, #3b82f6));
		color: #fff;
		box-shadow: 0 8px 18px -6px color-mix(in srgb, var(--accent) 65%, transparent);
	}
	.ai-welcome h5 {
		margin: 0.15rem 0 0;
		font-size: 0.8rem;
		font-weight: 800;
	}
	.ai-welcome p {
		margin: 0;
		font-size: 0.67rem;
		line-height: 1.45;
		color: var(--text-secondary);
	}
	.ai-msg {
		display: flex;
	}
	.ai-msg.user {
		justify-content: flex-end;
	}
	.ai-msg.assistant {
		justify-content: flex-start;
	}
	.ai-bubble {
		max-width: 92%;
		padding: 0.55rem 0.72rem;
		border-radius: 13px;
		font-size: 0.71rem;
		line-height: 1.45;
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}
	.ai-msg.user .ai-bubble {
		background: var(--accent);
		color: var(--accent-contrast, #fff);
		border-bottom-right-radius: 4px;
	}
	.ai-msg.assistant .ai-bubble {
		background: color-mix(in srgb, var(--surface-panel) 88%, transparent);
		border: 1px solid var(--border-subtle);
		color: var(--text-primary);
		border-bottom-left-radius: 4px;
	}
	.ai-bubble p {
		margin: 0;
	}
	.ai-source-pill {
		align-self: flex-start;
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		padding: 0.1rem 0.42rem;
		border-radius: 999px;
		font-size: 0.56rem;
		font-weight: 750;
		letter-spacing: 0.02em;
		background: color-mix(in srgb, var(--text-muted) 12%, transparent);
		color: var(--text-secondary);
		border: 1px solid var(--border-subtle);
	}
	.ai-source-pill.live {
		background: color-mix(in srgb, #10b981 14%, transparent);
		color: color-mix(in srgb, #10b981 85%, var(--text-primary));
		border-color: color-mix(in srgb, #10b981 32%, transparent);
	}
	.ai-source-dot {
		width: 5px;
		height: 5px;
		border-radius: 50%;
		background: currentColor;
	}
	.ai-fallback-note {
		font-size: 0.58rem;
		line-height: 1.35;
		color: var(--text-muted);
	}
	.ai-changes {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem;
	}
	.ai-change-chip {
		font-size: 0.58rem;
		font-weight: 750;
		padding: 0.12rem 0.42rem;
		border-radius: 999px;
		background: color-mix(in srgb, var(--accent) 13%, transparent);
		color: var(--accent);
		border: 1px solid color-mix(in srgb, var(--accent) 26%, transparent);
	}
	.ai-touched-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.24rem;
	}
	.ai-touched-label {
		font-size: 0.56rem;
		font-weight: 700;
		color: var(--text-muted);
		margin-right: 0.1rem;
	}
	.ai-touched-chip {
		padding: 0.1rem 0.38rem;
		border-radius: 999px;
		border: 1px solid var(--border-subtle);
		background: color-mix(in srgb, var(--surface-canvas) 75%, transparent);
		color: var(--text-secondary);
		font-size: 0.56rem;
		font-weight: 750;
		font-family: inherit;
		cursor: pointer;
	}
	.ai-touched-chip:hover,
	.ai-touched-chip.active {
		color: var(--accent);
		border-color: color-mix(in srgb, var(--accent) 50%, var(--border-subtle));
		background: color-mix(in srgb, var(--accent) 12%, transparent);
	}
	.ai-undo-inline {
		align-self: flex-start;
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		padding: 0.16rem 0.45rem;
		border-radius: 999px;
		border: 1px solid var(--border-subtle);
		background: color-mix(in srgb, var(--surface-canvas) 65%, transparent);
		color: var(--text-secondary);
		font-size: 0.6rem;
		font-weight: 750;
		font-family: inherit;
		cursor: pointer;
	}
	.ai-undo-inline:hover {
		color: var(--accent);
		border-color: color-mix(in srgb, var(--accent) 45%, var(--border-subtle));
	}
	.ai-bubble.thinking {
		flex-direction: row;
		align-items: center;
		gap: 0.45rem;
		color: var(--text-secondary);
	}
	.ai-dots {
		display: inline-flex;
		gap: 3px;
	}
	.ai-dots i {
		width: 5px;
		height: 5px;
		border-radius: 50%;
		background: var(--accent);
		animation: aiBounce 1s infinite ease-in-out;
	}
	.ai-dots i:nth-child(2) {
		animation-delay: 0.15s;
	}
	.ai-dots i:nth-child(3) {
		animation-delay: 0.3s;
	}
	@keyframes aiBounce {
		0%, 80%, 100% {
			opacity: 0.3;
			transform: scale(0.8);
		}
		40% {
			opacity: 1;
			transform: scale(1.1);
		}
	}
	.ai-suggestions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.28rem;
		flex-shrink: 0;
	}
	.ai-chip {
		padding: 0.24rem 0.5rem;
		border-radius: 999px;
		border: 1px solid color-mix(in srgb, var(--accent) 26%, var(--border-subtle));
		background: color-mix(in srgb, var(--surface-canvas) 65%, transparent);
		color: var(--text-secondary);
		font-size: 0.61rem;
		font-weight: 700;
		font-family: inherit;
		text-align: left;
		cursor: pointer;
		transition: border-color 140ms ease, color 140ms ease, background 140ms ease;
	}
	.ai-chip:hover:not(:disabled) {
		color: var(--accent);
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 10%, transparent);
	}
	.ai-chip:disabled {
		opacity: 0.45;
		cursor: default;
	}
	.ai-composer {
		display: flex;
		align-items: flex-end;
		gap: 0.4rem;
		padding: 0.42rem 0.46rem 0.42rem 0.62rem;
		border-radius: 14px;
		border: 1px solid var(--border-subtle);
		background: color-mix(in srgb, var(--surface-canvas) 75%, transparent);
		flex-shrink: 0;
	}
	.ai-composer:focus-within {
		border-color: var(--accent);
	}
	.ai-input {
		flex: 1;
		border: 0;
		outline: none;
		resize: none;
		background: transparent;
		color: var(--text-primary);
		font-size: 0.72rem;
		line-height: 1.4;
		font-family: inherit;
		min-height: 36px;
		max-height: 84px;
	}
	.ai-send-btn {
		display: grid;
		place-items: center;
		width: 30px;
		height: 30px;
		border-radius: 9px;
		border: 0;
		background: var(--accent);
		color: var(--accent-contrast, #fff);
		cursor: pointer;
		flex-shrink: 0;
	}
	.ai-send-btn:disabled {
		opacity: 0.35;
		cursor: default;
	}

	/* Mobile Bottom Sheet & Responsive Layout */
	.rail-scrim,
	.sheet-grabber {
		display: none;
	}

	@media (max-width: 960px) {
		.wb-root {
			overflow-y: auto;
			overflow-x: hidden;
		}
		.wb-bar-wrap {
			padding: 0.5rem 0.6rem 0;
		}
		.wb-bar {
			padding: 0.5rem 0.65rem;
		}
		.history-group {
			padding-left: 0;
			border-left: 0;
		}
		.wb-shell {
			grid-template-columns: 1fr;
			padding: 0.6rem;
			overflow: visible;
		}
		.wb-sidebar {
			border-radius: 16px;
		}
		.row-actions {
			opacity: 1;
			pointer-events: auto;
		}
		.icon-btn,
		.hide-btn,
		.quick-btn,
		.bar-btn,
		.btn-secondary,
		.btn-primary {
			min-height: 36px;
		}
		.icon-btn,
		.hide-btn {
			min-width: 34px;
		}
		.wb-canvas,
		.wb-canvas.with-popup {
			padding: 0.6rem 0.25rem 5rem;
		}
		.rail-scrim {
			display: block;
			position: fixed;
			inset: 0;
			z-index: 19;
			border: 0;
			background: rgba(0, 0, 0, 0.45);
		}
		.additions-popup.is-mobile {
			position: fixed;
			inset: auto 0 0 0;
			top: auto;
			width: 100%;
			max-width: 100%;
			height: 52vh;
			max-height: 85dvh;
			border-radius: 22px 22px 0 0;
			z-index: 20;
			transition: transform 320ms var(--ease-ios), height 320ms var(--ease-ios);
		}
		.additions-popup.is-mobile.sheet-half {
			height: 52vh;
		}
		.additions-popup.is-mobile.sheet-full {
			height: 84dvh;
		}
		.additions-popup.is-mobile.sheet-closed {
			transform: translateY(104%);
			pointer-events: none;
			visibility: hidden;
		}
		.additions-popup.is-mobile .ai-panel {
			min-height: 0;
			max-height: none;
		}
		.sheet-grabber {
			display: grid;
			place-items: center;
			width: 100%;
			height: 26px;
			padding: 0;
			border: 0;
			background: transparent;
			touch-action: none;
			cursor: grab;
			flex-shrink: 0;
		}
		.sheet-grabber span {
			width: 38px;
			height: 5px;
			border-radius: 999px;
			background: color-mix(in srgb, var(--text-secondary) 42%, transparent);
		}
	}

	/* Fidelity & Reduced Motion Overrides */
	:global(:root[data-reduced-motion='true']) .bare-tile,
	:global(:root[data-reduced-motion='true']) .studio-toast,
	:global(:root[data-eco='true']) .bare-tile,
	:global(:root[data-eco='true']) .studio-toast {
		animation: none !important;
		transition: none !important;
	}
	:global(:root[data-eco='true']) .wb-aura,
	:global(:root[data-reduced-motion='true']) .wb-aura {
		background: radial-gradient(circle, color-mix(in srgb, var(--text-secondary) 12%, transparent) 1px, transparent 1px);
		background-size: 22px 22px;
	}
	:global(:root[data-eco='true']) .bare-tile,
	:global(:root[data-lg-solid='true']) .bare-tile {
		backdrop-filter: none;
		-webkit-backdrop-filter: none;
		background: var(--surface-panel);
	}
	@media (prefers-reduced-motion: reduce) {
		.bare-tile,
		.studio-toast {
			animation: none !important;
			transition: none !important;
		}
	}
</style>
