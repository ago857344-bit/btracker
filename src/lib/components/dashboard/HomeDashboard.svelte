<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import { fade } from 'svelte/transition';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import BentoStudio from '$lib/components/dashboard/bento/BentoStudio.svelte';
	import { page } from '$app/stores';
	import { replaceState } from '$app/navigation';
	import { browser } from '$app/environment';
	import { tracker, customizingHome, openStudySession, openQuickLog, zenMode } from '$lib/stores/tracker';

	$: dashboardLayout = (($tracker.ui?.dashboardLayout ?? 'default') as 'default' | 'minimalist' | 'focus' | 'compact' | 'custom');
	$: name = $tracker.meta?.name ? $tracker.meta.name.trim() : 'Aspirant';
	const hour = new Date().getHours();
	$: greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
	$: dateLabel = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }).toUpperCase();

	let consumedCustomizeParam = false;
	$: hasCustomizeParam = browser && $page.url.searchParams.get('customize') === '1';
	$: if (hasCustomizeParam && !consumedCustomizeParam) {
		consumedCustomizeParam = true;
		customizingHome.set(true);
	} else if (!hasCustomizeParam) {
		consumedCustomizeParam = false;
	}

	onMount(async () => {
		if ($page.url.searchParams.get('customize') === '1') {
			customizingHome.set(true);
			await tick();
			const clean = new URL($page.url);
			clean.searchParams.delete('customize');
			replaceState(`${clean.pathname}${clean.search}${clean.hash}`, {});
		}
	});

	onDestroy(() => {
		if ($customizingHome) customizingHome.set(false);
	});
</script>

<svelte:head>
	<title>Home · BTracker</title>
</svelte:head>

