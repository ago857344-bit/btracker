<script lang="ts">
	import BentoBlock from '$lib/components/dashboard/bento/BentoBlock.svelte';
	import { tracker } from '$lib/stores/tracker';
	import { createSectionViewHelper } from '$lib/state/sections';
	import { WIDGET_SIZE_TO_BLOCK } from '$lib/state/workspace';
	import type { DashboardBlockInstance, SectionBlockChoice } from '$lib/types/tracker';

	export let href: string;
	export let position: 'top' | 'bottom' = 'bottom';

	$: sec = createSectionViewHelper($tracker.ui, href);
	$: choices = position === 'top' ? sec.topWidgets : sec.bottomWidgets;
	$: cols = sec.columns;

	function toBlockInstance(choice: SectionBlockChoice, index: number): DashboardBlockInstance {
		const mapped = WIDGET_SIZE_TO_BLOCK[choice.size] ?? WIDGET_SIZE_TO_BLOCK['1x1'];
		return {
			instanceId: `section:${href}:${choice.id}`,
			type: choice.id,
			enabled: true,
			order: index,
			span: Math.min(mapped.span, cols) as 1 | 2 | 3,
			height: mapped.height,
			config: {}
		};
	}
</script>

{#if choices.length > 0}
	<section
		class="section-pinned-widgets pos-{position}"
		aria-label="{position === 'top' ? 'Pinned top' : 'Pinned bottom'} widgets"
		style="--sec-cols: {cols};"
	>
		<div class="pinned-bento-grid">
			{#each choices as choice, idx (`${choice.id}:${idx}`)}
				{@const block = toBlockInstance(choice, idx)}
				<div
					class="pinned-slot"
					style="grid-column: span {Math.min(block.span, cols)};"
				>
					<BentoBlock {block} maxCols={cols} editing={false} />
				</div>
			{/each}
		</div>
	</section>
{/if}

<style>
	.section-pinned-widgets.pos-top {
		margin-bottom: 1.25rem;
	}
	.section-pinned-widgets.pos-bottom {
		margin-top: 1.35rem;
	}
	.pinned-bento-grid {
		display: grid;
		grid-template-columns: repeat(var(--sec-cols, 2), minmax(0, 1fr));
		gap: 0.95rem;
		align-items: stretch;
	}
	.pinned-slot {
		min-width: 0;
		display: flex;
	}
	@media (max-width: 760px) {
		.pinned-bento-grid {
			grid-template-columns: 1fr;
		}
		.pinned-slot {
			grid-column: span 1 !important;
		}
	}
</style>
