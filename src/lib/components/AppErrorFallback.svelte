<script lang="ts">
	import { onMount } from 'svelte';
	import { reportError } from '$lib/services/errorReporter';

	export let error: unknown = null;
	export let onRetry: (() => void) | null = null;

	const detail = error instanceof Error ? error.message : String(error ?? 'Unknown error');

	onMount(() => {
		reportError(error, 'render.boundary');
	});

	function reload() {
		if (typeof window !== 'undefined') window.location.reload();
	}
</script>

<div class="app-error" role="alert">
	<div class="app-error-card">
		<p class="app-error-kicker">Something went wrong</p>
		<h2>This screen failed to render</h2>
		<p class="app-error-copy">Your saved tracker data is untouched. Retry the screen, or reload the app.</p>
		<pre class="app-error-detail">{detail}</pre>
		<div class="app-error-actions">
			{#if onRetry}
				<button type="button" class="app-error-primary" on:click={onRetry}>Try again</button>
			{/if}
			<button type="button" on:click={reload}>Reload app</button>
		</div>
	</div>
</div>

<style>
	.app-error {
		min-height: 60vh;
		display: grid;
		place-items: center;
		padding: 2rem 1rem;
	}
	.app-error-card {
		width: min(560px, 100%);
		padding: 1.6rem;
		border-radius: 18px;
		border: 1px solid var(--border-subtle, rgba(120, 120, 140, 0.28));
		background: var(--surface-1, rgba(255, 255, 255, 0.94));
		box-shadow: 0 18px 50px -24px rgba(0, 0, 0, 0.45);
	}
	.app-error-kicker {
		margin: 0 0 0.4rem;
		font-size: 0.72rem;
		font-weight: 700;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: var(--danger, #e0455a);
	}
	h2 {
		margin: 0 0 0.5rem;
		font-size: 1.35rem;
	}
	.app-error-copy {
		margin: 0 0 1rem;
		color: var(--text-muted, #6b7280);
		line-height: 1.5;
	}
	.app-error-detail {
		margin: 0 0 1.1rem;
		padding: 0.7rem 0.8rem;
		max-height: 9rem;
		overflow: auto;
		border-radius: 10px;
		background: var(--surface-2, rgba(120, 120, 140, 0.1));
		font-size: 0.78rem;
		white-space: pre-wrap;
		word-break: break-word;
	}
	.app-error-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.6rem;
	}
	button {
		border-radius: 10px;
		border: 1px solid var(--border-subtle, rgba(120, 120, 140, 0.32));
		background: transparent;
		color: inherit;
		padding: 0.55rem 0.95rem;
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
	.app-error-primary {
		border-color: transparent;
		background: var(--accent, #6d5dfc);
		color: #fff;
	}
	button:focus-visible {
		outline: 2px solid var(--accent, #6d5dfc);
		outline-offset: 2px;
	}
</style>