<section class="home">
	<header class="page-header hero">
		<div class="page-header-copy">
			<p class="page-eyebrow eyebrow">{dateLabel}</p>
			<h1 class="page-title">{greeting}{name ? `, ${name}` : ''}. <span class="text-gradient-sheen">Let’s make it count.</span></h1>
			<p class="page-subtitle sub">Your personalized command center — progress, targets, and what needs you next.</p>
		</div>
	</header>

	{#if $zenMode}
		<div class="zen-tunnel-view" in:fade={{ duration: 200 }}>
			<div class="zen-station-card glass">
				<span class="zen-badge">🧘 ZEN TUNNEL VISION ACTIVE</span>
				<h2 class="zen-clock">{new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</h2>
				<p class="zen-tagline">Peripheral distractions disabled. Lock into deep momentum.</p>

				<div class="zen-quick-buttons">
					<button type="button" class="zen-btn-primary" on:click={openStudySession}>
						<NavIcon name="play" size={15} />
						<span>Start Study Session (S)</span>
					</button>
					<button type="button" class="zen-btn-secondary" on:click={openQuickLog}>
						<NavIcon name="bolt" size={15} />
						<span>Quick Log Questions (L)</span>
					</button>
					<button type="button" class="zen-btn-exit" on:click={() => zenMode.set(false)}>
						<NavIcon name="x" size={14} />
						<span>Exit Zen (Z or Esc)</span>
					</button>
				</div>
			</div>
		</div>
	{:else if dashboardLayout === 'minimalist'}
		{#await import('$lib/components/dashboard/MinimalistLayout.svelte') then { default: MinimalistLayout }}
			<MinimalistLayout />
		{/await}
	{:else if dashboardLayout === 'focus'}
		{#await import('$lib/components/dashboard/FocusLayout.svelte') then { default: FocusLayout }}
			<FocusLayout />
		{/await}
	{:else if dashboardLayout === 'compact'}
		{#await import('$lib/components/dashboard/CompactLayout.svelte') then { default: CompactLayout }}
			<CompactLayout />
		{/await}
	{:else}
		<BentoStudio />
	{/if}
</section>

<style>
	.home { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1.6rem; padding-top: 0.25rem; }
	.home > * { min-width: 0; }
	.hero { display: flex; align-items: flex-start; justify-content: space-between; gap: 1.5rem; flex-wrap: wrap; padding-top: 0.25rem; }
	.eyebrow { margin: 0 0 .35rem; color: var(--accent); font-size: .76rem; font-weight: 800; letter-spacing: .1em; text-transform: uppercase; text-shadow: none !important; }
	h1 { margin: 0; font-size: clamp(1.9rem, 4vw, 2.7rem); line-height: 1.18; letter-spacing: -.04em; padding-top: 0.12em; text-shadow: none !important; }
	h1 span { color: var(--text-secondary); text-shadow: none !important; }
	.sub { text-shadow: none !important; }

	/* Zen Tunnel View */
	.zen-tunnel-view {
		display: flex;
		align-items: center;
		justify-content: center;
		min-height: 60vh;
		padding: 2rem 1rem;
	}
	.zen-station-card {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		gap: 1.25rem;
		padding: 3rem 2.5rem;
		border-radius: var(--radius-xl, 24px);
		border: 1px solid color-mix(in srgb, var(--accent) 30%, var(--border-subtle));
		background: color-mix(in srgb, var(--surface-popup) 80%, transparent);
		box-shadow: 0 24px 60px rgba(0, 0, 0, 0.35);
		max-width: 540px;
		width: 100%;
	}
	.zen-badge {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.3rem 0.8rem;
		border-radius: 999px;
		background: rgba(245, 158, 11, 0.16);
		color: #fbbf24;
		font-size: 0.74rem;
		font-weight: 800;
		letter-spacing: 0.08em;
	}
	.zen-clock {
		margin: 0;
		font-size: clamp(3.2rem, 7vw, 4.8rem);
		font-weight: 800;
		letter-spacing: -0.04em;
		font-variant-numeric: tabular-nums;
		color: var(--text-secondary);
		line-height: 1;
	}
	.zen-tagline {
		margin: 0;
		font-size: 0.95rem;
		color: var(--text-secondary);
		max-width: 380px;
	}
	.zen-quick-buttons {
		display: flex;
		align-items: center;
		gap: 0.65rem;
		flex-wrap: wrap;
		justify-content: center;
		padding-top: 0.5rem;
	}
	.zen-btn-primary {
		display: inline-flex;
		align-items: center;
		gap: 0.45rem;
		padding: 0.65rem 1.25rem;
		border-radius: 10px;
		border: none;
		background: var(--accent);
		color: #fff;
		font-size: 0.86rem;
		font-weight: 700;
		cursor: pointer;
		box-shadow: 0 4px 18px color-mix(in srgb, var(--accent) 40%, transparent);
		transition: transform 0.2s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.2s ease;
	}
	.zen-btn-primary:hover {
		transform: translateY(-1px);
		box-shadow: 0 6px 24px color-mix(in srgb, var(--accent) 55%, transparent);
	}
	.zen-btn-secondary {
		display: inline-flex;
		align-items: center;
		gap: 0.45rem;
		padding: 0.65rem 1.15rem;
		border-radius: 10px;
		border: 1px solid var(--border-subtle);
		background: rgba(120, 120, 120, 0.1);
		color: var(--text-secondary);
		font-size: 0.86rem;
		font-weight: 600;
		cursor: pointer;
		transition: border-color 0.2s ease, color 0.2s ease;
	}
	.zen-btn-secondary:hover {
		border-color: var(--accent);
		color: var(--accent);
	}
	.zen-btn-exit {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.65rem 1rem;
		border-radius: 10px;
		border: 1px solid rgba(245, 158, 11, 0.3);
		background: transparent;
		color: #fbbf24;
		font-size: 0.82rem;
		font-weight: 600;
		cursor: pointer;
		transition: background-color 0.2s ease;
	}
	.zen-btn-exit:hover {
		background: rgba(245, 158, 11, 0.1);
	}

	@media (max-width: 768px) {
		.home { gap: 1.15rem; }
		.hero { gap: 0.85rem; }
		h1 { font-size: clamp(1.45rem, 5.5vw, 1.85rem); line-height: 1.22; word-break: break-word; }
	}
</style>
