<script lang="ts">
	import NavIcon from '$lib/components/NavIcon.svelte';
	import { customizingHome, tracker } from '$lib/stores/tracker';
	import {
		hasPremadeCustomization,
		resetPremadeCustomization,
		type ResolvedPremadeSection,
		togglePremadeSection
	} from '$lib/dashboard/premade';
	import type { PremadeLayoutKey } from '$lib/types/tracker';

	export let layout: PremadeLayoutKey;
	export let label: string;
	export let sections: ResolvedPremadeSection[] = [];

	$: isCustomized = hasPremadeCustomization(layout, $tracker.ui);
	$: hiddenSections = sections.filter((s) => !s.visible);

	function onKeyDown(event: KeyboardEvent) {
		if (event.key !== 'Escape') return;
		if (typeof document !== 'undefined' && document.querySelector('.modal-backdrop')) return;
		customizingHome.set(false);
	}
</script>

<svelte:window on:keydown={onKeyDown} />

<div class="premade-customize-bar glass" role="toolbar" aria-label="Customize {label} layout">
	<div class="pcb-left">
		<span class="pcb-badge">
			<NavIcon name="sliders" size={12} />
			<span>Customizing {label}</span>
		</span>
		<span class="pcb-hint">Reorder or hide sections below.</span>
	</div>

	<div class="pcb-right">
		{#if hiddenSections.length > 0}
			<div class="pcb-hidden-pills">
				{#each hiddenSections as sec (sec.id)}
					<button
						type="button"
						class="pcb-restore-chip"
						title="Show {sec.label}"
						on:click={() => togglePremadeSection(layout, sec.id)}
					>
						<NavIcon name="plus" size={11} />
						<span>{sec.label}</span>
					</button>
				{/each}
			</div>
		{/if}

		<slot />

		{#if isCustomized}
			<button
				type="button"
				class="pcb-btn pcb-reset"
				on:click={() => resetPremadeCustomization(layout)}
				title="Restore default {label} layout"
			>
				<NavIcon name="revise" size={12} />
				<span>Reset</span>
			</button>
		{/if}

		<button
			type="button"
			class="pcb-btn pcb-done"
			on:click={() => customizingHome.set(false)}
		>
			<NavIcon name="check" size={13} />
			<span>Done</span>
		</button>
	</div>
</div>

<style>
	.premade-customize-bar {
		position: sticky;
		top: 0.5rem;
		z-index: 40;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		flex-wrap: wrap;
		padding: 0.6rem 0.85rem;
		border-radius: 14px;
		border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--border-subtle));
		background: color-mix(in srgb, var(--surface-popup, var(--surface-panel)) 88%, transparent);
		backdrop-filter: blur(18px) saturate(160%);
		-webkit-backdrop-filter: blur(18px) saturate(160%);
		box-shadow: 0 12px 30px -10px rgba(0, 0, 0, 0.35);
	}
	.pcb-left {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		flex-wrap: wrap;
	}
	.pcb-badge {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.25rem 0.6rem;
		border-radius: 999px;
		background: color-mix(in srgb, var(--accent) 16%, transparent);
		color: var(--accent);
		font-size: 0.72rem;
		font-weight: 800;
	}
	.pcb-hint {
		font-size: 0.72rem;
		color: var(--text-secondary);
	}
	.pcb-right {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		flex-wrap: wrap;
	}
	.pcb-hidden-pills {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		flex-wrap: wrap;
	}
	.pcb-restore-chip {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		padding: 0.26rem 0.55rem;
		border-radius: 999px;
		border: 1px dashed var(--border-subtle);
		background: var(--surface-subtle);
		color: var(--text-secondary);
		font-size: 0.68rem;
		font-weight: 700;
		cursor: pointer;
		font-family: inherit;
		transition: all 0.15s ease;
	}
	.pcb-restore-chip:hover {
		border-color: var(--accent);
		color: var(--accent);
	}
	.pcb-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.35rem 0.75rem;
		border-radius: 9px;
		font-size: 0.74rem;
		font-weight: 750;
		cursor: pointer;
		font-family: inherit;
		border: 1px solid var(--border-subtle);
		transition: all 0.15s ease;
	}
	.pcb-reset {
		background: var(--surface-subtle);
		color: var(--text-secondary);
	}
	.pcb-reset:hover {
		color: var(--text-primary);
		border-color: var(--text-secondary);
	}
	.pcb-done {
		background: var(--accent);
		color: var(--accent-contrast, #ffffff);
		border-color: var(--accent);
	}
	.pcb-done:hover {
		filter: brightness(1.08);
	}
</style>
