<script lang="ts">
	import { createEventDispatcher, onDestroy } from 'svelte';
	import { tracker, updateTracker } from '$lib/stores/tracker';
	import { bentoHistory, bentoSnapshots, bentoUi, type BentoPanel } from '$lib/stores/bento';
	import type { ComponentProps } from 'svelte';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import SegmentedGlass from './SegmentedGlass.svelte';
	import SettingsPanel from './SettingsPanel.svelte';
	import WidgetMiniPreview, { type WidgetPreviewSize } from './WidgetMiniPreview.svelte';
	import {
		getRegistryEntry,
		DASHBOARD_CATEGORIES,
		NATIVE_WIDGET_REGISTRY,
		needsSetup,
		type WidgetCategory,
		type WidgetRegistryEntry
	} from '$lib/dashboard/registry';
	import { countBlocks, createDashboardDoc, mirrorWidgets } from '$lib/dashboard/doc';
	import {
		addBlock,
		addSection,
		addTab,
		applyTemplate,
		moveTab,
		nudgeBlock,
		removeSavedTemplate,
		removeSection,
		renameSection,
		renameTab,
		resetDashboardHistory,
		restoreSnapshot,
		saveCurrentTabAsTemplate,
		setActiveTab,
		setSectionColumns,
		setTabIcon,
		toggleBlockEnabled,
		toggleBlockLock,
		toggleSectionCollapsed
	} from '$lib/dashboard/actions';
	import { BUILT_IN_TEMPLATES, countEnabledBlocks } from '$lib/dashboard/templates';
	import { getWidgetsForStudyFlow } from '$lib/state/defaults';
	import { glassCue } from '$lib/utils/feedback';
	import type { DashboardTab } from '$lib/types/tracker';

	export let tab: DashboardTab;

	const dispatch = createEventDispatcher<{ done: void }>();

	$: ui = $bentoUi;
	$: railMode = $bentoUi.railMode;
	$: history = $bentoHistory;
	$: snapshots = $bentoSnapshots;
	$: dashboard = $tracker.ui?.dashboard;
	$: savedTemplates = dashboard?.savedTemplates ?? [];
	$: blocks = tab.sections.flatMap((section) => section.blocks);
	$: blockCount = dashboard ? countBlocks(dashboard) : 0;
	// Native widgets are unique document-wide (fixed instance ids), so the Add gate must be too.
	$: existingTypes = new Set(
		(dashboard?.tabs ?? []).flatMap((t) => t.sections.flatMap((s) => s.blocks.map((block) => block.type)))
	);

	let search = '';
	let selectedCategory: 'all' | WidgetCategory = 'all';
	let presetArmed = false;
	let templateName = '';
	let selectedSizes: Record<string, WidgetPreviewSize> = {};

	const SIZE_TO_BLOCK: Record<WidgetPreviewSize, { span: 1 | 2 | 3; height: 'sm' | 'md' | 'lg' }> = {
		'1x1': { span: 1, height: 'sm' },
		'2x1': { span: 2, height: 'md' },
		'2x2': { span: 2, height: 'lg' }
	};

	const PANEL_TABS: Array<{ id: BentoPanel; label: string; icon: 'plus' | 'layers' | 'grid' }> = [
		{ id: 'add', label: 'Widgets', icon: 'plus' },
		{ id: 'layers', label: 'Layers', icon: 'layers' },
		{ id: 'layout', label: 'Layout', icon: 'grid' }
	];
	const PAGE_ICON_OPTIONS: Array<NonNullable<ComponentProps<NavIcon>['name']>> = [
		'home',
		'layers',
		'target',
		'plan',
		'focus',
		'revise',
		'tests',
		'stats',
		'list',
		'grid',
		'reminders',
		'bookmark'
	];
	const PANEL_OPTIONS = PANEL_TABS.map(({ id, label, icon }) => ({ value: id, label, icon }));
	const COLUMN_OPTIONS = [1, 2, 4].map((columns) => ({ value: String(columns), label: String(columns) }));

	const SUGGESTED_TYPES_BY_FLOW: Record<string, string[]> = {
		'focus-log': ['daily-progress', 'subjects', 'weekly-standing', 'custom-card'],
		'planner-routine': ['coaching-schedule', 'up-next', 'due-homework', 'custom-card'],
		'revision-mocks': ['revision-due', 'new-target', 'subjects', 'custom-card'],
		'all-features': ['daily-progress', 'new-target', 'revision-due', 'custom-card']
	};

	function defaultSizeFor(entry: WidgetRegistryEntry): WidgetPreviewSize {
		if (entry.defaultHeight === 'lg') return '2x2';
		if (entry.defaultSpan >= 2) return '2x1';
		return '1x1';
	}

	function sizeOf(entry: WidgetRegistryEntry): WidgetPreviewSize {
		return selectedSizes[entry.type] ?? defaultSizeFor(entry);
	}

	function pickSize(type: string, size: WidgetPreviewSize) {
		selectedSizes = { ...selectedSizes, [type]: size };
		glassCue('thumb');
	}

	$: allEntries = Object.values(NATIVE_WIDGET_REGISTRY) as WidgetRegistryEntry[];
	$: catalog = allEntries.filter((entry) => {
		if (selectedCategory !== 'all' && entry.category !== selectedCategory) return false;
		if (!search.trim()) return true;
		const haystack = `${entry.title} ${entry.eyebrow} ${entry.description} ${entry.category}`.toLowerCase();
		return haystack.includes(search.trim().toLowerCase());
	});

	$: suggestions = (() => {
		if (selectedCategory !== 'all' || search.trim()) return [];
		const flow = $tracker.ui?.studyFlowMode ?? 'all-features';
		const preferred = SUGGESTED_TYPES_BY_FLOW[flow] ?? SUGGESTED_TYPES_BY_FLOW['all-features'];
		const availablePool = allEntries.filter((entry) => canAddEntry(entry, existingTypes));
		const picked: WidgetRegistryEntry[] = [];
		for (const type of preferred) {
			const hit = availablePool.find((entry) => entry.type === type);
			if (hit) picked.push(hit);
		}
		for (const entry of availablePool) {
			if (picked.length >= 4) break;
			if (!picked.some((item) => item.type === entry.type)) picked.push(entry);
		}
		return picked.slice(0, 4);
	})();

	function canAddEntry(entry: WidgetRegistryEntry, used: Set<string>): boolean {
		return entry.multiInstance || !used.has(entry.type);
	}

	function setPanel(panel: BentoPanel) {
		bentoUi.update((state) => ({
			...state,
			panel,
			menu: null,
			railMode: state.railMode === 'minimized' ? 'normal' : state.railMode
		}));
	}

	function closeGallery() {
		bentoUi.update((state) => ({ ...state, railOpen: false, railMode: 'normal', menu: null }));
	}

	function toggleMinimizeGallery() {
		bentoUi.update((state) => ({
			...state,
			railOpen: true,
			railMode: state.railMode === 'minimized' ? 'normal' : 'minimized'
		}));
		glassCue('detent');
	}

	function toggleMaximizeGallery() {
		bentoUi.update((state) => ({
			...state,
			railOpen: true,
			railMode: state.railMode === 'maximized' ? 'normal' : 'maximized'
		}));
		glassCue('detent');
	}

	function announce(message: string) {
		bentoUi.update((state) => ({ ...state, announcement: message }));
	}

	function canAdd(entry: WidgetRegistryEntry): boolean {
		return canAddEntry(entry, existingTypes);
	}

	function add(entry: WidgetRegistryEntry) {
		if (!canAdd(entry)) {
			announce(`${entry.title} is already on the dashboard.`);
			return;
		}
		const chosen = SIZE_TO_BLOCK[sizeOf(entry)];
		const id = addBlock(entry.type, tab.sections[0]?.id, undefined, chosen);
		if (id) {
			glassCue('drop');
			bentoUi.update((state) => ({ ...state, selectedBlockId: id }));
			announce(`${entry.title} added.`);
		}
	}

	/* ---------------------------------------------------------------- *
	 * Unified pointer drag — touch uses a 280ms long-press so list
	 * scrolling never hijacks; mouse arms after moving 6px. Both hand
	 * off a floating ghost to BentoBoard's drop engine.
	 * ---------------------------------------------------------------- */

	const TOUCH_HOLD_MS = 280;
	const TOUCH_MOVE_TOLERANCE = 12;
	const MOUSE_DRAG_THRESHOLD = 6;

	interface HeldCatalog {
		pointerId: number;
		pointerType: string;
		entry: WidgetRegistryEntry;
		cardEl: HTMLElement;
		startX: number;
		startY: number;
		timer: ReturnType<typeof setTimeout> | null;
		armed: boolean;
	}

	let heldCatalog: HeldCatalog | null = null;
	let suppressTap = false;
	let suppressTapTimer: ReturnType<typeof setTimeout> | null = null;

	function detachHeldCatalog() {
		if (heldCatalog?.timer) clearTimeout(heldCatalog.timer);
		heldCatalog = null;
		if (typeof window === 'undefined') return;
		window.removeEventListener('pointermove', onHeldMove);
		window.removeEventListener('pointerup', onHeldEnd);
		window.removeEventListener('pointercancel', onHeldCancel);
		window.removeEventListener('touchmove', onHeldTouchMove);
		window.removeEventListener('contextmenu', onHeldContextMenu);
	}

	function onHeldMove(event: PointerEvent) {
		const held = heldCatalog;
		if (!held || event.pointerId !== held.pointerId || held.armed) return;
		const dist = Math.hypot(event.clientX - held.startX, event.clientY - held.startY);
		if (held.pointerType === 'mouse') {
			if (dist >= MOUSE_DRAG_THRESHOLD) {
				armCatalogDrag(event.clientX, event.clientY);
			}
			return;
		}
		// Let the list scroll: a moving finger is not a hold.
		if (dist > TOUCH_MOVE_TOLERANCE) detachHeldCatalog();
	}

	function onHeldEnd(event: PointerEvent) {
		if (!heldCatalog || event.pointerId !== heldCatalog.pointerId) return;
		detachHeldCatalog();
	}

	function onHeldCancel(event: PointerEvent) {
		if (!heldCatalog || event.pointerId !== heldCatalog.pointerId) return;
		detachHeldCatalog();
	}

	function onHeldTouchMove(event: TouchEvent) {
		if (heldCatalog?.armed) event.preventDefault();
	}

	function onHeldContextMenu(event: Event) {
		event.preventDefault();
	}

	function startCatalogPointerDown(entry: WidgetRegistryEntry, event: PointerEvent) {
		if (event.button > 0 || !canAdd(entry) || heldCatalog) return;
		const target = event.target as HTMLElement | null;
		if (target?.closest('.quick-add-badge, .size-seg, button, input')) return;
		const cardEl = event.currentTarget as HTMLElement;
		heldCatalog = {
			pointerId: event.pointerId,
			pointerType: event.pointerType,
			entry,
			cardEl,
			startX: event.clientX,
			startY: event.clientY,
			timer: null,
			armed: false
		};
		if (event.pointerType !== 'mouse') {
			heldCatalog.timer = setTimeout(() => armCatalogDrag(event.clientX, event.clientY), TOUCH_HOLD_MS);
			window.addEventListener('touchmove', onHeldTouchMove, { passive: false });
			window.addEventListener('contextmenu', onHeldContextMenu);
		}
		window.addEventListener('pointermove', onHeldMove);
		window.addEventListener('pointerup', onHeldEnd);
		window.addEventListener('pointercancel', onHeldCancel);
	}

	function armCatalogDrag(currentX: number, currentY: number) {
		const held = heldCatalog;
		if (!held || held.armed) return;
		held.armed = true;
		heldCatalog = { ...held };
		const rect = held.cardEl.getBoundingClientRect();
		const isTouch = held.pointerType !== 'mouse';
		const sheetLayout = isTouch && window.matchMedia('(max-width: 900px)').matches;

		const ghost = document.createElement('div');
		ghost.className = 'bento-drag-ghost is-catalog';
		ghost.style.width = `${Math.min(Math.max(rect.width, 190), 280)}px`;
		ghost.setAttribute('aria-hidden', 'true');
		const clone = held.cardEl.cloneNode(true) as HTMLElement;
		clone.removeAttribute('tabindex');
		clone.removeAttribute('role');
		ghost.appendChild(clone);

		suppressTap = true;
		if (suppressTapTimer) clearTimeout(suppressTapTimer);
		suppressTapTimer = setTimeout(() => (suppressTap = false), 800);

		const chosen = SIZE_TO_BLOCK[sizeOf(held.entry)];
		const detail = {
			type: held.entry.type,
			span: chosen.span,
			height: chosen.height,
			pointerId: held.pointerId,
			x: isTouch ? held.startX : currentX,
			y: isTouch ? held.startY : currentY,
			offsetX: Math.min(Math.max((isTouch ? held.startX : currentX) - rect.left, 16), rect.width - 16),
			offsetY: Math.min(Math.max((isTouch ? held.startY : currentY) - rect.top, 16), rect.height - 16),
			lift: isTouch ? 54 : 0,
			ghost
		};
		detachHeldCatalog();
		bentoUi.update((state) => ({
			...state,
			railOpen: sheetLayout ? false : state.railOpen,
			drag: { ...state.drag, catalogType: held.entry.type }
		}));
		glassCue('pickup');
		window.dispatchEvent(new CustomEvent('bento:catalog-drag-start', { detail }));
	}

	onDestroy(() => {
		detachHeldCatalog();
		if (suppressTapTimer) clearTimeout(suppressTapTimer);
	});

	function setColumns(sectionId: string, columns: 1 | 2 | 3 | 4) {
		setSectionColumns(sectionId, columns);
		glassCue('detent', { step: Math.min(3, columns) as 1 | 2 | 3 });
	}

	function resetToPreset() {
		if (!presetArmed) {
			presetArmed = true;
			setTimeout(() => (presetArmed = false), 2600);
			return;
		}
		presetArmed = false;
		const state = $tracker;
		if (state.ui.studyFlowMode === 'custom') {
			announce('Custom workspaces have no preset. Use Workspace Builder in Settings to change it.');
			return;
		}
		const widgets = getWidgetsForStudyFlow(state.ui.studyFlowMode);
		updateTracker((draft) => {
			const doc = createDashboardDoc(widgets);
			doc.updatedAt = Date.now();
			draft.ui.dashboard = doc;
			draft.ui.widgets = mirrorWidgets(draft.ui.dashboard);
		});
		resetDashboardHistory();
		glassCue('exit-edit');
		announce('Dashboard reset to your study-flow preset.');
	}

	function labelFor(category: string): string {
		return DASHBOARD_CATEGORIES.find((entry) => entry.id === category)?.label ?? category;
	}

	function saveTemplate() {
		const id = saveCurrentTabAsTemplate(templateName);
		if (!id) return;
		templateName = '';
		glassCue('drop');
		announce('Template saved. Apply it to any view.');
	}

	function applyViewTemplate(id: string, name: string) {
		if (!applyTemplate(id)) return;
		glassCue('detent', { step: 2 });
		announce(`${name} applied. Undo restores the previous layout.`);
	}

	function deleteTemplate(id: string, name: string) {
		removeSavedTemplate(id);
		glassCue('remove');
		announce(`${name} deleted.`);
	}
