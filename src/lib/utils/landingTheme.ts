const LANDING_THEME_KEY = 'btracker_landing_theme';

export type LandingTheme = 'light' | 'dark';

export function getLandingThemePref(): LandingTheme | null {
	if (typeof localStorage === 'undefined') return null;
	try {
		const value = localStorage.getItem(LANDING_THEME_KEY);
		return value === 'light' || value === 'dark' ? value : null;
	} catch {
		return null;
	}
}

export function setLandingThemePref(theme: LandingTheme): void {
	if (typeof localStorage === 'undefined') return;
	try {
		localStorage.setItem(LANDING_THEME_KEY, theme);
	} catch {}
}

export function systemPrefersDark(): boolean {
	return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
		? window.matchMedia('(prefers-color-scheme: dark)').matches
		: false;
}

export function getLandingTheme(): LandingTheme {
	const pref = getLandingThemePref();
	if (pref) return pref;
	if (typeof document !== 'undefined') {
		const attr = document.documentElement.getAttribute('data-landing-theme');
		if (attr === 'light' || attr === 'dark') return attr;
	}
	return systemPrefersDark() ? 'dark' : 'light';
}

export function applyLandingTheme(theme: LandingTheme): void {
	setLandingThemePref(theme);
	if (typeof document !== 'undefined') {
		document.documentElement.setAttribute('data-landing-theme', theme);
	}
}

export function resolveLandingPath(): '/welcome' | '/landing' {
	return getLandingTheme() === 'dark' ? '/landing' : '/welcome';
}
