import { expect, test } from '@playwright/test';
import { openAppRoute, useGuestMode } from './helpers';

test.beforeEach(async ({ page }, testInfo) => {
	test.skip(testInfo.project.name !== 'desktop', 'desktop interaction coverage');
	await useGuestMode(page);
	await page.addInitScript(() => {
		try {
			localStorage.setItem('btracker_seen_leaderboard_intro_v1', 'true');
		} catch {}
	});
});

test.describe('global interactions', () => {
	test('quick actions opens the lazy Formula Vault and Escape closes it', async ({ page }) => {
		await openAppRoute(page, '/log');

		await page.getByRole('button', { name: 'Toggle Quick Actions menu' }).click();
		await page.getByRole('menuitem', { name: /Formula Vault/ }).click();

		const vault = page.getByLabel('Formula Vault');
		await expect(vault).toBeVisible();
		await expect(vault).toContainText(/formula/i);

		await page.keyboard.press('Escape');
		await expect(vault).toBeHidden();
	});

	test('command palette opens, searches, and closes', async ({ page }) => {
		await openAppRoute(page, '/log');

		await page.getByRole('button', { name: 'Open command palette' }).click();
		const search = page.getByPlaceholder(/What do you need/);
		await expect(search).toBeVisible();

		await search.fill('formula');
		await expect(page.getByText(/Formula Vault/i).first()).toBeVisible();

		await page.keyboard.press('Escape');
		await expect(search).toBeHidden();
	});

	test('the lazy AI mentor mounts and opens its chat', async ({ page }) => {
		await openAppRoute(page, '/log');

		const orb = page.getByRole('button', { name: 'AI Mentor Assistant' });
		await expect(orb).toBeVisible();
		await orb.click();

		await expect(orb).toHaveAttribute('aria-expanded', 'true');
		await expect(page.getByPlaceholder(/Ask a doubt or request analysis/)).toBeVisible();
	});

	test('no install prompt or dialog auto-opens', async ({ page }) => {
		await openAppRoute(page, '/log');
		// The removed prompt used to appear 3.5s after mount.
		await page.waitForTimeout(4200);
		await expect(page.getByRole('dialog', { name: 'INSTALL BTRACKER WEB APP' })).toHaveCount(0);
	});

	test('a todo survives a full reload', async ({ page }) => {
		await openAppRoute(page, '/todo');

		const task = `E2E task ${Date.now()}`;
		const input = page.getByRole('textbox', { name: 'New task' });
		await input.fill(task);
		await input.press('Enter');
		await expect(page.getByText(task, { exact: true })).toBeVisible();

		// Persistence is debounced (450ms); wait for the header save indicator before reloading.
		await expect(page.getByText('Saved', { exact: true }).first()).toBeVisible();
		await page.waitForTimeout(600);

		await page.reload({ waitUntil: 'domcontentloaded' });
		await expect(page.locator('main')).toBeVisible();
		await expect(page.getByText(task, { exact: true })).toBeVisible();
	});
});
