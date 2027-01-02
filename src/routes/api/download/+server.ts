import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url, request }) => {
	const osParam = url.searchParams.get('os')?.toLowerCase();
	const ua = request.headers.get('user-agent')?.toLowerCase() || '';

	const targetFile =
		osParam === 'win' || osParam === 'windows' || (!osParam && ua.includes('win'))
			? 'BTracker-Windows.zip'
			: 'BTracker-macOS.zip';

	// Static assets are served from the CDN in production; reading them from
	// the serverless filesystem would fail because `static/` is not bundled.
	return new Response(null, {
		status: 302,
		headers: {
			Location: `/downloads/${targetFile}`,
			'Cache-Control': 'private, no-store',
			Vary: 'User-Agent'
		}
	});
};
