<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { browser } from '$app/environment';
	import { fly, fade } from 'svelte/transition';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import Modal from '$lib/components/ui/Modal.svelte';
	import RevisionDueModal from '$lib/components/RevisionDueModal.svelte';
	import LeaderboardIntroModal from '$lib/components/LeaderboardIntroModal.svelte';
	import { addPlannerTask, celebration, hydration, plannerPrompt, tracker } from '$lib/stores/tracker';
	import { unlockCtx } from '$lib/stores/cosmetics';
	import { themePreview, endThemePreview } from '$lib/stores/themePreview';
	import { todayKey } from '$lib/state/dates';
	import { getLevelData } from '$lib/state/gamification';
	import { allUnlockables, reqMet, type UnlockCtx } from '$lib/state/cosmetics';

	let timer: ReturnType<typeof setTimeout>;
	let readyTimer: ReturnType<typeof setTimeout> | undefined;
	$: if ($celebration) {
		clearTimeout(timer);
		const isActionable = typeof $celebration === 'object' && Boolean($celebration?.onAction);
		timer = setTimeout(() => celebration.set(null), isActionable ? 5500 : 2400);
	}

	let promptOpen = false;
	$: promptOpen = Boolean($plannerPrompt);

	onDestroy(() => {
		clearTimeout(timer);
		clearTimeout(readyTimer);
	});

	function confirmPrompt() {
		const title = $plannerPrompt;
		plannerPrompt.set(null);
		if (title) addPlannerTask(todayKey(), { title, col: 0, s: '', st: '', en: '', rec: 'once', hrs: 1, test: false });
	}

	let currentLevel = 0;
	let readyToCelebrate = false;
	const LEGACY_THEME_KEY = 'btracker_theme_unlocks_seen';
	const UNLOCK_KEY = 'btracker_cosmetic_unlocks_seen';
	const UNLOCKABLES = allUnlockables();
	/** null until seeded, so upgrading users are not flooded with items they already earned. */
	let seenUnlocks: Set<string> | null = null;

	onMount(() => {
		if (browser) {
			try {
				const raw = localStorage.getItem(UNLOCK_KEY);
				if (raw) seenUnlocks = new Set(JSON.parse(raw));
			} catch {}
		}
		readyTimer = setTimeout(() => { readyToCelebrate = true; }, 2000); // Prevent notifications on initial DB hydration
	});

	$: if ($tracker && $tracker.gamification) {
		const { level, title } = getLevelData($tracker.gamification.xp);
		if (readyToCelebrate && currentLevel > 0 && level > currentLevel) {
			celebration.set(`Level ${level} reached — ${title}!`);
		}
		currentLevel = level;
	}

	$: if (browser && readyToCelebrate && $hydration === 'ready') checkUnlocks($unlockCtx);

	function persistSeen() {
		try {
			localStorage.setItem(UNLOCK_KEY, JSON.stringify([...(seenUnlocks ?? [])]));
		} catch {}
	}

	function checkUnlocks(ctx: UnlockCtx) {
		const met = UNLOCKABLES.filter((u) => reqMet(u.unlock, ctx));
		if (!seenUnlocks) {
			let legacy = new Set<string>();
			try { legacy = new Set(JSON.parse(localStorage.getItem(LEGACY_THEME_KEY) || '[]')); } catch {}
			// Keep pending theme ceremonies the old tracker hadn't shown yet; everything else already earned is silent.
			seenUnlocks = new Set(met.filter((u) => u.kind !== 'theme' || legacy.has(u.id)).map((u) => u.key));
			persistSeen();
		}
		const fresh = met.filter((u) => !seenUnlocks!.has(u.key));
		if (!fresh.length) return;
		for (const u of fresh) seenUnlocks.add(u.key);
		persistSeen();
		const lead = fresh.sort((a, b) => Number(a.kind !== 'theme') - Number(b.kind !== 'theme') || b.unlock.min - a.unlock.min)[0];
		celebration.set(`Unlocked: ${lead.title || lead.label}`);
	}
</script>

