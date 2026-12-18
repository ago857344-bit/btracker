import { writable } from 'svelte/store';

export const pwaInstalled = writable<boolean>(false);
export const canNativeInstall = writable<boolean>(false);

let deferredInstallPrompt: any = null;

export function setDeferredPrompt(e: any) {
	deferredInstallPrompt = e;
	canNativeInstall.set(Boolean(e));
}

export async function triggerNativeInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
	if (!deferredInstallPrompt) return 'unavailable';
	try {
		deferredInstallPrompt.prompt();
		const choice = await deferredInstallPrompt.userChoice;
		deferredInstallPrompt = null;
		canNativeInstall.set(false);
		if (choice.outcome === 'accepted') {
			pwaInstalled.set(true);
			return 'accepted';
		}
		return 'dismissed';
	} catch (err) {
		console.warn('Native PWA install error:', err);
		return 'unavailable';
	}
}
