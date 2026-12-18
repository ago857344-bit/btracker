import type { ThemeId } from '$lib/types/tracker';

export type SubjectKey = 'P' | 'C' | 'M';

/** Unlock requirement shared by themes and cosmetics. Elo-based reqs read all-time peaks, streak reads the live streak. */
export type Req =
	| { kind: 'elo'; min: number }
	| { kind: 'subject'; sub: SubjectKey; min: number }
	| { kind: 'streak'; min: number }
	| { kind: 'prestige'; min: number };

export type FxId = 'none' | 'pulse' | 'ember' | 'tide' | 'gilded' | 'flux' | 'reaction' | 'proof' | 'celestial';

export interface ThemePreset {
	id: ThemeId; label: string; blurb: string; accent: string; dark: boolean;
	unlock?: Req;
	/** Default accent animation when the cosmetics loadout leaves fx on "match theme". */
	fx?: FxId;
	/** Builtin exclusive background (CSS background-image value), applied when the theme is selected. */
	wallpaper?: string;
	confetti: string[];
}

const BUILTIN = 'builtin:';

const STARS = [
	[8, 14], [17, 62], [26, 33], [34, 84], [43, 9], [52, 51], [61, 77], [69, 22], [77, 58], [86, 38], [93, 81], [12, 91], [48, 28], [72, 93]
].map(([x, y]) => `radial-gradient(circle at ${x}% ${y}%, rgba(255, 255, 255, 0.75) 0 1px, transparent 2px)`).join(', ');

/** Builtin backgrounds that are not tied to a theme (equipped through the cosmetics loadout). */
export const EXTRA_WALLPAPERS: { id: string; label: string; css: string; unlock: Req }[] = [
	{
		id: 'celestial', label: 'Celestial', unlock: { kind: 'prestige', min: 1 },
		css: `${STARS}, radial-gradient(900px 620px at 18% 8%, rgba(177, 151, 252, 0.2) 0%, transparent 60%), radial-gradient(900px 620px at 88% 96%, rgba(0, 229, 255, 0.15) 0%, transparent 58%), linear-gradient(165deg, #05030f 0%, #120a2a 50%, #02010a 100%)`
	}
];

export const STATIC_THEME_GRADIENTS: Record<string, string> = {
	aurora: 'radial-gradient(ellipse at 50% 15%, rgba(0, 229, 255, 0.22) 0%, transparent 65%), linear-gradient(175deg, #050b14 0%, #0a192f 50%, #040810 100%)',
	initiate: 'radial-gradient(ellipse at 50% 25%, rgba(0, 229, 255, 0.18) 0%, transparent 60%), linear-gradient(175deg, #05090c 0%, #0a1318 60%, #030508 100%)',
	master: 'radial-gradient(ellipse at 50% 20%, rgba(77, 171, 247, 0.2) 0%, transparent 60%), linear-gradient(175deg, #f0f7ff 0%, #e6f2ff 100%)',
	'god-mode': 'radial-gradient(ellipse at 50% 15%, rgba(255, 215, 0, 0.22) 0%, transparent 65%), linear-gradient(175deg, #070602 0%, #14110a 60%, #030200 100%)',
	catalyst: 'radial-gradient(ellipse at 50% 20%, rgba(163, 230, 53, 0.18) 0%, transparent 60%), linear-gradient(175deg, #040a05 0%, #0a150b 60%, #020503 100%)',
	celestial: 'radial-gradient(ellipse at 50% 15%, rgba(177, 151, 252, 0.22) 0%, transparent 65%), linear-gradient(175deg, #070512 0%, #130a24 60%, #030209 100%)'
};

/**
 * Detects whether the current device is mobile (screen <= 768px or matchMedia query).
 */
export const isMobileDevice = (): boolean => {
	if (typeof window === 'undefined') return false;
	return window.innerWidth <= 768 || (typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 768px)').matches);
};

/**
 * Resolves whether live video wallpapers should be enabled.
 * Default: true across all devices. User preference in Settings overrides default.
 */
export const resolveLiveWallpaper = (pref: boolean | undefined): boolean => {
	if (pref !== undefined) return pref;
	return true;
};

/**
 * Resolves whether Eco / Battery Saver Mode is enabled.
 * Default: false. User preference overrides default.
 */
export const resolveEcoMode = (pref: boolean | undefined): boolean => {
	if (pref !== undefined) return pref;
	return false;
};

/**
 * Resolves whether the site-wide cursor halo glow is enabled.
 * Default: false (off as standard). User preference in Settings turns it on.
 */
export const resolveCursorHalo = (pref: boolean | undefined): boolean => {
	return pref === true;
};

