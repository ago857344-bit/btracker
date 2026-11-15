<script lang="ts">
	import { fly, fade } from 'svelte/transition';
	import { goto } from '$app/navigation';
	import { activeDiscoveryHint, dismissDiscoveryHint } from '$lib/services/discovery';
	import { openFeynmanDuck, zenMode } from '$lib/stores/tracker';
	import NavIcon from '$lib/components/NavIcon.svelte';

	let dismissedSession = false;

	function handleAction(hint: NonNullable<typeof $activeDiscoveryHint>) {
		dismissDiscoveryHint(hint.id);
		if (hint.actionType === 'duck') {
			openFeynmanDuck({ subject: 'P', concept: 'Core Principles', chapter: '' });
		} else if (hint.actionHref) {
			void goto(hint.actionHref);
		}
	}

	function handleDismiss(id: string) {
		dismissedSession = true;
		dismissDiscoveryHint(id);
	}
</script>

{#if $activeDiscoveryHint && !dismissedSession && !$zenMode}
	{@const hint = $activeDiscoveryHint}
	<aside
		class="discovery-toast glass"
		role="status"
		aria-live="polite"
		transition:fly={{ y: 24, duration: 260 }}
	>
		<div class="toast-indicator" aria-hidden="true">{hint.icon}</div>
		<div class="toast-body">
			<div class="toast-title-row">
				<span class="toast-badge">Discovery</span>
				<strong class="toast-title">{hint.title}</strong>
			</div>
			<p class="toast-message">{hint.message}</p>
		</div>
		<div class="toast-actions">
			<button
				type="button"
				class="action-btn"
				on:click={() => handleAction(hint)}
			>
				{hint.actionLabel}
			</button>
			<button
				type="button"
				class="close-btn"
				aria-label="Dismiss tip"
				on:click={() => handleDismiss(hint.id)}
			>
				<NavIcon name="x" size={13} />
			</button>
		</div>
	</aside>
{/if}

<style>
	.discovery-toast {
		position: fixed;
		bottom: 28px;
		left: 28px;
		z-index: 85;
		max-width: 420px;
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 10px 14px 10px 12px;
		background: var(--surface-panel, rgba(24, 24, 27, 0.92));
		border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.12));
		border-radius: 14px;
		box-shadow: 0 10px 30px rgba(0, 0, 0, 0.22), 0 2px 8px rgba(0, 0, 0, 0.1);
		backdrop-filter: blur(16px);
		-webkit-backdrop-filter: blur(16px);
		font-family: var(--font-sans, inherit);
	}

	.toast-indicator {
		font-size: 1.35rem;
		line-height: 1;
		flex-shrink: 0;
	}

	.toast-body {
		flex: 1;
		min-width: 0;
	}

	.toast-title-row {
		display: flex;
		align-items: center;
		gap: 6px;
		margin-bottom: 2px;
	}

	.toast-badge {
		font-size: 0.65rem;
		text-transform: uppercase;
		font-weight: 700;
		letter-spacing: 0.05em;
		padding: 1px 5px;
		border-radius: 4px;
		background: rgba(99, 102, 241, 0.18);
		color: var(--accent, #6366f1);
	}

	.toast-title {
		font-size: 0.82rem;
		font-weight: 650;
		color: var(--text-primary, #fff);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.toast-message {
		font-size: 0.74rem;
		line-height: 1.35;
		color: var(--text-secondary, #a1a1aa);
		margin: 0;
	}

	.toast-actions {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-shrink: 0;
	}

	.action-btn {
		background: var(--accent, #6366f1);
		color: #fff;
		border: 0;
		font-size: 0.73rem;
		font-weight: 600;
		padding: 6px 11px;
		border-radius: 8px;
		cursor: pointer;
		white-space: nowrap;
		transition: opacity 0.15s ease, transform 0.1s ease;
	}

	.action-btn:hover {
		opacity: 0.92;
		transform: translateY(-1px);
	}

	.close-btn {
		background: transparent;
		border: 0;
		color: var(--text-tertiary, #71717a);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 6px;
		border-radius: 6px;
		cursor: pointer;
		transition: color 0.15s ease, background 0.15s ease;
	}

	.close-btn:hover {
		color: var(--text-primary, #fff);
		background: rgba(255, 255, 255, 0.08);
	}

	@media (max-width: 768px) {
		.discovery-toast {
			bottom: calc(76px + env(safe-area-inset-bottom, 0px));
			left: 12px;
			right: 12px;
			max-width: none;
			padding: 9px 12px;
		}
		.toast-title {
			font-size: 0.78rem;
		}
		.toast-message {
			font-size: 0.7rem;
		}
		.action-btn {
			font-size: 0.7rem;
			padding: 5px 9px;
		}
	}
</style>
