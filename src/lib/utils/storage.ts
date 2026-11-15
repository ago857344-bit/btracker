import type { TrackerState } from '$lib/types/tracker';

/** Video data-URLs and oversized base64 blobs blow the PostgREST/storage budget; compressed JPEG wallpapers stay. */
export function isBloatedWallpaper(val: unknown): boolean {
	if (typeof val !== 'string') return false;
	if (val.startsWith('data:video/')) return true;
	if (val.startsWith('data:') && val.length > 500_000) return true;
	return false;
}

/** Removes bloated wallpaper entries from a state snapshot, returning the same reference when nothing changed. */
export function stripBloatedWallpaper(state: TrackerState): TrackerState {
	const wallpaper = state.ui?.wallpaper;
	const history = Array.isArray(state.ui?.wallpaperHistory) ? state.ui.wallpaperHistory : [];
	const wallpaperBloated = Boolean(wallpaper && isBloatedWallpaper(wallpaper));
	const cleanHistory = history.filter((entry) => !isBloatedWallpaper(entry));

	if (!wallpaperBloated && cleanHistory.length === history.length) return state;

	return {
		...state,
		ui: {
			...(state.ui as NonNullable<TrackerState['ui']>),
			wallpaper: wallpaperBloated ? null : wallpaper,
			wallpaperHistory: cleanHistory
		}
	};
}