/**
 * Checks if a wallpaper string represents a video file or video stream.
 */
export const isVideoWallpaper = (url: string | null | undefined): boolean => {
	if (!url) return false;
	return url.endsWith('.mp4') || url.endsWith('.webm') || url.startsWith('data:video');
};

/**
 * Single, bulletproof source of truth: resolves the active wallpaper URL/path.
 * 1. Custom user wallpaper (URL or upload, not 'builtin:' and not 'none') wins.
 * 2. Explicitly equipped cosmetic or builtin wallpaper wins.
 * 3. Falls back directly to the active theme preset's wallpaper.
 */
export const getActiveWallpaper = (themeId: string, userWp?: string | null): string | null => {
	if (userWp && userWp !== 'none' && userWp !== '') {
		if (userWp.startsWith(BUILTIN)) {
			const id = userWp.slice(BUILTIN.length);
			const preset = THEME_PRESETS.find((t) => t.id === id);
			if (preset?.wallpaper) return preset.wallpaper;
			const extra = EXTRA_WALLPAPERS.find((w) => w.id === id);
			if (extra) return extra.css;
		} else {
			return userWp;
		}
	}
	const preset = THEME_PRESETS.find((t) => t.id === themeId);
	return preset?.wallpaper ?? null;
};

/** Resolve a stored wallpaper value to a CSS background-image value (builtin ids → preset gradient, URLs wrapped). */
export const wallpaperCss = (wp: string | null | undefined): string => {
	if (!wp || wp === 'none') return 'none';
	if (isVideoWallpaper(wp)) {
		const id = wp.startsWith(BUILTIN) ? wp.slice(BUILTIN.length) : '';
		if (id && STATIC_THEME_GRADIENTS[id]) return STATIC_THEME_GRADIENTS[id];
		// Raw theme video URLs (e.g. the preset's own .mp4) still deserve a static poster.
		const owner = THEME_PRESETS.find((t) => t.wallpaper === wp);
		return (owner && STATIC_THEME_GRADIENTS[owner.id]) ? STATIC_THEME_GRADIENTS[owner.id] : 'none';
	}
	if (wp.startsWith(BUILTIN)) {
		const id = wp.slice(BUILTIN.length);
		const themeWp = THEME_PRESETS.find((t) => t.id === id)?.wallpaper ?? EXTRA_WALLPAPERS.find((w) => w.id === id)?.css ?? '';
		if (themeWp && isVideoWallpaper(themeWp)) {
			return STATIC_THEME_GRADIENTS[id] ?? 'none';
		}
		if (themeWp.includes('gradient(')) return themeWp;
		return themeWp ? (themeWp.startsWith('url(') ? themeWp : `url("${themeWp}")`) : 'none';
	}
	if (wp.includes('gradient(') || wp.startsWith('url(')) return wp;
	return `url("${wp}")`;
};

/**
 * Sync the builtin wallpaper whenever the theme or loadout changes. User-set (non-builtin)
 * wallpapers always win; an equipped loadout wallpaper beats the theme's own.
 */
export const syncThemeWallpaper = (s: { theme: string; ui: { wallpaper?: string | null; liveWallpaper?: boolean; cosmetics?: { wallpaper?: string } } }) => {
	if (s.ui.wallpaper && !isBuiltinWallpaper(s.ui.wallpaper) && s.ui.wallpaper !== 'none') return;
	const equipped = s.ui.cosmetics?.wallpaper;
	if (equipped && equipped !== 'none') {
		s.ui.wallpaper = BUILTIN + equipped;
		const eqPreset = THEME_PRESETS.find((t) => t.id === equipped);
		s.ui.liveWallpaper = Boolean(eqPreset?.wallpaper?.endsWith('.mp4'));
		return;
	}
	const preset = THEME_PRESETS.find((t) => t.id === s.theme);
	s.ui.wallpaper = preset?.wallpaper ? BUILTIN + s.theme : null;
	s.ui.liveWallpaper = Boolean(preset?.wallpaper?.endsWith('.mp4'));
};

export const isBuiltinWallpaper = (wp: string | null | undefined): boolean => {
	if (!wp) return false;
	if (wp.startsWith(BUILTIN)) return true;
	return THEME_PRESETS.some((t) => Boolean(t.wallpaper && t.wallpaper === wp));
};

/** Named looks modelled on palettes common across popular study platforms. */
const CDN_BASE = (import.meta.env.PUBLIC_WALLPAPER_CDN_URL ?? '').replace(/\/$/, '');
const videoWp = (name: string) => (CDN_BASE ? `${CDN_BASE}/${encodeURIComponent(name)}` : `/videos/${name}`);

