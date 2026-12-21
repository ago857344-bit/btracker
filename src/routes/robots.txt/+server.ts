import type { RequestHandler } from './$types';
import { PRIVATE_ROUTE_PREFIXES, SITE_URL } from '$lib/seo';

export const GET: RequestHandler = async () => {
	const disallowLines = PRIVATE_ROUTE_PREFIXES.map((prefix) =>
		prefix === '/api' || prefix === '/auth' ? `Disallow: ${prefix}/` : `Disallow: ${prefix}`
	).join('\n');

	const body = `User-agent: *
Allow: /
${disallowLines}

Sitemap: ${SITE_URL}/sitemap.xml
`;

	return new Response(body, {
		headers: {
			'Content-Type': 'text/plain; charset=utf-8',
			'Cache-Control': 'public, max-age=3600, s-maxage=86400'
		}
	});
};
