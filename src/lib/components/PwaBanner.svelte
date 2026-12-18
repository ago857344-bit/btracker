<script lang="ts">
	import { onMount } from 'svelte';
	import { fly } from 'svelte/transition';
	import { celebration } from '$lib/stores/tracker';
	import { pwaInstalled, setDeferredPrompt } from '$lib/stores/pwa';

	let isOffline = false;

	onMount(() => {
		isOffline = !navigator.onLine;

		const isStandalone =
			window.matchMedia('(display-mode: standalone)').matches ||
			Boolean((navigator as { standalone?: boolean }).standalone);
		if (isStandalone) pwaInstalled.set(true);

		const handleBeforeInstall = (e: Event) => {
			e.preventDefault();
			setDeferredPrompt(e);
		};

		const handleAppInstalled = () => {
			pwaInstalled.set(true);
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
		<span>Offline Mode — All changes saved locally to device</span>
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
	}

	.pulse-dot {
		width: 7px;
		height: 7px;
		border-radius: 99px;
		background: #78350f;
		animation: pulse 1.4s ease-in-out infinite;
	}

	@keyframes pulse {
		0%, 100% { opacity: 1; transform: scale(1); }
		50% { opacity: 0.4; transform: scale(1.3); }
	}
</style>