export const THEME_PRESETS: ThemePreset[] = [
	{ id: 'light', label: 'Daylight', blurb: 'Crisp high-contrast daylight look', accent: '#6d5dfc', dark: false, confetti: ['#6d5dfc', '#ffd700', '#2af598', '#00f2fe', '#ff3366'] },
	{ id: 'dark', label: 'Midnight', blurb: 'Low-light night study', accent: '#8b7bff', dark: true, confetti: ['#8b7bff', '#6d5dfc', '#ffffff'] },
	{ id: 'notion', label: 'Notion Paper', blurb: 'Warm minimal workspace', accent: '#2383e2', dark: false, confetti: ['#2383e2', '#8f979f', '#ffffff'] },
	{ id: 'duolingo', label: 'Duolingo', blurb: 'Bright playful green', accent: '#46a302', dark: false, confetti: ['#46a302', '#89e219', '#ffc800', '#ffffff'] },
	{ id: 'anki', label: 'Anki', blurb: 'Crisp flashcard blue', accent: '#0072c6', dark: false, confetti: ['#0072c6', '#3fa7e0', '#ffffff'] },
	{ id: 'obsidian', label: 'Obsidian', blurb: 'Deep violet knowledge base', accent: '#8b7bff', dark: true, confetti: ['#8b7bff', '#b44df0', '#ffffff'] },
	{ id: 'quizlet', label: 'Quizlet Navy', blurb: 'Cool dark study blue', accent: '#6b8afd', dark: true, confetti: ['#6b8afd', '#4255ff', '#ffffff'] },
	{ id: 'green', label: 'Forest', blurb: 'Calm focus green', accent: '#2f9e6e', dark: true, confetti: ['#2f9e6e', '#69db7c', '#ffffff'] },
	{ id: 'red', label: 'Crimson', blurb: 'High-contrast night red', accent: '#e0455a', dark: true, confetti: ['#e0455a', '#ff8787', '#ffffff'] },
	{
		id: 'aurora', label: 'Aurora Borealis', blurb: 'Northern lights over a quiet lake', accent: '#00e5ff', dark: true, fx: 'tide',
		wallpaper: videoWp('aurora-borealis.mp4'),
		confetti: ['#00e5ff', '#9b5de5', '#00f5d4', '#ffffff']
	},
	{
		id: 'initiate', label: 'Neon Initiate', blurb: 'Cryo-neon glow for your first climb', accent: '#00e5ff', dark: true,
		unlock: { kind: 'elo', min: 400 }, fx: 'pulse',
		wallpaper: videoWp('neon-initiate.mp4'),
		confetti: ['#00e5ff', '#00b8d4', '#8ff8ff', '#ffffff']
	},
	{
		id: 'master', label: 'Sapphire Master', blurb: 'Daylight sky sapphire focus', accent: '#0072c6', dark: false,
		unlock: { kind: 'elo', min: 1250 }, fx: 'tide',
		wallpaper: videoWp('sapphire-master.mp4'),
		confetti: ['#4dabf7', '#748ffc', '#a5d8ff', '#ffffff']
	},
	{
		id: 'god-mode', label: 'God Mode', blurb: 'Golden hour, all the time', accent: '#ffd700', dark: true,
		unlock: { kind: 'elo', min: 1600 }, fx: 'gilded',
		wallpaper: videoWp('god-mode.mp4'),
		confetti: ['#ffd700', '#ffb347', '#fff3b0', '#ffffff']
	},
	{
		id: 'catalyst', label: 'Catalyst Lab', blurb: 'Chemistry mastery — reactive lime glow', accent: '#a3e635', dark: true,
		unlock: { kind: 'subject', sub: 'C', min: 1000 }, fx: 'reaction',
		wallpaper: videoWp('catalyst-lab.mp4'),
		confetti: ['#a3e635', '#22c55e', '#facc15', '#ffffff']
	},
	{
		id: 'celestial', label: 'Celestial Prestige', blurb: 'Chromatic prism & cosmic starfield for ascended grinders', accent: '#b197fc', dark: true,
		unlock: { kind: 'prestige', min: 1 }, fx: 'celestial',
		wallpaper: videoWp('cosmic-violet-nebula.mp4'),
		confetti: ['#ff6b6b', '#ffd43b', '#69db7c', '#4dabf7', '#b197fc', '#ffffff']
	},
];

export const DARK_THEMES = new Set<ThemeId>(THEME_PRESETS.filter((t) => t.dark).map((t) => t.id));
export const isDarkTheme = (id: string) => DARK_THEMES.has(id as ThemeId);
export const presetOf = (id: string) => THEME_PRESETS.find((t) => t.id === id) ?? THEME_PRESETS[0];