{#if $celebration}
	{@const toast = typeof $celebration === 'string' ? { text: $celebration, actionLabel: undefined, onAction: undefined } : $celebration}
	<div class="celebration" transition:fly={{ y: -18, duration: 220 }} role="status">
		<span class="check"><NavIcon name="check-circle" size={22} /></span>
		<div><b>{toast.text}</b><small>{toast.onAction ? 'Action completed' : 'Great work — streak secured.'}</small></div>
		{#if toast.onAction}
			<button
				type="button"
				class="undo-toast-btn"
				on:click={() => {
					toast.onAction?.();
					celebration.set(null);
				}}
			>
				{toast.actionLabel || 'Undo'}
			</button>
		{/if}
	</div>
{/if}

<RevisionDueModal />
<LeaderboardIntroModal />

<Modal open={promptOpen} title="Add to Planner?" width="420px" on:close={() => plannerPrompt.set(null)}>
	<p class="prompt-copy">Add <b>{$plannerPrompt}</b> to today's planner?</p>
	<svelte:fragment slot="footer">
		<button type="button" class="btn ghost" on:click={() => plannerPrompt.set(null)}>No, thanks</button>
		<button type="button" class="btn solid" on:click={confirmPrompt}>Add task</button>
	</svelte:fragment>
</Modal>

{#if $themePreview.active && $themePreview.theme}
	<div class="global-preview-banner" in:fly={{ y: -50, duration: 250 }} out:fade={{ duration: 150 }}>
		<div class="banner-content">
			<span class="banner-icon"><NavIcon name="tv" size={15} /></span>
			<span>Previewing <b>{$themePreview.theme.label}</b> — Reverting in <b>{$themePreview.timeLeft}s</b></span>
		</div>
		<button type="button" class="btn-end-preview" on:click={() => endThemePreview()}>
			End Preview
		</button>
	</div>
{/if}

<style>
	.global-preview-banner {
		position: fixed;
		top: max(env(safe-area-inset-top, 0px) + 0.8rem, 1rem);
		left: 50%;
		transform: translateX(-50%);
		z-index: 100000;
		background: var(--surface-popup-solid, var(--surface-panel, #121020));
		border: 1.5px solid var(--accent);
		backdrop-filter: blur(28px) saturate(190%);
		-webkit-backdrop-filter: blur(28px) saturate(190%);
		border-radius: 99px;
		padding: 0.35rem 0.5rem 0.35rem 1.1rem;
		display: flex;
		align-items: center;
		gap: 1.2rem;
		box-shadow: 0 16px 40px -4px rgba(0, 0, 0, 0.5), 0 0 20px -2px color-mix(in srgb, var(--accent) 30%, transparent);
		color: var(--text-primary);
		font-size: 0.85rem;
		white-space: nowrap;
	}
	.global-preview-banner .banner-content {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.global-preview-banner .banner-icon {
		color: var(--accent);
		display: grid;
		place-items: center;
	}
	.global-preview-banner .btn-end-preview {
		background: color-mix(in srgb, var(--accent) 20%, transparent);
		color: var(--accent);
		border: 1px solid var(--accent);
		border-radius: 99px;
		font-size: 0.72rem;
		font-weight: 750;
		padding: 0.35rem 0.8rem;
		cursor: pointer;
		transition: all 0.15s ease;
	}
	.global-preview-banner .btn-end-preview:hover {
		background: var(--accent);
		color: var(--accent-contrast, #fff);
	}
	@media (max-width: 480px) {
		.global-preview-banner {
			padding: 0.3rem 0.45rem 0.3rem 0.85rem;
			gap: 0.8rem;
			font-size: 0.76rem;
		}
	}
	.celebration { position: fixed; z-index: 100100; top: max(env(safe-area-inset-top, 0px) + 0.6rem, 1.1rem); left: 50%; display: flex; align-items: center; gap: .7rem; padding: .75rem 1.15rem; border-radius: 16px; background: #0f2e1c; border: 1px solid #245c3a; color: #d8ffe7; box-shadow: 0 18px 44px rgb(4 20 10 / 45%); transform: translateX(-50%); width: max-content; max-width: calc(100vw - 2rem); box-sizing: border-box; }
	.celebration .check { display: grid; place-items: center; color: #4ade80; flex-shrink: 0; }
	.celebration b { display: block; font-size: .88rem; letter-spacing: -.01em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.celebration small { color: #8fd6a8; font-size: .68rem; }
	.undo-toast-btn {
		margin-left: 0.6rem;
		padding: 0.28rem 0.65rem;
		font-size: 0.72rem;
		font-weight: 800;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		border-radius: 8px;
		background: rgba(74, 222, 128, 0.22);
		color: #4ade80;
		border: 1px solid rgba(74, 222, 128, 0.45);
		cursor: pointer;
		transition: all 0.15s ease;
		flex-shrink: 0;
	}
	.undo-toast-btn:hover {
		background: rgba(74, 222, 128, 0.35);
		color: #ffffff;
		transform: scale(1.04);
	}

	.prompt-copy { margin: 0; color: var(--text-secondary); font-size: .85rem; }
	.prompt-copy b { color: var(--text-primary); }
	.btn { height: 44px; padding: 0 .95rem; border-radius: 11px; font-size: .78rem; font-weight: 750; border: 1px solid transparent; cursor: pointer; }
	.btn.ghost { color: var(--text-secondary); border-color: var(--border-subtle); background: transparent; }
	.btn.ghost:hover { color: var(--text-primary); }
	.btn.solid { color: var(--accent-contrast, white); background: var(--accent); }
</style>
