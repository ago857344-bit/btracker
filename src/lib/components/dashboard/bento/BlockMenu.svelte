<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import type { ComponentProps } from 'svelte';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import SegmentedGlass from './SegmentedGlass.svelte';
	import { bentoUi } from '$lib/stores/bento';
	import { getRegistryEntry } from '$lib/dashboard/registry';
	import {
		duplicateBlock,
		moveBlock,
		removeBlock,
		setBlockHeight,
		setBlockSpan,
		setBlockSurface,
		setBlockView,
		toggleBlockEnabled,
		toggleBlockLock
	} from '$lib/dashboard/actions';
	import { animateSpring, glassSheen } from '$lib/dashboard/spring';
	import { glassCue } from '$lib/utils/feedback';
	import type { DashboardBlockInstance, DashboardSection, DashboardTab } from '$lib/types/tracker';

	export let anchor: { x: number; y: number };
	export let block: DashboardBlockInstance;
	export let tab: DashboardTab;

	const WIDTH = 244;
	let left = anchor.x - WIDTH;
	let top = anchor.y;
	let menuEl: HTMLElement | null = null;
	let isSheet = false;
	let sheetShift = 0;
	let sheetDragging = false;
	let sheetStartY = 0;
	let sheetStartTime = 0;

	$: entry = getRegistryEntry(block.type);
	$: section = tab.sections.find((candidate) => candidate.blocks.some((candidateBlock) => candidateBlock.instanceId === block.instanceId));
	$: sections = tab.sections;
	$: spanValue = String(block.span);
	$: heightValue = block.height ?? 'md';
	$: surfaceValue = block.surface ?? 'all';
	$: viewValue = block.view ?? entry?.defaultView ?? '';
	$: viewOptions = (entry?.views ?? []).map((view) => ({ value: view.id, label: view.label }));
	$: maxCols = (isSheet ? Math.min(3, section?.columns ?? 3) : ((section?.columns ?? 3) >= 3 ? 4 : (section?.columns ?? 3))) as 1 | 2 | 3 | 4;
	$: spanOptions = Array.from({ length: maxCols }, (_, i) => i + 1).map((span) => ({ value: String(span), label: `${span}×` }));
	$: heightOptions = [
		{ value: 'sm', label: 'S', aria: 'Small height' },
		{ value: 'md', label: 'M', aria: 'Medium height' },
		{ value: 'lg', label: 'L', aria: 'Large height' }
	];
	$: surfaceOptions = [
		{ value: 'all', label: 'All', aria: 'All screens' },
		{ value: 'desktop', label: 'Desktop', aria: 'Desktop only' },
		{ value: 'mobile', label: 'Phone', aria: 'Phone only' }
	];

	function close() {
		bentoUi.update((state) => ({ ...state, menu: null }));
	}

	function announce(message: string) {
		bentoUi.update((state) => ({ ...state, announcement: message }));
	}

	function onPointerDown(event: PointerEvent) {
		if (menuEl && !menuEl.contains(event.target as Node)) close();
	}

	function onKeyDown(event: KeyboardEvent) {
		if (event.key === 'Escape') close();
	}

	function onViewportChange() {
		isSheet = typeof window !== 'undefined' && window.matchMedia('(max-width: 900px)').matches;
	}

	function onSheetDown(event: PointerEvent) {
		if (!isSheet || event.button > 0) return;
		sheetDragging = true;
		sheetStartY = event.clientY;
		sheetStartTime = performance.now();
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		window.addEventListener('pointermove', onSheetMove, { passive: false });
		window.addEventListener('pointerup', onSheetUp);
	}

	function onSheetMove(event: PointerEvent) {
		if (!sheetDragging || !menuEl) return;
		event.preventDefault();
		sheetShift = Math.max(0, event.clientY - sheetStartY);
		menuEl.style.transform = `translateY(${sheetShift}px)`;
		menuEl.style.opacity = String(Math.max(0.55, 1 - sheetShift / 360));
	}

	function onSheetUp() {
		if (!sheetDragging) return;
		sheetDragging = false;
		window.removeEventListener('pointermove', onSheetMove);
		window.removeEventListener('pointerup', onSheetUp);
		const velocity = sheetShift / Math.max(1, performance.now() - sheetStartTime);
		if (!menuEl) return;
		if (sheetShift > 96 || velocity > 0.55) {
			menuEl.style.transform = '';
			menuEl.style.opacity = '';
			close();
			return;
		}
		const element = menuEl;
		const from = sheetShift;
		sheetShift = 0;
		element.animate(
			[
				{ transform: `translateY(${from}px)`, opacity: Math.max(0.55, 1 - from / 360) },
				{ transform: 'translateY(0px)', opacity: 1 }
			],
			{ duration: 220, easing: 'var(--ease-ios, cubic-bezier(0.32, 0.72, 0, 1))' }
		);
	}

	onMount(() => {
		onViewportChange();
		const rect = menuEl?.getBoundingClientRect();
		const maxLeft = window.innerWidth - WIDTH - 12;
		left = Math.max(12, Math.min(left, maxLeft));
		top = Math.min(top, window.innerHeight - (rect?.height ?? 320) - 12);
		if (menuEl) {
			const menuRect = menuEl.getBoundingClientRect();
			const originX = Math.max(0, Math.min(WIDTH, anchor.x - menuRect.left));
			const originY = Math.max(0, Math.min(menuRect.height, anchor.y - menuRect.top));
			menuEl.style.transformOrigin = `${originX}px ${originY}px`;
			if (!isSheet) {
				animateSpring(
					menuEl,
					(progress) => ({
						transform: `scale(${0.86 + 0.14 * progress})`,
						opacity: String(Math.min(1, progress * 1.6))
					}),
					'bouncy',
					{ duration: 360 }
				);
			}
		}
		window.addEventListener('pointerdown', onPointerDown, true);
		window.addEventListener('keydown', onKeyDown);
		window.addEventListener('resize', onViewportChange);
		document.body.classList.add('bento-menu-open');
		document
			.querySelector(`.bento-cell[data-block-id="${block.instanceId.replace(/"/g, '')}"]`)
			?.classList.add('is-menu-target');
	});

	onDestroy(() => {
		if (typeof window === 'undefined') return;
		window.removeEventListener('pointerdown', onPointerDown, true);
		window.removeEventListener('keydown', onKeyDown);
		window.removeEventListener('resize', onViewportChange);
		window.removeEventListener('pointermove', onSheetMove);
		window.removeEventListener('pointerup', onSheetUp);
		document.body.classList.remove('bento-menu-open');
		document
			.querySelector(`.bento-cell[data-block-id="${block.instanceId.replace(/"/g, '')}"]`)
			?.classList.remove('is-menu-target');
	});

	function configure() {
		bentoUi.update((state) => ({ ...state, panel: 'configure', selectedBlockId: block.instanceId, menu: null, railOpen: true }));
	}

	function pickSpan(span: 1 | 2 | 3 | 4) {
		setBlockSpan(block.instanceId, span);
		glassCue('detent', { step: Math.min(3, span) as 1 | 2 | 3 });
		announce(`Size set to ${span} of ${maxCols} columns.`);
	}

	function pickHeight(height: 'sm' | 'md' | 'lg') {
		setBlockHeight(block.instanceId, height);
		announce(`Height set to ${height === 'sm' ? 'small' : height === 'lg' ? 'large' : 'medium'}.`);
	}

	function pickView(view: string) {
		setBlockView(block.instanceId, view);
		glassCue('detent');
		announce(`View switched to ${view}.`);
	}

	function pickSurface(surface: 'all' | 'desktop' | 'mobile') {
		setBlockSurface(block.instanceId, surface);
		announce(surface === 'all' ? 'Visible on all screens.' : `Visible on ${surface} only.`);
	}

	function toggleLocked() {
		toggleBlockLock(block.instanceId);
		glassCue('lock');
		announce(block.locked ? 'Block unlocked.' : 'Block locked.');
	}

	function toggleHidden() {
		toggleBlockEnabled(block.instanceId);
		announce(block.enabled ? 'Block hidden. It stays available in Layers.' : 'Block shown.');
	}

	function duplicate() {
		const id = duplicateBlock(block.instanceId);
		if (id) {
			announce('Block duplicated.');
			bentoUi.update((state) => ({ ...state, selectedBlockId: id }));
		}
		close();
	}

	function moveTo(section: DashboardSection) {
		if (!section) return;
		moveBlock(block.instanceId, section.id, section.blocks.length);
		announce(`Moved to ${section.title || 'section'}.`);
		close();
	}

	function remove() {
		removeBlock(block.instanceId);
		glassCue('remove');
		announce('Block removed. Press Ctrl+Z to undo.');
		close();
	}
