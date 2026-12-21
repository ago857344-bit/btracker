import { describe, expect, it, vi } from 'vitest';

vi.mock('$env/dynamic/public', () => ({ env: {} }));

describe('SEO configuration helper', () => {
	it('defaults SITE_URL to the Vercel deployment origin', async () => {
		const { SITE_URL, SITE_HOST } = await import('$lib/seo');
		expect(SITE_URL).toBe('https://btracker-three.vercel.app');
		expect(SITE_HOST).toBe('btracker-three.vercel.app');
	});

	it('classifies private app routes as noindex and public marketing routes as indexable', async () => {
		const { isPrivateRoute } = await import('$lib/seo');
		expect(isPrivateRoute('/settings')).toBe(true);
		expect(isPrivateRoute('/leaderboard')).toBe(true);
		expect(isPrivateRoute('/api/gemini')).toBe(true);
		expect(isPrivateRoute('/auth/callback')).toBe(true);
		expect(isPrivateRoute('/login')).toBe(true);

		expect(isPrivateRoute('/')).toBe(false);
		expect(isPrivateRoute('/welcome')).toBe(false);
		expect(isPrivateRoute('/guides/revision-system')).toBe(false);
		expect(isPrivateRoute('/playbooks/mock-post-mortem')).toBe(false);
		expect(isPrivateRoute('/goals/jee-main-2027')).toBe(false);
		expect(isPrivateRoute('/faq')).toBe(false);
		expect(isPrivateRoute('/download')).toBe(false);
	});
});
