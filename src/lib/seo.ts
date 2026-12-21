import { env } from '$env/dynamic/public';

const DEFAULT_SITE_URL = 'https://btracker-three.vercel.app';

/**
 * Canonical public origin used for canonical URLs, Open Graph tags, JSON-LD,
 * robots.txt, and sitemap.xml. Set PUBLIC_SITE_URL in Vercel when moving to
 * a custom domain — no code changes required.
 */
export const SITE_URL = (env.PUBLIC_SITE_URL || DEFAULT_SITE_URL).replace(/\/+$/, '');
export const SITE_HOST = SITE_URL.replace(/^https?:\/\//, '');

/** Private app/auth/API path prefixes that search engines should never index. */
export const PRIVATE_ROUTE_PREFIXES = [
	'/api',
	'/auth',
	'/login',
	'/home',
	'/log',
	'/review',
	'/plan',
	'/tests',
	'/dump',
	'/todo',
	'/focus',
	'/revise',
	'/stats',
	'/reminders',
	'/settings',
	'/leaderboard',
	'/flashcards',
	'/mocks'
] as const;

export function isPrivateRoute(pathname: string): boolean {
	return PRIVATE_ROUTE_PREFIXES.some(
		(prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
	);
}
