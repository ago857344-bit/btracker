<script lang="ts">
	import { createEventDispatcher, onDestroy } from 'svelte';
	import type { ComponentProps } from 'svelte';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import { bentoUi } from '$lib/stores/bento';
	import { cycleBlockSpan, removeBlock, setBlockHeight, setBlockSizePreset, setBlockSpan } from '$lib/dashboard/actions';
	import { glassCue } from '$lib/utils/feedback';
	import { prefersReducedMotion } from '$lib/dashboard/spring';
	import type { DashboardBlockInstance } from '$lib/types/tracker';
	import type { WidgetRegistryEntry } from '$lib/dashboard/registry';

	export let block: DashboardBlockInstance;
	export let entry: WidgetRegistryEntry;
	export let editing = false;
	export let selected = false;
	export let grabbed = false;
	export let dragging = false;
	export let editIndex = 0;
	export let maxCols: 1 | 2 | 3 | 4 = 3;

	const dispatch = createEventDispatcher<{
		menu: { x: number; y: number };
		gripdown: PointerEvent;
		gripkey: KeyboardEvent;
	}>();

	type HeightBand = 'sm' | 'md' | 'lg';
	const HEIGHT_ORDER: HeightBand[] = ['sm', 'md', 'lg'];
	const HEIGHT_LABEL: Record<HeightBand, string> = { sm: 'small', md: 'medium', lg: 'large' };

	$: appearance = (block.config?.appearance as { title?: string; accent?: string; showHeader?: boolean } | undefined) ?? {};
	$: title = appearance.title?.trim() || entry.title;
	$: showHeader = editing || appearance.showHeader !== false;
	$: accent = appearance.accent || undefined;
	$: currentHeight = (block.height ?? 'md') as HeightBand;

	let resizing: {
		pointerId: number;
		startX: number;
		startY: number;
		span: 1 | 2 | 3 | 4;
		height: HeightBand;
		columnWidth: number;
		columnGap: number;
		baseHeight: number;
	} | null = null;
	let previewSpan: 1 | 2 | 3 | 4 = (block.span as 1 | 2 | 3 | 4) ?? 1;
	let previewHeight: HeightBand = currentHeight;
	let previewBox = { width: 0, height: 0 };
	let blockEl: HTMLElement | null = null;

	/** The body min-heights the height bands resolve to; used to preview growth. */
	const BAND_MIN_BODY: Record<HeightBand, number> = { sm: 92, md: 0, lg: 260 };

	$: previewLabel = `${previewSpan}× · ${previewHeight === 'sm' ? 'S' : previewHeight === 'lg' ? 'L' : 'M'}`;

	function openMenu(event: MouseEvent) {
		const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
		dispatch('menu', { x: rect.right, y: rect.bottom + 6 });
	}

	function cycleSpan() {
		const next = (block.span >= maxCols ? 1 : block.span + 1) as 1 | 2 | 3 | 4;
		cycleBlockSpan(block.instanceId, maxCols);
		glassCue('span', { step: Math.min(3, next) as 1 | 2 | 3 });
		bentoUi.update((state) => ({ ...state, announcement: `Width set to ${next} of ${maxCols} columns.` }));
	}

	$: activeSizePreset =
		(block.span === 1 && currentHeight === 'sm'
			? 'sm'
			: block.span === 2 && currentHeight === 'lg'
				? 'lg'
				: block.span === 2 && currentHeight === 'md'
					? 'md'
					: null) as HeightBand | null;

	function applySizePreset(preset: HeightBand) {
		const targetSpan: 1 | 2 | 3 = preset === 'sm' ? 1 : 2;
		setBlockSizePreset(block.instanceId, targetSpan, preset);
		glassCue('detent', { step: preset === 'sm' ? 1 : preset === 'md' ? 2 : 3 });
		bentoUi.update((state) => ({ ...state, announcement: `Size set to ${HEIGHT_LABEL[preset]}.` }));
	}

	function quickRemove() {
		removeBlock(block.instanceId);
		glassCue('remove');
		bentoUi.update((state) => ({
			...state,
			selectedBlockId: state.selectedBlockId === block.instanceId ? null : state.selectedBlockId,
			announcement: 'Block removed.'
		}));
	}

	function clamp(value: number, min: number, max: number) {
		return Math.max(min, Math.min(max, value));
	}

	function gridMetrics(el: HTMLElement) {
		const grid = el.closest('.bento-grid') as HTMLElement | null;
		const fallback = { columnWidth: 160, columnGap: 17.6 };
		if (!grid) return fallback;
		const styles = getComputedStyle(grid);
		const columns = styles.gridTemplateColumns
			.split(' ')
			.map((value) => Number.parseFloat(value))
			.filter((value) => Number.isFinite(value) && value > 0);
		const gap = Number.parseFloat(styles.columnGap);
		return {
			columnWidth: columns[0] ?? 160,
			columnGap: Number.isFinite(gap) ? gap : 17.6
		};
	}

	/** Snap the glass preview frame to the pending span/height without reflowing the card. */
	function refreshPreviewFrame() {
		if (!resizing || !blockEl) return;
		const width = previewSpan * resizing.columnWidth + (previewSpan - 1) * resizing.columnGap;
		const grid = blockEl.closest('.bento-grid') as HTMLElement | null;
		const gridRect = grid?.getBoundingClientRect();
		const cardRect = blockEl.getBoundingClientRect();
		// Clamp to the grid's right edge so the growing frame never spills sideways.
		const maxWidth = gridRect && cardRect ? gridRect.right - cardRect.left : width;
		const grown = resizing.baseHeight - BAND_MIN_BODY[resizing.height] + BAND_MIN_BODY[previewHeight];
		previewBox = {
			width: Math.round(Math.max(40, Math.min(width, maxWidth))),
			height: Math.round(Math.max(72, Math.min(grown, 640)))
		};
	}

	function onResizeDown(event: PointerEvent) {
		if (event.button !== 0 || block.locked || !editing) return;
		event.preventDefault();
		event.stopPropagation();
		const el = event.currentTarget as HTMLElement;
		el.setPointerCapture(event.pointerId);
		const metrics = gridMetrics(el);
		const baseHeight = blockEl?.getBoundingClientRect().height ?? 220;
		resizing = {
			pointerId: event.pointerId,
			startX: event.clientX,
			startY: event.clientY,
			span: clamp(block.span, 1, maxCols) as 1 | 2 | 3 | 4,
			height: currentHeight,
			columnWidth: metrics.columnWidth,
			columnGap: metrics.columnGap,
			baseHeight
		};
		previewSpan = clamp(block.span, 1, maxCols) as 1 | 2 | 3 | 4;
		previewHeight = currentHeight;
		refreshPreviewFrame();
		glassCue('detent');
		window.addEventListener('pointermove', onResizeMove);
		window.addEventListener('pointerup', onResizeUp);
		window.addEventListener('pointercancel', cancelResize);
		window.addEventListener('keydown', onResizeKey, true);
		document.body.classList.add('bento-resizing');
	}

	function onResizeMove(event: PointerEvent) {
		if (!resizing) return;
		if (event.pointerId !== resizing.pointerId) return;
		const deltaSpan = Math.round((event.clientX - resizing.startX) / resizing.columnWidth);
		const nextSpan = clamp(resizing.span + deltaSpan, 1, maxCols) as 1 | 2 | 3 | 4;
		const deltaHeight = Math.round((event.clientY - resizing.startY) / 72);
		const nextHeight =
			HEIGHT_ORDER[clamp(HEIGHT_ORDER.indexOf(resizing.height) + deltaHeight, 0, 2)];

		if (nextSpan !== previewSpan) {
			previewSpan = nextSpan;
			refreshPreviewFrame();
			glassCue('span', { step: Math.min(3, nextSpan) as 1 | 2 | 3 });
		}
		if (nextHeight !== previewHeight) {
			previewHeight = nextHeight;
			refreshPreviewFrame();
			glassCue('detent');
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
		const nextSpan = previewSpan;
		const nextHeight = previewHeight;
		detachResize();
		if (nextSpan !== state.span) {
			setBlockSpan(block.instanceId, nextSpan);
			bentoUi.update((s) => ({ ...s, announcement: `Width set to ${nextSpan} of ${maxCols} columns.` }));
		}
		if (nextHeight !== state.height) {
			setBlockHeight(block.instanceId, nextHeight);
			bentoUi.update((s) => ({ ...s, announcement: `Height set to ${HEIGHT_LABEL[nextHeight]}.` }));
		}
		if (nextSpan !== state.span || nextHeight !== state.height) glassCue('drop');
	}

	function cancelResize() {
		if (!resizing) return;
		previewSpan = resizing.span;
		previewHeight = resizing.height;
		detachResize();
		bentoUi.update((s) => ({ ...s, announcement: 'Resize cancelled.' }));
	}

	function onResizeKey(event: KeyboardEvent) {
		if (!resizing) return;
		if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			cancelResize();
		}
	}

	/** FLIP-style settle whenever the card's box changes (span / height / viewport). */
	function sizeMorph(node: HTMLElement) {
		let last: { width: number; height: number } | null = null;
		const observer = new ResizeObserver(() => {
			const rect = node.getBoundingClientRect();
			const width = Math.round(rect.width);
			const height = Math.round(rect.height);
			if (!width || !height) return;
			if (last && !prefersReducedMotion()) {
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
						{ duration: 420, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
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

	onDestroy(detachResize);
</script>

<article
	class="bento-block"
	class:is-editing={editing}
	class:is-selected={selected}
	class:is-grabbed={grabbed}
	class:is-dragging={dragging}
	class:is-disabled={!block.enabled}
	class:is-resizing={!!resizing}
	class:is-jiggling={editing && !block.locked && !selected && !dragging}
	class:h-sm={block.height === 'sm'}
	class:h-lg={block.height === 'lg'}
	style="--block-accent: {accent ?? 'var(--accent)'}; --block-span: {block.span}; --jiggle-delay: {editIndex % 5}"
	role="group"
	aria-label={title}
	bind:this={blockEl}
	use:sizeMorph
>
	{#if editing}
		<div class="edit-chrome">
			<div class="chrome-left lg-chrome">
				<button
					type="button"
					class="grip"
					class:locked={block.locked}
					title={block.locked ? 'Locked — unlock to move' : 'Drag to move, or press Space then use arrow keys'}
					aria-label="Move {title}"
					on:pointerdown={(event) => {
						if (event.button === 0) dispatch('gripdown', event);
					}}
					on:keydown={(event) => dispatch('gripkey', event)}
				>
					<NavIcon name={block.locked ? 'lock' : 'drag'} size={15} />
				</button>
				{#if !block.enabled}
					<span class="hidden-chip">Hidden</span>
				{/if}
			</div>

			<div class="chrome-right">
				{#if !block.locked}
					<div class="size-pills" role="group" aria-label="Snap {title} size">
						<button
							type="button"
							class="size-pill"
							class:active={activeSizePreset === 'sm'}
							title="Snap to Small (1×1)"
							on:click|stopPropagation={() => applySizePreset('sm')}
						>S</button>
						<button
							type="button"
							class="size-pill"
							class:active={activeSizePreset === 'md'}
							title="Snap to Medium (2×1)"
							on:click|stopPropagation={() => applySizePreset('md')}
						>M</button>
						<button
							type="button"
							class="size-pill"
							class:active={activeSizePreset === 'lg'}
							title="Snap to Large (2×2)"
							on:click|stopPropagation={() => applySizePreset('lg')}
						>L</button>
					</div>
				{/if}
				<button
					type="button"
					class="span-chip"
					title="Width: {block.span} of {maxCols} columns — click to cycle"
					aria-label="Change width, currently {block.span} of {maxCols} columns"
					on:click|stopPropagation={cycleSpan}
				>
					{block.span}×
				</button>
				<button
					type="button"
					class="menu-btn lg-chrome"
					title="Block actions"
					aria-label="{title} actions"
					aria-haspopup="menu"
					on:click|stopPropagation={openMenu}
				>
					<NavIcon name="sliders" size={15} />
				</button>
				{#if !block.locked}
					<button
						type="button"
						class="remove-btn lg-chrome"
						title="Remove widget"
						aria-label="Remove {title}"
						on:click|stopPropagation={quickRemove}
					>
						<NavIcon name="x" size={13} />
					</button>
				{/if}
			</div>

			{#if !block.locked}
				<button
					type="button"
					class="resize-handle"
					aria-label="Resize {title}"
					title="Drag to resize width and height"
					on:pointerdown={onResizeDown}
				>
					<svg viewBox="0 0 22 22" aria-hidden="true">
						<path d="M21 9v10.5A1.5 1.5 0 0 1 19.5 21H9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
						<path d="M21 15v4.5a1.5 1.5 0 0 1-1.5 1.5H15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" opacity="0.55" />
					</svg>
				</button>
			{/if}

			{#if resizing}
				<span class="resize-readout lg-popover" aria-live="polite">{previewLabel}</span>
			{/if}
		</div>
	{/if}

	{#if resizing}
		<div
			class="resize-preview"
			aria-hidden="true"
			style="width: {previewBox.width}px; height: {previewBox.height}px"
		></div>
	{/if}

	{#if showHeader}
		<header class="block-head">
			<span class="block-icon"><NavIcon name={entry.icon as ComponentProps<NavIcon>['name']} size={17} /></span>
			<div class="block-titles">
				<p class="eyebrow">{entry.eyebrow}</p>
				<h3>{title}</h3>
			</div>
			{#if block.surface && block.surface !== 'all'}
				<span class="surface-chip" title="Only visible on {block.surface}">{block.surface === 'mobile' ? 'Phone only' : 'Desktop only'}</span>
			{/if}
		</header>
	{/if}

	<div class="block-body">
		<slot />
	</div>
</article>

<style>
	.bento-block {
		position: relative;
		display: flex;
		flex-direction: column;
		min-width: 0;
		width: 100%;
		height: 100%;
		padding: 1.1rem 1.2rem 1.25rem;
		border: 1px solid var(--vision-bevel-border, var(--border-subtle));
		border-radius: var(--bento-card-radius, var(--radius-card));
		background: var(--vision-glass-bg, var(--surface-panel));
		backdrop-filter: var(--vision-glass-blur, blur(20px));
		-webkit-backdrop-filter: var(--vision-glass-blur, blur(20px));
		box-shadow: var(--shadow-card), var(--vision-bevel-inner, inset 0 1px 0 rgba(255, 255, 255, 0.08));
		overflow: hidden;
		transform: perspective(1000px) rotateX(var(--tilt-x, 0deg)) rotateY(var(--tilt-y, 0deg)) translateY(var(--card-lift, 0px));
		transition:
			box-shadow 0.25s ease,
			border-color 0.25s ease,
			opacity 0.2s ease,
			transform 0.22s var(--ease-spring, cubic-bezier(0.16, 1, 0.3, 1));
		container-type: inline-size;
	}
	@media (hover: hover) and (pointer: fine) {
		.bento-block:not(.is-editing):not(.is-dragging):not(.is-resizing) {
			transform-style: preserve-3d;
		}
		.bento-block:not(.is-editing):not(.is-dragging):not(.is-resizing):hover {
			will-change: transform;
			border-color: color-mix(in srgb, var(--block-accent, var(--accent)), var(--border-subtle) 45%);
			--card-lift: -3px;
			box-shadow:
				0 16px 44px -6px rgba(0, 0, 0, 0.34),
				0 0 0 1px color-mix(in srgb, var(--block-accent, var(--accent)) 14%, transparent),
				var(--vision-bevel-inner, inset 0 1px 0 rgba(255, 255, 255, 0.12));
		}
	}
	.bento-block.is-editing {
		cursor: default;
		border-color: color-mix(in srgb, var(--block-accent) 40%, var(--border-subtle));
		box-shadow: var(--shadow-card), 0 0 0 1px color-mix(in srgb, var(--block-accent) 14%, transparent);
	}
	.bento-block.is-editing:hover {
		border-color: color-mix(in srgb, var(--block-accent) 65%, var(--border-subtle));
	}
	.bento-block.is-selected {
		box-shadow: 0 0 0 2px color-mix(in srgb, var(--block-accent) 55%, transparent), var(--shadow-card);
	}
	.bento-block.is-grabbed {
		transform: translateY(-2px) scale(1.006);
		box-shadow: var(--lg-lifted-shadow), var(--lg-lifted-rim);
	}
	/* The board now recesses the origin cell; dimming the card too would double up. */
	.bento-block.is-dragging {
		border-style: dashed;
	}
	.bento-block.is-disabled {
		opacity: 0.55;
		filter: saturate(0.6);
	}
	.bento-block.is-disabled.is-editing {
		opacity: 0.7;
		border-style: dashed;
	}
	.bento-block.is-resizing {
		border-color: color-mix(in srgb, var(--block-accent) 80%, transparent);
		box-shadow: 0 0 0 2px color-mix(in srgb, var(--block-accent) 40%, transparent), var(--shadow-card);
		/* Let the preview frame extend past the card while a resize is in flight. */
		overflow: visible;
	}

	/* Whisper-quiet iOS edit-mode jiggle; paused on interaction. */
	.bento-block.is-jiggling {
		animation: bentoJiggle 2.6s ease-in-out infinite;
		animation-delay: calc(var(--jiggle-delay, 0) * -0.41s);
	}
	.bento-block.is-editing:hover,
	.bento-block.is-editing:focus-within,
	.bento-block.is-grabbed,
	.bento-block.is-selected,
	.bento-block.is-dragging,
	.bento-block.is-resizing {
		animation: none;
	}
	@keyframes bentoJiggle {
		0%,
		100% {
			transform: rotate(0deg);
		}
		25% {
			transform: rotate(-0.28deg);
		}
		75% {
			transform: rotate(0.28deg);
		}
	}
	:global(:root[data-reduced-motion='true']) .bento-block,
	:global(:root[data-eco='true']) .bento-block {
		animation: none !important;
	}
	@media (prefers-reduced-motion: reduce) {
		.bento-block {
			animation: none !important;
		}
	}

	.edit-chrome {
		position: absolute;
		inset: 0;
		/* Above the resize preview so corner controls stay crisp over the glass. */
		z-index: 7;
		pointer-events: none;
	}
	.chrome-left,
	.chrome-right {
		position: absolute;
		top: 0.42rem;
		display: flex;
		align-items: center;
		gap: 0.3rem;
		pointer-events: auto;
	}
	.chrome-left {
		left: 0.48rem;
		padding: 0.14rem;
		border-radius: 999px;
	}
	.chrome-right {
		right: 0.48rem;
	}
	/* iOS 18 corner chrome entrance: spring pop, staggered per card (capped upstream). */
	.chrome-left,
	.chrome-right,
	.resize-handle {
		animation: chromePop 260ms var(--ease-ios-spring, cubic-bezier(0.16, 1, 0.3, 1)) backwards;
		animation-delay: var(--edit-delay, 0ms);
	}
	@keyframes chromePop {
		from {
			opacity: 0;
			transform: scale(0.76);
		}
		to {
			opacity: 1;
			transform: scale(1);
		}
	}
	:global(:root[data-reduced-motion='true']) .chrome-left,
	:global(:root[data-reduced-motion='true']) .chrome-right,
	:global(:root[data-reduced-motion='true']) .resize-handle,
	:global(:root[data-eco='true']) .chrome-left,
	:global(:root[data-eco='true']) .chrome-right,
	:global(:root[data-eco='true']) .resize-handle {
		animation: none;
	}
	@media (prefers-reduced-motion: reduce) {
		.chrome-left,
		.chrome-right,
		.resize-handle {
			animation: none;
		}
	}
	.grip,
	.menu-btn {
		display: grid;
		place-items: center;
		width: 32px;
		height: 30px;
		border-radius: 999px;
		border: 1px solid transparent;
		background: transparent;
		color: var(--text-secondary);
		cursor: pointer;
		transition: color 0.14s ease, border-color 0.14s ease, background-color 0.14s ease;
	}
	.grip {
		cursor: grab;
		color: var(--block-accent);
		touch-action: none;
		-webkit-user-drag: none;
	}
	.grip:active {
		cursor: grabbing;
	}
	.grip.locked {
		cursor: not-allowed;
		color: var(--text-secondary);
	}
	.grip:hover,
	.menu-btn:hover {
		border-color: color-mix(in srgb, var(--block-accent) 40%, var(--border-subtle));
		background: color-mix(in srgb, var(--block-accent) 10%, transparent);
		color: var(--block-accent);
	}
	.menu-btn {
		width: 30px;
		height: 30px;
		color: var(--text-primary);
	}
	.grip:focus-visible,
	.menu-btn:focus-visible,
	.remove-btn:focus-visible,
	.size-pill:focus-visible,
	.span-chip:focus-visible,
	.resize-handle:focus-visible {
		outline: 2px solid var(--block-accent);
		outline-offset: 1px;
	}
	.size-pills {
		display: inline-flex;
		align-items: center;
		padding: 2px;
		border-radius: 999px;
		border: 1px solid color-mix(in srgb, var(--block-accent) 26%, var(--border-subtle));
		background: color-mix(in srgb, var(--surface-panel) 74%, transparent);
		-webkit-backdrop-filter: blur(12px);
		backdrop-filter: blur(12px);
	}
	/* Narrow cards can't fit the size pills next to the span chip and actions. */
	@container (max-width: 260px) {
		.size-pills {
			display: none;
		}
	}
	/* Keep grip and right-side actions separated on compact 4-column 1× cards. */
	@container (max-width: 215px) {
		.chrome-left {
			left: 0.34rem;
		}
		.chrome-right {
			right: 0.34rem;
			gap: 0.18rem;
		}
		.grip,
		.menu-btn,
		.remove-btn {
			width: 26px;
			height: 26px;
		}
		.span-chip {
			height: 24px;
			padding: 0 0.38rem;
			font-size: 0.64rem;
		}
		.hidden-chip {
			font-size: 0.54rem;
			padding: 0.08rem 0.26rem;
		}
	}
	.size-pill {
		border: none;
		background: transparent;
		color: var(--text-secondary);
		font-size: 0.6rem;
		font-weight: 800;
		padding: 0.16rem 0.36rem;
		border-radius: 999px;
		cursor: pointer;
		line-height: 1.1;
		transition: color 0.12s ease, background-color 0.12s ease;
	}
	.size-pill:hover {
		color: var(--text-primary);
	}
	.size-pill.active {
		background: var(--block-accent);
		color: var(--accent-contrast, #ffffff);
	}
	.remove-btn {
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		border-radius: 999px;
		border: 1px solid transparent;
		background: transparent;
		color: var(--text-secondary);
		cursor: pointer;
		transition: color 0.14s ease, border-color 0.14s ease, background-color 0.14s ease;
	}
	.remove-btn:hover {
		color: var(--danger, #ef4444);
		border-color: color-mix(in srgb, var(--danger, #ef4444) 45%, transparent);
		background: color-mix(in srgb, var(--danger, #ef4444) 12%, transparent);
	}
	.span-chip,
	.hidden-chip,
	.surface-chip {
		font-size: 0.62rem;
		font-weight: 800;
		letter-spacing: 0.04em;
		padding: 0.24rem 0.46rem;
		border-radius: 999px;
		border: 1px solid color-mix(in srgb, var(--block-accent) 30%, var(--border-subtle));
		color: var(--text-secondary);
		background: color-mix(in srgb, var(--surface-panel) 70%, transparent);
	}
	.span-chip {
		cursor: pointer;
		-webkit-backdrop-filter: blur(12px);
		backdrop-filter: blur(12px);
		transition: color 0.13s ease, border-color 0.13s ease, background-color 0.13s ease;
	}
	.span-chip:hover {
		color: var(--block-accent);
		border-color: color-mix(in srgb, var(--block-accent) 55%, var(--border-subtle));
		background: color-mix(in srgb, var(--block-accent) 12%, transparent);
	}
	.hidden-chip {
		color: #f59e0b;
		border-color: rgba(245, 158, 11, 0.45);
	}

	.resize-handle {
		position: absolute;
		right: 0.18rem;
		bottom: 0.18rem;
		display: grid;
		place-items: center;
		width: 40px;
		height: 40px;
		padding: 0;
		border: none;
		background: transparent;
		color: color-mix(in srgb, var(--block-accent) 70%, var(--text-secondary));
		cursor: nwse-resize;
		touch-action: none;
		pointer-events: auto;
		opacity: 0.75;
		transition: opacity 0.16s ease, color 0.16s ease;
	}
	/* Mirrors the board's bento-dragging guard: a resize sweep crossing other cards
	   must never start a native text selection. */
	:global(body.bento-resizing) {
		user-select: none;
		-webkit-user-select: none;
		cursor: nwse-resize;
	}
	:global(body.bento-resizing) * {
		cursor: nwse-resize;
	}
	.resize-handle:hover,
	.resize-handle:focus-visible {
		opacity: 1;
		color: var(--block-accent);
	}
	.resize-handle svg {
		width: 100%;
		height: 100%;
	}
	.resize-readout {
		position: absolute;
		left: 50%;
		bottom: 0.5rem;
		transform: translateX(-50%);
		padding: 0.2rem 0.55rem;
		border-radius: 999px;
		font-size: 0.66rem;
		font-weight: 800;
		letter-spacing: 0.03em;
		color: var(--block-accent);
		pointer-events: none;
		white-space: nowrap;
	}

	/* Live rubber-band target frame: glass fill from the shared --lg-* tokens so
	   strength / solid / eco / transparency overrides all keep working. */
	.resize-preview {
		position: absolute;
		top: 0;
		left: 0;
		z-index: 6;
		pointer-events: none;
		border-radius: var(--bento-card-radius, var(--radius-card));
		border: 1.5px dashed color-mix(in srgb, var(--block-accent) 60%, transparent);
		background: color-mix(in srgb, var(--block-accent) 10%, var(--lg-popover-bg));
		-webkit-backdrop-filter: var(--lg-blur);
		backdrop-filter: var(--lg-blur);
		box-shadow:
			inset 0 0 0 1px color-mix(in srgb, #ffffff 10%, transparent),
			0 18px 44px -26px color-mix(in srgb, var(--block-accent) 55%, transparent);
		transition: width 220ms var(--ease-ios), height 220ms var(--ease-ios);
		will-change: width, height;
	}
	:global(:root[data-reduced-motion='true']) .resize-preview,
	:global(:root[data-eco='true']) .resize-preview {
		transition: none;
	}
	@media (prefers-reduced-motion: reduce) {
		.resize-preview {
			transition: none;
		}
	}

	.bento-block.is-editing .block-icon {
		opacity: 0;
	}
	.bento-block.is-editing .surface-chip {
		visibility: hidden;
	}

	.block-head {
		display: flex;
		align-items: center;
		gap: 0.65rem;
		margin-bottom: 0.85rem;
	}
	.block-icon {
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		flex: 0 0 28px;
		border-radius: 8px;
		color: var(--block-accent);
		background: color-mix(in srgb, var(--block-accent) 12%, transparent);
		border: 1px solid color-mix(in srgb, var(--block-accent) 22%, transparent);
		box-shadow: 0 0 12px color-mix(in srgb, var(--block-accent) 14%, transparent), inset 0 1px 0 rgba(255, 255, 255, 0.25);
		transition: opacity 0.18s ease;
	}
	.block-titles {
		min-width: 0;
		flex: 1;
	}
	.eyebrow {
		margin: 0;
		color: var(--text-secondary);
		font-size: 0.64rem;
		font-weight: 800;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		opacity: 0.85;
	}
	h3 {
		margin: 0.12rem 0 0;
		font-size: 0.95rem;
		font-weight: 700;
		letter-spacing: -0.02em;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.surface-chip {
		flex-shrink: 0;
	}
	.block-body {
		flex: 1;
		min-height: 0;
	}
	.h-sm .block-body {
		min-height: 92px;
	}
	.h-lg .block-body {
		min-height: 260px;
	}
	@media (max-width: 768px) {
		.bento-block {
			padding: 1rem 0.9rem 1.15rem;
		}
		.grip {
			width: 34px;
			height: 32px;
		}
		.menu-btn {
			width: 32px;
			height: 32px;
		}
		.span-chip {
			padding: 0.3rem 0.5rem;
		}
		.resize-handle {
			width: 44px;
			height: 44px;
		}
	}
	@media (prefers-reduced-transparency: reduce) {
		.bento-block {
			backdrop-filter: none;
			-webkit-backdrop-filter: none;
			background: var(--surface-panel);
		}
	}
</style>
