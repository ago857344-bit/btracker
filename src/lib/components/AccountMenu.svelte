<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import ChangelogModal from '$lib/components/ui/ChangelogModal.svelte';
	import { hasUnreadChangelog } from '$lib/data/changelog';
	import { currentUser, initials, signOut, syncStatus, hasSkippedLogin } from '$lib/stores/auth';
	import { pendingSyncCount, pullAndSync, flushPush } from '$lib/services/sync';
	import { celebration } from '$lib/stores/tracker';

	export let showSignIn = true;

	let open = false;
	let changelogOpen = false;
	let unreadUpdates = false;
	let syncingNow = false;
	let lastSyncedAt = 0;
	let root: HTMLDivElement;

	$: if ($syncStatus === 'synced') lastSyncedAt = Date.now();

	async function syncNow() {
		if (syncingNow) return;
		syncingNow = true;
		try {
			await flushPush();
			await pullAndSync();
			lastSyncedAt = Date.now();
			celebration.set('Synced with cloud ✓');
		} finally {
			syncingNow = false;
		}
	}

	function lastSyncedLabel(): string {
		if (!lastSyncedAt) return '';
		const secs = Math.max(0, Math.round((Date.now() - lastSyncedAt) / 1000));
		if (secs < 10) return ' · just now';
		if (secs < 60) return ` · ${secs}s ago`;
		return ` · ${Math.round(secs / 60)}m ago`;
	}

	onMount(() => {
		unreadUpdates = hasUnreadChangelog();
	});

	function openChangelog() {
		open = false;
		changelogOpen = true;
		unreadUpdates = false;
	}

	const SYNC_LABEL: Record<string, string> = {
		off: 'Local only', idle: 'Ready', pulling: 'Syncing…', pushing: 'Syncing…', synced: 'Synced ✓', offline: 'Offline', error: 'Sync error'
	};
	$: syncLabel = $pendingSyncCount > 0 ? `Offline (${$pendingSyncCount} queued)` : SYNC_LABEL[$syncStatus] ?? '';

	function onDocClick(event: MouseEvent) {
		if (open && root && !root.contains(event.target as Node)) open = false;
	}
	function onKey(event: KeyboardEvent) {
		if (event.key === 'Escape') open = false;
	}
	async function doSignOut() {
		open = false;
		await signOut();
	}
	function goToLogin() {
		hasSkippedLogin.set(false);
		void goto('/login');
	}
</script>

<svelte:window on:click={onDocClick} on:keydown={onKey} />

