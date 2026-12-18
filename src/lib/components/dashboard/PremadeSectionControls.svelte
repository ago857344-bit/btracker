<script lang="ts">
	import NavIcon from '$lib/components/NavIcon.svelte';
	import { movePremadeSection, togglePremadeSection } from '$lib/dashboard/premade';
	import type { PremadeLayoutKey } from '$lib/types/tracker';

	export let layout: PremadeLayoutKey;
	export let sectionId: string;
	export let label: string;
	export let visible = true;
	export let canMoveUp = true;
	export let canMoveDown = true;
	export let group: string | undefined = undefined;
</script>

<div class="premade-sec-controls" class:is-hidden={!visible}>
	<span class="psc-label">{label}</span>
	<div class="psc-actions">
		<button
			type="button"
			class="psc-btn"
			disabled={!canMoveUp}
			title="Move {label} earlier"
			aria-label="Move {label} earlier"
			on:click|stopPropagation={() => movePremadeSection(layout, sectionId, -1, group)}
		>
			↑
		</button>
		<button
			type="button"
			class="psc-btn"
			disabled={!canMoveDown}
			title="Move {label} later"
			aria-label="Move {label} later"
			on:click|stopPropagation={() => movePremadeSection(layout, sectionId, 1, group)}
		>
			↓
		</button>
		<button
			type="button"
			class="psc-btn psc-toggle"
			class:show={!visible}
			title={visible ? `Hide ${label}` : `Show ${label}`}
			on:click|stopPropagation={() => togglePremadeSection(layout, sectionId)}
		>
			<NavIcon name={visible ? 'x' : 'plus'} size={11} />
			<span>{visible ? 'Hide' : 'Show'}</span>
		</button>
	</div>
</div>

<style>
	.premade-sec-controls {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.35rem 0.6rem;
		margin-bottom: 0.65rem;
		border-radius: 10px;
		border: 1px dashed color-mix(in srgb, var(--accent) 45%, var(--border-subtle));
		background: color-mix(in srgb, var(--accent) 8%, var(--surface-subtle));
	}
	.premade-sec-controls.is-hidden {
		margin-bottom: 0;
		border-color: var(--border-subtle);
		background: var(--surface-subtle);
	}
	.psc-label {
		font-size: 0.68rem;
		font-weight: 800;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--accent);
	}
	.premade-sec-controls.is-hidden .psc-label {
		color: var(--text-secondary);
	}
	.psc-actions {
		display: flex;
		align-items: center;
		gap: 0.28rem;
	}
	.psc-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		padding: 0.2rem 0.48rem;
		border-radius: 7px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-panel);
		color: var(--text-primary);
		font-size: 0.68rem;
		font-weight: 750;
		cursor: pointer;
		font-family: inherit;
		line-height: 1.2;
		transition: all 0.15s ease;
	}
	.psc-btn:hover:not(:disabled) {
		border-color: var(--accent);
		color: var(--accent);
	}
	.psc-btn:disabled {
		opacity: 0.35;
		cursor: not-allowed;
	}
	.psc-toggle.show {
		background: var(--accent);
		color: var(--accent-contrast, #ffffff);
		border-color: var(--accent);
	}
</style>
