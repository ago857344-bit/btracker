import { expect, test } from '@playwright/test';
import { openAppRoute, useGuestMode } from './helpers';

test.beforeEach(async ({ page }) => {
	await useGuestMode(page);
	await page.addInitScript(() => {
		try {
			localStorage.setItem('btracker_seen_leaderboard_intro_v1', 'true');
		} catch {}
	});
});

test('desktop sidebar and main content do not overlap', async ({ page }, testInfo) => {
	test.skip(testInfo.project.name !== 'desktop', 'desktop layout');
	await openAppRoute(page, '/');

	const sidebar = await page.getByLabel('Primary navigation').boundingBox();
	const main = await page.locator('main').boundingBox();
	expect(sidebar).not.toBeNull();
	expect(main).not.toBeNull();
	expect(sidebar!.x + sidebar!.width).toBeLessThanOrEqual(main!.x + 2);
});

test('mobile bottom navigation stays inside the viewport', async ({ page }, testInfo) => {
	test.skip(testInfo.project.name !== 'mobile', 'mobile layout');
	await openAppRoute(page, '/');

	const nav = page.getByLabel('Mobile Navigation');
	await expect(nav).toBeVisible();
	const box = await nav.boundingBox();
	const viewport = page.viewportSize()!;
	expect(box).not.toBeNull();
	expect(box!.x).toBeGreaterThanOrEqual(-1);
	expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
	expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 1);
});

test('the Formula Vault drawer fits inside the viewport', async ({ page }, testInfo) => {
	test.skip(testInfo.project.name !== 'desktop', 'desktop layout');
	await openAppRoute(page, '/log');

	await page.getByRole('button', { name: 'Toggle Quick Actions menu' }).click();
	await page.getByRole('menuitem', { name: /Formula Vault/ }).click();

	const vault = page.getByLabel('Formula Vault');
	await expect(vault).toBeVisible();
	const box = await vault.boundingBox();
	const viewport = page.viewportSize()!;
	expect(box).not.toBeNull();
	expect(box!.x).toBeGreaterThanOrEqual(-1);
	expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
	expect(box!.y).toBeGreaterThanOrEqual(-1);
	expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 1);
});

test('desktop sidebar collapse, resize, and nav reorder persist across reload', async ({ page }, testInfo) => {
	test.skip(testInfo.project.name !== 'desktop', 'desktop sidebar');
	await openAppRoute(page, '/settings');

	const aside = page.getByLabel('Primary navigation');
	const initialBox = await aside.boundingBox();
	expect(initialBox).not.toBeNull();
	expect(initialBox!.width).toBeGreaterThanOrEqual(240);

	// 1. Enter resize mode in Settings and nudge width with ArrowRight twice, then exit
	await page.getByRole('button', { name: 'Edit size' }).click();
	const separator = page.getByRole('separator', { name: 'Resize sidebar' });
	await expect(separator).toBeVisible();
	await separator.focus();
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('Escape');
	await expect(separator).toBeHidden();

	const expectedResizedWidth = Math.min(420, Math.round(initialBox!.width) + 32);
	await expect(page.locator('.only-desktop').getByText(`Custom — ${expectedResizedWidth}px`)).toBeVisible();
	await expect
		.poll(async () => Math.round((await aside.boundingBox())!.width))
		.toBe(expectedResizedWidth);
	const resizedWidth = expectedResizedWidth;

	// 2. Reorder nav downward (first item '/' dropped onto '/log')
	const navLinks = aside.locator('nav a');
	await navLinks.nth(0).dragTo(navLinks.nth(1));
	await expect(navLinks.nth(0)).toHaveAttribute('href', '/log');
	await expect(navLinks.nth(1)).toHaveAttribute('href', '/');

	// 3. Collapse sidebar to 76px icon rail and verify no overlap with main
	await aside.getByRole('button', { name: 'Collapse sidebar' }).click();
	await expect
		.poll(async () => Math.round((await aside.boundingBox())!.width))
		.toBe(76);
	const mainBox = await page.locator('main').boundingBox();
	expect(76).toBeLessThanOrEqual(mainBox!.x + 2);

	// Wait for debounced save and reload to confirm persistence
	await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible();
	await page.waitForTimeout(600);
	await page.reload({ waitUntil: 'load' });
	await page.waitForSelector('button[aria-label="AI Mentor Assistant"]', { state: 'attached' });

	await expect
		.poll(async () => Math.round((await aside.boundingBox())!.width))
		.toBe(76);
	await expect(aside.locator('nav a').nth(0)).toHaveAttribute('href', '/log');
	await aside.getByRole('button', { name: 'Expand sidebar' }).click();
	await expect
		.poll(async () => Math.round((await aside.boundingBox())!.width))
		.toBe(resizedWidth);
});

test('mobile sidebar drawer opens, stays readable even when collapsed & reduced-motion, and closes cleanly via scrim', async ({ page }, testInfo) => {
	test.skip(testInfo.project.name !== 'mobile', 'mobile sidebar');
	await openAppRoute(page, '/settings');

	// Enable reduced motion & collapsed sidebar preference via Settings
	await page.getByLabel(/Reduce motion/i).check();
	await expect(page.locator('html')).toHaveAttribute('data-reduced-motion', 'true');
	const collapseToggle = page.getByLabel(/Collapse sidebar to icon rail/i);
	await collapseToggle.check();

	await page.getByRole('button', { name: 'Open navigation' }).click();
	const aside = page.getByLabel('Primary navigation');
	await expect(aside).toHaveClass(/mobile-open/);

	// Verify brand row stays horizontal and nav text is visible (opacity: 1) inside mobile drawer
	await expect
		.poll(async () =>
			Number(await aside.locator('.brand-name').evaluate((el) => getComputedStyle(el).opacity))
		)
		.toBe(1);
	const navGap = await aside.locator('nav a').first().evaluate((el) => parseFloat(getComputedStyle(el).gap || '0'));
	expect(navGap).toBeGreaterThan(0);

	// Scrim sits above topbar and bottom-nav (z-index > 100) and below drawer (120)
	const scrim = page.getByRole('button', { name: 'Close navigation' });
	await expect(scrim).toBeVisible();
	const scrimZ = await scrim.evaluate((el) => Number(getComputedStyle(el).zIndex));
	expect(scrimZ).toBeGreaterThan(100);
	expect(scrimZ).toBeLessThan(120);

	// Clicking scrim on the right side closes drawer cleanly
	await scrim.click({ position: { x: 360, y: 200 }, force: true });
	await expect(aside).not.toHaveClass(/mobile-open/);
});
