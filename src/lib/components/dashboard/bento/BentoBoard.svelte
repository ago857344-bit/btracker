<script lang="ts">
	import { createEventDispatcher, onDestroy, onMount, tick } from 'svelte';
	import { flip } from 'svelte/animate';
	import BentoBlock from './BentoBlock.svelte';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import { bentoUi } from '$lib/stores/bento';
	import { BENTO_BLOCK_MIME, BENTO_DRAG_MIME, getRegistryEntry } from '$lib/dashboard/registry';
	import { addBlock, moveBlock, nudgeBlock, removeBlock, toggleSectionCollapsed } from '$lib/dashboard/actions';
	import { glassCue } from '$lib/utils/feedback';
	import { animateSpring, iosSpringEasing, prefersReducedMotion } from '$lib/dashboard/spring';
	import type { DashboardBlockInstance, DashboardSection, DashboardTab } from '$lib/types/tracker';

	export let tab: DashboardTab;
	export let editing = false;
	export let isMobile = false;
	export let selectedBlockId: string | null = null;

	const dispatch = createEventDispatcher<{
		menu: { blockId: string; sectionId: string; x: number; y: number };
		enterEdit: void;
	}>();

	interface DropTarget {
		sectionId: string;
		index: number;
	}

	interface PointerDrag {
		kind: 'block' | 'catalog';
		pointerId: number;
		blockId: string | null;
		type: string | null;
		span?: 1 | 2 | 3 | 4;
		height?: 'sm' | 'md' | 'lg';
		offsetX: number;
		offsetY: number;
		startX: number;
		startY: number;
		active: boolean;
		cellEl: HTMLElement | null;
	}

	/** Dispatched on window by the Add rail after a touch long-press or mouse drag arms a card. */
	interface CatalogDragStartDetail {
		type: string;
		span?: 1 | 2 | 3 | 4;
		height?: 'sm' | 'md' | 'lg';
		pointerId: number;
		x: number;
		y: number;
		offsetX: number;
		offsetY: number;
		lift: number;
		ghost: HTMLElement;
	}

	let boardEl: HTMLElement;
	let draggingBlockId: string | null = null;
	let dropTarget: DropTarget | null = null;
	let pointerDrag: PointerDrag | null = null;
	let ghostEl: HTMLElement | null = null;
	let scrollFrame = 0;
	let lastPointer = { x: 0, y: 0 };
	let pointerDragging = false;
	let dragHeight = 120;
	let ghostTilt = 0;
	let ghostPos = { left: 0, top: 0 };
	let velocityX = 0;
	let lastMoveSample = { x: 0, y: 0, t: 0 };
	let cardHold: {
		pointerId: number;
		block: DashboardBlockInstance;
		cellEl: HTMLElement;
		startX: number;
		startY: number;
		timer: number;
	} | null = null;
	let suppressClickUntil = 0;

	const CARD_HOLD_MS = 260;
	const CARD_HOLD_TOLERANCE = 12;
	const SETTLE_MS = 260;

	$: grabbedBlockId = $bentoUi.grabbedBlockId;
	$: catalogType = $bentoUi.drag.catalogType;
	$: dragBlock = draggingBlockId ? blockById(draggingBlockId) : undefined;
	$: dragSpan = Math.max(
		1,
		dragBlock?.span ??
			(pointerDrag?.kind === 'catalog' && pointerDrag.span
				? pointerDrag.span
				: catalogType
					? getRegistryEntry(catalogType)?.defaultSpan ?? 1
					: 1)
	);

	function blockById(instanceId: string): DashboardBlockInstance | undefined {
		for (const section of tab.sections) {
			const block = section.blocks.find((candidate) => candidate.instanceId === instanceId);
			if (block) return block;
		}
		return undefined;
	}

	function visibleBlocks(section: DashboardSection, isEditing: boolean, mobile: boolean): DashboardBlockInstance[] {
		return section.blocks.filter((block) => {
			if (!block.enabled && !isEditing) return false;
			if (!isEditing) {
				if (block.surface === 'mobile' && !mobile) return false;
				if (block.surface === 'desktop' && mobile) return false;
			}
			return true;
		});
	}

	$: visibleCounts = new Map(tab.sections.map((section) => [section.id, visibleBlocks(section, editing, isMobile).length]));
	$: hasVisible = tab.sections.some((section) => (visibleCounts.get(section.id) ?? 0) > 0);

	function announce(message: string) {
		bentoUi.update((state) => ({ ...state, announcement: message }));
	}

	function clamp(value: number, min: number, max: number) {
		return Math.max(min, Math.min(max, value));
	}

	function nativeDragActive(event?: DragEvent): boolean {
		if (catalogType) return true;
		const types = event?.dataTransfer?.types;
		return !!types && (types.includes(BENTO_DRAG_MIME) || types.includes(BENTO_BLOCK_MIME));
	}

	/** True when the hovered slot would put the block back where it already is. */
	function isNoopTarget(target: DropTarget): boolean {
		if (!draggingBlockId) return false;
		const section = tab.sections.find((candidate) => candidate.id === target.sectionId);
		if (!section) return false;
		const from = section.blocks.findIndex((block) => block.instanceId === draggingBlockId);
		if (from === -1) return false;
		const adjusted = target.index > from ? target.index - 1 : target.index;
		return adjusted === from;
	}

	function setDropTarget(next: DropTarget | null) {
		if (!dropTarget && !next) return;
		if (dropTarget && next && dropTarget.sectionId === next.sectionId && dropTarget.index === next.index) return;
		dropTarget = next;
		glassCue('insert');
	}

	/** Resolve the insertion index for a point inside a section's grid. */
	function computeIndexAt(sectionEl: HTMLElement, x: number, y: number): number {
		const cells = Array.from(sectionEl.querySelectorAll<HTMLElement>('.bento-grid > .bento-cell'));
		const previous =
			dropTarget && dropTarget.sectionId === sectionEl.dataset.sectionId ? dropTarget.index : null;
		const buffer = 0.15;
		for (let index = 0; index < cells.length; index += 1) {
			const rect = cells[index].getBoundingClientRect();
			const vertical = Math.min(rect.height * buffer, 20);
			if (y > rect.bottom) {
				// Sticky zone below a row: keep the current slot until the pointer
				// clearly commits to the next one (a capped pixel buffer, since tall
				// cards would otherwise swallow the start of the following row).
				if (previous === index && y < rect.bottom + vertical) return index;
				continue;
			}
			if (y < rect.top) {
				if (previous === index + 1 && y > rect.top - vertical) return index + 1;
				return index;
			}
			const mid = rect.left + rect.width / 2;
			const horizontal = rect.width * buffer;
			// Pointer past this cell's right edge keeps scanning; the insertion
			// belongs after the last cell of this row, not after this one.
			if (x > rect.right) continue;
			if (x < rect.left) return index;
			if (previous === index && x >= mid && x < mid + horizontal) return index;
			if (previous === index + 1 && x < mid && x > mid - horizontal) return index + 1;
			return x < mid ? index : index + 1;
		}
		return cells.length;
	}

	function updateDropTargetAt(x: number, y: number) {
		const el = document.elementFromPoint(x, y) as HTMLElement | null;
		// Staying inside the gap should not recompute — the slot shifts cells and would jitter.
		if (el?.closest('.drop-slot')) return;
		const sectionEl = el?.closest('.bento-section') as HTMLElement | null;
		if (!sectionEl || !boardEl?.contains(sectionEl)) {
			setDropTarget(null);
			return;
		}
		const sectionId = sectionEl.dataset.sectionId;
		if (!sectionId) return;
		setDropTarget({ sectionId, index: computeIndexAt(sectionEl, x, y) });
	}

	function commitDrop(
		blockId: string | null,
		type: string | null,
		target: DropTarget,
		overrides?: { span?: 1 | 2 | 3 | 4; height?: 'sm' | 'md' | 'lg' }
	): string | null {
		if (blockId) {
			const fromSection = tab.sections.find((candidate) => candidate.blocks.some((block) => block.instanceId === blockId));
			const fromIndex = fromSection?.blocks.findIndex((block) => block.instanceId === blockId) ?? -1;
			let insertIndex = target.index;
			if (fromSection?.id === target.sectionId && fromIndex !== -1 && fromIndex < insertIndex) insertIndex -= 1;
			moveBlock(blockId, target.sectionId, insertIndex);
			glassCue('drop');
			announce('Block moved.');
			return blockId;
		}
		if (type) {
			const entry = getRegistryEntry(type);
			const id = addBlock(type, target.sectionId, target.index, overrides);
			if (id) {
				glassCue('drop');
				bentoUi.update((state) => ({ ...state, selectedBlockId: id }));
				announce(`${entry?.title ?? 'Block'} added.`);
			}
			return id ?? null;
		}
		return null;
	}

	function clearDrag() {
		draggingBlockId = null;
		dropTarget = null;
		bentoUi.update((state) => ({ ...state, drag: { blockId: null, catalogType: null } }));
	}

	/* ---------------------------------------------------------------- *
	 * Pointer drag — works with mouse, pen and touch. The grip owns the
	 * gesture, a cloned card follows the pointer, and a gap opens in the
	 * grid at the landing position.
	 * ---------------------------------------------------------------- */

	function registerDragListeners() {
		window.addEventListener('pointermove', onPointerMove, { passive: false });
		window.addEventListener('pointerup', onPointerUp);
		window.addEventListener('pointercancel', onPointerCancel);
		// Capture phase so Escape cancels the drag before the studio handler exits edit mode.
		window.addEventListener('keydown', onPointerDragKey, true);
		window.addEventListener('touchmove', preventTouchScroll, { passive: false });
		window.addEventListener('contextmenu', preventContextMenu);
	}

	function unregisterDragListeners() {
		window.removeEventListener('pointermove', onPointerMove);
		window.removeEventListener('pointerup', onPointerUp);
		window.removeEventListener('pointercancel', onPointerCancel);
		window.removeEventListener('keydown', onPointerDragKey, true);
		window.removeEventListener('touchmove', preventTouchScroll);
		window.removeEventListener('contextmenu', preventContextMenu);
	}

	function startPointerDrag(block: DashboardBlockInstance, event: PointerEvent) {
		if (!editing || block.locked || event.button > 0) return;
		const grip = event.currentTarget as HTMLElement;
		const cell = grip.closest('.bento-cell') as HTMLElement | null;
		if (!cell) return;
		const rect = cell.getBoundingClientRect();
		pointerDrag = {
			kind: 'block',
			pointerId: event.pointerId,
			blockId: block.instanceId,
			type: null,
			offsetX: Math.max(12, Math.min(event.clientX - rect.left, rect.width - 12)),
			offsetY: Math.max(12, Math.min(event.clientY - rect.top, rect.height - 12)),
			startX: event.clientX,
			startY: event.clientY,
			active: false,
			cellEl: cell
		};
		lastPointer = { x: event.clientX, y: event.clientY };
		lastMoveSample = { x: event.clientX, y: event.clientY, t: performance.now() };
		velocityX = 0;
		registerDragListeners();
	}

	function onPointerDragKey(event: KeyboardEvent) {
		if (event.key !== 'Escape') return;
		event.preventDefault();
		event.stopPropagation();
		cancelPointerDrag();
	}

	function onPointerMove(event: PointerEvent) {
		const drag = pointerDrag;
		if (!drag || event.pointerId !== drag.pointerId) return;
		if (!drag.active) {
			if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) return;
			beginPointerDrag(drag);
		}
		event.preventDefault();
		const now = performance.now();
		const elapsed = Math.max(8, now - lastMoveSample.t);
		velocityX = ((event.clientX - lastMoveSample.x) / elapsed) * 16.67;
		lastMoveSample = { x: event.clientX, y: event.clientY, t: now };
		lastPointer = { x: event.clientX, y: event.clientY };
		moveGhost(event.clientX - drag.offsetX, event.clientY - drag.offsetY);
		updateDropTargetAt(event.clientX, event.clientY);
	}

	function beginPointerDrag(drag: PointerDrag) {
		if (!drag.cellEl) return;
		const blockEl = drag.cellEl.querySelector('.bento-block') as HTMLElement | null;
		const source = blockEl ?? drag.cellEl;
		const rect = source.getBoundingClientRect();
		const ghost = document.createElement('div');
		ghost.className = 'bento-drag-ghost';
		ghost.style.width = `${rect.width}px`;
		ghost.setAttribute('aria-hidden', 'true');
		ghost.appendChild(source.cloneNode(true));
		document.body.appendChild(ghost);
		ghostEl = ghost;
		dragHeight = Math.round(clamp(rect.height, 96, 260));
		ghostTilt = 0;

		drag.active = true;
		pointerDragging = true;
		draggingBlockId = drag.blockId;
		document.body.classList.add('bento-dragging');
		bentoUi.update((state) => ({
			...state,
			drag: { ...state.drag, blockId: drag.blockId },
			selectedBlockId: drag.blockId,
			grabbedBlockId: null
		}));
		moveGhost(rect.left, rect.top);
		const inner = ghost.firstElementChild as HTMLElement | null;
		animateSpring(inner, (progress) => ({ transform: `scale(${1 + 0.035 * progress})` }), 'bouncy', {
			duration: 420
		});
		glassCue('pickup');
		announce('Moving block. Release to drop, Escape to cancel.');
		scrollFrame = requestAnimationFrame(autoScroll);
	}

	function moveGhost(left: number, top: number) {
		if (!ghostEl) return;
		ghostPos = { left, top };
		ghostEl.style.transform = `translate3d(${left}px, ${top}px, 0) rotate(${ghostTilt.toFixed(2)}deg)`;
	}

	function autoScroll() {
		scrollFrame = 0;
		if (!pointerDrag?.active) return;
		const nextTilt = prefersReducedMotion() ? 0 : clamp(velocityX * 0.08, -3.5, 3.5);
		velocityX *= 0.86;
		if (Math.abs(nextTilt - ghostTilt) > 0.04) {
			ghostTilt = nextTilt;
			moveGhost(ghostPos.left, ghostPos.top);
		}
		const margin = 88;
		let edgeBottom = window.innerHeight;
		// A docked gallery drawer hides the bottom of the board; scroll once the
		// pointer reaches it instead of waiting for the true viewport edge.
		const drawer = document.querySelector<HTMLElement>('.rail-shell:not(.drawer-collapsed):not(.sheet-closed)');
		if (drawer) {
			const drawerTop = drawer.getBoundingClientRect().top;
			if (drawerTop > margin) edgeBottom = Math.min(edgeBottom, drawerTop);
		}
		const { x, y } = lastPointer;
		let dy = 0;
		if (y < margin) dy = -Math.ceil((margin - y) / 5);
		else if (y > edgeBottom - margin && y <= edgeBottom + 24) dy = Math.ceil((y - (edgeBottom - margin)) / 5);
		dy = Math.max(-14, Math.min(14, dy));
		const rect = boardEl?.getBoundingClientRect();
		const overBoard = rect ? x >= rect.left - 60 && x <= rect.right + 60 : false;
		if (dy && overBoard) {
			window.scrollBy(0, dy);
			updateDropTargetAt(x, y);
		}
		scrollFrame = requestAnimationFrame(autoScroll);
	}

	function onPointerUp(event: PointerEvent) {
		const drag = pointerDrag;
		if (!drag || event.pointerId !== drag.pointerId) return;
		let landedId: string | null = null;
		if (drag.active) {
			event.preventDefault();
			const stationary = drag.kind === 'catalog' && Math.hypot(lastPointer.x - drag.startX, lastPointer.y - drag.startY) < 10;
			if (stationary) {
				// A hold without movement is not a placement — treat it as a cancelled hold.
				announce('Placement cancelled.');
			} else if (dropTarget && !isNoopTarget(dropTarget)) {
				landedId = commitDrop(
					drag.blockId,
					drag.type,
					dropTarget,
					drag.span || drag.height ? { span: drag.span, height: drag.height } : undefined
				);
			} else if (dropTarget) {
				announce('Block stayed put.');
			} else {
				announce(drag.kind === 'catalog' ? 'Placement cancelled.' : 'Move cancelled.');
			}
		}
		const ghost = ghostEl;
		const originCell = drag.cellEl;
		const releaseTilt = ghostTilt;
		releasePointerDrag();
		if (!ghost) return;
		if (landedId) settleIntoCell(ghost, landedId, releaseTilt);
		else settleBack(ghost, drag.kind === 'block' ? originCell : null, releaseTilt);
	}

	function onPointerCancel(event: PointerEvent) {
		const drag = pointerDrag;
		if (!drag || event.pointerId !== drag.pointerId) return;
		const ghost = ghostEl;
		const originCell = drag.cellEl;
		const releaseTilt = ghostTilt;
		if (drag.kind === 'catalog') announce('Placement cancelled.');
		releasePointerDrag();
		if (ghost) settleBack(ghost, drag.kind === 'block' ? originCell : null, releaseTilt);
	}

	function cancelPointerDrag() {
		const drag = pointerDrag;
		if (!drag) return;
		const ghost = ghostEl;
		const originCell = drag.cellEl;
		const releaseTilt = ghostTilt;
		const wasActive = drag.active;
		const kind = drag.kind;
		releasePointerDrag();
		if (ghost) settleBack(ghost, kind === 'block' ? originCell : null, releaseTilt);
		if (wasActive) announce(kind === 'catalog' ? 'Placement cancelled.' : 'Move cancelled.');
	}

	/** Fly the uplifted ghost into its freshly landed cell, then reveal the cell. */
	function settleIntoCell(ghost: HTMLElement, blockId: string, releaseTilt: number) {
		if (!ghost.isConnected) return;
		ghostEl = null;
		if (prefersReducedMotion()) {
			ghost.remove();
			return;
		}
		requestAnimationFrame(() => {
			const cell = document.querySelector<HTMLElement>(
				`.bento-cell[data-block-id="${blockId.replace(/"/g, '')}"]`
			);
			if (!cell) {
				ghost.remove();
				return;
			}
			// Anchoring the scale/rotate to the top-left keeps the shrunken ghost
			// aligned with the cell rect computed in viewport coordinates.
			ghost.style.transformOrigin = 'top left';
			const target = cell.getBoundingClientRect();
			const from = ghost.getBoundingClientRect();
			cell.classList.add('is-landing');
			const animation = ghost.animate(
				[
					{
						transform: `translate3d(${from.left}px, ${from.top}px, 0) rotate(${releaseTilt}deg) scale(1)`,
						opacity: 1
					},
					{
						transform: `translate3d(${target.left}px, ${target.top}px, 0) rotate(0deg) scale(${target.width / Math.max(1, from.width)}, ${target.height / Math.max(1, from.height)})`,
						opacity: 1
					}
				],
				{ duration: SETTLE_MS, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' }
			);
			const finish = () => {
				ghost.remove();
				cell.classList.remove('is-landing');
			};
			animation.finished.then(finish).catch(finish);
		});
	}

	/** Cancel path: spring the ghost home, or shrink it away for catalog drags. */
	function settleBack(ghost: HTMLElement, originCell: HTMLElement | null, releaseTilt: number) {
		if (!ghost.isConnected) return;
		ghostEl = null;
		if (prefersReducedMotion()) {
			ghost.remove();
			return;
		}
		ghost.style.transformOrigin = 'top left';
		const from = ghost.getBoundingClientRect();
		if (originCell?.isConnected) {
			const target = originCell.getBoundingClientRect();
			const animation = ghost.animate(
				[
					{ transform: `translate3d(${from.left}px, ${from.top}px, 0) rotate(${releaseTilt}deg) scale(1)`, opacity: 1 },
					{
						transform: `translate3d(${target.left}px, ${target.top}px, 0) rotate(0deg) scale(${target.width / Math.max(1, from.width)}, ${target.height / Math.max(1, from.height)})`,
						opacity: 1
					}
				],
				{ duration: 230, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' }
			);
			const finish = () => ghost.remove();
			animation.finished.then(finish).catch(finish);
			return;
		}
		const shrink = {
			left: from.left + from.width * 0.2,
			top: Math.min(window.innerHeight - 24, from.top + 180),
			width: Math.max(44, from.width * 0.5),
			height: Math.max(44, from.height * 0.5)
		};
		const animation = ghost.animate(
			[
				{ transform: `translate3d(${from.left}px, ${from.top}px, 0) rotate(${releaseTilt}deg) scale(1)`, opacity: 1 },
				{
					transform: `translate3d(${shrink.left}px, ${shrink.top}px, 0) rotate(0deg) scale(${shrink.width / Math.max(1, from.width)}, ${shrink.height / Math.max(1, from.height)})`,
					opacity: 0
				}
			],
			{ duration: 220, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' }
		);
		const finish = () => ghost.remove();
		animation.finished.then(finish).catch(finish);
	}

	function releasePointerDrag() {
		if (typeof window === 'undefined') return;
		unregisterDragListeners();
		if (scrollFrame) cancelAnimationFrame(scrollFrame);
		scrollFrame = 0;
		pointerDrag = null;
		pointerDragging = false;
		ghostTilt = 0;
		velocityX = 0;
		document.body.classList.remove('bento-dragging');
		clearDrag();
	}

	function stopPointerDrag() {
		const ghost = ghostEl;
		ghostEl = null;
		releasePointerDrag();
		ghost?.remove();
	}

	/* ---------------------------------------------------------------- *
	 * Touch hold anywhere on an unlocked card arms the same drag engine.
	 * ---------------------------------------------------------------- */

	function blockHoldContext(event: Event) {
		event.preventDefault();
	}

	function onCardPointerDown(block: DashboardBlockInstance, event: PointerEvent) {
		if (!editing || block.locked || pointerDrag || cardHold) return;
		if (event.pointerType === 'mouse' || event.button > 0) return;
		const target = event.target as HTMLElement | null;
		if (target?.closest('button, a, input, textarea, select, [contenteditable="true"]')) return;
		const cellEl = event.currentTarget as HTMLElement;
		cardHold = {
			pointerId: event.pointerId,
			block,
			cellEl,
			startX: event.clientX,
			startY: event.clientY,
			timer: window.setTimeout(armCardHold, CARD_HOLD_MS)
		};
		cellEl.classList.add('is-holding');
		window.addEventListener('pointermove', onCardHoldMove, { passive: false });
		window.addEventListener('pointerup', onCardHoldEnd);
		window.addEventListener('pointercancel', onCardHoldEnd);
		window.addEventListener('contextmenu', blockHoldContext);
	}

	function clearCardHold() {
		if (!cardHold) return;
		window.clearTimeout(cardHold.timer);
		cardHold.cellEl.classList.remove('is-holding');
		cardHold = null;
		window.removeEventListener('pointermove', onCardHoldMove);
		window.removeEventListener('pointerup', onCardHoldEnd);
		window.removeEventListener('pointercancel', onCardHoldEnd);
		window.removeEventListener('contextmenu', blockHoldContext);
	}

	function onCardHoldMove(event: PointerEvent) {
		if (!cardHold || event.pointerId !== cardHold.pointerId) return;
		if (Math.hypot(event.clientX - cardHold.startX, event.clientY - cardHold.startY) > CARD_HOLD_TOLERANCE) {
			clearCardHold();
		}
	}

	function onCardHoldEnd(event: PointerEvent) {
		if (!cardHold || event.pointerId !== cardHold.pointerId) return;
		clearCardHold();
	}

	function suppressCardClick(event: Event) {
		if (Date.now() > suppressClickUntil) {
			window.removeEventListener('click', suppressCardClick, true);
			return;
		}
		event.preventDefault();
		event.stopPropagation();
	}

	function armCardHold() {
		const hold = cardHold;
		if (!hold) return;
		const { block, cellEl, pointerId, startX, startY } = hold;
		clearCardHold();
		const rect = cellEl.getBoundingClientRect();
		pointerDrag = {
			kind: 'block',
			pointerId,
			blockId: block.instanceId,
			type: null,
			offsetX: clamp(startX - rect.left, 12, Math.max(12, rect.width - 12)),
			offsetY: clamp(startY - rect.top, 12, Math.max(12, rect.height - 12)),
			startX,
			startY,
			active: false,
			cellEl
		};
		lastPointer = { x: startX, y: startY };
		lastMoveSample = { x: startX, y: startY, t: performance.now() };
		velocityX = 0;
		suppressClickUntil = Date.now() + 700;
		window.addEventListener('click', suppressCardClick, true);
		if (suppressClickTimer) window.clearTimeout(suppressClickTimer);
		suppressClickTimer = window.setTimeout(() => {
			suppressClickTimer = 0;
			window.removeEventListener('click', suppressCardClick, true);
		}, 720);
		registerDragListeners();
		beginPointerDrag(pointerDrag);
		updateDropTargetAt(startX, startY);
	}

	/* Catalog touch drag, handed off by the Add rail. The card is already
	 * long-pressed, so the gesture starts active and the sheet is closed. */

	function preventTouchScroll(event: TouchEvent) {
		if (pointerDrag?.active) event.preventDefault();
	}

	function preventContextMenu(event: Event) {
		if (pointerDrag) event.preventDefault();
	}

	function onCatalogPointerDragStart(event: Event) {
		const detail = (event as CustomEvent<CatalogDragStartDetail>).detail;
		if (!detail || !editing || pointerDrag) return;
		if (!getRegistryEntry(detail.type)) return;
		pointerDrag = {
			kind: 'catalog',
			pointerId: detail.pointerId,
			blockId: null,
			type: detail.type,
			span: detail.span,
			height: detail.height,
			offsetX: detail.offsetX,
			offsetY: detail.offsetY + detail.lift,
			startX: detail.x,
			startY: detail.y,
			active: true,
			cellEl: null
		};
		ghostEl = detail.ghost;
		document.body.appendChild(ghostEl);
		dragHeight = Math.round(clamp(ghostEl.getBoundingClientRect().height || 120, 96, 260));
		ghostTilt = 0;
		moveGhost(detail.x - pointerDrag.offsetX, detail.y - pointerDrag.offsetY);
		lastPointer = { x: detail.x, y: detail.y };
		lastMoveSample = { x: detail.x, y: detail.y, t: performance.now() };
		velocityX = 0;
		pointerDragging = true;
		document.body.classList.add('bento-dragging');
		registerDragListeners();
		const inner = ghostEl.firstElementChild as HTMLElement | null;
		animateSpring(inner, (progress) => ({ transform: `scale(${1 + 0.035 * progress})` }), 'bouncy', {
			duration: 420
		});
		bentoUi.update((state) => ({ ...state, drag: { ...state.drag, catalogType: detail.type }, menu: null }));
		updateDropTargetAt(detail.x, detail.y);
		scrollFrame = requestAnimationFrame(autoScroll);
		announce('Placing a new block. Release over a gap to drop it.');
	}

	onMount(() => {
		const handler = (event: Event) => onCatalogPointerDragStart(event);
		window.addEventListener('bento:catalog-drag-start', handler);
		return () => window.removeEventListener('bento:catalog-drag-start', handler);
	});

	function onGripKey(block: DashboardBlockInstance, event: KeyboardEvent) {
		const key = event.key;
		if (key === ' ' || key === 'Enter') {
			event.preventDefault();
			event.stopPropagation();
			toggleGrab(block);
		} else if (key === 'Escape' && grabbedBlockId === block.instanceId) {
			event.preventDefault();
			event.stopPropagation();
			bentoUi.update((state) => ({ ...state, grabbedBlockId: null }));
			announce('Block dropped.');
		}
	}

	/* ---------------------------------------------------------------- *
	 * Native drag — the Add rail drags a block type onto the board.
	 * ---------------------------------------------------------------- */

	function onBlockDragOver(event: DragEvent, section: DashboardSection, block: DashboardBlockInstance) {
		if (!editing || !nativeDragActive(event)) return;
		event.preventDefault();
		if (event.dataTransfer) event.dataTransfer.dropEffect = catalogType ? 'copy' : 'move';
		const sectionEl = (event.currentTarget as HTMLElement).closest('.bento-section') as HTMLElement | null;
		if (!sectionEl) return;
		setDropTarget({ sectionId: section.id, index: computeIndexAt(sectionEl, event.clientX, event.clientY) });
	}

	function onSectionDragOver(event: DragEvent, section: DashboardSection, index?: number) {
		if (!editing || !nativeDragActive(event)) return;
		event.preventDefault();
		if (event.dataTransfer) event.dataTransfer.dropEffect = catalogType ? 'copy' : 'move';
		setDropTarget({ sectionId: section.id, index: index ?? section.blocks.length });
	}

	function onDrop(event: DragEvent, section: DashboardSection) {
		if (!editing) return;
		event.preventDefault();
		event.stopPropagation();
		const type = catalogType ?? event.dataTransfer?.getData(BENTO_DRAG_MIME) ?? null;
		const target = dropTarget?.sectionId === section.id ? dropTarget : { sectionId: section.id, index: section.blocks.length };
		if (type) commitDrop(null, type, target);
		clearDrag();
	}

	function toggleGrab(block: DashboardBlockInstance) {
		if (block.locked) {
			announce('This block is locked. Unlock it from the ⋮ menu to move it.');
			return;
		}
		const next = grabbedBlockId === block.instanceId ? null : block.instanceId;
		bentoUi.update((state) => ({ ...state, grabbedBlockId: next, selectedBlockId: block.instanceId }));
		if (next) {
			glassCue('pickup');
			announce(`${getRegistryEntry(block.type)?.title ?? 'Block'} grabbed. Use arrow keys to move, Escape to drop.`);
		} else {
			announce('Block dropped.');
		}
	}

	function onWindowKeyDown(event: KeyboardEvent) {
		if (pointerDrag) return;
		if (!grabbedBlockId || !editing) return;
		const target = event.target as HTMLElement | null;
		if (target && /input|textarea|select/i.test(target.tagName)) return;
		if (event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
			event.preventDefault();
			const direction: -1 | 1 = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1;
			nudgeBlock(grabbedBlockId, direction);
			glassCue('thumb');
			announce('Block moved. Press Escape to drop.');
		} else if (event.key === 'Escape') {
			event.preventDefault();
			bentoUi.update((state) => ({ ...state, grabbedBlockId: null }));
			announce('Block dropped.');
		} else if (event.key === 'Delete' || event.key === 'Backspace') {
			event.preventDefault();
			removeBlock(grabbedBlockId);
			glassCue('remove');
			bentoUi.update((state) => ({ ...state, grabbedBlockId: null }));
			announce('Block removed. Press Ctrl+Z to undo.');
		} else if (event.key === ' ' || event.key === 'Enter') {
			event.preventDefault();
			bentoUi.update((state) => ({ ...state, grabbedBlockId: null }));
			announce('Block dropped.');
		}
	}

	function openAddPanel() {
		bentoUi.update((state) => ({ ...state, panel: 'add', railOpen: true }));
	}

	let suppressClickTimer = 0;

	onDestroy(() => {
		clearCardHold();
		stopPointerDrag();
		if (suppressClickTimer) {
			window.clearTimeout(suppressClickTimer);
			suppressClickTimer = 0;
		}
		if (typeof window !== 'undefined') {
			window.removeEventListener('click', suppressCardClick, true);
		}
	});
</script>

<svelte:window
	on:keydown={onWindowKeyDown}
	on:dragend={() => {
		if (!pointerDragging) clearDrag();
	}}
/>

<div
	class="bento-board"
	class:is-editing={editing}
	class:is-empty={!hasVisible && !editing}
	class:is-dragging={pointerDragging}
	bind:this={boardEl}
>
	{#each tab.sections as section (section.id)}
		{#if editing || (visibleCounts.get(section.id) ?? 0) > 0}
			<section
				class="bento-section"
				class:is-collapsed={section.collapsed}
				class:accepts-drop={editing && !!dropTarget && dropTarget.sectionId === section.id}
				data-section-id={section.id}
				aria-label={section.title || 'Section'}
			>
				{#if section.title || editing}
					<header class="section-head">
						<button type="button" class="collapse-btn" aria-expanded={!section.collapsed} title={section.collapsed ? 'Expand' : 'Collapse'} on:click={() => toggleSectionCollapsed(section.id)}>
							<span class="chev" class:open={!section.collapsed}><NavIcon name="chevron" size={13} /></span>
						</button>
						<h2>{section.title || 'Untitled section'}</h2>
						<span class="section-meta">{editing ? section.blocks.length : (visibleCounts.get(section.id) ?? 0)}</span>
						{#if editing}
							<div class="section-tools">
								<button type="button" class="tool-btn" title="Add a block to this section" on:click={openAddPanel}>
									<NavIcon name="plus" size={13} />
								</button>
							</div>
						{/if}
					</header>
				{/if}

				{#if !section.collapsed}
					{@const canvasCols = !isMobile ? (section.columns >= 3 ? 4 : section.columns) : Math.min(3, section.columns)}
					<div class="bento-grid" style="--cols: {section.columns}; --canvas-cols: {canvasCols}">
						{#if editing && section.blocks.length > 0 && dropTarget?.sectionId === section.id && !isNoopTarget(dropTarget)}
							<div
								class="drop-slot"
								style="order: {Math.min(dropTarget.index, section.blocks.length)}; --slot-span: {Math.min(dragSpan, canvasCols)}; --slot-span-tablet: {Math.min(dragSpan, 2)}; --slot-height: {dragHeight}px"
								aria-hidden="true"
								on:dragover|preventDefault|stopPropagation
								on:drop={(event) => onDrop(event, section)}
							>
								<span class="slot-pill">Drop here</span>
							</div>
						{/if}
						{#each visibleBlocks(section, editing, isMobile) as block, index (block.instanceId)}
							{@const span = Math.min(block.span, canvasCols)}
							<!-- svelte-ignore a11y_no_static_element_interactions -->
							<div
								class="bento-cell"
								class:span-2={span === 2}
								class:span-3={span === 3}
								class:span-4={span === 4}
								class:is-grabbed={grabbedBlockId === block.instanceId}
								class:is-dragging={draggingBlockId === block.instanceId}
								data-block-id={block.instanceId}
								style="--cell-span: {span}; order: {index}; --edit-delay: {Math.min(index, 10) * 18}ms"
								animate:flip={{ duration: prefersReducedMotion() ? 0 : 340, easing: iosSpringEasing }}
								on:dragover={(event) => onBlockDragOver(event, section, block)}
								on:drop={(event) => onDrop(event, section)}
								on:pointerdown={(event) => onCardPointerDown(block, event)}
							>
								<BentoBlock
									{block}
									{editing}
									editIndex={index}
									maxCols={(isMobile ? 3 : canvasCols) as 1 | 2 | 3 | 4}
									selected={selectedBlockId === block.instanceId}
									grabbed={grabbedBlockId === block.instanceId}
									dragging={draggingBlockId === block.instanceId}
									on:menu={(event) => dispatch('menu', { blockId: block.instanceId, sectionId: section.id, x: event.detail.x, y: event.detail.y })}
									on:gripdown={(event) => startPointerDrag(block, event.detail)}
									on:gripkey={(event) => onGripKey(block, event.detail)}
								/>
							</div>
						{/each}

						{#if editing && section.blocks.length === 0}
							<div
								class="empty-drop"
								class:is-target={dropTarget?.sectionId === section.id}
								on:dragover={(event) => onSectionDragOver(event, section, 0)}
								on:drop={(event) => onDrop(event, section)}
								role="presentation"
							>
								<NavIcon name="plus" size={15} />
								<span>Drop a block here or use the Add tab</span>
							</div>
						{/if}
					</div>
					{#if editing && section.blocks.length > 0}
						<div
							class="section-tail"
							role="presentation"
							on:dragover={(event) => onSectionDragOver(event, section)}
							on:drop={(event) => onDrop(event, section)}
						></div>
					{/if}
				{:else if editing}
					<button type="button" class="collapsed-hint" on:click={() => toggleSectionCollapsed(section.id)}>
						{section.blocks.length} blocks hidden — expand
					</button>
				{/if}
			</section>
		{/if}
	{/each}

	{#if !editing && !hasVisible}
		<div class="empty-board">
			<div class="empty-board-copy">
				<NavIcon name="grid" size={22} />
				<div>
					<b>Your dashboard canvas is open</b>
					<p>Drop widgets from the gallery to craft your own study command center.</p>
				</div>
			</div>
			<button type="button" class="empty-add-btn" on:click={() => dispatch('enterEdit')}>
				<NavIcon name="plus" size={14} />
				<span>Add Widgets</span>
			</button>
		</div>
	{/if}
</div>

<style>
	.bento-board {
		display: grid;
		gap: 1.35rem;
		min-width: 0;
		position: relative;
	}
	.bento-board.is-editing {
		gap: 1.55rem;
	}
	.bento-section {
		display: grid;
		gap: 0.7rem;
		min-width: 0;
		border-radius: 14px;
		transition: background-color 0.15s ease, box-shadow 0.15s ease;
	}
	.bento-section.accepts-drop {
		box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--accent) 45%, transparent);
		background: color-mix(in srgb, var(--accent) 4%, transparent);
	}
	.section-head {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		padding: 0 0.15rem;
	}
	.section-head h2 {
		margin: 0;
		font-size: 0.78rem;
		font-weight: 800;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--text-secondary);
	}
	.section-meta {
		font-size: 0.66rem;
		color: var(--text-secondary);
		opacity: 0.7;
		border: 1px solid var(--border-subtle);
		border-radius: 999px;
		padding: 0.05rem 0.4rem;
	}
	.collapse-btn {
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		border: none;
		border-radius: 6px;
		background: transparent;
		color: var(--text-secondary);
		cursor: pointer;
	}
	.collapse-btn:hover {
		color: var(--accent);
		background: color-mix(in srgb, var(--accent) 10%, transparent);
	}
	.chev {
		display: grid;
		place-items: center;
		transition: transform 0.16s ease;
	}
	.chev.open {
		transform: rotate(90deg);
	}
	.section-tools {
		margin-left: auto;
		display: flex;
		gap: 0.25rem;
	}
	.tool-btn {
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		border-radius: 7px;
		border: 1px solid var(--border-subtle);
		background: color-mix(in srgb, var(--surface-panel) 70%, transparent);
		color: var(--text-secondary);
		cursor: pointer;
		transition: color 0.13s ease, border-color 0.13s ease;
	}
	.tool-btn:hover {
		color: var(--accent);
		border-color: var(--accent);
	}
	.bento-grid {
		display: grid;
		grid-template-columns: repeat(var(--canvas-cols, 4), minmax(0, 1fr));
		gap: 1.1rem;
		grid-auto-flow: dense;
		min-width: 0;
	}
	.bento-cell {
		display: flex;
		min-width: 0;
		animation: cellIn 220ms cubic-bezier(0.16, 1, 0.3, 1);
		transform-origin: center;
		transition: transform 180ms var(--ease-ios);
	}
	/* `backwards` (not `both`): post-entrance the cell must accept CSS transforms
	   again, or the drag-depth settle below can never win against a held fill. */
	.bento-board.is-editing .bento-cell {
		animation: editCellIn 360ms var(--ease-ios-spring, cubic-bezier(0.16, 1, 0.3, 1)) backwards;
		animation-delay: var(--edit-delay, 0ms);
	}
	/* Lift the ghost off the board: every other cell settles back a hair. */
	.bento-board.is-dragging .bento-cell:not(.is-dragging) {
		transform: scale(0.992);
	}
	@keyframes cellIn {
		from {
			opacity: 0;
			transform: translateY(4px);
		}
		to {
			opacity: 1;
			transform: none;
		}
	}
	@keyframes editCellIn {
		from {
			opacity: 0.55;
			transform: scale(0.985);
		}
		to {
			opacity: 1;
			transform: none;
		}
	}
	:global(.bento-cell.is-holding .bento-block) {
		scale: 0.97;
		transition: scale 160ms var(--ease-ios-press, cubic-bezier(0.2, 0.9, 0.3, 1));
		user-select: none;
		-webkit-user-select: none;
	}
	:global(.bento-cell.is-landing) {
		opacity: 0;
	}
	:global(:root[data-reduced-motion='true']) .bento-cell,
	:global(:root[data-reduced-motion='true']) .bento-board.is-editing .bento-cell,
	:global(:root[data-eco='true']) .bento-board.is-editing .bento-cell {
		animation: none;
	}
	:global(:root[data-reduced-motion='true']) :global(.bento-cell.is-holding .bento-block) {
		scale: 1;
		transition: none;
	}
	@media (prefers-reduced-motion: reduce) {
		.bento-cell,
		.bento-board.is-editing .bento-cell {
			animation: none;
		}
		:global(.bento-cell.is-holding .bento-block) {
			scale: 1;
			transition: none;
		}
	}
	.bento-cell.span-2 {
		grid-column: span 2;
	}
	.bento-cell.span-3 {
		grid-column: span 3;
	}
	.bento-cell.span-4 {
		grid-column: span 4;
	}
	.bento-cell.is-grabbed {
		outline: 2px solid color-mix(in srgb, var(--accent) 55%, transparent);
		outline-offset: 3px;
		border-radius: var(--radius-card);
	}
	/* The origin slot reads as a recessed placeholder, not a competing card. */
	.bento-cell.is-dragging {
		opacity: 0.18;
		outline: 1px dashed color-mix(in srgb, var(--accent) 32%, transparent);
		outline-offset: -1px;
		border-radius: var(--bento-card-radius, var(--radius-card));
		background: color-mix(in srgb, var(--accent) 3%, transparent);
		transition: opacity 0.14s ease, background-color 0.14s ease;
	}
	:global(:root[data-reduced-motion='true']) .bento-board.is-dragging .bento-cell:not(.is-dragging),
	:global(:root[data-eco='true']) .bento-board.is-dragging .bento-cell:not(.is-dragging) {
		transform: none;
		transition: none;
	}
	:global(:root[data-eco='true']) .bento-cell {
		transition: none;
	}
	@media (prefers-reduced-motion: reduce) {
		.bento-board.is-dragging .bento-cell:not(.is-dragging) {
			transform: none;
			transition: none;
		}
	}
	.drop-slot {
		grid-column: span var(--slot-span, 1);
		position: relative;
		display: flex;
		align-items: center;
		justify-content: center;
		min-height: clamp(96px, var(--slot-height, 120px), 260px);
		border-radius: var(--bento-card-radius, var(--radius-card));
		border: 1.5px dashed color-mix(in srgb, var(--accent) 68%, transparent);
		background: color-mix(in srgb, var(--accent) 10%, transparent);
		-webkit-backdrop-filter: blur(16px) saturate(180%);
		backdrop-filter: blur(16px) saturate(180%);
		box-shadow: inset 0 0 0 1px color-mix(in srgb, #ffffff 14%, transparent),
			0 18px 44px -20px color-mix(in srgb, var(--accent) 55%, transparent);
		color: var(--accent);
		font-size: 0.72rem;
		font-weight: 800;
		letter-spacing: 0.02em;
		overflow: hidden;
		animation: slotIn 180ms var(--ease-ios-spring, cubic-bezier(0.16, 1, 0.3, 1));
		pointer-events: auto;
	}
	.drop-slot::after {
		content: '';
		position: absolute;
		inset: 0 18% auto;
		height: 3px;
		border-radius: 999px;
		background: var(--lg-insert-pill);
		box-shadow: 0 0 14px color-mix(in srgb, var(--accent) 65%, transparent);
	}
	.slot-pill {
		padding: 0.28rem 0.7rem;
		border-radius: 999px;
		border: 1px solid color-mix(in srgb, var(--accent) 40%, transparent);
		background: color-mix(in srgb, var(--accent) 14%, var(--surface-panel) 60%);
		-webkit-backdrop-filter: blur(10px);
		backdrop-filter: blur(10px);
	}
	@keyframes slotIn {
		from {
			opacity: 0;
			transform: scale(0.97);
		}
		to {
			opacity: 1;
			transform: none;
		}
	}
	:global(:root[data-reduced-motion='true']) .drop-slot,
	:global(:root[data-eco='true']) .drop-slot {
		animation: none;
	}
	@media (prefers-reduced-motion: reduce) {
		.drop-slot {
			animation: none;
		}
	}
	.empty-drop {
		grid-column: 1 / -1;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.45rem;
		min-height: 92px;
		border: 1.5px dashed color-mix(in srgb, var(--accent) 30%, var(--border-subtle));
		border-radius: var(--radius-card);
		color: var(--text-secondary);
		font-size: 0.76rem;
		background: color-mix(in srgb, var(--accent) 3%, transparent);
		transition: border-color 0.15s ease, color 0.15s ease, background-color 0.15s ease;
	}
	.empty-drop.is-target {
		border-color: color-mix(in srgb, var(--accent) 62%, transparent);
		color: var(--accent);
		background: color-mix(in srgb, var(--accent) 8%, transparent);
	}
	.section-tail {
		min-height: 10px;
	}
	.collapsed-hint {
		justify-self: start;
		padding: 0.35rem 0.7rem;
		border-radius: 8px;
		border: 1px dashed var(--border-subtle);
		background: transparent;
		color: var(--text-secondary);
		font-size: 0.7rem;
		cursor: pointer;
	}
	.collapsed-hint:hover {
		color: var(--accent);
		border-color: var(--accent);
	}
	.empty-board {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 1rem;
		padding: 1.5rem;
		border: 1.5px dashed color-mix(in srgb, var(--accent) 32%, var(--border-subtle));
		border-radius: var(--radius-card);
		background: color-mix(in srgb, var(--accent) 4%, var(--surface-panel));
		color: var(--text-secondary);
	}
	.empty-board-copy {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}
	.empty-board b {
		font-size: 0.9rem;
		color: var(--text-primary);
	}
	.empty-board p {
		margin: 0.15rem 0 0;
		font-size: 0.76rem;
	}
	.empty-add-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.5rem 0.95rem;
		border-radius: 999px;
		border: 1px solid color-mix(in srgb, var(--accent) 45%, transparent);
		background: var(--accent);
		color: var(--accent-contrast, #ffffff);
		font-size: 0.78rem;
		font-weight: 800;
		cursor: pointer;
	}
	:global(.bento-drag-ghost) {
		position: fixed;
		left: 0;
		top: 0;
		z-index: 2200;
		pointer-events: none;
		opacity: 0.94;
		will-change: transform;
		border-radius: var(--radius-card);
		box-shadow: 0 26px 60px rgba(0, 0, 0, 0.42), 0 0 0 1px color-mix(in srgb, var(--accent) 35%, transparent);
	}
	:global(.bento-drag-ghost > .bento-block) {
		transition: none;
		animation: none !important;
	}
	:global(.bento-drag-ghost > .catalog-card) {
		animation: none !important;
	}
	:global(.bento-drag-ghost .grip),
	:global(.bento-drag-ghost .menu-btn),
	:global(.bento-drag-ghost .resize-handle),
	:global(.bento-drag-ghost .span-chip) {
		pointer-events: none;
	}
	/* Cloned chrome must never replay the edit-mode spring entrance. */
	:global(.bento-drag-ghost .edit-chrome),
	:global(.bento-drag-ghost .edit-chrome *) {
		pointer-events: none !important;
		animation: none !important;
	}
	:global(.bento-drag-ghost.is-catalog) {
		background: var(--surface-panel);
		overflow: hidden;
		border: 1px solid color-mix(in srgb, var(--accent) 45%, transparent);
	}
	:global(.bento-drag-ghost.is-catalog .catalog-card) {
		cursor: grabbing;
		transform: none;
	}
	:global(body.bento-dragging) {
		user-select: none;
		-webkit-user-select: none;
		cursor: grabbing;
	}
	:global(body.bento-dragging) button {
		cursor: grabbing;
	}
	@media (max-width: 1024px) {
		.bento-grid {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.bento-cell.span-3,
		.bento-cell.span-4 {
			grid-column: span 2;
		}
		/* Keep 1× drops one column wide; wider widgets fill both tablet columns. */
		.drop-slot {
			grid-column: span var(--slot-span-tablet, 2);
		}
	}
	@media (max-width: 767px) {
		.bento-grid {
			grid-template-columns: minmax(0, 1fr);
			gap: 0.9rem;
		}
		.bento-cell.span-2,
		.bento-cell.span-3,
		.bento-cell.span-4,
		.drop-slot {
			grid-column: span 1;
		}
	}
</style>
