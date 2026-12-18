<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import type { ComponentProps } from 'svelte';
	import { tracker, customizingHome, flushSave } from '$lib/stores/tracker';
	import { bentoConflict, bentoHistory, bentoUi } from '$lib/stores/bento';
	import { countBlocks, findBlock } from '$lib/dashboard/doc';
	import {
		addTab,
		adoptRemoteDashboard,
		redoDashboard,
		removeTab,
		resetDashboardHistory,
		setActiveTab,
		undoDashboard
	} from '$lib/dashboard/actions';
	import { glassCue } from '$lib/utils/feedback';
	import { glassSheen, prefersReducedMotion } from '$lib/dashboard/spring';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import BentoBoard from './BentoBoard.svelte';

	type SheetDetent = 'closed' | 'half' | 'full';

	let isMobile = false;
	let pillEl: HTMLButtonElement | null = null;
	let toolbarEl: HTMLElement | null = null;
	let morphPending = false;
	let toastMessage = '';
	let toastUndoable = false;
	let toastTimer: ReturnType<typeof setTimeout> | undefined;
	let lastAnnouncement = '';
	let exiting = false;
	let sheetDetent: SheetDetent = 'closed';
	let sheetEl: HTMLElement | null = null;
	let scrimEl: HTMLElement | null = null;
	let sheetDrag: { startY: number; detent: SheetDetent; raw: number; startTime: number } | null = null;
	let viewTabsEl: HTMLElement | null = null;
	let thumbStyle = 'opacity: 0';
	let boardHostEl: HTMLElement | null = null;
	let prevTabIndex = -1;
	let islandTop = 0;
	let islandFrame = 0;

	$: dashboard = $tracker.ui?.dashboard;
	$: activeTab = dashboard ? dashboard.tabs.find((tab) => tab.id === dashboard.activeTabId) ?? dashboard.tabs[0] : undefined;
	$: editing = $customizingHome;
	$: blockCount = dashboard ? countBlocks(dashboard) : 0;
	$: menuBlock = $bentoUi.menu && dashboard ? findBlock(dashboard, $bentoUi.menu.blockId) : undefined;
	$: historyState = $bentoHistory;
	$: railOpen = $bentoUi.railOpen;
	$: railMode = $bentoUi.railMode;
	$: railHeight = $bentoUi.railHeight;
	$: desktopRailStyle = !isMobile && railOpen && railMode === 'normal' && railHeight ? `height: ${railHeight}px` : '';
	$: conflictNotice = $bentoConflict;

	// Mirror announcements into a visible, self-dismissing toast so sighted
	// users get the same feedback the screen reader receives.
	$: if ($bentoUi.announcement !== lastAnnouncement) {
		lastAnnouncement = $bentoUi.announcement;
		showToast(lastAnnouncement);
	}
	$: syncEditingBodyClass(editing);
	$: if (isMobile) {
		if (railOpen && sheetDetent === 'closed') sheetDetent = 'half';
		else if (!railOpen && sheetDetent !== 'closed') sheetDetent = 'closed';
	}
	$: if (activeTab) {
		tick().then(measureViewThumb);
	}
	$: if (toastMessage) positionIsland();
	// Directional cross-fade whenever the active view actually changes.
	$: if (dashboard && activeTab) {
		const index = dashboard.tabs.findIndex((tab) => tab.id === activeTab.id);
		if (index !== -1) {
			if (prevTabIndex !== -1 && index !== prevTabIndex) {
				const direction = index > prevTabIndex ? 1 : -1;
				tick().then(() => animateBoardSwap(direction));
			}
			prevTabIndex = index;
		}
	}

	function positionIsland() {
		cancelAnimationFrame(islandFrame);
		islandFrame = requestAnimationFrame(() => {
			const rect = toolbarEl?.getBoundingClientRect();
			// Clamp: the studio can still be smooth-scrolling into place when the
			// first announcement lands, which would read as a viewport-height offset.
			islandTop = Math.min(Math.max(12, (rect?.bottom ?? 48) + 10), 150);
		});
	}

	function syncEditingBodyClass(active: boolean) {
		if (typeof document === 'undefined') return;
		document.body.classList.toggle('bento-customizing', active);
	}

	onMount(() => {
		const query = window.matchMedia('(max-width: 900px)');
		const sync = () => (isMobile = query.matches);
		sync();
		query.addEventListener('change', sync);
		loadRailHeight();
		return () => query.removeEventListener('change', sync);
	});

	onDestroy(() => {
		if (toastTimer) clearTimeout(toastTimer);
		if (typeof window !== 'undefined') cancelAnimationFrame(islandFrame);
		if (typeof window !== 'undefined') {
			window.removeEventListener('pointermove', onSheetGrabberMove);
			window.removeEventListener('pointerup', onSheetGrabberUp);
			window.removeEventListener('pointercancel', onSheetGrabberUp);
			window.removeEventListener('pointermove', onRailResizeMove);
			window.removeEventListener('pointerup', onRailResizeUp);
			window.removeEventListener('pointercancel', onRailResizeUp);
		}
		if (typeof document !== 'undefined') {
			document.body.classList.remove('bento-customizing');
			document.body.classList.remove('bento-rail-resizing');
		}
		bentoConflict.set(null);
		if ($customizingHome) {
			customizingHome.set(false);
			resetDashboardHistory();
		}
	});

	function announce(message: string) {
		bentoUi.update((state) => ({ ...state, announcement: message }));
	}

	/** Announcements that represent a destructive or layout change worth an Undo. */
	function isUndoableAnnouncement(message: string): boolean {
		if (!message) return false;
		const layoutActions = [
			'Block moved.',
			'Block removed.',
			'Block duplicated.',
			'Moved to ',
			'View removed.',
			'New view added.',
			'Loaded the other device',
			'Width set to ',
			'Size set to ',
			'Height set to '
		];
		return (
			layoutActions.some((prefix) => message.startsWith(prefix)) ||
			message.endsWith(' added.') ||
			message.includes('Undo restores')
		);
	}

	function showToast(message: string) {
		if (toastTimer) clearTimeout(toastTimer);
		toastTimer = undefined;
		toastMessage = message;
		toastUndoable = !!message && isUndoableAnnouncement(message) && $bentoHistory.canUndo;
		if (message) {
			toastTimer = setTimeout(
				() => {
					toastMessage = '';
					toastUndoable = false;
				},
				// Undoable toasts get longer on screen so the pill is reachable.
				toastUndoable ? 4400 : 2800
			);
		}
	}

	function onToastUndo() {
		if (toastTimer) {
			clearTimeout(toastTimer);
			toastTimer = undefined;
		}
		if (!undoDashboard()) return;
		glassCue('detent');
		announce('Undone.');
		lastAnnouncement = 'Undone.';
		showToast('Undone.');
	}

	function measureViewThumb() {
		const active = viewTabsEl?.querySelector<HTMLElement>('.view-tab.active, .view-tab-btn.active');
		if (!active) {
			thumbStyle = 'opacity: 0';
			return;
		}
		thumbStyle = `opacity: 1; transform: translate(${active.offsetLeft}px, ${active.offsetTop}px); width: ${active.offsetWidth}px; height: ${active.offsetHeight}px`;
	}

	function watchViewTabs(node: HTMLElement) {
		const observer = new ResizeObserver(() => measureViewThumb());
		observer.observe(node);
		node.querySelectorAll('.view-tab, .view-tab-btn').forEach((tab) => observer.observe(tab));
		return {
			destroy() {
				observer.disconnect();
			}
		};
	}

	function animateBoardSwap(direction: 1 | -1) {
		if (prefersReducedMotion()) return;
		if (document.documentElement.getAttribute('data-eco') === 'true') return;
		const board = boardHostEl?.querySelector<HTMLElement>('.bento-board');
		if (!board) return;
		board.animate(
			[
				{ opacity: 0.72, transform: `translateX(${direction * 10}px)` },
				{ opacity: 1, transform: 'none' }
			],
			{ duration: 180, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }
		);
	}

	const RAIL_HEIGHT_KEY = 'btracker_bento_rail_height';
	const RAIL_MIN_HEIGHT = 280;
	const RAIL_TOP_CLEARANCE = 140;

	function railHeightBounds() {
		const vh = window.innerHeight;
		const max = Math.max(220, Math.min(vh - RAIL_TOP_CLEARANCE, 820));
		const min = Math.min(RAIL_MIN_HEIGHT, max);
		return { min, max };
	}

	function railShellHeight(): number {
		return sheetEl?.getBoundingClientRect().height ?? RAIL_MIN_HEIGHT;
	}

	function setRailHeight(height: number, persist = false) {
		const { min, max } = railHeightBounds();
		const next = Math.round(Math.min(max, Math.max(min, height)));
		bentoUi.update((state) => ({ ...state, railMode: 'normal', railHeight: next }));
		if (persist) {
			try {
				localStorage.setItem(RAIL_HEIGHT_KEY, String(next));
			} catch {}
		}
	}

	function loadRailHeight() {
		try {
			const raw = localStorage.getItem(RAIL_HEIGHT_KEY);
			if (!raw) return;
			const parsed = Number(raw);
			if (!Number.isFinite(parsed)) return;
			const { min, max } = railHeightBounds();
			bentoUi.update((state) => ({
				...state,
				railHeight: Math.round(Math.min(max, Math.max(min, parsed)))
			}));
		} catch {}
	}

	let railResize: { pointerId: number; startY: number; startHeight: number } | null = null;

	function onRailResizeDown(event: PointerEvent) {
		if (isMobile || event.button > 0) return;
		const height = railShellHeight();
		if (!height) return;
		event.preventDefault();
		railResize = { pointerId: event.pointerId, startY: event.clientY, startHeight: height };
		(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
		window.addEventListener('pointermove', onRailResizeMove);
		window.addEventListener('pointerup', onRailResizeUp);
		window.addEventListener('pointercancel', onRailResizeUp);
		document.body.classList.add('bento-rail-resizing');
	}

	function onRailResizeMove(event: PointerEvent) {
		const drag = railResize;
		if (!drag || event.pointerId !== drag.pointerId) return;
		setRailHeight(drag.startHeight + (drag.startY - event.clientY));
	}

	function onRailResizeUp(event: PointerEvent) {
		const drag = railResize;
		if (!drag || event.pointerId !== drag.pointerId) return;
		railResize = null;
		window.removeEventListener('pointermove', onRailResizeMove);
		window.removeEventListener('pointerup', onRailResizeUp);
		window.removeEventListener('pointercancel', onRailResizeUp);
		document.body.classList.remove('bento-rail-resizing');
		const height = $bentoUi.railHeight;
		if (height) {
			try {
				localStorage.setItem(RAIL_HEIGHT_KEY, String(height));
			} catch {}
		}
		glassCue('detent');
	}

	function onRailResizeKey(event: KeyboardEvent) {
		if (isMobile) return;
		const step = event.shiftKey ? 64 : 24;
		const base = railMode === 'normal' && railHeight ? railHeight : railShellHeight();
		let next: number;
		if (event.key === 'ArrowUp') next = base + step;
		else if (event.key === 'ArrowDown') next = base - step;
		else if (event.key === 'Home') next = railHeightBounds().min;
		else if (event.key === 'End') next = railHeightBounds().max;
		else return;
		event.preventDefault();
		setRailHeight(next, true);
		glassCue('detent');
	}

	function resetRailHeight() {
		bentoUi.update((state) => ({ ...state, railMode: 'normal', railHeight: null }));
		try {
			localStorage.removeItem(RAIL_HEIGHT_KEY);
		} catch {}
		glassCue('detent');
	}

	function setSheetDetent(next: SheetDetent) {
		sheetDetent = next;
		bentoUi.update((state) => ({ ...state, railOpen: next !== 'closed' }));
	}

	function closeSheet() {
		setSheetDetent('closed');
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
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		window.addEventListener('pointermove', onSheetGrabberMove, { passive: false });
		window.addEventListener('pointerup', onSheetGrabberUp);
		window.addEventListener('pointercancel', onSheetGrabberUp);
	}

	function onSheetGrabberMove(event: PointerEvent) {
		if (!sheetDrag || !sheetEl) return;
		event.preventDefault();
		const raw = event.clientY - sheetDrag.startY;
		// Asymptotic rubber-band: upward pulls bleed off toward a 48px ceiling,
		// while downward travel follows the finger for dismissal.
		const shift = raw < 0 ? -48 * (1 - Math.exp(raw / 90)) : raw;
		// Keep the full travel so a slow deliberate drag can still cross the -64px detent.
		sheetDrag.raw = raw;
		sheetEl.style.transform = `translateY(${shift}px)`;
		if (scrimEl) {
			const progress = Math.min(1, Math.max(0, 1 - shift / 240));
			scrimEl.style.opacity = String(progress);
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
			// Quick tap on the grabber bounces between the half and full detents.
			setSheetDetent(drag.detent === 'half' ? 'full' : 'half');
			glassCue('detent');
			return;
		}
		const velocity = raw / Math.max(1, elapsed);
		if (drag.detent === 'full') {
			setSheetDetent(raw > 96 || velocity > 0.5 ? 'half' : 'full');
			return;
		}
		if (raw < -64 || velocity < -0.5) setSheetDetent('full');
		else if (raw > 72 || velocity > 0.5) closeSheet();
		else setSheetDetent('half');
	}

	async function enterEdit() {
		const rect = pillEl?.getBoundingClientRect();
		bentoUi.update((state) => ({
			...state,
			origin: rect ? { x: rect.x, y: rect.y, w: rect.width, h: rect.height } : null,
			panel: 'add',
			// On phones the rail is a bottom sheet — don't cover the board immediately.
			railOpen: !isMobile,
			railMode: 'normal',
			menu: null
		}));
		customizingHome.set(true);
		glassCue('enter-edit');
		announce('Editing dashboard. Add and arrange blocks, then press Done.');
		morphPending = true;
		await tick();
		playMorph();
		const studioEl = document.querySelector<HTMLElement>('.studio');
		if (studioEl) {
			const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
			studioEl.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' });
		}
	}

	function playMorph() {
		if (!morphPending || !toolbarEl || !$bentoUi.origin) {
			morphPending = false;
			return;
		}
		morphPending = false;
		if (prefersReducedMotion()) return;
		const origin = $bentoUi.origin;
		const target = toolbarEl.getBoundingClientRect();
		const dx = origin.x + origin.w / 2 - (target.x + target.width / 2);
		const dy = origin.y + origin.h / 2 - (target.y + target.height / 2);
		const scaleX = Math.max(0.4, origin.w / Math.max(1, target.width));
		const scaleY = Math.max(0.4, origin.h / Math.max(1, target.height));
		toolbarEl.animate(
			[
				{ transform: `translate(${dx}px, ${dy}px) scale(${scaleX}, ${scaleY})`, opacity: 0.35, borderRadius: '999px' },
				{ transform: 'none', opacity: 1, borderRadius: '16px' }
			],
			{ duration: 320, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
		);
	}

	async function playExitMorph() {
		const origin = $bentoUi.origin;
		if (!toolbarEl || !origin || prefersReducedMotion()) return;
		const target = toolbarEl.getBoundingClientRect();
		const dx = origin.x + origin.w / 2 - (target.x + target.width / 2);
		const dy = origin.y + origin.h / 2 - (target.y + target.height / 2);
		const scaleX = Math.max(0.4, origin.w / Math.max(1, target.width));
		const scaleY = Math.max(0.4, origin.h / Math.max(1, target.height));
		const animation = toolbarEl.animate(
			[
				{ transform: 'none', opacity: 1, borderRadius: '16px' },
				{ transform: `translate(${dx}px, ${dy}px) scale(${scaleX}, ${scaleY})`, opacity: 0.3, borderRadius: '999px' }
			],
			{ duration: 240, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'forwards' }
		);
		try {
			await animation.finished;
		} catch {
			/* cancelled by a new edit session */
		}
		animation.cancel();
	}

	async function exitEdit() {
		if (exiting) return;
		exiting = true;
		glassCue('exit-edit');
		bentoConflict.set(null);
		bentoUi.update((state) => ({ ...state, menu: null, grabbedBlockId: null, selectedBlockId: null }));
		resetDashboardHistory();
		await playExitMorph();
		sheetDetent = 'closed';
		customizingHome.set(false);
		exiting = false;
		void flushSave();
		announce('Dashboard saved.');
	}

	function keepLocalDashboard() {
		bentoConflict.set(null);
		glassCue('drop');
		announce("Keeping this device's dashboard. Your next edit syncs it.");
	}

	function loadRemoteDashboard() {
		const notice = $bentoConflict;
		if (!notice) return;
		const applied = adoptRemoteDashboard(notice.remote);
		bentoConflict.set(null);
		if (applied) {
			glassCue('detent', { step: 2 });
			announce("Loaded the other device's dashboard. Undo restores your version.");
		}
	}

	function openPanel(panel: 'add' | 'layers' | 'layout') {
		bentoUi.update((state) => ({ ...state, panel, railOpen: true, railMode: 'normal', menu: null }));
	}

	function undo() {
		if (undoDashboard()) {
			glassCue('detent');
			announce('Undone.');
		}
	}

	function redo() {
		if (redoDashboard()) {
			glassCue('detent');
			announce('Redone.');
		}
	}

	function newTab() {
		const id = addTab('New view');
		if (id) {
			glassCue('drop');
			announce('New view added. Blocks you place here stay on this view.');
		}
	}

	function closeTab(tabId: string) {
		removeTab(tabId);
		announce('View removed. Undo with Ctrl+Z.');
	}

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

	function onWindowScroll() {
		if (toastMessage) positionIsland();
	}

	function onKeyDown(event: KeyboardEvent) {
		if (!editing) return;
		if (event.key === 'Escape') {
			if ($bentoUi.menu) {
				bentoUi.update((state) => ({ ...state, menu: null }));
				return;
			}
			if ($bentoUi.railOpen && isMobile) {
				closeSheet();
				return;
			}
			if ($bentoUi.grabbedBlockId) return;
			if (isTypingTarget(event.target)) return;
			exitEdit();
			return;
		}
		if (isTypingTarget(event.target)) return;
		const key = event.key.toLowerCase();
		if ((event.metaKey || event.ctrlKey) && key === 'z') {
			event.preventDefault();
			event.shiftKey ? redo() : undo();
		}
	}
</script>

<svelte:window on:keydown={onKeyDown} on:scroll={onWindowScroll} />

{#if dashboard && activeTab}
	<div class="studio" class:is-editing={editing} class:sheet-full={isMobile && sheetDetent === 'full'}>
		{#if editing}
			<div class="toolbar-wrap">
				<div class="bento-toolbar lg-chrome" bind:this={toolbarEl} role="toolbar" aria-label="Dashboard editor" use:glassSheen>
					<button type="button" class="done-btn" on:click={exitEdit}>
						<NavIcon name="check" size={15} />
						<span>Done</span>
					</button>
					<span class="toolbar-divider"></span>
					<button type="button" class="icon-btn" title="Undo (Ctrl+Z)" disabled={!historyState.canUndo} on:click={undo}>
						<NavIcon name="undo" size={15} />
					</button>
					<button type="button" class="icon-btn" title="Redo (Ctrl+Shift+Z)" disabled={!historyState.canRedo} on:click={redo}>
						<NavIcon name="redo" size={15} />
					</button>
					<span class="toolbar-divider"></span>
					<button type="button" class="chip-btn" class:active={$bentoUi.panel === 'add'} on:click={() => openPanel('add')}>
						<NavIcon name="plus" size={14} /><span>Add</span>
					</button>
					<button type="button" class="chip-btn" class:active={$bentoUi.panel === 'layers'} on:click={() => openPanel('layers')}>
						<NavIcon name="layers" size={14} /><span>Layers</span>
					</button>
					<button type="button" class="chip-btn" class:active={$bentoUi.panel === 'layout'} on:click={() => openPanel('layout')}>
						<NavIcon name="grid" size={14} /><span>Layout</span>
					</button>
					<span class="count-chip" class:is-capped={blockCount >= 22} title="Blocks on the dashboard">
						{blockCount}<span>/ 24</span>
					</span>
				</div>

				{#if conflictNotice}
					<div class="conflict-banner lg-popover" role="status">
						<NavIcon name="alert" size={15} />
						<div class="conflict-copy">
							<b>Dashboard changed on another device</b>
							<span>A newer layout arrived while you were editing.</span>
						</div>
						<div class="conflict-actions">
							<button type="button" class="conflict-keep" on:click={keepLocalDashboard}>Keep mine</button>
							<button type="button" class="conflict-load" on:click={loadRemoteDashboard}>Load theirs</button>
						</div>
					</div>
				{/if}

				<div class="view-tabs view-tabs-edit" role="tablist" aria-label="Dashboard views" bind:this={viewTabsEl} use:watchViewTabs>
					<span class="view-thumb lg-thumb" style={thumbStyle} aria-hidden="true"></span>
					{#each dashboard.tabs as tab (tab.id)}
						<span class="view-tab" class:active={tab.id === activeTab.id}>
							<button type="button" role="tab" aria-selected={tab.id === activeTab.id} on:click={() => setActiveTab(tab.id)}>
								<NavIcon name={(tab.icon || 'home') as ComponentProps<NavIcon>['name']} size={13} />
								<span>{tab.name}</span>
							</button>
							{#if dashboard.tabs.length > 1}
								<button type="button" class="tab-close" title="Remove view" aria-label="Remove {tab.name}" on:click={() => closeTab(tab.id)}>
									<NavIcon name="x" size={11} />
								</button>
							{/if}
						</span>
					{/each}
					<button type="button" class="add-tab" title="Add a view" on:click={newTab}>
						<NavIcon name="plus" size={13} />
					</button>
				</div>
			</div>

			{:else if dashboard.tabs.length > 1}
			<div class="view-tabs view-only" role="tablist" aria-label="Dashboard views" bind:this={viewTabsEl} use:watchViewTabs>
				<span class="view-thumb lg-thumb" style={thumbStyle} aria-hidden="true"></span>
				{#each dashboard.tabs as tab (tab.id)}
					<button type="button" class="view-tab-btn" class:active={tab.id === activeTab.id} role="tab" aria-selected={tab.id === activeTab.id} on:click={() => setActiveTab(tab.id)}>
						<NavIcon name={(tab.icon || 'home') as ComponentProps<NavIcon>['name']} size={13} />
						<span>{tab.name}</span>
					</button>
				{/each}
			</div>
		{/if}

		{#if toastMessage}
			<div class="studio-toast" class:has-undo={toastUndoable} style={islandTop ? `top: ${islandTop}px` : ''}>
				<NavIcon name="info" size={14} />
				<span aria-hidden="true">{toastMessage}</span>
				{#if toastUndoable}
					<button type="button" class="toast-undo" aria-label="Undo last change" on:click={onToastUndo}>Undo</button>
				{/if}
			</div>
		{/if}

		<div class="studio-main" class:with-rail={editing && (isMobile || railOpen)}>
			<div class="studio-column">
				<div class="board-host" bind:this={boardHostEl}>
					<BentoBoard
						tab={activeTab}
						{editing}
						{isMobile}
						selectedBlockId={$bentoUi.selectedBlockId}
						on:menu={(event) => bentoUi.update((state) => ({ ...state, menu: { ...event.detail } }))}
						on:enterEdit={enterEdit}
					/>
				</div>

				{#if !editing}
					<div class="studio-actions">
						<div class="view-edit-toggle lg-chrome" role="group" aria-label="Dashboard mode">
							<span class="mode-pill active">View</span>
							<button type="button" class="customize-pill" bind:this={pillEl} on:click={enterEdit}>
								<NavIcon name="sliders" size={14} />
								<span>Edit</span>
							</button>
						</div>
						<button type="button" class="add-widgets-pill" on:click={enterEdit}>
							<NavIcon name="plus" size={14} />
							<span>Add Widgets</span>
						</button>
					</div>
				{/if}
			</div>

			{#if editing}
				{#if isMobile && sheetDetent !== 'closed'}
					<button type="button" class="rail-scrim" bind:this={scrimEl} aria-label="Close rail" on:click={closeSheet}></button>
				{/if}
				<!-- On phones the sheet stays mounted while hidden so a touch drag
				     started on a card is not cancelled when the sheet closes; on desktop
				     it smoothly animates open/closed as a docked bottom gallery drawer. -->
				<div
					class="rail-shell"
					class:drawer-collapsed={!isMobile && !railOpen}
					class:mobile-sheet={isMobile}
					class:sheet-half={isMobile && sheetDetent === 'half'}
					class:sheet-full={isMobile && sheetDetent === 'full'}
					class:sheet-closed={isMobile && sheetDetent === 'closed'}
					class:rail-minimized={!isMobile && railOpen && railMode === 'minimized'}
					class:rail-maximized={!isMobile && railOpen && railMode === 'maximized'}
					aria-hidden={!isMobile && !railOpen}
					inert={!isMobile && !railOpen}
					style={desktopRailStyle}
					bind:this={sheetEl}
				>
					{#if !isMobile && railOpen && railMode !== 'minimized'}
						<!-- svelte-ignore a11y_no_noninteractive_element_interactions a11y_no_noninteractive_tabindex -->
						<div
							class="rail-resize-handle"
							role="separator"
							aria-orientation="horizontal"
							aria-label="Resize Widget Gallery height"
							aria-valuemin={RAIL_MIN_HEIGHT}
							aria-valuenow={railHeight ?? undefined}
							title="Drag to resize · double-click to reset"
							tabindex="0"
							on:pointerdown={onRailResizeDown}
							on:keydown={onRailResizeKey}
							on:dblclick={resetRailHeight}
						>
							<span aria-hidden="true"></span>
						</div>
					{/if}
					{#if isMobile}
						<button type="button" class="sheet-grabber" aria-label="Resize panel" on:pointerdown={onSheetGrabberDown}>
							<span aria-hidden="true"></span>
						</button>
					{/if}
					{#await import('./BentoRail.svelte') then { default: BentoRail }}
						<BentoRail tab={activeTab} on:done={exitEdit} />
					{:catch}
						<p class="rail-fallback">The widget gallery failed to load. Reopen Edit to retry.</p>
					{/await}
				</div>
			{/if}
		</div>
	</div>

	{#if editing && $bentoUi.menu && menuBlock}
		{#await import('./BlockMenu.svelte') then { default: BlockMenu }}
			<BlockMenu anchor={{ x: $bentoUi.menu.x, y: $bentoUi.menu.y }} block={menuBlock} tab={activeTab} />
		{/await}
	{/if}

	<p class="sr-only" aria-live="polite" role="status">{$bentoUi.announcement}</p>
{:else}
	<p class="bento-loading">Preparing your dashboard…</p>
{/if}

<style>
	.studio {
		display: grid;
		gap: 1rem;
		min-width: 0;
		scroll-margin-top: 8px;
	}
	.toolbar-wrap {
		position: sticky;
		top: 0.4rem;
		z-index: 1150;
		display: grid;
		gap: 0.55rem;
		padding-bottom: 0.4rem;
	}
	.bento-toolbar {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.4rem 0.5rem;
		border-radius: 16px;
		flex-wrap: nowrap;
		overflow-x: auto;
		overscroll-behavior-x: contain;
		scrollbar-width: none;
	}
	.bento-toolbar::-webkit-scrollbar {
		display: none;
	}
	.bento-toolbar > * {
		flex: 0 0 auto;
	}
	.conflict-banner {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.5rem 0.65rem;
		border-radius: 12px;
		color: var(--text-primary);
		animation: bannerIn 200ms cubic-bezier(0.16, 1, 0.3, 1);
	}
	.conflict-banner :global(svg) {
		color: #f59e0b;
		flex: 0 0 auto;
	}
	.conflict-copy {
		display: grid;
		min-width: 0;
		flex: 1;
	}
	.conflict-copy b {
		font-size: 0.74rem;
	}
	.conflict-copy span {
		font-size: 0.68rem;
		color: var(--text-secondary);
	}
	.conflict-actions {
		display: flex;
		gap: 0.3rem;
		flex-shrink: 0;
	}
	.conflict-keep,
	.conflict-load {
		padding: 0.32rem 0.6rem;
		border-radius: 8px;
		font-size: 0.7rem;
		font-weight: 800;
		cursor: pointer;
	}
	.conflict-keep {
		border: 1px solid var(--border-subtle);
		background: transparent;
		color: var(--text-secondary);
	}
	.conflict-keep:hover {
		color: var(--text-primary);
		border-color: color-mix(in srgb, var(--text-secondary) 45%, var(--border-subtle));
	}
	.conflict-load {
		border: 1px solid color-mix(in srgb, var(--accent) 40%, var(--border-subtle));
		background: color-mix(in srgb, var(--accent) 14%, transparent);
		color: var(--accent);
	}
	.conflict-load:hover {
		background: color-mix(in srgb, var(--accent) 22%, transparent);
	}
	@keyframes bannerIn {
		from {
			opacity: 0;
			transform: translateY(-3px);
		}
		to {
			opacity: 1;
			transform: none;
		}
	}
	:global(:root[data-reduced-motion='true']) .conflict-banner {
		animation: none;
	}
	.done-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.4rem 0.8rem;
		border-radius: 10px;
		border: none;
		background: var(--accent);
		color: var(--accent-contrast, #fff);
		font-size: 0.76rem;
		font-weight: 800;
		cursor: pointer;
		box-shadow: 0 4px 14px color-mix(in srgb, var(--accent) 40%, transparent);
	}
	.done-btn:hover {
		filter: brightness(1.08);
	}
	.toolbar-divider {
		width: 1px;
		height: 20px;
		background: color-mix(in srgb, var(--border-subtle) 80%, transparent);
		margin: 0 0.15rem;
	}
	.icon-btn {
		display: grid;
		place-items: center;
		width: 30px;
		height: 28px;
		border-radius: 8px;
		border: 1px solid transparent;
		background: transparent;
		color: var(--text-secondary);
		cursor: pointer;
		transition: color 0.13s ease, border-color 0.13s ease, background-color 0.13s ease;
	}
	.icon-btn:hover:not(:disabled) {
		color: var(--accent);
		border-color: color-mix(in srgb, var(--accent) 35%, var(--border-subtle));
		background: color-mix(in srgb, var(--accent) 8%, transparent);
	}
	.icon-btn:disabled {
		opacity: 0.35;
		cursor: default;
	}
	.studio-toast {
		position: fixed;
		top: max(0.7rem, env(safe-area-inset-top, 0px));
		left: 50%;
		transform: translateX(-50%);
		z-index: 1300;
		pointer-events: none;
		display: flex;
		align-items: center;
		gap: 0.45rem;
		max-width: min(92vw, 460px);
		padding: 0.52rem 0.95rem;
		border-radius: 999px;
		background: color-mix(in srgb, #0b0c12 92%, transparent);
		border: 1px solid rgba(255, 255, 255, 0.14);
		box-shadow: inset 0 1px 0.5px rgba(255, 255, 255, 0.22), 0 14px 34px -10px rgba(0, 0, 0, 0.55);
		color: #f5f6fa;
		font-size: 0.74rem;
		font-weight: 600;
		white-space: nowrap;
		overflow: hidden;
		animation:
			islandIn 380ms var(--ease-ios-spring, cubic-bezier(0.34, 1.56, 0.64, 1)),
			islandOut 320ms var(--ease-ios) 2.45s forwards;
	}
	.studio-toast span {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.studio-toast :global(svg) {
		color: color-mix(in srgb, var(--accent) 82%, #ffffff);
		flex: 0 0 auto;
	}
	/* Undoable announcements stay mounted until the JS timer clears them. */
	.studio-toast.has-undo {
		animation: islandIn 380ms var(--ease-ios-spring, cubic-bezier(0.34, 1.56, 0.64, 1)) both;
		gap: 0.55rem;
		padding-right: 0.5rem;
	}
	.toast-undo {
		pointer-events: auto;
		flex: 0 0 auto;
		padding: 0.28rem 0.62rem;
		border-radius: 999px;
		border: 1px solid color-mix(in srgb, var(--accent) 55%, transparent);
		background: color-mix(in srgb, var(--accent) 24%, transparent);
		color: #ffffff;
		font-size: 0.7rem;
		font-weight: 800;
		letter-spacing: 0.02em;
		cursor: pointer;
		transition: background-color 0.14s ease, transform 0.14s var(--ease-ios-press);
	}
	.toast-undo:hover {
		background: color-mix(in srgb, var(--accent) 36%, transparent);
	}
	.toast-undo:active {
		transform: scale(0.94);
	}
	.toast-undo:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 1px;
	}
	:global(:root[data-reduced-motion='true']) .toast-undo:active {
		transform: none;
	}
	@keyframes islandIn {
		from {
			opacity: 0;
			transform: translateX(-50%) translateY(-16px) scale(0.82);
		}
		to {
			opacity: 1;
			transform: translateX(-50%) translateY(0) scale(1);
		}
	}
	@keyframes islandOut {
		to {
			opacity: 0;
			transform: translateX(-50%) translateY(-8px) scale(0.94);
		}
	}
	:global(:root[data-reduced-motion='true']) .studio-toast {
		animation: none;
	}
	@media (prefers-reduced-motion: reduce) {
		.studio-toast,
		.studio-toast.has-undo {
			animation: none;
		}
		.toast-undo:active {
			transform: none;
		}
	}
	.chip-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.28rem;
		padding: 0.34rem 0.6rem;
		border-radius: 9px;
		border: 1px solid transparent;
		background: transparent;
		color: var(--text-secondary);
		font-size: 0.74rem;
		font-weight: 700;
		cursor: pointer;
		transition: color 0.13s ease, background-color 0.13s ease, border-color 0.13s ease;
	}
	.chip-btn:hover {
		color: var(--text-primary);
		background: color-mix(in srgb, var(--accent) 7%, transparent);
	}
	.chip-btn.active {
		color: var(--accent);
		background: color-mix(in srgb, var(--accent) 13%, transparent);
		border-color: color-mix(in srgb, var(--accent) 28%, transparent);
	}
	.count-chip {
		margin-left: auto;
		font-size: 0.7rem;
		font-weight: 800;
		color: var(--text-secondary);
		padding: 0.2rem 0.5rem;
		border-radius: 999px;
		border: 1px solid var(--border-subtle);
	}
	.count-chip span {
		opacity: 0.6;
		font-weight: 600;
	}
	.count-chip.is-capped {
		color: #f59e0b;
		border-color: rgba(245, 158, 11, 0.45);
	}
	.view-tabs {
		display: flex;
		align-items: center;
		gap: 0.3rem;
		flex-wrap: wrap;
	}
	.view-tabs-edit {
		position: relative;
		flex-wrap: nowrap;
		gap: 0.1rem;
		width: fit-content;
		max-width: 100%;
		padding: 3px;
		border-radius: 13px;
		border: 1px solid color-mix(in srgb, var(--border-subtle) 70%, transparent);
		background: color-mix(in srgb, var(--surface-panel) 45%, transparent);
		overflow-x: auto;
		scrollbar-width: none;
	}
	.view-tabs-edit::-webkit-scrollbar {
		display: none;
	}
	.view-tabs-edit .view-thumb,
	.view-only .view-thumb {
		position: absolute;
		top: 0;
		left: 0;
		z-index: 0;
		border-radius: 10px;
		pointer-events: none;
		transition: transform 300ms var(--ease-ios), width 300ms var(--ease-ios), height 300ms var(--ease-ios);
	}
	:global(:root[data-reduced-motion='true']) .view-tabs-edit .view-thumb,
	:global(:root[data-reduced-motion='true']) .view-only .view-thumb {
		transition-duration: 1ms;
	}
	:global(:root[data-eco='true']) .view-tabs-edit .view-thumb,
	:global(:root[data-eco='true']) .view-only .view-thumb {
		transition-duration: 120ms;
	}
	@media (prefers-reduced-motion: reduce) {
		.view-tabs-edit .view-thumb,
		.view-only .view-thumb {
			transition-duration: 1ms;
		}
	}
	.view-tabs-edit .view-tab {
		position: relative;
		z-index: 1;
		border-color: transparent;
		background: transparent;
		overflow: visible;
	}
	.view-tabs-edit .view-tab.active {
		border-color: transparent;
		background: transparent;
	}
	.view-tab {
		display: inline-flex;
		align-items: center;
		border-radius: 9px;
		border: 1px solid var(--border-subtle);
		overflow: hidden;
		background: color-mix(in srgb, var(--surface-panel) 55%, transparent);
	}
	.view-tab.active {
		border-color: color-mix(in srgb, var(--accent) 40%, transparent);
		background: color-mix(in srgb, var(--accent) 10%, transparent);
	}
	.view-tab > button {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		padding: 0.4rem 0.65rem;
		border: none;
		background: transparent;
		color: var(--text-secondary);
		font-size: 0.74rem;
		font-weight: 700;
		cursor: pointer;
	}
	.view-tab.active > button {
		color: var(--accent);
	}
	.tab-close {
		display: grid;
		place-items: center;
		width: 22px;
		height: 100%;
		padding: 0.4rem 0.3rem;
		border: none;
		border-left: 1px solid color-mix(in srgb, var(--border-subtle) 70%, transparent);
		background: transparent;
		color: var(--text-secondary);
		cursor: pointer;
	}
	.tab-close:hover {
		color: var(--danger, #ef4444);
	}
	.add-tab {
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		border-radius: 8px;
		border: 1px dashed var(--border-subtle);
		background: transparent;
		color: var(--text-secondary);
		cursor: pointer;
	}
	.add-tab:hover {
		color: var(--accent);
		border-color: var(--accent);
	}
	/* View mode gets the same sliding thumb as edit mode, in a 13px pill shell. */
	.view-only {
		position: relative;
		flex-wrap: nowrap;
		gap: 0.1rem;
		width: fit-content;
		max-width: 100%;
		padding: 3px;
		border-radius: 13px;
		border: 1px solid color-mix(in srgb, var(--border-subtle) 70%, transparent);
		background: color-mix(in srgb, var(--surface-panel) 45%, transparent);
		overflow-x: auto;
		scrollbar-width: none;
	}
	.view-only::-webkit-scrollbar {
		display: none;
	}
	.view-only .view-tab-btn {
		position: relative;
		z-index: 1;
		border-color: transparent;
		background: transparent;
		border-radius: 10px;
	}
	.view-only .view-tab-btn.active {
		color: var(--accent);
		border-color: transparent;
		background: transparent;
	}
	.view-tab-btn {
		display: inline-flex;
		align-items: center;
		flex: 0 0 auto;
		gap: 0.32rem;
		padding: 0.38rem 0.7rem;
		border-radius: 999px;
		border: 1px solid var(--border-subtle);
		background: color-mix(in srgb, var(--surface-panel) 55%, transparent);
		color: var(--text-secondary);
		font-size: 0.74rem;
		font-weight: 700;
		cursor: pointer;
	}
	.view-tab-btn.active {
		color: var(--accent);
		border-color: color-mix(in srgb, var(--accent) 40%, transparent);
		background: color-mix(in srgb, var(--accent) 10%, transparent);
	}
	.studio-main {
		display: flex;
		flex-direction: column;
		gap: 1.15rem;
		min-width: 0;
	}
	.studio-column {
		display: grid;
		gap: 1rem;
		min-width: 0;
	}
	.board-host {
		display: grid;
		min-width: 0;
	}
	.studio-actions {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 0.55rem;
		flex-wrap: wrap;
		padding-top: 0.2rem;
	}
	.view-edit-toggle {
		display: inline-flex;
		align-items: center;
		padding: 3px;
		border-radius: 999px;
		gap: 2px;
	}
	.mode-pill {
		padding: 0.36rem 0.72rem;
		border-radius: 999px;
		font-size: 0.76rem;
		font-weight: 750;
		color: var(--accent);
		background: color-mix(in srgb, var(--accent) 16%, transparent);
	}
	.customize-pill {
		display: inline-flex;
		align-items: center;
		gap: 0.38rem;
		padding: 0.36rem 0.82rem;
		border-radius: 999px;
		border: 1px solid transparent;
		background: transparent;
		color: var(--text-secondary);
		font-size: 0.76rem;
		font-weight: 700;
		cursor: pointer;
		transition: color 0.15s ease, background-color 0.15s ease, border-color 0.15s ease;
	}
	.customize-pill:hover {
		color: var(--accent);
		background: color-mix(in srgb, var(--accent) 10%, transparent);
	}
	.add-widgets-pill {
		display: inline-flex;
		align-items: center;
		gap: 0.36rem;
		padding: 0.44rem 0.9rem;
		border-radius: 999px;
		border: 1px solid color-mix(in srgb, var(--accent) 40%, var(--border-subtle));
		background: color-mix(in srgb, var(--accent) 13%, var(--surface-panel));
		color: var(--accent);
		font-size: 0.76rem;
		font-weight: 800;
		cursor: pointer;
		transition: transform 0.15s ease, background-color 0.15s ease, border-color 0.15s ease;
	}
	.add-widgets-pill:hover {
		background: color-mix(in srgb, var(--accent) 20%, var(--surface-panel));
		border-color: var(--accent);
		transform: translateY(-1px);
	}
	.rail-shell {
		position: sticky;
		bottom: 0.65rem;
		z-index: 1180;
		height: min(42vh, 430px);
		max-height: calc(100vh - 140px);
		min-height: 280px;
		display: flex;
		flex-direction: column;
		min-width: 0;
		visibility: visible;
		transition:
			height 280ms var(--ease-ios, cubic-bezier(0.32, 0.72, 0, 1)),
			max-height 280ms var(--ease-ios, cubic-bezier(0.32, 0.72, 0, 1)),
			opacity 220ms ease,
			transform 280ms var(--ease-ios, cubic-bezier(0.32, 0.72, 0, 1)),
			visibility 0s linear 0s;
	}
	:global(body.bento-rail-resizing) .rail-shell {
		transition: none;
	}
	:global(body.bento-rail-resizing) {
		cursor: ns-resize;
		user-select: none;
	}
	.rail-resize-handle {
		position: absolute;
		top: -10px;
		left: 0;
		right: 0;
		z-index: 6;
		display: grid;
		place-items: end center;
		height: 18px;
		padding: 0 0 2px;
		cursor: ns-resize;
		touch-action: none;
		-webkit-tap-highlight-color: transparent;
	}
	.rail-resize-handle span {
		width: 40px;
		height: 4px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--text-secondary) 38%, transparent);
		transition: background-color 0.14s ease, width 0.14s ease;
	}
	.rail-resize-handle:hover span,
	.rail-resize-handle:focus-visible span,
	:global(body.bento-rail-resizing) .rail-resize-handle span {
		width: 58px;
		background: color-mix(in srgb, var(--accent) 72%, transparent);
	}
	.rail-resize-handle:focus-visible {
		outline: none;
	}
	@media (min-width: 901px) {
		.rail-shell.rail-minimized {
			height: auto;
			min-height: 0;
			max-height: none;
		}
		.rail-shell.rail-minimized :global(.rail-body),
		.rail-shell.rail-minimized :global(.drawer-footer) {
			display: none;
		}
		.rail-shell.rail-minimized :global(.bento-rail) {
			box-shadow: 0 -6px 22px -14px rgba(0, 0, 0, 0.35);
		}
		.rail-shell.rail-maximized {
			height: min(80vh, 760px, calc(100vh - 140px));
		}
	}
	.rail-shell.drawer-collapsed {
		height: 0;
		min-height: 0;
		max-height: 0;
		opacity: 0;
		transform: translateY(16px);
		pointer-events: none;
		overflow: hidden;
		visibility: hidden;
		transition:
			max-height 280ms var(--ease-ios, cubic-bezier(0.32, 0.72, 0, 1)),
			opacity 220ms ease,
			transform 280ms var(--ease-ios, cubic-bezier(0.32, 0.72, 0, 1)),
			visibility 0s linear 280ms;
	}
	.rail-fallback {
		margin: 0;
		padding: 0.8rem;
		font-size: 0.76rem;
		color: var(--text-secondary);
	}
	.rail-scrim {
		display: none;
	}
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		padding: 0;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
		border: 0;
	}
	.bento-loading {
		color: var(--text-secondary);
		font-size: 0.82rem;
	}
	@media (max-width: 900px) {
		.bento-toolbar {
			flex-wrap: nowrap;
			overflow-x: auto;
		}
		.conflict-banner {
			flex-wrap: wrap;
		}
		.conflict-copy {
			flex-basis: calc(100% - 2rem);
		}
		.conflict-actions {
			margin-left: 1.65rem;
		}
		.studio-column {
			transform-origin: 50% 0;
			transition: transform 340ms var(--ease-ios);
		}
		.studio.sheet-full .studio-column {
			transform: scale(0.985);
		}
		.rail-shell {
			position: fixed;
			inset: auto 0 0 0;
			top: auto;
			z-index: 1200;
			min-height: 0;
			height: 48vh;
			max-height: none;
			transition: transform 340ms var(--ease-ios), height 340ms var(--ease-ios);
			will-change: transform, height;
		}
		.rail-resize-handle {
			display: none;
		}
		.rail-shell.sheet-half {
			height: 48vh;
		}
		.rail-shell.sheet-full {
			height: 82vh;
		}
		.rail-shell.sheet-closed {
			transform: translateY(102%);
			opacity: 0;
			visibility: hidden;
			pointer-events: none;
			transition: transform 300ms var(--ease-ios), opacity 200ms ease, visibility 0s linear 300ms;
		}
		.rail-shell :global(.bento-rail) {
			border-radius: 22px 22px 0 0;
			box-shadow: 0 -20px 60px rgba(0, 0, 0, 0.45);
		}
		.rail-shell :global(.rail-tabs) {
			padding-top: 1.5rem;
		}
		.sheet-grabber {
			position: absolute;
			top: 0;
			left: 0;
			right: 0;
			z-index: 6;
			display: grid;
			place-items: center;
			width: 100%;
			height: 28px;
			padding: 0;
			border: 0;
			background: transparent;
			touch-action: none;
			cursor: grab;
			-webkit-tap-highlight-color: transparent;
		}
		.sheet-grabber:focus-visible {
			outline: 2px solid var(--accent);
			outline-offset: -2px;
			border-radius: 12px;
		}
		.sheet-grabber span {
			width: 38px;
			height: 5px;
			border-radius: 999px;
			background: color-mix(in srgb, var(--text-secondary) 45%, transparent);
		}
		:global(:root[data-reduced-motion='true']) .rail-shell,
		:global(:root[data-reduced-motion='true']) .studio-column {
			transition-duration: 1ms;
		}
		:global(:root[data-reduced-motion='true']) .rail-scrim {
			animation: none;
		}
		.rail-scrim {
			display: block;
			position: fixed;
			inset: 0;
			z-index: 1190;
			border: none;
			background: rgba(0, 0, 0, 0.45);
			cursor: pointer;
			animation: fadeIn 240ms var(--ease-ios);
		}
		@media (prefers-reduced-motion: reduce) {
			.rail-shell,
			.studio-column {
				transition-duration: 1ms;
			}
			/* Must come after .rail-scrim's own animation to win the cascade. */
			.rail-scrim {
				animation: none;
			}
		}
		@keyframes fadeIn {
			from {
				opacity: 0;
			}
			to {
				opacity: 1;
			}
		}
	}
</style>
