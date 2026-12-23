import { expect, test, type Locator, type Page } from '@playwright/test';
import { openAppRoute, trackPageErrors, useGuestMode } from './helpers';

test.describe.configure({ timeout: 90_000 });

test.beforeEach(async ({ page }, testInfo) => {
	test.skip(testInfo.project.name !== 'desktop', 'Desktop gallery window coverage');
	await useGuestMode(page);
	await page.addInitScript(() => {
		try {
			localStorage.setItem('btracker_seen_leaderboard_intro_v1', 'true');
		} catch {}
	});
});

async function openGallery(page: Page) {
	await openAppRoute(page, '/home');
	const pill = page.locator('button.customize-pill');
	await pill.scrollIntoViewIfNeeded();
	await pill.click();
	const rail = page.locator('.bento-rail');
	await expect(rail).toBeVisible();
	return rail;
}

async function shellHeight(page: Page): Promise<number> {
	return page.locator('.rail-shell').evaluate((el) => el.getBoundingClientRect().height);
}

async function dragHandle(page: Page, dy: number) {
	const handle = page.locator('.rail-resize-handle');
	const box = await handle.boundingBox();
	expect(box, 'resize handle box').not.toBeNull();
	const x = box!.x + box!.width / 2;
	const y = box!.y + box!.height / 2;
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x, y + dy, { steps: 6 });
	await page.mouse.up();
	// Let the pointerup persistence settle before reading geometry.
	await page.waitForTimeout(80);
}

test('traffic lights close, minimize and maximize the gallery', async ({ page }) => {
	const errors = trackPageErrors(page);
	const rail = await openGallery(page);

	const defaultHeight = await shellHeight(page);

	// Minimize collapses to the header; restore brings the body back.
	await rail.getByRole('button', { name: 'Minimize gallery' }).click();
	await expect(page.locator('.rail-shell.rail-minimized')).toHaveCount(1);
	await expect(rail.locator('.rail-body')).toBeHidden();
	await expect.poll(() => shellHeight(page)).toBeLessThan(90);
	await rail.getByRole('button', { name: 'Restore gallery' }).click();
	await expect(page.locator('.rail-shell.rail-minimized')).toHaveCount(0);
	await expect(rail.locator('.rail-body')).toBeVisible();
	await expect.poll(() => shellHeight(page)).toBeGreaterThan(defaultHeight - 20);

	// Maximize grows the window; restoring returns to the default height.
	await rail.getByRole('button', { name: 'Maximize gallery' }).click();
	await expect(page.locator('.rail-shell.rail-maximized')).toHaveCount(1);
	await expect.poll(() => shellHeight(page)).toBeGreaterThan(defaultHeight + 120);
	await rail.getByRole('button', { name: 'Restore gallery size' }).click();
	await expect(page.locator('.rail-shell.rail-maximized')).toHaveCount(0);
	await expect.poll(() => shellHeight(page)).toBeLessThan(defaultHeight + 40);

	// Close hides the window; reopening from the toolbar restores it at normal size.
	await rail.getByRole('button', { name: 'Close gallery' }).click();
	await expect(page.locator('.rail-shell.drawer-collapsed')).toHaveCount(1);
	await expect(rail).toBeHidden();
	await page.getByRole('toolbar', { name: 'Dashboard editor' }).getByRole('button', { name: 'Add', exact: true }).click();
	await expect(rail).toBeVisible();
	await expect(page.locator('.rail-shell.drawer-collapsed')).toHaveCount(0);
	expect(errors).toEqual([]);
});

test('dragging the top edge resizes the gallery and double-click resets it', async ({ page }) => {
	const errors = trackPageErrors(page);
	await openGallery(page);
	const before = await shellHeight(page);

	await dragHandle(page, -150);
	const grown = await shellHeight(page);
	expect(grown).toBeGreaterThan(before + 110);
	expect(grown).toBeLessThan(before + 190);

	// Dragging far down clamps at the minimum usable height.
	await dragHandle(page, 900);
	const clamped = await shellHeight(page);
	expect(clamped).toBeGreaterThanOrEqual(270);
	expect(clamped).toBeLessThanOrEqual(300);

	// Double-click restores the default height.
	const handle: Locator = page.locator('.rail-resize-handle');
	await handle.dblclick();
	await expect.poll(() => shellHeight(page)).toBeGreaterThan(before - 30);

	// Keyboard arrows adjust height too.
	const focusHeight = await shellHeight(page);
	await handle.focus();
	await page.keyboard.press('ArrowUp');
	await expect.poll(() => shellHeight(page)).toBeGreaterThan(focusHeight + 8);
	expect(errors).toEqual([]);
});
