<script lang="ts">
	import { onMount } from 'svelte';
	import { fly } from 'svelte/transition';
	import { celebration } from '$lib/stores/tracker';
	import { canNativeInstall, pwaInstalled, setDeferredPrompt, triggerNativeInstall } from '$lib/stores/pwa';

	const DISMISS_KEY = 'btracker_pwa_install_dismissed_at';
	const DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000;

	let isOffline = false;
	let installDismissed = true;
	let installing = false;

	function readDismissed(): boolean {
		try {
			const raw = localStorage.getItem(DISMISS_KEY);
			if (!raw) return false;
			return Date.now() - Number(raw) < DISMISS_TTL_MS;
		} catch {
			return false;
		}
	}

	function dismissInstall() {
		installDismissed = true;
		try {
			localStorage.setItem(DISMISS_KEY, String(Date.now()));
		} catch {}
	}

	async function installApp() {
		if (installing) return;
		installing = true;
		try {
			const res = await triggerNativeInstall();
			if (res === 'accepted') installDismissed = true;
		} finally {
			installing = false;
		}
	}

	onMount(() => {
		isOffline = !navigator.onLine;
		installDismissed = readDismissed();

		const isStandalone =
			window.matchMedia('(display-mode: standalone)').matches ||
			Boolean((navigator as { standalone?: boolean }).standalone);
		if (isStandalone) pwaInstalled.set(true);

		const handleBeforeInstall = (e: Event) => {
			e.preventDefault();
			setDeferredPrompt(e);
			if (!readDismissed()) installDismissed = false;
		};

		const handleAppInstalled = () => {
			pwaInstalled.set(true);
			installDismissed = true;
			celebration.set('BTracker app installed successfully! 🚀');
		};

		const handleOnline = () => {
			isOffline = false;
			celebration.set('Back online — sync active 🟢');
		};

		const handleOffline = () => {
			isOffline = true;
		};

		window.addEventListener('beforeinstallprompt', handleBeforeInstall);
		window.addEventListener('appinstalled', handleAppInstalled);
		window.addEventListener('online', handleOnline);
		window.addEventListener('offline', handleOffline);

		return () => {
			window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
			window.removeEventListener('appinstalled', handleAppInstalled);
			window.removeEventListener('online', handleOnline);
			window.removeEventListener('offline', handleOffline);
		};
	});
</script>

{#if isOffline}
	<div class="offline-pill" transition:fly={{ y: -20, duration: 200 }} role="status">
		<span class="pulse-dot"></span>
		<span>Offline Mode — All changes &amp; Formula Drills work locally</span>
	</div>
{/if}

{#if $canNativeInstall && !$pwaInstalled && !installDismissed && !isOffline}
	<div class="install-banner" transition:fly={{ y: 24, duration: 240 }} role="region" aria-label="Install BTracker app">
		<div class="install-copy">
			<strong>Install BTracker for offline commutes</strong>
			<span>Launch Formula Drills &amp; study logs instantly without signal.</span>
		</div>
		<div class="install-actions">
			<button type="button" class="install-dismiss" on:click={dismissInstall}>Not now</button>
			<button type="button" class="install-cta" on:click={installApp} disabled={installing}>
				{installing ? 'Opening…' : 'Install'}
			</button>
		</div>
	</div>
{/if}

<style>
	.offline-pill {
		position: fixed;
		top: 14px;
		left: 50%;
		transform: translateX(-50%);
		z-index: 9000;
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.4rem 1rem;
		border-radius: 99px;
		background: #f59e0b;
		color: #1c1002;
		font-size: 0.76rem;
		font-weight: 800;
		box-shadow: 0 4px 20px rgba(0, 0, 0, 0.4);
		pointer-events: none;
		max-width: calc(100vw - 24px);
		text-align: center;
	}

	.install-banner {
		position: fixed;
		left: 50%;
		bottom: max(16px, env(safe-area-inset-bottom));
		transform: translateX(-50%);
		z-index: 8800;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		width: min(480px, calc(100vw - 24px));
		padding: 0.75rem 0.9rem;
		border-radius: 16px;
		background: color-mix(in srgb, var(--surface-panel, #141422) 92%, transparent);
		border: 1px solid color-mix(in srgb, var(--accent, #6d5dfc) 35%, var(--border-subtle, rgba(255,255,255,0.14)));
		backdrop-filter: blur(18px);
		box-shadow: 0 14px 36px rgba(0, 0, 0, 0.35);
	}
	.install-copy {
		display: flex;
		flex-direction: column;
		gap: 0.12rem;
		min-width: 0;
	}
	.install-copy strong {
		font-size: 0.8rem;
		font-weight: 800;
		color: var(--text-primary, #f4f4fa);
	}
	.install-copy span {
		font-size: 0.71rem;
		color: var(--text-secondary, #a1a1bb);
	}
	.install-actions {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		flex-shrink: 0;
	}
	.install-dismiss {
		padding: 0.42rem 0.65rem;
		border-radius: 10px;
		border: 1px solid transparent;
		background: transparent;
		color: var(--text-secondary, #a1a1bb);
		font-size: 0.75rem;
		font-weight: 700;
		cursor: pointer;
	}
	.install-cta {
		padding: 0.45rem 0.85rem;
		border-radius: 10px;
		border: none;
		background: var(--accent, #6d5dfc);
		color: var(--accent-contrast, #ffffff);
		font-size: 0.75rem;
		font-weight: 800;
		cursor: pointer;
	}
	.install-cta:disabled {
		opacity: 0.65;
		cursor: progress;
	}

	.pulse-dot {
		width: 7px;
		height: 7px;
		border-radius: 99px;
		background: #78350f;
		flex-shrink: 0;
		animation: pulse 1.4s ease-in-out infinite;
	}

	@media (max-width: 520px) {
		.install-banner {
			flex-direction: column;
			align-items: stretch;
			gap: 0.65rem;
		}
		.install-actions {
			justify-content: flex-end;
		}
	}

	@keyframes pulse {
		0%, 100% { opacity: 1; transform: scale(1); }
		50% { opacity: 0.4; transform: scale(1.3); }
	}
</style>
