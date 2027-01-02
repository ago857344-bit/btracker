import type { Handle } from '@sveltejs/kit';
import { isPrivateRoute } from '$lib/seo';

const PUBLIC_CACHE_PREFIXES = ['/welcome', '/landing', '/download', '/system', '/stages', '/playbooks', '/guides', '/goals', '/faq'];

export const handle: Handle = async ({ event, resolve }) => {
	const response = await resolve(event);
	const { pathname } = event.url;

	// Keep private app views, auth callbacks, and API routes out of search indexes
	// while letting all public marketing/guides/playbooks/goals pages index normally.
	if (isPrivateRoute(pathname)) {
		if (!response.headers.has('x-robots-tag')) {
			response.headers.set('x-robots-tag', 'noindex, nofollow');
		}
		if (!response.headers.has('cache-control')) {
			response.headers.set('cache-control', 'private, no-store');
		}
		return response;
	}

	// Serve public marketing & content pages fast from Vercel's global edge CDN.
	if (
		event.request.method === 'GET' &&
		response.status === 200 &&
		PUBLIC_CACHE_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`)) &&
		!response.headers.has('cache-control')
	) {
		response.headers.set('cache-control', 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400');
	}

	return response;
};
