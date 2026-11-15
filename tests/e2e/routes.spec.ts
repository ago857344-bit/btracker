import { expect, test } from '@playwright/test';
import {
	expectNoHorizontalOverflow,
	openAppRoute,
	trackPageErrors,
	useGuestMode,
	waitForRenderedText
} from './helpers';

const PUBLIC_ROUTES = ['/welcome', '/landing', '/login', '/goals'];

const APP_ROUTES = [
	'/',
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
