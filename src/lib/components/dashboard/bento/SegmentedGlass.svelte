<script lang="ts">
	import { createEventDispatcher, tick } from 'svelte';
	import type { ComponentProps } from 'svelte';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import { glassSheen } from '$lib/dashboard/spring';

	interface SegmentOption {
		value: string;
		label: string;
		icon?: ComponentProps<NavIcon>['name'];
		aria?: string;
	}

	export let value: string;
	export let options: SegmentOption[];
	export let compact = false;
	export let ariaLabel = '';

	const dispatch = createEventDispatcher<{ change: string }>();

	let rootEl: HTMLDivElement | null = null;
	let buttons: HTMLButtonElement[] = [];
	let thumbX = 0;
	let thumbW = 0;
	let ready = false;

	function measure() {
		const button = buttons[options.findIndex((option) => option.value === value)];
		if (!button) return;
		thumbX = button.offsetLeft;
		thumbW = button.offsetWidth;
		ready = true;
	}

	function scheduleMeasure() {
		tick().then(() => {
			measure();
			if (typeof requestAnimationFrame === 'function') {
				requestAnimationFrame(measure);
			}
		});
	}

	function watch(node: HTMLElement) {
		const observer = new ResizeObserver(() => measure());
		observer.observe(node);
		for (const button of buttons) {
			if (button) observer.observe(button);
		}
		scheduleMeasure();
		return {
			destroy() {
				observer.disconnect();
			}
		};
	}

	$: if (rootEl && options.length) {
		// `value` must be read synchronously or this effect never re-runs when
		// the selection (or a hovered thumb swap) changes.
		void value;
		scheduleMeasure();
	}
</script>

<div
	class="seg-glass"
	class:compact
	role="group"
	aria-label={ariaLabel}
	bind:this={rootEl}
	use:glassSheen
	use:watch
>
	<span
		class="lg-thumb"
		class:ready
		aria-hidden="true"
		style="transform: translateX({thumbX}px); width: {thumbW}px"
	></span>
	{#each options as option, index}
		<button
			type="button"
			bind:this={buttons[index]}
			class:active={value === option.value}
			aria-pressed={value === option.value}
			aria-label={option.aria ?? option.label}
			on:click={() => dispatch('change', option.value)}
		>
			{#if option.icon}
				<NavIcon name={option.icon} size={compact ? 12 : 13} />
			{/if}
			<span>{option.label}</span>
		</button>
	{/each}
</div>

<style>
	.seg-glass {
		position: relative;
		display: grid;
		grid-auto-flow: column;
		grid-auto-columns: 1fr;
		gap: 2px;
		padding: 3px;
		border-radius: calc(var(--bento-inner-radius, 10px) + 2px);
		background: color-mix(in srgb, var(--text-secondary) 9%, transparent);
		isolation: isolate;
	}
	.seg-glass.compact {
		padding: 2px;
		gap: 1px;
	}
	.lg-thumb {
		position: absolute;
		top: 3px;
		bottom: 3px;
		left: 0;
		border-radius: var(--bento-inner-radius, 8px);
		background: var(--lg-thumb-bg, color-mix(in srgb, var(--accent) 16%, var(--surface-panel)));
		border: 1px solid color-mix(in srgb, var(--accent) 28%, transparent);
		box-shadow: var(--lg-lifted-rim, 0 2px 8px rgba(0, 0, 0, 0.12));
		opacity: 0;
		pointer-events: none;
		z-index: 0;
		will-change: transform, width;
		transition:
			transform 240ms var(--ease-ios-spring, cubic-bezier(0.22, 1, 0.36, 1)),
			width 240ms var(--ease-ios-spring, cubic-bezier(0.22, 1, 0.36, 1)),
			opacity 160ms ease;
	}
	.seg-glass.compact .lg-thumb {
		top: 2px;
		bottom: 2px;
	}
	.lg-thumb.ready {
		opacity: 1;
	}
	button {
		position: relative;
		z-index: 1;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.32rem;
		min-height: 30px;
		padding: 0.3rem 0.5rem;
		border: none;
		border-radius: var(--bento-inner-radius, 8px);
		background: transparent;
		color: var(--text-secondary);
		font-size: 0.72rem;
		font-weight: 700;
		cursor: pointer;
		transition: color 160ms var(--ease-ios);
	}
	.compact button {
		min-height: 24px;
		padding: 0.2rem 0.3rem;
		font-size: 0.68rem;
	}
	button.active {
		color: var(--accent);
	}
	button:hover:not(.active) {
		color: var(--text-primary);
	}
	:global(:root[data-reduced-motion='true']) .lg-thumb {
		transition: none;
	}
	@media (prefers-reduced-motion: reduce) {
		.lg-thumb {
			transition: none;
		}
	}
</style>
