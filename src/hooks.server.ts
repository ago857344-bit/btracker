import type { Handle } from '@sveltejs/kit';
import { isPrivateRoute } from '$lib/seo';

export const handle: Handle = async ({ event, resolve }) => {
	const response = await resolve(event);
	const { pathname } = event.url;

	// Keep private app views, auth callbacks, and API routes out of search indexes
	// while letting all public marketing/guides/playbooks/goals pages index normally.
	if (isPrivateRoute(pathname) && !response.headers.has('x-robots-tag')) {
		response.headers.set('x-robots-tag', 'noindex, nofollow');
	}

	return response;
};
