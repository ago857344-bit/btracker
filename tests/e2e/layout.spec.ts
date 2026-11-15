import { expect, test } from '@playwright/test';
import { openAppRoute, useGuestMode } from './helpers';

test.beforeEach(async ({ page }) => {
	await useGuestMode(page);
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
