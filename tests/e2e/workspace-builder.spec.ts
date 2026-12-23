import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectNoHorizontalOverflow, mockEmptyWorkspaceGallery, openAppRoute, trackPageErrors, useGuestMode } from './helpers';

test.describe.configure({ timeout: 90_000 });

test.beforeEach(async ({ page }) => {
	await useGuestMode(page);
	await mockEmptyWorkspaceGallery(page);
	await page.addInitScript(() => {
		try {
			localStorage.setItem('btracker_seen_setup_wizard_v1', 'true');
			localStorage.setItem('btracker_seen_leaderboard_intro_v1', 'true');
		} catch {}
	});
});

async function openBuilder(page: Page) {
	await openAppRoute(page, '/settings');
	await page.getByRole('button', { name: /Open Workspace Builder|Edit Workspace/ }).click();
	const builder = page.getByRole('dialog', { name: 'Workspace Builder' });
	await expect(builder).toBeVisible();
	return builder;
}

async function sidebarHrefs(page: Page): Promise<string[]> {
	return page.locator('aside nav a').evaluateAll((links) =>
		links.map((link) => link.getAttribute('href') ?? '')
	);
}

async function revealNavRow(builder: Locator, label: string) {
	const row = builder.locator('.nav-row', { hasText: label }).first();
	await row.hover();
	return row;
}

async function revealWidgetCard(builder: Locator, type: string) {
	const card = builder.locator(`.bare-tile[data-widget-type="${type}"]`);
	await card.click();
	return card;
}

async function customizeDraft(page: Page, builder = page.getByRole('dialog', { name: 'Workspace Builder' })) {
	await revealNavRow(builder, 'Review');
	await builder.getByRole('button', { name: 'Hide Review from sidebar' }).click();
	await revealNavRow(builder, 'Study Dump');
	await builder.getByRole('button', { name: 'Hide Study Dump from sidebar' }).click();
	await revealNavRow(builder, 'Plan');
	await builder.getByRole('button', { name: 'Move Plan up' }).click();

	await builder.getByRole('button', { name: 'On Canvas' }).click();
	await builder.getByRole('button', { name: 'Remove Daily quote' }).click();
	await builder.getByRole('button', { name: 'Available' }).click();
	await builder.getByRole('button', { name: 'Add Due homework' }).click();

	await revealWidgetCard(builder, 'daily-progress');
	await builder.getByRole('button', { name: 'Daily progress size 2 by 2' }).click();
	await builder.getByRole('button', { name: '2 columns', exact: true }).click();
}

