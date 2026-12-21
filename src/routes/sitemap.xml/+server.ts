import type { RequestHandler } from './$types';
import { SITE_URL } from '$lib/seo';
import { goals } from '$lib/content/goals';
import { guides } from '$lib/content/guides';
import { playbooks } from '$lib/content/playbooks';

interface SitemapEntry {
	path: string;
	priority: string;
	changefreq: 'daily' | 'weekly' | 'monthly' | 'yearly';
	lastmod?: string;
}

function escapeXml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

export const GET: RequestHandler = async () => {
	const entries: SitemapEntry[] = [
		{ path: '/', priority: '1.0', changefreq: 'weekly' },
		{ path: '/welcome', priority: '0.9', changefreq: 'monthly' },
		{ path: '/download', priority: '0.8', changefreq: 'monthly' },
		{ path: '/system', priority: '0.9', changefreq: 'monthly' },
		{ path: '/stages', priority: '0.9', changefreq: 'monthly' },
		{ path: '/playbooks', priority: '0.9', changefreq: 'monthly' },
		{ path: '/faq', priority: '0.8', changefreq: 'monthly' },
		{ path: '/goals', priority: '0.8', changefreq: 'monthly' },
		{ path: '/guides', priority: '0.8', changefreq: 'monthly' },
		...playbooks.map((p) => ({
			path: `/playbooks/${p.slug}`,
			priority: '0.7',
			changefreq: 'yearly' as const
		})),
		...goals.map((g) => ({
			path: `/goals/${g.slug}`,
			priority: '0.7',
			changefreq: 'monthly' as const
		})),
		...guides.map((g) => ({
			path: `/guides/${g.slug}`,
			priority: '0.7',
			changefreq: 'yearly' as const
		}))
	];

	const urls = entries
		.map((entry) => {
			const loc = escapeXml(`${SITE_URL}${entry.path}`);
			const lastmod = entry.lastmod ? `\n\t\t<lastmod>${entry.lastmod}</lastmod>` : '';
			return `\t<url>\n\t\t<loc>${loc}</loc>${lastmod}\n\t\t<changefreq>${entry.changefreq}</changefreq>\n\t\t<priority>${entry.priority}</priority>\n\t</url>`;
		})
		.join('\n');

	const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;

	return new Response(xml, {
		headers: {
			'Content-Type': 'application/xml; charset=utf-8',
			'Cache-Control': 'public, max-age=3600, s-maxage=86400'
		}
	});
};
