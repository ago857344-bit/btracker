<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { browser } from '$app/environment';
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';
	import Modal from '$lib/components/ui/Modal.svelte';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import { currentUser } from '$lib/stores/auth';
	import { celebration, hydration, tracker } from '$lib/stores/tracker';
	import { updateLeaderboardProfile } from '$lib/services/leaderboard';

	const SEEN_KEY = 'btracker_seen_leaderboard_intro_v1';
	const EXCLUDED_PATHS = new Set(['/leaderboard', '/login', '/welcome', '/landing']);

	let open = false;
	let participating = true;
	let saving = false;
	let seen = true;
	let openTimer: ReturnType<typeof setTimeout> | undefined;

	$: isSignedIn = Boolean($currentUser);
	$: pathname = $page.url.pathname;
	$: canShowHere =
		browser &&
		!EXCLUDED_PATHS.has(pathname) &&
		!pathname.startsWith('/auth/') &&
		$hydration === 'ready' &&
		($tracker.onboarded || !isSignedIn);

	onMount(() => {
		if (!browser) return;
		try {
			seen = Boolean(localStorage.getItem(SEEN_KEY));
		} catch {
			seen = true;
		}
		if (!seen) {
			openTimer = setTimeout(() => {
				if (!seen && canShowHere) {
					open = true;
				}
			}, 750);
		}
	});

	$: if (!seen && !open && canShowHere && !openTimer) {
		openTimer = setTimeout(() => {
			if (!seen && canShowHere) open = true;
		}, 400);
	}

	onDestroy(() => {
		clearTimeout(openTimer);
	});

	function markSeen() {
		seen = true;
		clearTimeout(openTimer);
		openTimer = undefined;
		if (browser) {
			try {
				localStorage.setItem(SEEN_KEY, 'true');
			} catch {}
		}
	}

	function dismiss() {
		markSeen();
		open = false;
	}

	async function toggleParticipate(checked: boolean) {
		if (!isSignedIn || saving) return;
		participating = checked;
		saving = true;
		const res = await updateLeaderboardProfile({ showOnLeaderboard: checked });
		saving = false;
		if (res.ok) {
			celebration.set(
				checked
					? 'You are opted in to the Leaderboard.'
					: 'Ghost Mode enabled — you are hidden from public rankings.'
			);
		} else if (res.error) {
			participating = !checked;
			celebration.set(res.error);
		}
	}

	function openLeaderboard() {
		markSeen();
		open = false;
		void goto('/leaderboard');
	}
</script>

