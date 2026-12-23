import { expect, type Page } from '@playwright/test';

const IGNORED_CONSOLE = /_vercel\/insights|favicon\.ico/;

export function trackPageErrors(page: Page): string[] {
	const errors: string[] = [];
	page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
	page.on('console', (message) => {
		if (message.type() !== 'error') return;
		const text = message.text();
		const source = message.location().url;
		// Browser resource failures report a generic message; the URL lives on the location.
		if (IGNORED_CONSOLE.test(text) || IGNORED_CONSOLE.test(source)) return;
		errors.push(`console: ${text}`);
	});
	return errors;
}

/** The app supports a documented local-only guest mode; this makes it work on every navigation. */
export async function useGuestMode(page: Page) {
	await page.addInitScript(() => {
		try {
			sessionStorage.setItem('btracker_skip_login', '1');
		} catch {}
	});
}

export async function dismissOptionalOverlays(page: Page) {
	const later = page.getByRole('button', { name: 'Maybe Later' });
	if (await later.isVisible().catch(() => false)) {
		await later.click().catch(() => {});
	}
}

export async function openAppRoute(page: Page, route: string) {
	await page.goto(route, { waitUntil: 'load' });
	await page.waitForLoadState('networkidle').catch(() => {});
	// The AI orb is a client-only lazy component; its presence proves the shell hydrated.
	await page.waitForSelector('button[aria-label="AI Mentor Assistant"]', {
		state: 'attached',
		timeout: 30_000
	});
	await dismissOptionalOverlays(page);
	await expect(page.locator('main')).toBeVisible();
}

export async function waitForRenderedText(page: Page) {
	await expect
		.poll(async () => ((await page.locator('body').textContent()) ?? '').trim().length, {
			message: 'page body has rendered content'
		})
		.toBeGreaterThan(80);
}

/** Prevent unrelated E2E tests from failing on live Supabase before workspace_templates.sql is run. */
export async function mockEmptyWorkspaceGallery(page: Page) {
	await page.route('**/rest/v1/rpc/list_workspace_templates', async (route) => {
		await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
	});
}

export async function expectNoHorizontalOverflow(page: Page) {
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - window.innerWidth
	);
	expect(overflow, `horizontal overflow of ${overflow}px`).toBeLessThanOrEqual(1);
}
