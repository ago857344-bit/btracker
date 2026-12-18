<script lang="ts">
	import { createEventDispatcher, onMount } from 'svelte';
	import BentoBlockShell from './BentoBlockShell.svelte';
	import CustomCard from './CustomCard.svelte';
	import { widgetComponent, isCustomCard } from './widgetComponents';
	import { getRegistryEntry } from '$lib/dashboard/registry';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import type { DashboardBlockInstance } from '$lib/types/tracker';

	export let block: DashboardBlockInstance;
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

	$: entry = getRegistryEntry(block.type);
	$: component = widgetComponent(block.type);
	$: custom = isCustomCard(block.type);

	let root: HTMLElement | null = null;
	let mounted = false;

	onMount(() => {
		if (typeof IntersectionObserver === 'undefined' || !root) {
			mounted = true;
			return;
		}
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((observerEntry) => observerEntry.isIntersecting)) {
					mounted = true;
					observer.disconnect();
				}
			},
			{ rootMargin: '280px 0px' }
		);
		observer.observe(root);
		return () => observer.disconnect();
	});
</script>

<div class="bento-block-host" bind:this={root}>
	{#if entry}
		<BentoBlockShell {block} {entry} {editing} {selected} {grabbed} {dragging} {editIndex} {maxCols} on:menu on:gripdown on:gripkey>
			{#if custom}
				<CustomCard {block} {editing} />
			{:else if mounted}
				<svelte:component this={component} />
			{:else}
				<div class="mount-skeleton" aria-hidden="true">
					<span></span><span></span><span></span>
				</div>
			{/if}
		</BentoBlockShell>
	{:else}
		<div class="unknown-block">
			<NavIcon name="alert" size={16} />
			<span>Unknown block “{block.type}”</span>
			{#if editing}
				<span class="unknown-hint">Remove it from the ⋮ menu.</span>
			{/if}
		</div>
	{/if}
</div>

<style>
	.bento-block-host {
		display: flex;
		flex: 1 1 auto;
		min-width: 0;
		height: 100%;
	}
	.bento-block-host :global(.bento-block) {
		flex: 1;
	}
	.mount-skeleton {
		display: grid;
		gap: 0.55rem;
		padding: 0.15rem 0;
	}
	.mount-skeleton span {
		display: block;
		height: 0.75rem;
		border-radius: 6px;
		background: linear-gradient(
			90deg,
			color-mix(in srgb, var(--text-secondary) 10%, transparent),
			color-mix(in srgb, var(--text-secondary) 20%, transparent),
			color-mix(in srgb, var(--text-secondary) 10%, transparent)
		);
		background-size: 200% 100%;
		animation: shimmer 1.6s ease-in-out infinite;
	}
	.mount-skeleton span:nth-child(2) {
		width: 82%;
	}
	.mount-skeleton span:nth-child(3) {
		width: 60%;
	}
	@keyframes shimmer {
		0% {
			background-position: 160% 0;
		}
		100% {
			background-position: -60% 0;
		}
	}
	:global(:root[data-reduced-motion='true']) .mount-skeleton span {
		animation: none;
	}
	@media (prefers-reduced-motion: reduce) {
		.mount-skeleton span {
			animation: none;
		}
	}
	.unknown-block {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.9rem;
		border: 1px dashed var(--border-subtle);
		border-radius: var(--radius-card);
		color: var(--text-secondary);
		font-size: 0.8rem;
		width: 100%;
	}
	.unknown-hint {
		font-size: 0.72rem;
		opacity: 0.8;
	}
</style>