</script>

{#if isSheet}
	<div class="sheet-scrim" role="presentation" on:pointerdown={close}></div>
{/if}

<div class="block-menu lg-popover" class:as-sheet={isSheet} bind:this={menuEl} style="left: {left}px; top: {top}px" role="dialog" aria-label="{entry?.title ?? block.type} options" tabindex="-1" use:glassSheen>
	{#if isSheet}
		<div class="sheet-grab" on:pointerdown={onSheetDown} aria-hidden="true"><span></span></div>
	{/if}
	<header class="menu-head">
		<NavIcon name={(entry?.icon ?? 'layers') as ComponentProps<NavIcon>['name']} size={15} />
		<span>{entry?.title ?? block.type}</span>
	</header>

	<button type="button" class="menu-item" on:click={configure}>
		<NavIcon name="sliders" size={14} />
		<span>Configure</span>
		<span class="hint">{block.type}</span>
	</button>

	{#if entry?.views?.length}
		<div class="menu-group">
			<span class="group-label">View</span>
			<SegmentedGlass ariaLabel="Block view" value={viewValue} options={viewOptions} on:change={(event) => pickView(event.detail)} />
		</div>
	{/if}

	<div class="menu-group">
		<span class="group-label">Columns</span>
		<SegmentedGlass
			ariaLabel="Column span"
			value={spanValue}
			options={spanOptions}
			on:change={(event) => pickSpan(Number(event.detail) as 1 | 2 | 3 | 4)}
		/>
	</div>

	<div class="menu-group">
		<span class="group-label">Height</span>
		<SegmentedGlass
			ariaLabel="Block height"
			value={heightValue}
			options={heightOptions}
			on:change={(event) => pickHeight(event.detail as 'sm' | 'md' | 'lg')}
		/>
	</div>

	<div class="menu-group">
		<span class="group-label">Show on</span>
		<SegmentedGlass
			ariaLabel="Visible on"
			value={surfaceValue}
			options={surfaceOptions}
			on:change={(event) => pickSurface(event.detail as 'all' | 'desktop' | 'mobile')}
		/>
	</div>

	{#if entry?.multiInstance}
		<button type="button" class="menu-item" on:click={duplicate}>
			<NavIcon name="copy" size={14} />
			<span>Duplicate</span>
		</button>
	{/if}

	{#if sections.length > 1 && section}
		<div class="menu-group">
			<span class="group-label">Move to</span>
			{#each sections as target}
				{#if target.id !== section.id}
					<button type="button" class="menu-item sub" on:click={() => moveTo(target)}>
						<NavIcon name="arrow-right" size={13} />
						<span>{target.title || 'Untitled section'}</span>
					</button>
				{/if}
			{/each}
		</div>
	{/if}

	<div class="menu-divider"></div>

	<button type="button" class="menu-item" on:click={toggleLocked}>
		<NavIcon name="lock" size={14} />
		<span>{block.locked ? 'Unlock' : 'Lock position'}</span>
	</button>
	<button type="button" class="menu-item" on:click={toggleHidden}>
		<NavIcon name={block.enabled ? 'minus' : 'plus'} size={14} />
		<span>{block.enabled ? 'Hide block' : 'Show block'}</span>
	</button>
	<button type="button" class="menu-item danger" on:click={remove}>
		<NavIcon name="trash" size={14} />
		<span>Remove block</span>
	</button>
</div>

<style>
	.block-menu {
		position: fixed;
		z-index: 1200;
		width: 244px;
		padding: 0.4rem;
		border-radius: 14px;
		color: var(--text-primary);
		max-height: min(72vh, 560px);
		overflow-y: auto;
		overscroll-behavior: contain;
	}
	:global(body.bento-menu-open .bento-cell) {
		opacity: 0.72;
		transition: opacity 0.18s ease;
	}
	:global(body.bento-menu-open .bento-cell.is-menu-target) {
		opacity: 1;
	}
	.menu-head {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		padding: 0.4rem 0.5rem 0.5rem;
		font-size: 0.74rem;
		font-weight: 800;
		color: var(--text-secondary);
		border-bottom: 1px solid color-mix(in srgb, var(--border-subtle) 60%, transparent);
		margin-bottom: 0.25rem;
	}
	.menu-item {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		width: 100%;
		padding: 0.44rem 0.5rem;
		border: none;
		border-radius: 8px;
		background: transparent;
		color: var(--text-primary);
		font-size: 0.78rem;
		font-weight: 600;
		text-align: left;
		cursor: pointer;
		transition: background-color 0.12s ease, color 0.12s ease;
	}
	.menu-item:hover {
		background: color-mix(in srgb, var(--accent) 12%, transparent);
		color: var(--accent);
	}
	.menu-item.danger:hover {
		background: color-mix(in srgb, var(--danger, #ef4444) 14%, transparent);
		color: var(--danger, #ef4444);
	}
	.menu-item .hint {
		margin-left: auto;
		font-size: 0.64rem;
		font-weight: 600;
		opacity: 0.6;
	}
	.menu-item.sub {
		padding-left: 0.9rem;
		font-weight: 500;
	}
	.menu-group {
		padding: 0.3rem 0.5rem 0.35rem;
		display: grid;
		gap: 0.3rem;
	}
	.group-label {
		font-size: 0.62rem;
		font-weight: 800;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--text-secondary);
		opacity: 0.8;
	}
	.menu-divider {
		height: 1px;
		background: color-mix(in srgb, var(--border-subtle) 60%, transparent);
		margin: 0.3rem 0.35rem;
	}

	.sheet-scrim {
		position: fixed;
		inset: 0;
		z-index: 1190;
		background: rgba(4, 6, 12, 0.42);
		-webkit-backdrop-filter: blur(3px);
		backdrop-filter: blur(3px);
		animation: scrimIn 180ms ease-out;
	}
	@keyframes scrimIn {
		from {
			opacity: 0;
		}
		to {
			opacity: 1;
		}
	}
	.sheet-grab {
		display: grid;
		place-items: center;
		height: 22px;
		margin: -0.15rem 0 0.2rem;
		touch-action: none;
		cursor: grab;
	}
	.sheet-grab span {
		width: 38px;
		height: 4px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--text-secondary) 45%, transparent);
	}

	@media (max-width: 900px) {
		.block-menu.as-sheet {
			left: 0 !important;
			right: 0;
			top: auto !important;
			bottom: 0;
			width: auto;
			max-height: 82vh;
			border-radius: 22px 22px 0 0;
			border-bottom: none;
			padding: 0.55rem 0.65rem calc(0.9rem + env(safe-area-inset-bottom, 0px));
			transform-origin: bottom center !important;
			box-shadow: var(--lg-bevel), 0 -18px 48px -12px rgba(0, 0, 0, 0.45);
		}
		.block-menu.as-sheet .menu-item {
			min-height: 46px;
			font-size: 0.86rem;
			padding: 0.6rem 0.65rem;
		}
		.block-menu.as-sheet .menu-group {
			padding: 0.35rem 0.5rem 0.4rem;
		}
		.block-menu.as-sheet .group-label {
			font-size: 0.66rem;
		}
		.block-menu.as-sheet :global(button) {
			min-height: 38px;
		}
	}
	:global(:root[data-reduced-motion='true']) .sheet-scrim {
		animation: none;
	}
	@media (prefers-reduced-motion: reduce) {
		.sheet-scrim {
			animation: none;
		}
	}
</style>