<Modal {open} title="" width="490px" on:close={dismiss}>
	<div class="lb-intro">
		<span class="lb-intro-icon"><NavIcon name="trophy" size={38} /></span>
		<span class="lb-intro-eyebrow">NEW SECTION • LEADERBOARD</span>
		<h2>Meet the Leaderboard</h2>
		<p class="lb-intro-sub">
			Compete sustainably across Overall and Physics, Chemistry &amp; Maths rankings—built to reward consistent study.
		</p>

		<div class="lb-intro-features">
			<div class="lb-feat">
				<span class="lb-fic"><NavIcon name="focus" size={17} /></span>
				<div>
					<b>Verified &amp; Manual Focus Tabs</b>
					<span>Stopwatch and Deep Work timers rank under Verified Focus; manually logged time gets its own separate Manual Focus tab.</span>
				</div>
			</div>
			<div class="lb-feat">
				<span class="lb-fic"><NavIcon name="check-circle" size={17} /></span>
				<div>
					<b>Healthy Caps &amp; Active Weeks</b>
					<span>Daily credit tapers past 8h and caps at 10h/day (250 Qs/day). Stay active 2+ days in the last 7 days to stay listed.</span>
				</div>
			</div>
			<div class="lb-feat">
				<span class="lb-fic"><NavIcon name="shield" size={17} /></span>
				<div>
					<b>Switch to Ghost Mode Anytime</b>
					<span>Opt in by default, or hide yourself from public rankings whenever you prefer.</span>
				</div>
			</div>
		</div>

		<label class="lb-participate-row" class:disabled={!isSignedIn}>
			<div class="lb-part-copy">
				<b>Participate in the Leaderboard</b>
				<span>
					{#if isSignedIn}
						{participating
							? 'Show my handle and verified stats on public rankings.'
							: 'Hidden (Ghost Mode) — your stats stay private.'}
					{:else}
						Sign in anytime to join or opt out of public rankings.
					{/if}
				</span>
			</div>
			<input
				type="checkbox"
				class="ios-switch"
				checked={participating}
				disabled={!isSignedIn || saving}
				on:change={(e) => toggleParticipate(e.currentTarget.checked)}
			/>
		</label>
	</div>

	<svelte:fragment slot="footer">
		<button type="button" class="btn ghost" on:click={dismiss}>
			{participating ? 'Close' : 'Stay hidden'}
		</button>
		<button type="button" class="btn solid" style="flex: 1" on:click={openLeaderboard}>
			Open Leaderboard
		</button>
	</svelte:fragment>
</Modal>

<style>
	.lb-intro {
		display: flex;
		flex-direction: column;
		align-items: center;
		padding: 1.25rem 0.5rem 0.75rem;
		text-align: center;
	}
	.lb-intro-icon {
		width: 68px;
		height: 68px;
		border-radius: 20px;
		display: grid;
		place-items: center;
		color: var(--accent);
		background: color-mix(in srgb, var(--accent) 14%, transparent);
		border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent);
		margin-bottom: 0.9rem;
	}
	.lb-intro-eyebrow {
		font-size: 0.65rem;
		font-weight: 800;
		letter-spacing: 0.1em;
		color: var(--accent);
		background: color-mix(in srgb, var(--accent) 14%, transparent);
		padding: 0.22rem 0.58rem;
		border-radius: 999px;
		margin-bottom: 0.55rem;
	}
	.lb-intro h2 {
		margin: 0 0 0.35rem;
		font-size: 1.6rem;
		font-weight: 900;
		letter-spacing: -0.03em;
		color: var(--text-primary);
		line-height: 1.1;
	}
	.lb-intro-sub {
		margin: 0 0 1.25rem;
		font-size: 0.84rem;
		color: var(--text-secondary);
		max-width: 390px;
		line-height: 1.45;
	}
	.lb-intro-features {
		display: grid;
		gap: 0.7rem;
		width: 100%;
		text-align: left;
		margin-bottom: 1rem;
	}
	.lb-feat {
		display: flex;
		gap: 0.8rem;
		align-items: flex-start;
		padding: 0.8rem 0.9rem;
		border-radius: 13px;
		background: var(--surface-subtle);
		border: 1px solid var(--border-subtle);
	}
	.lb-fic {
		flex: 0 0 34px;
		width: 34px;
		height: 34px;
		border-radius: 10px;
		display: grid;
		place-items: center;
		color: var(--accent);
		background: color-mix(in srgb, var(--accent) 14%, transparent);
	}
	.lb-feat b {
		display: block;
		color: var(--text-primary);
		font-size: 0.84rem;
		font-weight: 800;
		margin-bottom: 0.14rem;
	}
	.lb-feat span {
		display: block;
		color: var(--text-secondary);
		font-size: 0.75rem;
		line-height: 1.38;
	}
	.lb-participate-row {
		width: 100%;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.9rem;
		padding: 0.82rem 0.95rem;
		border-radius: 13px;
		border: 1px solid color-mix(in srgb, var(--accent) 32%, var(--border-subtle));
		background: color-mix(in srgb, var(--accent) 7%, var(--surface-subtle));
		text-align: left;
		cursor: pointer;
		box-sizing: border-box;
	}
	.lb-participate-row.disabled {
		opacity: 0.75;
		cursor: default;
	}
	.lb-part-copy b {
		display: block;
		font-size: 0.83rem;
		font-weight: 800;
		color: var(--text-primary);
	}
	.lb-part-copy span {
		display: block;
		font-size: 0.73rem;
		color: var(--text-secondary);
		margin-top: 0.12rem;
	}
	.btn {
		height: 44px;
		padding: 0 1rem;
		border-radius: 11px;
		font-size: 0.8rem;
		font-weight: 750;
		border: 1px solid transparent;
		cursor: pointer;
		font-family: inherit;
	}
	.btn.ghost {
		color: var(--text-secondary);
		border-color: var(--border-subtle);
		background: transparent;
	}
	.btn.ghost:hover {
		color: var(--text-primary);
	}
	.btn.solid {
		color: var(--accent-contrast, #fff);
		background: var(--accent);
	}
</style>
