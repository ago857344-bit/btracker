import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import {
	expectNoHorizontalOverflow,
	mockEmptyWorkspaceGallery,
	openAppRoute,
	trackPageErrors,
	useGuestMode,
	waitForRenderedText
} from './helpers';

const PUBLIC_ROUTES = ['/welcome', '/landing', '/login', '/goals'];

const APP_ROUTES = [
	'/',
	'/home',
	'/log',
	'/plan',
	'/focus',
	'/revise',
	'/todo',
	'/tests',
	'/review',
	'/dump',
	'/reminders',
	'/stats',
	'/settings'
];

test.describe('public routes', () => {
	for (const route of PUBLIC_ROUTES) {
		test(`${route} renders without runtime errors`, async ({ page }) => {
			const errors = trackPageErrors(page);
			await page.goto(route, { waitUntil: 'domcontentloaded' });
			await waitForRenderedText(page);
			await expectNoHorizontalOverflow(page);
			expect(errors).toEqual([]);
		});
	}
});

test.describe('guest app routes', () => {
	test.beforeEach(async ({ page }) => {
		await useGuestMode(page);
		await mockEmptyWorkspaceGallery(page);
	});

	for (const route of APP_ROUTES) {
		test(`${route} renders without runtime errors`, async ({ page }) => {
			const errors = trackPageErrors(page);
			await openAppRoute(page, route);
			await expect(page).toHaveURL(new RegExp(`${route === '/' ? '/$' : `${route}$`}`));
			expect(((await page.locator('main').textContent()) ?? '').trim().length).toBeGreaterThan(40);
			await expectNoHorizontalOverflow(page);
			expect(errors).toEqual([]);
		});
	}
});

function readSupabaseRef(): string | null {
	let supaUrl = (process.env.PUBLIC_SUPABASE_URL ?? '').trim();
	if (!supaUrl && fs.existsSync('.env')) {
		const match = fs.readFileSync('.env', 'utf8').match(/^PUBLIC_SUPABASE_URL=(.+)$/m);
		if (match) supaUrl = match[1].trim().replace(/^["']|["']$/g, '');
	}
	if (!supaUrl) return null;
	try {
		return new URL(supaUrl).hostname.split('.')[0] || null;
	} catch {
		return null;
	}
}

test.describe('stored login routing', () => {
	test('routes a stored login directly to the home dashboard from / and /welcome', async ({ page }) => {
		const ref = readSupabaseRef();
		const storageKey = ref ? `sb-${ref}-auth-token` : 'sb-test-auth-token';
		const errors = trackPageErrors(page);
		const futureExp = Math.floor(Date.now() / 1000) + 3600;
		const sessionPayload = {
			access_token: 'test-access-token',
			refresh_token: 'test-refresh-token',
			expires_at: futureExp,
			expires_in: 3600,
			token_type: 'bearer',
			user: {
				id: 'test-user-123',
				aud: 'authenticated',
				role: 'authenticated',
				email: 'aspirant@example.com',
				user_metadata: { full_name: 'Test Aspirant' }
			}
		};

		await page.route('**/*.supabase.co/**', (route) =>
			route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) })
		);

		await page.addInitScript(({ key, payload }) => {
			localStorage.setItem(key, JSON.stringify(payload));
		}, { key: storageKey, payload: sessionPayload });

		await page.goto('/', { waitUntil: 'load' });
		await expect(page).toHaveURL(/\/$/);
		await expect(page.locator('main')).toContainText('Daily progress');

		if (ref) {
			await page.goto('/welcome', { waitUntil: 'load' });
			await expect(page).toHaveURL(/\/home$/);
			await expect(page.locator('main')).toContainText('Daily progress');
		}
		expect(errors).toEqual([]);
	});
});
