<script lang="ts">
	import { fade, fly } from 'svelte/transition';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import { tracker, openQuickLog } from '$lib/stores/tracker';
	import { chaptersDueToday, chaptersByPriority } from '$lib/stores/recall-selectors';
	import { subjectColor, subjectName } from '$lib/state/subjects';
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';

	export let open = false;

	let userDismissed = false;

	$: topDueChapter = ($chaptersDueToday && $chaptersDueToday.length > 0)
		? $chaptersDueToday[0]
		: ($chaptersByPriority && $chaptersByPriority.length > 0)
			? $chaptersByPriority[0]
			: null;

	$: parsedChapter = (() => {
		if (!topDueChapter) return null;
		const [subCode, ...rest] = topDueChapter.chapterKey.split(/[-:]/);
		const cleanName = rest.join('-').trim() || topDueChapter.chapterKey;
		return {
			subCode: subCode as 'P' | 'C' | 'M',
			name: cleanName,
			score: Math.round(topDueChapter.currentScore),
			key: topDueChapter.chapterKey
		};
	})();

	$: stuckCount = Object.keys($tracker?.r || {}).length;
	$: hasSuggestion = Boolean(parsedChapter || stuckCount > 0);

	onMount(() => {
		// Auto-show as a gentle notification 1.2s after mount if not dismissed
		const timer = setTimeout(() => {
			if (hasSuggestion && !userDismissed) {
				open = true;
			}
		}, 1200);
		return () => clearTimeout(timer);
	});

	function dismiss() {
		open = false;
		userDismissed = true;
	}

	function jumpToRevise() {
		dismiss();
		if (parsedChapter) {
			void goto(`/revise?revise=${encodeURIComponent(parsedChapter.key)}`);
		} else {
			void goto('/revise');
		}
	}

	function handleQuickLog() {
		dismiss();
		openQuickLog();
	}
</script>

{#if open && hasSuggestion}
	<div
		class="smart-notif-card glass"
		role="status"
		aria-live="polite"
		in:fly={{ y: -20, duration: 240 }}
		out:fade={{ duration: 180 }}
	>
		<div class="notif-header">
			<div class="notif-badge">
				<span class="pulse-dot"></span>
				<NavIcon name="sparkles" size={12} />
				<span>Smart Study Nudge</span>
			</div>
			<button type="button" class="notif-close-btn" on:click={dismiss} aria-label="Dismiss notification">
				<NavIcon name="x" size={13} />
			</button>
		</div>

		<div class="notif-body">
			{#if parsedChapter}
				<div class="notif-target-row">
					<span class="sub-dot" style="background: {subjectColor(parsedChapter.subCode)}"></span>
					<strong class="target-name">{parsedChapter.name}</strong>
					<span class="sub-tag">({subjectName(parsedChapter.subCode)})</span>
				</div>
				<p class="notif-text">
					Memory retention at <strong>{parsedChapter.score}%</strong>. A quick 15-minute recall session now prevents forgetting.
				</p>
			{:else if stuckCount > 0}
				<div class="notif-target-row">
					<strong class="target-name">{stuckCount} Flagged Mistakes</strong>
				</div>
				<p class="notif-text">
					Review stuck questions in your queue to cement conceptual accuracy.
				</p>
			{/if}
		</div>

		<div class="notif-actions">
			<button type="button" class="btn-notif-primary" on:click={jumpToRevise}>
				<NavIcon name="revise" size={13} />
				<span>Quick Recall</span>
			</button>
			<button type="button" class="btn-notif-secondary" on:click={handleQuickLog}>
				<NavIcon name="bolt" size={13} />
				<span>Log Practice</span>
			</button>
			<button type="button" class="btn-notif-dismiss" on:click={dismiss}>
				Later
			</button>
		</div>
	</div>
{/if}

<style>
	.smart-notif-card {
		position: fixed;
		top: 4.5rem;
		right: 1.5rem;
		width: clamp(320px, 90vw, 380px);
		z-index: 990;
		padding: 0.95rem 1.15rem;
		border-radius: var(--radius-lg, 14px);
		border: 1px solid color-mix(in srgb, var(--accent) 30%, var(--border-subtle));
		background: color-mix(in srgb, var(--surface-popup) 90%, transparent);
		backdrop-filter: blur(28px) saturate(190%);
		-webkit-backdrop-filter: blur(28px) saturate(190%);
		box-shadow: 0 12px 36px rgba(0, 0, 0, 0.28), 0 0 0 1px rgba(255, 255, 255, 0.08);
		display: flex;
		flex-direction: column;
		gap: 0.7rem;
	}

	.notif-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.notif-badge {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		font-size: 0.72rem;
		font-weight: 800;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--accent);
	}

	.pulse-dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--accent);
		box-shadow: 0 0 8px var(--accent);
		animation: pulseDot 2s infinite ease-in-out;
	}

	@keyframes pulseDot {
		0%, 100% { opacity: 0.4; transform: scale(0.9); }
		50% { opacity: 1; transform: scale(1.2); }
	}

	.notif-close-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		border-radius: 6px;
		background: transparent;
		border: none;
		color: var(--text-secondary);
		cursor: pointer;
		transition: all 0.15s ease;
	}

	.notif-close-btn:hover {
		background: rgba(120, 120, 120, 0.15);
		color: var(--text-secondary);
	}

	.notif-body {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}

	.notif-target-row {
		display: flex;
		align-items: center;
		gap: 0.45rem;
	}

	.sub-dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		flex-shrink: 0;
	}

	.target-name {
		font-size: 0.88rem;
		font-weight: 700;
		color: var(--text-secondary);
	}

	.sub-tag {
		font-size: 0.75rem;
		color: var(--text-secondary);
	}

	.notif-text {
		margin: 0;
		font-size: 0.78rem;
		color: var(--text-secondary);
		line-height: 1.4;
	}

	.notif-text strong {
		color: var(--text-secondary);
	}

	.notif-actions {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		padding-top: 0.2rem;
	}

	.btn-notif-primary {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.4rem 0.8rem;
		border-radius: 8px;
		background: var(--accent);
		color: #fff;
		border: none;
		font-size: 0.76rem;
		font-weight: 700;
		cursor: pointer;
		transition: all 0.16s ease;
		box-shadow: 0 2px 10px color-mix(in srgb, var(--accent) 30%, transparent);
	}

	.btn-notif-primary:hover {
		transform: translateY(-1px);
		box-shadow: 0 4px 14px color-mix(in srgb, var(--accent) 45%, transparent);
	}

	.btn-notif-secondary {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.4rem 0.75rem;
		border-radius: 8px;
		background: var(--surface-bg-alt, rgba(120, 120, 120, 0.08));
		border: 1px solid var(--border-subtle);
		color: var(--text-secondary);
		font-size: 0.76rem;
		font-weight: 600;
		cursor: pointer;
		transition: all 0.15s ease;
	}

	.btn-notif-secondary:hover {
		border-color: var(--accent);
		color: var(--accent);
	}

	.btn-notif-dismiss {
		margin-left: auto;
		background: transparent;
		border: none;
		color: var(--text-secondary);
		font-size: 0.74rem;
		font-weight: 600;
		cursor: pointer;
		padding: 0.3rem 0.5rem;
	}

	.btn-notif-dismiss:hover {
		color: var(--text-secondary);
	}
</style>