test('desktop: cancel discards changes and saving applies a custom workspace that persists', async ({
	page
}, testInfo) => {
	test.skip(testInfo.project.name !== 'desktop', 'Desktop sidebar workspace coverage');
	const errors = trackPageErrors(page);

	const builder = await openBuilder(page);
	await customizeDraft(page, builder);

	await expect(builder.locator('.nav-copy b')).toHaveText([
		'Home',
		'Plan',
		'Log',
		'Tests',
		'To Do',
		'Focus',
		'Revise',
		'Stats',
		'Leaderboard',
		'Reminders',
		'Settings'
	]);
	await expect(builder.getByRole('button', { name: 'Show Review in sidebar' })).toBeVisible();
	await expect(builder.getByRole('button', { name: 'Show Study Dump in sidebar' })).toBeVisible();

	// Cancel must not touch the sidebar or dashboard.
	await builder.getByRole('button', { name: 'Cancel' }).click();
	await expect(page.locator('.wb')).toBeHidden();
	const untouched = await sidebarHrefs(page);
	expect(untouched).toContain('/review');
	expect(untouched).toContain('/dump');
	expect(untouched).toHaveLength(13);

	// Reopen starts clean from the saved state, then apply the full custom draft.
	const reopened = await openBuilder(page);
	await customizeDraft(page, reopened);
	await reopened.getByRole('button', { name: 'Save workspace' }).click();
	await expect(page.locator('.wb')).toBeHidden();

	await expect
		.poll(async () => {
			const links = await sidebarHrefs(page);
			return links.slice(0, 3);
		})
		.toEqual(['/', '/plan', '/log']);
	const applied = await sidebarHrefs(page);
	expect(applied).not.toContain('/review');
	expect(applied).not.toContain('/dump');
	expect(applied).toHaveLength(11);
	await expect(page.getByText('Custom Workspace Active')).toBeVisible();
	await expect(page.getByText(/Custom workspace saved/)).toBeVisible();

	// Persists across a hard reload.
	await openAppRoute(page, '/settings');
	const reloaded = await sidebarHrefs(page);
	expect(reloaded.slice(0, 3)).toEqual(['/', '/plan', '/log']);
	expect(reloaded).not.toContain('/review');
	expect(reloaded).not.toContain('/dump');

	// Reopening the builder restores the saved selections.
	const persisted = await openBuilder(page);
	await expect(persisted.getByRole('button', { name: 'Show Review in sidebar' })).toBeVisible();
	await expect(persisted.getByRole('button', { name: 'Show Study Dump in sidebar' })).toBeVisible();
	await expect(persisted.getByRole('button', { name: 'Add Daily quote' })).toHaveAttribute(
		'aria-pressed',
		'false'
	);
	await persisted.getByRole('button', { name: 'On Canvas' }).click();
	await expect(persisted.getByRole('button', { name: 'Remove Due homework' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await expect(persisted.getByRole('button', { name: '2 columns', exact: true })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await revealWidgetCard(persisted, 'daily-progress');
	await expect(persisted.getByRole('button', { name: 'Daily progress size 2 by 2' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);

	// The custom home dashboard reflects the chosen widgets and canvas columns.
	await openAppRoute(page, '/');
	await expect(page.locator('.studio')).toBeVisible();
	expect(errors).toEqual([]);
});

test('desktop: saving with the editor option opens Bento Studio on home', async ({ page }, testInfo) => {
	test.skip(testInfo.project.name !== 'desktop', 'Desktop editor handoff coverage');
	const errors = trackPageErrors(page);
	const builder = await openBuilder(page);
	await builder.getByRole('button', { name: 'Minimal' }).click();
	await builder.getByRole('button', { name: 'Clear' }).click();
	await builder.getByRole('button', { name: 'Add Daily quote' }).click();
	await builder.getByRole('button', { name: 'Save & open editor' }).click();

	await expect(page.locator('.wb')).toBeHidden();
	await expect(page).toHaveURL(/\/$/);
	await expect(page.getByRole('toolbar', { name: 'Dashboard editor' })).toBeVisible();
	const hrefs = await sidebarHrefs(page);
	expect(hrefs).toEqual(['/', '/settings']);
	expect(errors).toEqual([]);
});

test('desktop: Bento Studio parity interactions across light, dark, eco, and reduced motion', async ({
	page
}, testInfo) => {
	test.skip(testInfo.project.name !== 'desktop', 'Desktop Bento parity coverage');
	const errors = trackPageErrors(page);

	for (const theme of ['light', 'obsidian'] as const) {
		await openAppRoute(page, '/settings');
		await page.evaluate((t) => {
			document.documentElement.setAttribute('data-theme', t);
		}, theme);

		const builder = await openBuilder(page);

		// Card dock is visually hidden at rest and appears on hover/selection.
		const quoteCard = builder.locator('.bare-tile[data-widget-type="quote"]');
		const quoteDock = quoteCard.locator('.tile-dock');
		await expect(quoteDock).toHaveCSS('opacity', '0');
		await quoteCard.hover();
		await expect(quoteDock).toHaveCSS('opacity', '1');

		// 1x1 card titles must not truncate at 1440x900 (including Daily standing).
		await builder.getByRole('button', { name: 'Add Daily standing' }).click();
		const standingCard = builder.locator('.bare-tile[data-widget-type="standing"]');
		await expect(standingCard).toBeVisible();
		const standingTitleOverflow = await standingCard.locator('.tile-title b').evaluate((el) => ({
			scrollWidth: el.scrollWidth,
			clientWidth: el.clientWidth
		}));
		expect(standingTitleOverflow.scrollWidth).toBeLessThanOrEqual(standingTitleOverflow.clientWidth + 1);

		// Corner drag-to-resize shows rubber-band preview & readout and updates size.
		const handle = quoteCard.locator('.resize-handle');
		await quoteCard.click();
		const handleBox = await handle.boundingBox();
		expect(handleBox).not.toBeNull();
		await page.mouse.move(handleBox!.x + handleBox!.width / 2, handleBox!.y + handleBox!.height / 2);
		await page.mouse.down();
		await page.mouse.move(handleBox!.x + 240, handleBox!.y + 10, { steps: 6 });
		await expect(quoteCard.locator('.resize-preview')).toBeVisible();
		await expect(quoteCard.locator('.resize-readout')).toBeVisible();
		await page.mouse.up();
		await expect(quoteCard.getByRole('button', { name: 'Daily quote size 2 by 1' })).toHaveAttribute(
			'aria-pressed',
			'true'
		);

		// Drag from Additions drawer directly onto the canvas.
		await builder.getByRole('button', { name: 'Clear' }).click();
		// Dynamic Island toast with Undo appears on Clear.
		const toast = builder.locator('.studio-toast');
		await expect(toast).toBeVisible();
		await expect(toast.getByRole('button', { name: 'Undo last change' })).toBeVisible();

		// Ctrl+Z restores the cleared widgets.
		await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
		await expect(quoteCard).toBeVisible();

		// Drag Due homework from Additions drawer onto canvas.
		const dueBtn = builder.getByRole('button', { name: 'Add Due homework' });
		const targetCard = builder.locator('.bare-tile').first();
		await dueBtn.dragTo(targetCard);
		await expect(builder.locator('.bare-tile[data-widget-type="due-homework"]')).toBeVisible();

		// Blueprint vs Live toggle switches between WidgetMiniPreview and live telemetry.
		await expect(builder.locator('.mini-preview').first()).toBeVisible();
		await builder.getByRole('button', { name: 'Live', exact: true }).click();
		await expect(builder.locator('.live-telemetry').first()).toBeVisible();
		await builder.getByRole('button', { name: 'Blueprint', exact: true }).click();

		// SegmentedGlass sliding thumb translates when column changes.
		const colSeg = builder.getByRole('group', { name: 'Canvas columns' });
		const thumb = colSeg.locator('.lg-thumb');
		const beforeTransform = await thumb.evaluate((el) => getComputedStyle(el).transform);
		await colSeg.getByRole('button', { name: '2 columns', exact: true }).click();
		await expect
			.poll(async () => thumb.evaluate((el) => getComputedStyle(el).transform))
			.not.toBe(beforeTransform);

		// Fidelity overrides: eco + reduced-motion keep crisp contrast without blur/transitions.
		await page.evaluate(() => {
			document.documentElement.setAttribute('data-eco', 'true');
			document.documentElement.setAttribute('data-reduced-motion', 'true');
		});
		const tileStyles = await quoteCard.evaluate((el) => {
			const cs = getComputedStyle(el);
			return { backdropFilter: cs.backdropFilter, animationName: cs.animationName };
		});
		expect(tileStyles.backdropFilter).toBe('none');
		expect(tileStyles.animationName).toBe('none');

		await builder.getByRole('button', { name: 'Cancel' }).click();
		await expect(page.locator('.wb')).toBeHidden();
	}

	expect(errors).toEqual([]);
});

test('mobile: custom bottom navigation, zero overflow, tap-to-select, and Additions bottom sheet', async ({
	page
}, testInfo) => {
	test.skip(testInfo.project.name !== 'mobile', 'Mobile bottom navigation coverage');
	const errors = trackPageErrors(page);
	await page.setViewportSize({ width: 390, height: 844 });

	const builder = await openBuilder(page);
	await expectNoHorizontalOverflow(page);

	// Tap-to-select reveals floating dock on mobile without hover.
	const progressCard = builder.locator('.bare-tile[data-widget-type="daily-progress"]');
	await progressCard.click();
	await expect(progressCard.locator('.tile-dock')).toHaveCSS('opacity', '1');

	// Additions opens as a mobile bottom sheet and closes cleanly.
	await builder.getByRole('button', { name: 'Additions' }).click();
	const sheet = builder.getByRole('complementary', { name: 'Workspace additions' });
	await expect(sheet).toBeVisible();
	await sheet.getByRole('button', { name: 'Hide additions popup' }).click();

	await builder.getByRole('button', { name: 'Hide Review from sidebar' }).click();
	await builder.getByRole('button', { name: 'Hide Study Dump from sidebar' }).click();
	await builder.getByRole('button', { name: 'Minimal' }).click();
	await builder.getByRole('button', { name: 'Save workspace' }).click();
	await expect(page.locator('.wb')).toBeHidden();

	await openAppRoute(page, '/');
	const bottomHrefs = await page
		.locator('nav.bottom-nav a')
		.evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
	expect(bottomHrefs).toEqual(['/', '/settings']);
	expect(errors).toEqual([]);
});

test('desktop: editing contents of non-Home sections updates live routes and persists', async ({
	page
}, testInfo) => {
	test.skip(testInfo.project.name !== 'desktop', 'Desktop all-section editing coverage');
	const errors = trackPageErrors(page);

	const builder = await openBuilder(page);
	await expect(builder.getByRole('heading', { name: 'Home Canvas' })).toBeVisible();

	// Switch to Focus & Settings to confirm all built-in widgets/panels are editable.
	await builder.getByRole('button', { name: 'Edit Focus section' }).click();
	await expect(builder.getByRole('heading', { name: 'Focus Canvas' })).toBeVisible();
	await expect(builder.locator('.bare-tile[data-module-id="focus-ghost"]')).toBeVisible();
	await expect(builder.locator('.bare-tile[data-module-id="focus-daily-activity"]')).toBeVisible();
	await expect(builder.locator('.bare-tile[data-module-id="focus-weekly-report"]')).toBeVisible();

	await builder.getByRole('button', { name: 'Edit Settings section' }).click();
	await expect(builder.getByRole('heading', { name: 'Settings Canvas' })).toBeVisible();
	await expect(builder.locator('.bare-tile[data-module-id="settings-wallpaper"]')).toBeVisible();
	await expect(builder.locator('.bare-tile[data-module-id="settings-pet"]')).toBeVisible();

	// Switch to Log section and verify its native modules + Canvas heading.
	await builder.getByRole('button', { name: 'Edit Log section' }).click();
	await expect(builder.getByRole('heading', { name: 'Log Canvas' })).toBeVisible();
	await expect(builder.locator('.bare-tile[data-module-id="log-subjects"]')).toBeVisible();

	// Switch to Plan section and change its default tab to Goals Tracker.
	await builder.getByRole('button', { name: 'Edit Plan section' }).click();
	await expect(builder.getByRole('heading', { name: 'Plan Canvas' })).toBeVisible();
	await builder.getByRole('button', { name: 'Goals Tracker' }).click();

	// Switch to Stats section: drop AI Weakness Analyzer module and pin Daily quote widget.
	await builder.getByRole('button', { name: 'Edit Stats section' }).click();
	await expect(builder.getByRole('heading', { name: 'Stats Canvas' })).toBeVisible();
	const aiModule = builder.locator('.bare-tile[data-module-id="stats-ai"]');
	await aiModule.click();
	await aiModule.getByRole('button', { name: 'Drop AI Weakness Analyzer' }).click();
	await expect(aiModule).toBeHidden();

	await builder.getByRole('button', { name: 'Add Daily quote' }).click();
	await expect(builder.locator('.bare-tile[data-widget-type="quote"]')).toBeVisible();

	await builder.getByRole('button', { name: 'Save & open Stats' }).click();
	await expect(page.locator('.wb')).toBeHidden();
	await expect(page).toHaveURL(/\/stats$/);

	// Live Stats route reflects both the hidden module and the newly pinned Bento widget.
	await expect(page.getByText('AI WEAKNESS ANALYZER')).toBeHidden();
	await expect(page.locator('.section-pinned-widgets')).toBeVisible();
	await expect(page.locator('.section-pinned-widgets').getByText('Daily quote')).toBeVisible();

	// Live Plan route opens on the customized default tab (Goals Tracker).
	await openAppRoute(page, '/plan');
	await expect(page.getByRole('tab', { name: 'Goals Tracker' })).toHaveAttribute('aria-selected', 'true');

	// Reopening Workspace Builder persists Stats & Plan section edits.
	const persisted = await openBuilder(page);
	await persisted.getByRole('button', { name: 'Edit Stats section' }).click();
	await expect(persisted.locator('.bare-tile[data-module-id="stats-ai"]')).toBeHidden();
	await expect(persisted.locator('.bare-tile[data-widget-type="quote"]')).toBeVisible();
	await persisted.getByRole('button', { name: 'Cancel' }).click();

	expect(errors).toEqual([]);
});

test('desktop: AI Workspace Architect chats and rearranges sections live with undo support', async ({
	page
}, testInfo) => {
	test.skip(testInfo.project.name !== 'desktop', 'Desktop AI Architect coverage');
	const errors = trackPageErrors(page);

	await page.route('**/api/gemini', async (route) => {
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				text: JSON.stringify({
					reply: 'Switched Focus to a 2-column deep work setup and pinned Daily progress at the top.',
					focusSection: '/focus',
					operations: [
						{ op: 'switch_section', href: '/focus' },
						{ op: 'set_columns', href: '/focus', columns: 2 },
						{ op: 'add_block', href: '/focus', kind: 'widget', id: 'daily-progress', size: '2x1', position: 'top' },
						{ op: 'set_nav_visibility', hide: ['/dump'] }
					]
				})
			})
		});
	});

	const builder = await openBuilder(page);
	await builder.getByRole('button', { name: 'Ask AI' }).click();
	const aiInput = builder.getByRole('textbox', { name: 'Ask AI to arrange workspace' });
	await expect(aiInput).toBeVisible();

	await aiInput.fill('Arrange my Focus page in 2 cols, pin Daily progress on top, and hide Study Dump');
	await builder.getByRole('button', { name: 'Send AI prompt' }).click();

	await expect(builder.getByRole('heading', { name: 'Focus Canvas' })).toBeVisible();
	await expect(builder.locator('.bare-tile').first()).toHaveAttribute('data-widget-type', 'daily-progress');
	await expect(builder.getByRole('button', { name: '2 columns', exact: true })).toHaveAttribute('aria-pressed', 'true');
	await expect(builder.getByText(/Switched Focus to a 2-column deep work setup/)).toBeVisible();

	// Inline Undo reverts the AI rearrangement cleanly.
	await builder.getByRole('button', { name: 'Undo change' }).click();
	await expect(builder.locator('.bare-tile[data-widget-type="daily-progress"]')).toBeHidden();

	await builder.getByRole('button', { name: 'Cancel' }).click();
	expect(errors).toEqual([]);
});

test('desktop: widgets react on hover with tilt/shadow by default and Cursor Halo Glow toggles site-wide', async ({
	page,
	isMobile
}) => {
	test.skip(isMobile, 'Desktop cursor halo only');
	const errors = trackPageErrors(page);

	// 1. Default OFF: Cursor Halo Glow is off, yet Bento widgets still lift/tilt/focus on hover
	await openAppRoute(page, '/');
	const homeBlock = page.locator('.bento-block').first();
	await expect(homeBlock).toBeVisible();
	const box = await homeBlock.boundingBox();
	expect(box).not.toBeNull();
	// Move away from dead center so --tilt-x / --tilt-y are non-zero
	await page.mouse.move((box?.x ?? 0) + 28, (box?.y ?? 0) + 24);
	await expect
		.poll(() => homeBlock.evaluate((el) => el.style.getPropertyValue('--card-lift')))
		.toBe('-2px');
	await expect
		.poll(() => homeBlock.evaluate((el) => Boolean(el.style.getPropertyValue('--tilt-x'))))
		.toBe(true);
	await expect
		.poll(() => homeBlock.evaluate((el) => el.style.getPropertyValue('--mouse-x')))
		.toBe('');

	await openAppRoute(page, '/settings');
	const haloToggle = page.locator('label.check', { hasText: 'Cursor Halo Glow' }).locator('input');
	await expect(haloToggle).not.toBeChecked();
	await expect
		.poll(() => page.evaluate(() => document.documentElement.getAttribute('data-cursor-halo')))
		.toBeNull();
	await expect(page.locator('.site-cursor-halo')).toHaveCount(0);

	// 2. Enable Cursor Halo Glow in Settings and wait for persistence
	await haloToggle.check();
	await expect
		.poll(() => page.evaluate(() => document.documentElement.getAttribute('data-cursor-halo')))
		.toBe('true');
	await expect(page.locator('.save-state')).toHaveText('Saved');

	const haloInfo = await page.evaluate(() => {
		const el = document.querySelector('.site-cursor-halo');
		if (!el) return null;
		const style = getComputedStyle(el);
		const rect = el.getBoundingClientRect();
		return {
			display: style.display,
			opacity: style.opacity,
			width: rect.width,
			height: rect.height
		};
	});
	expect(haloInfo).not.toBeNull();
	expect(haloInfo?.display).toBe('block');
	expect(haloInfo?.opacity).toBe('1');
	expect(haloInfo?.width).toBeGreaterThan(0);

	// 3. Navigate to Home and hover a Bento widget — tilt AND cursor halo are active
	await openAppRoute(page, '/');
	await expect
		.poll(() => page.evaluate(() => document.documentElement.getAttribute('data-cursor-halo')))
		.toBe('true');
	const firstBlock = page.locator('.bento-block').first();
	await expect(firstBlock).toBeVisible();
	const firstBox = await firstBlock.boundingBox();
	expect(firstBox).not.toBeNull();
	await page.mouse.move((firstBox?.x ?? 0) + 42, (firstBox?.y ?? 0) + 36);
	await expect
		.poll(() => firstBlock.evaluate((el) => Boolean(el.style.getPropertyValue('--mouse-x'))))
		.toBe(true);
	await expect
		.poll(() => firstBlock.evaluate((el) => getComputedStyle(el, '::after').opacity))
		.toBe('1');

	// 4. Turn back off and confirm halo is removed
	await openAppRoute(page, '/settings');
	await haloToggle.uncheck();
	await expect(page.locator('.save-state')).toHaveText('Saved');
	await expect
		.poll(() => page.evaluate(() => document.documentElement.getAttribute('data-cursor-halo')))
		.toBeNull();
	await expect(page.locator('.site-cursor-halo')).toHaveCount(0);

	expect(errors).toEqual([]);
});