<div class="account" bind:this={root}>
	{#if $currentUser}
		<div class="avatar-wrap">
			<button type="button" class="avatar-btn" aria-haspopup="menu" aria-expanded={open} aria-label="Account menu" on:click={() => (open = !open)}>
				{#if $currentUser.avatar}
					<img src={$currentUser.avatar} alt="" />
				{:else}
					<span class="initials">{$initials || 'ME'}</span>
				{/if}
			</button>
			{#if unreadUpdates}<span class="unread-dot" aria-label="New updates available"></span>{/if}
		</div>
		{#if open}
			<div class="menu" role="menu">
				<div class="who">
					<strong>{$currentUser.name}</strong>
					<span>{$currentUser.email}</span>
				</div>
				<div class="sync" class:err={$syncStatus === 'error'} class:offline={$pendingSyncCount > 0 || $syncStatus === 'offline'}>
					<i></i>
					<span>{syncLabel}{lastSyncedAt && $syncStatus === 'synced' ? lastSyncedLabel() : ''}</span>
					<button type="button" class="sync-now-btn" disabled={syncingNow} on:click|stopPropagation={syncNow}>
						{syncingNow ? '…' : 'Sync'}
					</button>
				</div>
				<button type="button" role="menuitem" on:click={openChangelog}>
					<NavIcon name="sparkles" size={16} />
					<span>What’s New</span>
					{#if unreadUpdates}<span class="menu-dot" aria-hidden="true"></span>{/if}
				</button>
				<a href="/settings" role="menuitem" on:click={() => (open = false)}><NavIcon name="settings" size={16} /> Settings</a>
				<button type="button" role="menuitem" on:click={doSignOut}><NavIcon name="lock" size={16} /> Sign out</button>
			</div>
		{/if}
	{:else if showSignIn}
		<button type="button" class="signin" aria-label="Sign in" on:click={goToLogin}><NavIcon name="shield" size={16} /><span>Sign in</span></button>
	{:else}
		<div class="avatar-wrap">
			<button type="button" class="avatar-btn static-avatar" aria-label="What's New" on:click={openChangelog}>
				<span class="initials">{$initials || 'ME'}</span>
			</button>
			{#if unreadUpdates}<span class="unread-dot" aria-hidden="true"></span>{/if}
		</div>
	{/if}
</div>

<ChangelogModal bind:open={changelogOpen} on:read={() => (unreadUpdates = false)} />

<style>
	.account { position: relative; }
	.avatar-wrap { position: relative; display: inline-flex; }
	.avatar-btn {
		position: relative;
		display: grid;
		place-items: center;
		width: 36px;
		height: 36px;
		padding: 0;
		border: 1.5px solid color-mix(in srgb, var(--accent) 60%, var(--border-subtle));
		border-radius: 99px;
		background: color-mix(in srgb, var(--accent) 24%, var(--surface-panel));
		overflow: hidden;
		box-shadow: 0 4px 14px -2px color-mix(in srgb, var(--accent) 35%, transparent);
		transition: all 0.2s var(--ease-ios-spring, ease);
	}
	.avatar-btn:hover {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 34%, var(--surface-panel));
		box-shadow: 0 0 18px color-mix(in srgb, var(--accent) 45%, transparent);
	}
	.avatar-btn img { width: 100%; height: 100%; object-fit: cover; }
	.initials { color: var(--text-primary); font-size: .76rem; font-weight: 850; letter-spacing: .02em; text-shadow: 0 0 8px color-mix(in srgb, var(--accent) 80%, transparent); }
	.signin {
		display: inline-flex;
		align-items: center;
		gap: .42rem;
		height: 36px;
		padding: 0 .8rem;
		border: 1.5px solid color-mix(in srgb, var(--accent) 60%, var(--border-subtle));
		border-radius: 11px;
		background: color-mix(in srgb, var(--accent) 24%, var(--surface-panel));
		color: var(--text-primary);
		font-size: .78rem;
		font-weight: 750;
		cursor: pointer;
		font-family: inherit;
		box-shadow: 0 4px 14px -2px color-mix(in srgb, var(--accent) 35%, transparent);
		transition: all 0.2s var(--ease-ios-spring, ease);
	}
	.signin:hover {
		color: var(--text-primary);
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 34%, var(--surface-panel));
		box-shadow: 0 0 18px color-mix(in srgb, var(--accent) 45%, transparent);
	}
	.menu {
		position: absolute;
		z-index: 70;
		top: calc(100% + .5rem);
		right: 0;
		width: 230px;
		padding: .5rem;
		border: 1px solid var(--surface-popup-border, color-mix(in srgb, var(--border-subtle) 70%, rgba(255, 255, 255, 0.16)));
		border-radius: 16px;
		background: var(--surface-popup, rgba(18, 16, 32, 0.96)) !important;
		backdrop-filter: blur(36px) saturate(210%);
		-webkit-backdrop-filter: blur(36px) saturate(210%);
		box-shadow: 0 18px 48px -6px rgba(0, 0, 0, 0.5), inset 0 1px 0 rgba(255, 255, 255, 0.15);
	}
	:global(:root[data-theme='light']) .menu,
	:global(:root[data-theme='notion']) .menu,
	:global(:root[data-theme='duolingo']) .menu,
	:global(:root[data-theme='anki']) .menu,
	:global(:root[data-theme='master']) .menu {
		background: var(--surface-popup, rgba(255, 255, 255, 0.98)) !important;
		border: 1px solid color-mix(in srgb, var(--border-subtle) 80%, rgba(0, 0, 0, 0.08)) !important;
		box-shadow: 0 16px 48px -8px rgba(44, 37, 92, 0.18), inset 0 1px 1px rgba(255, 255, 255, 0.95) !important;
	}
	.who { display: grid; gap: .12rem; padding: .5rem .6rem .6rem; border-bottom: 1px solid var(--border-subtle); }
	.who strong { color: var(--text-primary); font-size: .86rem; }
	.who span { color: var(--text-secondary); font-size: .72rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.sync { display: flex; align-items: center; gap: .42rem; padding: .55rem .6rem; color: var(--text-secondary); font-size: .72rem; font-weight: 650; }
	.sync i { width: 7px; height: 7px; border-radius: 99px; background: var(--success); flex-shrink: 0; }
	.sync-now-btn {
		margin-left: auto !important;
		width: auto !important;
		padding: 0.16rem 0.48rem !important;
		border-radius: 999px !important;
		border: 1px solid var(--border-subtle) !important;
		background: var(--surface-subtle) !important;
		font-size: 0.66rem !important;
		font-weight: 750 !important;
		color: var(--text-primary) !important;
		cursor: pointer;
	}
	.sync-now-btn:hover { color: var(--accent) !important; border-color: var(--accent) !important; }
	.sync-now-btn:disabled { opacity: 0.55; cursor: wait; }
	.sync.err i { background: var(--danger); }
	.sync.offline i { background: var(--warning); }
	.menu a, .menu button { display: flex; align-items: center; gap: .55rem; width: 100%; padding: .55rem .6rem; border: 0; border-radius: 10px; background: transparent; color: var(--text-primary); font-size: .82rem; font-weight: 600; text-decoration: none; text-align: left; }
	.menu a:hover, .menu button:hover { background: var(--surface-subtle); color: var(--accent); }
	.unread-dot {
		position: absolute;
		top: -1px;
		right: -1px;
		width: 9px;
		height: 9px;
		border-radius: 50%;
		background: var(--accent);
		box-shadow: 0 0 0 2px var(--surface-panel);
		pointer-events: none;
	}
	.menu-dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--accent);
		margin-left: auto;
	}
	:global(.sidebar-bottom) .menu {
		top: auto;
		bottom: calc(100% + .6rem);
		left: 0;
		right: auto;
	}
</style>