</script>

<aside class="bento-rail lg-rail" aria-label="Widget Gallery">
	<div class="rail-tabs">
		<div class="drawer-brand">
			<div class="traffic-dots" role="group" aria-label="Gallery window controls">
				<button
					type="button"
					class="traffic-dot is-close"
					title="Close gallery"
					aria-label="Close gallery"
					on:click={closeGallery}
				>
					<i aria-hidden="true">
						<svg viewBox="0 0 10 10" width="7" height="7"><path d="M2.2 2.2l5.6 5.6M7.8 2.2L2.2 7.8" /></svg>
					</i>
				</button>
				<button
					type="button"
					class="traffic-dot is-min"
					title={railMode === 'minimized' ? 'Restore gallery' : 'Minimize gallery to header'}
					aria-label={railMode === 'minimized' ? 'Restore gallery' : 'Minimize gallery'}
					aria-pressed={railMode === 'minimized'}
					on:click={toggleMinimizeGallery}
				>
					<i aria-hidden="true">
						<svg viewBox="0 0 10 10" width="7" height="7"><path d="M1.8 5h6.4" /></svg>
					</i>
				</button>
				<button
					type="button"
					class="traffic-dot is-zoom"
					title={railMode === 'maximized' ? 'Restore gallery size' : 'Maximize gallery'}
					aria-label={railMode === 'maximized' ? 'Restore gallery size' : 'Maximize gallery'}
					aria-pressed={railMode === 'maximized'}
					on:click={toggleMaximizeGallery}
				>
					<i aria-hidden="true">
						{#if railMode === 'maximized'}
							<svg viewBox="0 0 10 10" width="7" height="7"><path d="M3.9 1.4v2.5H1.4M6.1 8.6V6.1h2.5M1.4 3.9l2.7-2.7M8.6 6.1L5.9 8.8" /></svg>
						{:else}
							<svg viewBox="0 0 10 10" width="7" height="7"><path d="M1.4 4V1.4H4M8.6 6V8.6H6M1.4 1.4l2.9 2.9M8.6 8.6L5.7 5.7" /></svg>
						{/if}
					</i>
				</button>
			</div>
			<b>Widget Gallery</b>
		</div>
		<div class="tabs-seg">
			<SegmentedGlass
				ariaLabel="Bento panels"
				value={ui.panel === 'configure' ? 'add' : ui.panel}
				options={PANEL_OPTIONS}
				on:change={(event) => setPanel(event.detail as BentoPanel)}
			/>
		</div>
		<button
			type="button"
			class="rail-close"
			title="Collapse drawer"
			aria-label="Close panel"
			on:click={closeGallery}
		>
			<NavIcon name="chevron-down" size={14} />
		</button>
	</div>

	<div class="rail-body">
		{#if ui.panel === 'configure' && ui.selectedBlockId}
			<div class="rail-scroll">
				<SettingsPanel blockId={ui.selectedBlockId} />
			</div>
		{:else if ui.panel === 'layers'}
			<div class="rail-scroll">
				<div class="panel-section">
					<div class="panel-heading">
						<span class="panel-title">Layers</span>
						<span class="panel-meta">{blocks.length} blocks · {tab.sections.length} sections</span>
					</div>
					{#each tab.sections as section (section.id)}
						<section class="layer-section">
							<header class="layer-head">
								<button type="button" class="icon-btn" title={section.collapsed ? 'Expand section' : 'Collapse section'} on:click={() => toggleSectionCollapsed(section.id)}>
									<span class="chev" class:open={!section.collapsed}><NavIcon name="chevron" size={13} /></span>
								</button>
								<span class="layer-title">{section.title || 'Untitled section'}</span>
								<span class="layer-count">{section.blocks.length}</span>
							</header>
							{#if !section.collapsed}
								{#if !section.blocks.length}
									<p class="empty-note">Empty. Drop a widget here from the Widgets tab.</p>
								{/if}
								{#each section.blocks as block (block.instanceId)}
									<div class="layer-row" class:is-hidden={!block.enabled}>
										<span class="layer-icon"><NavIcon name={(getRegistryEntry(block.type)?.icon ?? 'layers') as ComponentProps<NavIcon>['name']} size={13} /></span>
										<span class="layer-name">{getRegistryEntry(block.type)?.title ?? block.type}</span>
										<span class="layer-badges">
											{#if block.locked}<span title="Locked">L</span>{/if}
											<span title="Span">{block.span}×</span>
										</span>
										<span class="layer-actions">
											<button type="button" class="icon-btn tiny" title="Move up" on:click={() => nudgeBlock(block.instanceId, -1)}><span class="glyph">↑</span></button>
											<button type="button" class="icon-btn tiny" title="Move down" on:click={() => nudgeBlock(block.instanceId, 1)}><span class="glyph">↓</span></button>
											<button type="button" class="icon-btn tiny" title={block.enabled ? 'Hide' : 'Show'} on:click={() => toggleBlockEnabled(block.instanceId)}>
												<NavIcon name={block.enabled ? 'check-circle' : 'circle'} size={13} />
											</button>
											<button type="button" class="icon-btn tiny" title={block.locked ? 'Unlock' : 'Lock'} on:click={() => toggleBlockLock(block.instanceId)}>
												<NavIcon name="lock" size={13} />
											</button>
											<button
												type="button"
												class="icon-btn tiny"
												title="Block settings"
												on:click={() => bentoUi.update((state) => ({ ...state, panel: 'configure', selectedBlockId: block.instanceId }))}
											>
												<NavIcon name="sliders" size={13} />
											</button>
										</span>
									</div>
								{/each}
							{/if}
						</section>
					{/each}
					<button type="button" class="wide-btn" on:click={() => addSection()}>
						<NavIcon name="plus" size={14} /> Add section
					</button>
				</div>
			</div>
		{:else if ui.panel === 'layout'}
			<div class="rail-scroll">
				<div class="panel-section">
					<div class="panel-heading">
						<span class="panel-title">Layout</span>
						<span class="panel-meta">{blockCount}/{24} blocks</span>
					</div>
					{#if blockCount >= 22}
						<p class="soft-cap">Approaching the soft cap of 24 blocks. Layouts stay smooth below it.</p>
					{/if}

					<div class="panel-heading">
						<span class="panel-title">Pages</span>
						<span class="panel-meta">{dashboard?.tabs.length ?? 1} views</span>
					</div>
					<ul class="page-list">
						{#each dashboard?.tabs ?? [] as view, index (view.id)}
							<li class="page-row" class:active={view.id === tab.id}>
								<div class="page-main">
									<button
										type="button"
										class="page-select"
										title="Switch to {view.name}"
										on:click={() => setActiveTab(view.id)}
									>
										<NavIcon name={(view.icon || 'home') as ComponentProps<NavIcon>['name']} size={13} />
										<span>{view.name}</span>
										{#if view.id === tab.id}<em>Current</em>{/if}
									</button>
									<span class="page-actions">
										<button
											type="button"
											class="icon-btn tiny"
											title="Move {view.name} left"
											aria-label="Move {view.name} left"
											disabled={index === 0}
											on:click={() => moveTab(view.id, -1)}
										><span class="glyph" aria-hidden="true">↑</span></button>
										<button
											type="button"
											class="icon-btn tiny"
											title="Move {view.name} right"
											aria-label="Move {view.name} right"
											disabled={index === (dashboard?.tabs.length ?? 1) - 1}
											on:click={() => moveTab(view.id, 1)}
										><span class="glyph" aria-hidden="true">↓</span></button>
									</span>
								</div>
								{#if view.id === tab.id}
									<input
										type="text"
										class="section-name page-name-input"
										value={view.name}
										placeholder="Page name"
										aria-label="Page name"
										on:change={(event) => renameTab(view.id, event.currentTarget.value.trim() || 'Untitled')}
									/>
									<div class="page-icon-row" role="group" aria-label="Page icon">
										{#each PAGE_ICON_OPTIONS as icon (icon)}
											<button
												type="button"
												class="icon-btn tiny page-icon-btn"
												class:active={(view.icon || 'home') === icon}
												title="Use {icon} icon"
												aria-label="Use {icon} icon"
												aria-pressed={(view.icon || 'home') === icon}
												on:click={() => setTabIcon(view.id, icon)}
											>
												<NavIcon name={icon} size={12} />
											</button>
										{/each}
									</div>
								{/if}
							</li>
						{/each}
					</ul>
					<button
						type="button"
						class="wide-btn"
						on:click={() => {
							const id = addTab('New view');
							if (id) {
								glassCue('drop');
								announce('New view added. Blocks you place here stay on this view.');
							}
						}}
					>
						<NavIcon name="plus" size={14} /> Add page
					</button>

					<div class="divider"></div>

					{#each tab.sections as section (section.id)}
						<div class="layout-section">
							<div class="layout-row">
								<input
									type="text"
									class="section-name"
									value={section.title ?? ''}
									placeholder="Section name"
									aria-label="Section name"
									on:change={(event) => renameSection(section.id, event.currentTarget.value)}
								/>
								{#if tab.sections.length > 1}
									<button type="button" class="icon-btn danger" title="Remove section" on:click={() => removeSection(section.id)}>
										<NavIcon name="trash" size={13} />
									</button>
								{/if}
							</div>
							<div class="columns-row">
								<span class="mini-label">Columns</span>
								<div class="columns-seg">
									<SegmentedGlass
										compact
										ariaLabel="Columns for {section.title || 'section'}"
										value={section.columns >= 3 ? '4' : String(section.columns)}
										options={COLUMN_OPTIONS}
										on:change={(event) => setColumns(section.id, Number(event.detail) as 1 | 2 | 3 | 4)}
									/>
								</div>
								<button type="button" class="icon-btn" title={section.collapsed ? 'Expand' : 'Collapse'} on:click={() => toggleSectionCollapsed(section.id)}>
									<span class="chev" class:open={!section.collapsed}><NavIcon name="chevron" size={13} /></span>
								</button>
							</div>
						</div>
					{/each}

					<button type="button" class="wide-btn" on:click={() => addSection()}>
						<NavIcon name="plus" size={14} /> Add section
					</button>

					<div class="divider"></div>
					<div class="panel-heading">
						<span class="panel-title">Snapshots</span>
						<span class="panel-meta">last {history.snapshots.length}/5</span>
					</div>
					{#if snapshots.length}
						<ul class="snapshot-list">
							{#each snapshots as snapshot, index (snapshot.at)}
								<li>
									<span>{new Date(snapshot.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · {countBlocks(snapshot.doc)} blocks</span>
									<button type="button" class="text-btn" on:click={() => restoreSnapshot(index)}>Restore</button>
								</li>
							{/each}
						</ul>
					{:else}
						<p class="empty-note">Snapshots appear after structural edits — add, move or remove blocks.</p>
					{/if}

					<div class="divider"></div>
					<div class="panel-heading">
						<span class="panel-title">Templates</span>
						<span class="panel-meta">{savedTemplates.length} saved</span>
					</div>
					<div class="template-grid">
						{#each BUILT_IN_TEMPLATES as template (template.id)}
							<article class="template-card" style="--tpl-accent: {template.accent}">
								<header class="template-head">
									<span class="template-icon"><NavIcon name={template.icon as ComponentProps<NavIcon>['name']} size={13} /></span>
									<b>{template.name}</b>
									<span class="template-count">{template.blockCount}</span>
								</header>
								<p>{template.description}</p>
								<button type="button" class="text-btn template-apply" on:click={() => applyViewTemplate(template.id, template.name)}>Apply</button>
							</article>
						{/each}
					</div>

					{#if savedTemplates.length}
						<p class="mini-label">Saved by you</p>
						<ul class="template-list">
							{#each savedTemplates as template (template.id)}
								<li>
									<span class="template-saved">
										<span class="template-saved-name">{template.name}</span>
										<small>{template.tabs[0] ? countEnabledBlocks(template.tabs[0]) : 0} blocks</small>
									</span>
									<span class="template-actions">
										<button type="button" class="text-btn" on:click={() => applyViewTemplate(template.id, template.name)}>Apply</button>
										<button
											type="button"
											class="icon-btn tiny danger"
											title="Delete template"
											aria-label="Delete {template.name}"
											on:click={() => deleteTemplate(template.id, template.name)}
										>
											<NavIcon name="trash" size={12} />
										</button>
									</span>
								</li>
							{/each}
						</ul>
					{/if}

					<div class="save-row">
						<input type="text" bind:value={templateName} placeholder="Name this view…" aria-label="Template name" />
						<button type="button" class="save-btn" on:click={saveTemplate}>
							<NavIcon name="save" size={12} /> Save
						</button>
					</div>
					<p class="footnote">Applying a template replaces this view's sections. Undo restores the previous layout.</p>

					<div class="divider"></div>
					<button
						type="button"
						class="wide-btn danger"
						class:armed={presetArmed}
						disabled={$tracker.ui?.studyFlowMode === 'custom'}
						on:click={resetToPreset}
					>
						<NavIcon name="revise" size={14} />
						{presetArmed ? 'Tap again to confirm reset' : 'Reset to study-flow preset'}
					</button>
					<p class="footnote">
						{#if $tracker.ui?.studyFlowMode === 'custom'}
							You're on a custom workspace, so there's no preset to reset to. Use Workspace Builder in Settings to
							redesign it.
						{:else}
							Resetting replaces the current view with the preset for your active study flow. Undo history clears.
						{/if}
					</p>
				</div>
			</div>
		{:else}
			<!-- macOS-style two-pane Widget Gallery -->
			<div class="gallery-shell">
				<nav class="gallery-sidebar" aria-label="Widget categories">
					<label class="search-box">
						<NavIcon name="search" size={13} />
						<input type="search" placeholder="Search Widgets" bind:value={search} aria-label="Search Widgets" />
					</label>

					<div class="cat-list" role="listbox" aria-label="Categories">
						<button
							type="button"
							role="option"
							aria-selected={selectedCategory === 'all'}
							class="cat-item"
							class:active={selectedCategory === 'all'}
							on:click={() => (selectedCategory = 'all')}
						>
							<NavIcon name="grid" size={13} />
							<span>All Widgets</span>
							<small>{allEntries.length}</small>
						</button>
						{#each DASHBOARD_CATEGORIES as category (category.id)}
							{@const count = allEntries.filter((entry) => entry.category === category.id).length}
							{#if count}
								<button
									type="button"
									role="option"
									aria-selected={selectedCategory === category.id}
									class="cat-item"
									class:active={selectedCategory === category.id}
									on:click={() => (selectedCategory = category.id)}
								>
									<NavIcon name={category.id === 'custom' ? 'sparkles' : category.id === 'progress' ? 'focus' : category.id === 'planner' ? 'plan' : category.id === 'revision' ? 'revise' : category.id === 'analytics' ? 'stats' : category.id === 'coaching' ? 'clock' : 'edit'} size={13} />
									<span>{category.label}</span>
									<small>{count}</small>
								</button>
							{/if}
						{/each}
					</div>
				</nav>

				<div class="gallery-main">
					{#if suggestions.length}
						<section class="gallery-section">
							<header class="gallery-sec-head">
								<p class="group-label">Suggestions</p>
								<span>Recommended for your flow</span>
							</header>
							<div class="preview-grid">
								{#each suggestions as entry (entry.type)}
									{@const available = canAdd(entry)}
									{@const variant = sizeOf(entry)}
									<div
										class="catalog-card lg-tile"
										class:is-used={!available}
										class:is-holding={heldCatalog !== null && !heldCatalog.armed && heldCatalog.entry.type === entry.type}
										class:is-lifted={heldCatalog !== null && heldCatalog.armed && heldCatalog.entry.type === entry.type}
										title={available ? 'Drag onto the dashboard or click + to add' : 'Already on the dashboard'}
										on:pointerdown={(event) => startCatalogPointerDown(entry, event)}
										role="button"
										tabindex="0"
										aria-disabled={!available}
										on:click={() => {
											if (suppressTap) return;
											add(entry);
										}}
										on:keydown={(event) => {
											if (event.key === 'Enter' || event.key === ' ') {
												event.preventDefault();
												add(entry);
											}
										}}
									>
										{#if available}
											<button
												type="button"
												class="quick-add-badge"
												title="Quick add {entry.title}"
												aria-label="Add {entry.title}"
												on:pointerdown|stopPropagation
												on:click|stopPropagation={() => add(entry)}
											>
												<NavIcon name="plus" size={12} />
											</button>
										{:else}
											<span class="added-badge" title="On dashboard">
												<NavIcon name="check" size={11} />
											</span>
										{/if}

										<div class="tile-top">
											<span class="catalog-icon"><NavIcon name={entry.icon as ComponentProps<NavIcon>['name']} size={13} /></span>
											<div class="size-seg" role="group" aria-label="{entry.title} size">
												{#each (['1x1', '2x1', '2x2'] as const) as sz}
													<button
														type="button"
														class="size-btn"
														class:active={variant === sz}
														on:pointerdown|stopPropagation
														on:click|stopPropagation={() => pickSize(entry.type, sz)}
													>{sz}</button>
												{/each}
											</div>
										</div>

										<WidgetMiniPreview type={entry.type} size={variant} />

										<div class="catalog-copy">
											<b>{entry.title}</b>
											<p>{entry.description}</p>
										</div>
									</div>
								{/each}
							</div>
						</section>
					{/if}

					{#each DASHBOARD_CATEGORIES as category (category.id)}
						{@const entries = catalog.filter((entry) => entry.category === category.id)}
						{#if entries.length}
							<section class="gallery-section">
								<header class="gallery-sec-head">
									<p class="group-label">{labelFor(category.id)}</p>
									<span>{entries.length}</span>
								</header>
								<div class="preview-grid">
									{#each entries as entry (entry.type)}
										{@const available = canAdd(entry)}
										{@const setup = needsSetup(entry, $tracker)}
										{@const variant = sizeOf(entry)}
										<div
											class="catalog-card lg-tile"
											class:is-used={!available}
											class:is-holding={heldCatalog !== null && !heldCatalog.armed && heldCatalog.entry.type === entry.type}
											class:is-lifted={heldCatalog !== null && heldCatalog.armed && heldCatalog.entry.type === entry.type}
											title={available ? 'Drag onto the dashboard or click + to add' : 'Already on the dashboard'}
											on:pointerdown={(event) => startCatalogPointerDown(entry, event)}
											role="button"
											tabindex="0"
											aria-disabled={!available}
											on:click={() => {
												if (suppressTap) return;
												add(entry);
											}}
											on:keydown={(event) => {
												if (event.key === 'Enter' || event.key === ' ') {
													event.preventDefault();
													add(entry);
												}
											}}
										>
											{#if available}
												<button
													type="button"
													class="quick-add-badge"
													title="Quick add {entry.title}"
													aria-label="Add {entry.title}"
													on:pointerdown|stopPropagation
													on:click|stopPropagation={() => add(entry)}
												>
													<NavIcon name="plus" size={12} />
												</button>
											{:else}
												<span class="added-badge" title="On dashboard">
													<NavIcon name="check" size={11} />
												</span>
											{/if}

											<div class="tile-top">
												<span class="catalog-icon"><NavIcon name={entry.icon as ComponentProps<NavIcon>['name']} size={13} /></span>
												<div class="size-seg" role="group" aria-label="{entry.title} size">
													{#each (['1x1', '2x1', '2x2'] as const) as sz}
														<button
															type="button"
															class="size-btn"
															class:active={variant === sz}
															on:pointerdown|stopPropagation
															on:click|stopPropagation={() => pickSize(entry.type, sz)}
														>{sz}</button>
													{/each}
												</div>
											</div>

											<WidgetMiniPreview type={entry.type} size={variant} />

											<div class="catalog-copy">
												<b>{entry.title}</b>
												<p>{entry.description}</p>
												{#if setup && available}<span class="setup-chip">Needs setup</span>{/if}
											</div>
										</div>
									{/each}
								</div>
							</section>
						{/if}
					{/each}

					{#if !catalog.length}
						<p class="empty-note">No widgets match “{search}”.</p>
					{/if}
				</div>
			</div>
		{/if}
	</div>

	<footer class="drawer-footer">
		<span class="drawer-hint">Drag a widget to place it on the dashboard, or hover &amp; click + to quick-add.</span>
		<button type="button" class="drawer-done-btn" on:click={() => dispatch('done')}>
			<NavIcon name="check" size={13} />
			<span>Done</span>
		</button>
	</footer>
</aside>

<style>
	.bento-rail {
		display: flex;
		flex-direction: column;
		min-height: 0;
		height: 100%;
		border-radius: 18px;
		overflow: hidden;
		box-shadow: 0 -10px 42px -12px rgba(0, 0, 0, 0.35);
	}
	.rail-tabs {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.42rem 0.6rem;
		border-bottom: 1px solid color-mix(in srgb, var(--lg-bevel-border) 70%, transparent);
	}
	.drawer-brand {
		display: flex;
		align-items: center;
		gap: 0.48rem;
		flex: 0 0 auto;
	}
	.traffic-dots {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	.traffic-dot {
		position: relative;
		display: grid;
		place-items: center;
		width: 13px;
		height: 13px;
		padding: 0;
		border: none;
		background: transparent;
		cursor: pointer;
		-webkit-tap-highlight-color: transparent;
	}
	.traffic-dot::after {
		content: '';
		position: absolute;
		inset: -4px;
	}
	.traffic-dot i {
		display: grid;
		place-items: center;
		width: 10px;
		height: 10px;
		border-radius: 999px;
		opacity: 0.85;
		transition: opacity 0.12s ease, filter 0.12s ease;
	}
	.traffic-dot svg {
		opacity: 0;
		stroke: rgba(0, 0, 0, 0.62);
		stroke-width: 1.5;
		stroke-linecap: round;
		fill: none;
		transition: opacity 0.12s ease;
	}
	.traffic-dot.is-close i { background: #ff5f57; }
	.traffic-dot.is-min i { background: #febc2e; }
	.traffic-dot.is-zoom i { background: #28c840; }
	.traffic-dots:hover .traffic-dot svg,
	.traffic-dot:focus-visible svg,
	.traffic-dot[aria-pressed='true'] svg {
		opacity: 1;
	}
	.traffic-dot:hover i {
		opacity: 1;
		filter: brightness(1.06);
	}
	.traffic-dot:active i {
		filter: brightness(0.88);
	}
	.traffic-dot:focus-visible {
		outline: none;
	}
	.traffic-dot:focus-visible i {
		box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 55%, transparent);
	}
	.drawer-brand b {
		font-size: 0.74rem;
		font-weight: 800;
		letter-spacing: -0.01em;
		color: var(--text-primary);
	}
	.tabs-seg {
		flex: 1;
		max-width: 280px;
		min-width: 0;
		margin-left: auto;
	}
	.columns-seg {
		width: 104px;
		flex: 0 0 auto;
	}
	.rail-close {
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		border: 1px solid var(--border-subtle);
		border-radius: 8px;
		background: color-mix(in srgb, var(--surface-panel) 80%, transparent);
		color: var(--text-secondary);
		cursor: pointer;
		flex: 0 0 auto;
	}
	.rail-close:hover {
		color: var(--accent);
		border-color: var(--accent);
	}
	.rail-body {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
		overflow: hidden;
	}
	.rail-scroll {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
	}
	.gallery-shell {
		flex: 1;
		min-height: 0;
		display: grid;
		grid-template-columns: 205px minmax(0, 1fr);
		overflow: hidden;
	}
	.gallery-sidebar {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		padding: 0.65rem;
		border-right: 1px solid color-mix(in srgb, var(--lg-bevel-border) 60%, transparent);
		background: color-mix(in srgb, var(--surface-subtle) 55%, transparent);
		min-height: 0;
		overflow-y: auto;
	}
	.cat-list {
		display: flex;
		flex-direction: column;
		gap: 0.18rem;
	}
	.cat-item {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		width: 100%;
		padding: 0.38rem 0.5rem;
		border-radius: 8px;
		border: 1px solid transparent;
		background: transparent;
		color: var(--text-secondary);
		font-size: 0.72rem;
		font-weight: 700;
		text-align: left;
		cursor: pointer;
		transition: background-color 0.13s ease, color 0.13s ease, border-color 0.13s ease;
	}
	.cat-item:hover {
		background: color-mix(in srgb, var(--accent) 8%, transparent);
		color: var(--text-primary);
	}
	.cat-item.active {
		background: color-mix(in srgb, var(--accent) 16%, transparent);
		border-color: color-mix(in srgb, var(--accent) 32%, transparent);
		color: var(--accent);
		font-weight: 800;
	}
	.cat-item span {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.cat-item small {
		font-size: 0.62rem;
		opacity: 0.7;
	}
	.gallery-main {
		flex: 1;
		min-width: 0;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 0.7rem 0.85rem;
		display: flex;
		flex-direction: column;
		gap: 0.95rem;
	}
	.gallery-section {
		display: grid;
		gap: 0.45rem;
	}
	.gallery-sec-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.4rem;
	}
	.gallery-sec-head span {
		font-size: 0.62rem;
		color: var(--text-secondary);
		opacity: 0.75;
	}
	.preview-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(192px, 1fr));
		gap: 0.6rem;
	}
	.panel-section {
		display: flex;
		flex-direction: column;
		gap: 0.65rem;
		padding: 0.75rem;
	}
	.panel-heading {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.4rem;
	}
	.panel-title {
		font-size: 0.78rem;
		font-weight: 800;
		letter-spacing: 0.02em;
	}
	.panel-meta {
		font-size: 0.66rem;
		color: var(--text-secondary);
		opacity: 0.8;
	}
	.search-box {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.38rem 0.5rem;
		border-radius: 9px;
		border: 1px solid var(--border-subtle);
		background: color-mix(in srgb, var(--surface-canvas) 65%, transparent);
		color: var(--text-secondary);
	}
	.search-box input {
		flex: 1;
		min-width: 0;
		border: none;
		background: transparent;
		color: var(--text-primary);
		font-size: 0.74rem;
		outline: none;
	}
	.group-label {
		margin: 0;
		font-size: 0.64rem;
		font-weight: 800;
		letter-spacing: 0.09em;
		text-transform: uppercase;
		color: var(--text-secondary);
		opacity: 0.85;
	}
	.catalog-card {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
		padding: 0.6rem;
		border-radius: 13px;
		border: 1px solid var(--border-subtle);
		background: color-mix(in srgb, var(--surface-panel) 75%, transparent);
		cursor: grab;
		-webkit-touch-callout: none;
		-webkit-user-select: none;
		user-select: none;
		transition: border-color 0.14s ease, transform 0.14s ease, background-color 0.14s ease, box-shadow 0.14s ease;
	}
	.catalog-card:hover {
		border-color: color-mix(in srgb, var(--accent) 45%, var(--border-subtle));
		background: color-mix(in srgb, var(--accent) 6%, var(--surface-panel));
		box-shadow: 0 8px 22px -12px rgba(0, 0, 0, 0.3);
	}
	.catalog-card:active {
		cursor: grabbing;
		transform: scale(0.985);
	}
	.catalog-card.is-holding {
		transform: scale(0.97);
		border-color: color-mix(in srgb, var(--accent) 40%, var(--border-subtle));
		background: color-mix(in srgb, var(--accent) 8%, transparent);
	}
	.catalog-card.is-lifted {
		border-color: color-mix(in srgb, var(--accent) 60%, var(--border-subtle));
		background: color-mix(in srgb, var(--accent) 12%, transparent);
		transform: scale(1.03);
	}
	.catalog-card:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 1px;
	}
	.catalog-card.is-used {
		opacity: 0.56;
		cursor: default;
	}
	.quick-add-badge,
	.added-badge {
		position: absolute;
		top: -6px;
		left: -6px;
		z-index: 3;
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		border-radius: 999px;
		border: 1px solid color-mix(in srgb, var(--accent) 50%, transparent);
		background: var(--accent);
		color: var(--accent-contrast, #ffffff);
		box-shadow: 0 4px 12px color-mix(in srgb, var(--accent) 40%, transparent);
	}
	.quick-add-badge {
		cursor: pointer;
		opacity: 0;
		transform: scale(0.84);
		transition: opacity 0.14s ease, transform 0.14s ease;
	}
	.catalog-card:hover .quick-add-badge,
	.catalog-card:focus-within .quick-add-badge,
	.quick-add-badge:focus-visible {
		opacity: 1;
		transform: scale(1);
	}
	@media (hover: none) {
		.quick-add-badge {
			opacity: 1;
			transform: scale(1);
		}
	}
	.added-badge {
		background: var(--surface-panel);
		border-color: var(--border-subtle);
		color: var(--text-secondary);
		box-shadow: none;
	}
	.tile-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.35rem;
	}
	.catalog-icon {
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		flex: 0 0 22px;
		border-radius: 6px;
		color: var(--accent);
		background: color-mix(in srgb, var(--accent) 12%, transparent);
		border: 1px solid color-mix(in srgb, var(--accent) 22%, transparent);
	}
	.size-seg {
		display: inline-flex;
		align-items: center;
		gap: 1px;
		padding: 2px;
		border-radius: 7px;
		background: var(--surface-subtle);
		border: 1px solid var(--border-subtle);
	}
	.size-btn {
		border: none;
		background: transparent;
		color: var(--text-secondary);
		font-size: 0.58rem;
		font-weight: 800;
		padding: 0.12rem 0.32rem;
		border-radius: 5px;
		cursor: pointer;
	}
	.size-btn.active {
		background: var(--accent);
		color: var(--accent-contrast, #ffffff);
	}
	.catalog-copy {
		min-width: 0;
		display: grid;
		gap: 0.12rem;
	}
	.catalog-copy b {
		font-size: 0.74rem;
		font-weight: 750;
		color: var(--text-primary);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.catalog-copy p {
		margin: 0;
		font-size: 0.65rem;
		line-height: 1.3;
		color: var(--text-secondary);
		display: -webkit-box;
		line-clamp: 2;
		-webkit-line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.setup-chip {
		justify-self: start;
		margin-top: 0.12rem;
		font-size: 0.58rem;
		font-weight: 800;
		padding: 0.08rem 0.34rem;
		border-radius: 999px;
		color: #f59e0b;
		background: rgba(245, 158, 11, 0.13);
		border: 1px solid rgba(245, 158, 11, 0.35);
	}
	.drawer-footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		padding: 0.48rem 0.75rem;
		border-top: 1px solid color-mix(in srgb, var(--lg-bevel-border) 70%, transparent);
		background: color-mix(in srgb, var(--surface-panel) 84%, transparent);
		flex-shrink: 0;
	}
	.drawer-hint {
		font-size: 0.68rem;
		color: var(--text-secondary);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.drawer-done-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.32rem;
		padding: 0.36rem 0.85rem;
		border-radius: 9px;
		border: none;
		background: var(--accent);
		color: var(--accent-contrast, #ffffff);
		font-size: 0.74rem;
		font-weight: 800;
		cursor: pointer;
		flex-shrink: 0;
		box-shadow: 0 4px 14px color-mix(in srgb, var(--accent) 35%, transparent);
	}
	.drawer-done-btn:hover {
		filter: brightness(1.08);
	}
	.layer-section {
		display: grid;
		gap: 0.15rem;
		padding: 0.35rem;
		border-radius: 10px;
		border: 1px solid color-mix(in srgb, var(--border-subtle) 70%, transparent);
	}
	.layer-head {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.15rem 0.2rem;
	}
	.layer-title {
		flex: 1;
		font-size: 0.72rem;
		font-weight: 800;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.layer-count {
		font-size: 0.64rem;
		color: var(--text-secondary);
		opacity: 0.8;
	}
	.layer-row {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.28rem 0.3rem;
		border-radius: 7px;
		font-size: 0.72rem;
	}
	.layer-row:hover {
		background: color-mix(in srgb, var(--accent) 7%, transparent);
	}
	.layer-row.is-hidden {
		opacity: 0.5;
	}
	.layer-icon {
		color: var(--accent);
		display: grid;
		place-items: center;
	}
	.layer-name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.layer-badges {
		display: flex;
		gap: 0.18rem;
		font-size: 0.6rem;
		color: var(--text-secondary);
		opacity: 0.85;
	}
	.layer-actions {
		display: flex;
		gap: 0.05rem;
	}
	.icon-btn {
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		border-radius: 6px;
		border: 1px solid transparent;
		background: transparent;
		color: var(--text-secondary);
		cursor: pointer;
		transition: color 0.12s ease, border-color 0.12s ease;
	}
	.icon-btn.tiny {
		width: 21px;
		height: 21px;
	}
	.icon-btn:hover {
		color: var(--accent);
		border-color: color-mix(in srgb, var(--accent) 35%, var(--border-subtle));
	}
	.icon-btn.danger:hover {
		color: var(--danger, #ef4444);
		border-color: color-mix(in srgb, var(--danger, #ef4444) 40%, var(--border-subtle));
	}
	.glyph {
		font-size: 0.72rem;
		font-weight: 800;
		line-height: 1;
	}
	.chev {
		display: grid;
		place-items: center;
		transition: transform 0.16s ease;
	}
	.chev.open {
		transform: rotate(90deg);
	}
	.page-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.35rem;
	}
	.page-row {
		display: grid;
		gap: 0.3rem;
		padding: 0.35rem 0.4rem;
		border-radius: 10px;
		border: 1px solid color-mix(in srgb, var(--border-subtle) 70%, transparent);
		background: color-mix(in srgb, var(--text-secondary) 4%, transparent);
	}
	.page-row.active {
		border-color: color-mix(in srgb, var(--accent) 38%, var(--border-subtle));
		background: color-mix(in srgb, var(--accent) 7%, transparent);
	}
	.page-main {
		display: flex;
		align-items: center;
		gap: 0.25rem;
	}
	.page-select {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		flex: 1;
		min-width: 0;
		padding: 0.2rem 0.25rem;
		border: 0;
		border-radius: 6px;
		background: transparent;
		color: var(--text-secondary);
		font-family: inherit;
		font-size: 0.72rem;
		font-weight: 700;
		text-align: left;
		cursor: pointer;
	}
	.page-select:hover {
		color: var(--text-primary);
	}
	.page-row.active .page-select {
		color: var(--accent);
	}
	.page-select span {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.page-select em {
		font-style: normal;
		font-size: 0.58rem;
		font-weight: 800;
		padding: 0.05rem 0.3rem;
		border-radius: 99px;
		background: color-mix(in srgb, var(--accent) 15%, transparent);
		color: var(--accent);
	}
	.page-actions {
		display: flex;
		gap: 0.08rem;
		flex-shrink: 0;
	}
	.icon-btn:disabled {
		opacity: 0.35;
		cursor: default;
	}
	.page-name-input {
		width: 100%;
		font-size: 0.72rem;
		background: color-mix(in srgb, var(--surface-panel) 65%, transparent);
	}
	.page-icon-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.18rem;
	}
	.page-icon-btn.active {
		color: var(--accent);
		border-color: color-mix(in srgb, var(--accent) 45%, var(--border-subtle));
		background: color-mix(in srgb, var(--accent) 12%, transparent);
	}
	.layout-section {
		display: grid;
		gap: 0.3rem;
		padding: 0.45rem;
		border-radius: 10px;
		border: 1px solid color-mix(in srgb, var(--border-subtle) 70%, transparent);
	}
	.layout-row {
		display: flex;
		align-items: center;
		gap: 0.3rem;
	}
	.section-name {
		flex: 1;
		min-width: 0;
		padding: 0.34rem 0.42rem;
		border-radius: 7px;
		border: 1px solid transparent;
		background: transparent;
		color: var(--text-primary);
		font-size: 0.74rem;
		font-weight: 700;
	}
	.section-name:hover {
		border-color: var(--border-subtle);
	}
	.section-name:focus {
		outline: none;
		border-color: var(--accent);
		background: color-mix(in srgb, var(--surface-canvas) 65%, transparent);
	}
	.columns-row {
		display: flex;
		align-items: center;
		gap: 0.4rem;
	}
	.mini-label {
		font-size: 0.64rem;
		color: var(--text-secondary);
		font-weight: 700;
	}
	.wide-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.35rem;
		width: 100%;
		padding: 0.5rem;
		border-radius: 9px;
		border: 1px dashed color-mix(in srgb, var(--accent) 35%, var(--border-subtle));
		background: transparent;
		color: var(--text-secondary);
		font-size: 0.74rem;
		font-weight: 700;
		cursor: pointer;
	}
	.wide-btn:hover {
		color: var(--accent);
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 7%, transparent);
	}
	.wide-btn.danger:hover,
	.wide-btn.armed {
		color: var(--danger, #ef4444);
		border-color: var(--danger, #ef4444);
		background: color-mix(in srgb, var(--danger, #ef4444) 8%, transparent);
	}
	.snapshot-list,
	.template-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 0.2rem;
	}
	.snapshot-list li,
	.template-list li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.4rem;
		padding: 0.34rem 0.4rem;
		border-radius: 8px;
		font-size: 0.7rem;
		background: color-mix(in srgb, var(--text-secondary) 6%, transparent);
	}
	.template-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
		gap: 0.45rem;
	}
	.template-card {
		display: grid;
		gap: 0.3rem;
		padding: 0.5rem 0.55rem;
		border-radius: 10px;
		border: 1px solid color-mix(in srgb, var(--tpl-accent, var(--accent)) 26%, var(--border-subtle));
		background: color-mix(in srgb, var(--tpl-accent, var(--accent)) 5%, transparent);
	}
	.template-head {
		display: flex;
		align-items: center;
		gap: 0.35rem;
	}
	.template-icon {
		display: grid;
		place-items: center;
		width: 20px;
		height: 20px;
		flex: 0 0 20px;
		border-radius: 6px;
		color: var(--tpl-accent, var(--accent));
		background: color-mix(in srgb, var(--tpl-accent, var(--accent)) 14%, transparent);
	}
	.template-head b {
		flex: 1;
		min-width: 0;
		font-size: 0.73rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.template-count {
		font-size: 0.6rem;
		font-weight: 800;
		padding: 0.06rem 0.34rem;
		border-radius: 999px;
		border: 1px solid color-mix(in srgb, var(--tpl-accent, var(--accent)) 35%, var(--border-subtle));
		color: var(--text-secondary);
	}
	.template-card p {
		margin: 0;
		font-size: 0.65rem;
		line-height: 1.4;
		color: var(--text-secondary);
	}
	.template-apply {
		justify-self: start;
		padding: 0.1rem 0;
	}
	.template-saved {
		display: grid;
		min-width: 0;
	}
	.template-saved-name {
		font-size: 0.7rem;
		font-weight: 700;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.template-saved small {
		font-size: 0.6rem;
		color: var(--text-secondary);
		opacity: 0.8;
	}
	.template-actions {
		display: flex;
		align-items: center;
		gap: 0.15rem;
	}
	.save-row {
		display: flex;
		gap: 0.3rem;
	}
	.save-row input {
		flex: 1;
		min-width: 0;
		padding: 0.4rem 0.48rem;
		border-radius: 8px;
		border: 1px solid var(--border-subtle);
		background: color-mix(in srgb, var(--surface-canvas) 60%, transparent);
		color: var(--text-primary);
		font-size: 0.72rem;
	}
	.save-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		padding: 0.4rem 0.55rem;
		border-radius: 8px;
		border: 1px solid color-mix(in srgb, var(--accent) 35%, var(--border-subtle));
		background: color-mix(in srgb, var(--accent) 10%, transparent);
		color: var(--accent);
		font-size: 0.68rem;
		font-weight: 800;
		cursor: pointer;
	}
	.text-btn {
		border: none;
		background: transparent;
		color: var(--accent);
		font-size: 0.68rem;
		font-weight: 800;
		cursor: pointer;
	}
	.text-btn:hover {
		text-decoration: underline;
	}
	.empty-note {
		margin: 0;
		font-size: 0.7rem;
		color: var(--text-secondary);
		line-height: 1.45;
		padding: 0.45rem 0.5rem;
		border: 1px dashed var(--border-subtle);
		border-radius: 8px;
	}
	.soft-cap {
		margin: 0;
		font-size: 0.68rem;
		color: #f59e0b;
		line-height: 1.4;
	}
	.footnote {
		margin: 0;
		font-size: 0.64rem;
		line-height: 1.4;
		color: var(--text-secondary);
		opacity: 0.75;
	}
	.divider {
		height: 1px;
		background: color-mix(in srgb, var(--border-subtle) 55%, transparent);
	}
	@media (max-width: 900px) {
		.bento-rail {
			border-radius: 18px 18px 0 0;
			max-height: 100%;
		}
		.drawer-brand {
			display: none;
		}
		.tabs-seg {
			max-width: none;
			margin-left: 0;
		}
		.gallery-shell {
			grid-template-columns: minmax(0, 1fr);
			grid-template-rows: auto minmax(0, 1fr);
		}
		.gallery-sidebar {
			border-right: none;
			border-bottom: 1px solid color-mix(in srgb, var(--lg-bevel-border) 60%, transparent);
			overflow-y: visible;
			padding: 0.5rem 0.6rem;
		}
		.cat-list {
			flex-direction: row;
			overflow-x: auto;
			scrollbar-width: none;
			gap: 0.3rem;
		}
		.cat-list::-webkit-scrollbar {
			display: none;
		}
		.cat-item {
			width: auto;
			flex: 0 0 auto;
			padding: 0.3rem 0.55rem;
		}
		.preview-grid {
			grid-template-columns: repeat(auto-fill, minmax(156px, 1fr));
		}
		.drawer-footer {
			padding-bottom: calc(0.48rem + env(safe-area-inset-bottom, 0px));
		}
		.drawer-hint {
			display: none;
		}
		.drawer-done-btn {
			margin-left: auto;
		}
	}
</style>
