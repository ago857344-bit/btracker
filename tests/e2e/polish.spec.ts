import { expect, test } from '@playwright/test';
import {
	expectNoHorizontalOverflow,
	openAppRoute,
	trackPageErrors,
	useGuestMode
} from './helpers';

test.beforeEach(async ({ page }) => {
	await useGuestMode(page);
	await page.addInitScript(() => {
		try {
			localStorage.setItem('btracker_seen_leaderboard_intro_v1', '1');
		} catch {}
	});
});

test('topbar fits cleanly at 1280x800 without clipping Sign in', async ({ page, isMobile }) => {
	test.skip(isMobile, 'Desktop 1280x800 topbar check');
	const errors = trackPageErrors(page);
	await page.setViewportSize({ width: 1280, height: 800 });
	await openAppRoute(page, '/home');

	await expectNoHorizontalOverflow(page);

	const header = page.locator('header.topbar');
	await expect(header).toBeVisible();
	const headerBox = await header.boundingBox();
	expect(headerBox).not.toBeNull();

	const signIn = header.getByRole('button', { name: /sign in/i }).first();
	if (await signIn.isVisible().catch(() => false)) {
		const box = await signIn.boundingBox();
		expect(box).not.toBeNull();
		expect(box!.x + box!.width).toBeLessThanOrEqual(headerBox!.x + headerBox!.width + 2);
		expect(box!.x + box!.width).toBeLessThanOrEqual(1280);
	}

	expect(errors).toEqual([]);
});

test('Command Palette runs natural-language commands and launches Formula Drill', async ({
	page,
	isMobile
}) => {
	const errors = trackPageErrors(page);
	await openAppRoute(page, '/home');

	// Open via keyboard shortcut (desktop) or search pill (mobile/desktop fallback).
	if (isMobile) {
		await page.locator('button[aria-label="Open command palette"], button.topbar-search-pill').first().click();
	} else {
		await page.keyboard.press('ControlOrMeta+k');
	}

	const input = page.getByPlaceholder(/What do you need/i);
	await expect(input).toBeVisible();

	await input.fill('start 45m maths');
	await expect(page.getByText(/45m/i).first()).toBeVisible();

	await input.fill('formula drill');
	await page.getByRole('button', { name: /Formula Drill/i }).first().click();

	const dialog = page.getByRole('dialog').filter({ hasText: '2-Min Formula Drill' });
	await expect(dialog).toBeVisible();

	// SegmentedGlass thumb moves when switching subject tab inside the modal.
	const thumb = dialog.locator('.lg-thumb').first();
	const beforeTransform = await thumb.evaluate((el) => getComputedStyle(el).transform);
	await dialog.getByRole('button', { name: 'Maths' }).click();
	await expect
		.poll(async () => thumb.evaluate((el) => getComputedStyle(el).transform))
		.not.toBe(beforeTransform);

	// Reveal & answer a card.
	await dialog.getByRole('button', { name: 'Reveal Formula', exact: true }).click();
	await expect(dialog.getByRole('button', { name: /Got It/i })).toBeVisible();
	await dialog.getByRole('button', { name: /Review Again/i }).click();
	await expect(dialog.getByRole('button', { name: 'Reveal Formula', exact: true })).toBeVisible();

	expect(errors).toEqual([]);
});

test('Mock Mistake Book connects to Spaced Revision and weak-chapter Formula Drill', async ({
	page
}) => {
	const errors = trackPageErrors(page);
	await openAppRoute(page, '/tests?view=mistakes');

	await expectNoHorizontalOverflow(page);
	const drillBtn = page.getByRole('button', { name: /Drill Weak Formulas/i });
	await expect(drillBtn).toBeVisible();
	await drillBtn.click();

	await expect(page.getByRole('dialog').getByText('2-Min Formula Drill')).toBeVisible();
	expect(errors).toEqual([]);
});

test('Stats page exposes Weekly/Daily Share Summary and PDF export controls', async ({ page }) => {
	const errors = trackPageErrors(page);
	await openAppRoute(page, '/stats');

	await expectNoHorizontalOverflow(page);
	await expect(page.getByRole('button', { name: /Download PNG/i })).toBeVisible();
	await expect(page.getByRole('button', { name: /Copy Image/i })).toBeVisible();
	await expect(page.getByRole('button', { name: /Share Summary/i })).toBeVisible();
	await expect(page.getByRole('button', { name: /PDF/i })).toBeVisible();

	expect(errors).toEqual([]);
});

test('PWA offline pill appears when browser goes offline', async ({ page }) => {
	await openAppRoute(page, '/home');
	await page.evaluate(() => {
		Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
		window.dispatchEvent(new Event('offline'));
	});
	await expect(page.getByText(/Offline Mode/i)).toBeVisible();
});

test('welcome page mockup URL matches configured domain instead of hardcoded btracker.app', async ({
	page
}) => {
	await page.goto('/welcome', { waitUntil: 'load' });
	const urlText = await page.locator('.wx-browser-url').first().textContent();
	expect(urlText).toBeTruthy();
	expect(urlText?.trim()).not.toBe('app.btracker.app');
	expect(urlText?.trim()).toContain('btracker-three.vercel.app');
});

test('PWA manifest declares split icons, window-controls-overlay, share_target, and drill shortcut', async ({
	request
}) => {
	const res = await request.get('/manifest.json');
	expect(res.ok()).toBeTruthy();
	const manifest = await res.json();
	expect(manifest.display_override).toContain('window-controls-overlay');
	expect(manifest.share_target?.action).toBe('/dump');
	expect(manifest.icons.some((i: { purpose?: string }) => i.purpose === 'any maskable')).toBe(false);
	expect(manifest.icons.some((i: { purpose?: string }) => i.purpose === 'maskable')).toBe(true);
	expect(manifest.shortcuts.some((s: { url?: string }) => s.url === '/home?drill=1')).toBe(true);
});

test('OS Share Target saves shared content to /dump scratchpad and shortcut ?drill=1 opens Formula Drill', async ({
	page
}) => {
	const errors = trackPageErrors(page);
	await openAppRoute(page, '/dump?title=Rotational+doubt&text=Check+torque+axis');
	await expect(page).toHaveURL(/\/dump$/);
	await expect(page.getByText(/Saved shared item/i).first()).toBeVisible();

	await openAppRoute(page, '/home?drill=1');
	await expect(page.getByRole('dialog').filter({ hasText: '2-Min Formula Drill' })).toBeVisible();
	expect(errors).toEqual([]);
});

test('Settings exposes Follow OS Dark/Light Mode toggle', async ({ page }) => {
	await openAppRoute(page, '/settings');
	await expect(page.getByText(/Follow OS Dark\/Light Mode/i)).toBeVisible();
});
