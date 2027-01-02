import { browser } from '$app/environment';

type BadgeNavigator = Navigator & {
	setAppBadge?: (contents?: number) => Promise<void>;
	clearAppBadge?: () => Promise<void>;
};

type WakeLockSentinelLike = {
	released?: boolean;
	release: () => Promise<void>;
	addEventListener?: (event: string, listener: () => void) => void;
};

type WakeLockNavigator = Navigator & {
	wakeLock?: {
		request: (type: 'screen') => Promise<WakeLockSentinelLike>;
	};
};

/**
 * Update the installed app icon badge (macOS Dock, Windows Taskbar, Android).
 * Safely no-ops on unsupported browsers.
 */
export async function setAppBadgeCount(count: number): Promise<void> {
	if (!browser) return;
	const nav = navigator as BadgeNavigator;
	const safe = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0));
	try {
		if (safe > 0 && typeof nav.setAppBadge === 'function') {
			await nav.setAppBadge(safe);
		} else if (safe === 0 && typeof nav.clearAppBadge === 'function') {
			await nav.clearAppBadge();
		}
	} catch {
		// Permission denied or platform rejected badge update — fail silently.
	}
}

const wakeHolders = new Set<string>();
let activeWakeLock: WakeLockSentinelLike | null = null;
let wakeListenerBound = false;

async function syncWakeLock(): Promise<void> {
	if (!browser) return;
	const nav = navigator as WakeLockNavigator;
	if (wakeHolders.size === 0) {
		if (activeWakeLock) {
			try {
				await activeWakeLock.release();
			} catch {}
			activeWakeLock = null;
		}
		return;
	}
	if (document.visibilityState !== 'visible') return;
	if (activeWakeLock && !activeWakeLock.released) return;
	if (!nav.wakeLock || typeof nav.wakeLock.request !== 'function') return;
	try {
		const sentinel = await nav.wakeLock.request('screen');
		if (wakeHolders.size === 0 || document.visibilityState !== 'visible') {
			try {
				await sentinel.release();
			} catch {}
			return;
		}
		activeWakeLock = sentinel;
		sentinel.addEventListener?.('release', () => {
			if (activeWakeLock === sentinel) activeWakeLock = null;
		});
	} catch {
		// Low battery, unsupported context, or tab hidden.
	}
}

function handleWakeVisibility() {
	if (document.visibilityState === 'visible' && wakeHolders.size > 0) {
		void syncWakeLock();
	}
}

/**
 * Acquire a ref-counted Screen Wake Lock for a named activity (e.g. 'focus', 'drill').
 * Returns a release callback.
 */
export function acquireWakeLock(holderId: string): () => void {
	if (!browser) return () => {};
	if (!wakeListenerBound) {
		wakeListenerBound = true;
		document.addEventListener('visibilitychange', handleWakeVisibility);
	}
	wakeHolders.add(holderId);
	void syncWakeLock();
	return () => {
		wakeHolders.delete(holderId);
		void syncWakeLock();
	};
}

/**
 * Subscribe to OS light/dark color-scheme changes.
 * Returns an unsubscribe function.
 */
export function watchSystemColorScheme(onChange: (prefersDark: boolean) => void): () => void {
	if (!browser || typeof window.matchMedia !== 'function') return () => {};
	const mql = window.matchMedia('(prefers-color-scheme: dark)');
	const handler = (e: MediaQueryListEvent) => onChange(e.matches);
	if (typeof mql.addEventListener === 'function') {
		mql.addEventListener('change', handler);
		return () => mql.removeEventListener('change', handler);
	}
	mql.addListener?.(handler);
	return () => mql.removeListener?.(handler);
}

/**
 * Format a shared OS payload (from PWA Web Share Target) into a Study Dump note block.
 */
export function formatSharedDumpEntry(params: {
	title?: string | null;
	text?: string | null;
	url?: string | null;
}): string | null {
	const parts = [params.title, params.text, params.url]
		.map((v) => (v ?? '').trim())
		.filter(Boolean);
	if (!parts.length) return null;
	return parts.join('\n');
}

/**
 * Choose which theme to apply when OS color scheme changes.
 */
export function pickThemeForColorScheme(
	prefersDark: boolean,
	rememberedLight?: string | null,
	rememberedDark?: string | null
): string {
	if (prefersDark) return rememberedDark || 'dark';
	return rememberedLight || 'light';
}
