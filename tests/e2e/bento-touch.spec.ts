import { expect, test, type Locator, type Page } from '@playwright/test';
import { openAppRoute, trackPageErrors, useGuestMode } from './helpers';

/*
 * Playwright's WebKit has no touch-move API (touchscreen only taps, no CDP),
 * so the press-and-hold gesture is replayed as synthetic PointerEvents. That
 * still exercises the app's gesture logic, including the 280 ms hold timer.
 */

const POINTER_ID = 41;
const HOLD_MS = 280;

interface Point {
	x: number;
	y: number;
}

test.describe.configure({ timeout: 90_000 });

test.beforeEach(async ({ page }, testInfo) => {
	test.skip(testInfo.project.name !== 'iphone', 'iPhone WebKit touch coverage');
	await useGuestMode(page);
	await page.addInitScript(() => {
		try {
			localStorage.setItem('btracker_seen_leaderboard_intro_v1', 'true');
		} catch {}
	});
});

interface TouchPointerInit {
	bubbles: boolean;
	cancelable: boolean;
	composed: boolean;
	pointerId: number;
	pointerType: string;
	isPrimary: boolean;
	button: number;
	buttons: number;
	clientX: number;
	clientY: number;
}

function pointerInit(point: Point, buttons: number): TouchPointerInit {
	return {
		bubbles: true,
		cancelable: true,
		composed: true,
		pointerId: POINTER_ID,
		pointerType: 'touch',
		isPrimary: true,
		button: 0,
		buttons,
		clientX: point.x,
		clientY: point.y
	};
}

async function touchDown(page: Page, target: Locator, point: Point) {
	await target.evaluate((el, init) => {
		el.dispatchEvent(new PointerEvent('pointerdown', init));
	}, pointerInit(point, 1));
}

async function touchMove(page: Page, point: Point) {
	await page.evaluate((init) => {
		window.dispatchEvent(new PointerEvent('pointermove', init));
	}, pointerInit(point, 1));
}

async function touchUp(page: Page, point: Point) {
	await page.evaluate((init) => {
		window.dispatchEvent(new PointerEvent('pointerup', init));
	}, pointerInit(point, 0));
}

async function blockCount(page: Page): Promise<number> {
	const text = (await page.locator('.count-chip').first().textContent()) ?? '';
	return Number.parseInt(text.replace(/\s+/g, ''), 10);
}

async function enterEdit(page: Page) {
	const pill = page.locator('button.customize-pill');
	await pill.scrollIntoViewIfNeeded();
	await pill.tap();
	await expect(page.getByRole('toolbar', { name: 'Dashboard editor' })).toBeVisible();
	// Entering edit smooth-scrolls the studio into view; settle before measuring cells.
	await page.evaluate(
		() =>
			new Promise<void>((resolve) => {
				let last = window.scrollY;
				let frames = 0;
				let waited = 0;
				const tick = () => {
					if (Math.abs(window.scrollY - last) < 1) {
						if (++frames >= 3) return resolve();
					} else {
						frames = 0;
						last = window.scrollY;
					}
					if (++waited > 120) return resolve();
					requestAnimationFrame(tick);
				};
				requestAnimationFrame(tick);
			})
	);
}

async function enterEditWithRail(page: Page) {
	await enterEdit(page);
	await page
		.getByRole('toolbar', { name: 'Dashboard editor' })
		.getByRole('button', { name: 'Add', exact: true })
		.tap();
	await expect(page.locator('.bento-rail')).toBeVisible();
}

async function pickAvailableCard(page: Page) {
	const card = page.locator('.catalog-card:not(.is-used)').first();
	await expect(card).toBeVisible();
	await card.scrollIntoViewIfNeeded();
	const title = ((await card.locator('.catalog-copy b').textContent()) ?? '').trim();
	expect(title.length).toBeGreaterThan(0);
	return { card, title };
}

async function cardPoint(card: Locator): Promise<Point> {
	const point = await card.evaluate((el) => {
		const rect = el.getBoundingClientRect();
		for (const ratio of [0.3, 0.5, 0.15]) {
			const x = rect.left + Math.min(rect.width * 0.3, 60);
			const y = rect.top + rect.height * ratio;
			const hit = document.elementFromPoint(x, y);
			if (hit && el.contains(hit)) return { x, y };
		}
		return null;
	});
	expect(point, 'a hit-testable point inside the catalog card').not.toBeNull();
	return point!;
}

/** Scrolls a board cell into view and returns a point that resolves to it. */
async function pickDropPoint(page: Page): Promise<Point> {
	const point = await page.evaluate(() => {
		const vw = window.innerWidth;
		const vh = window.innerHeight;
		const cells = Array.from(
			document.querySelectorAll<HTMLElement>('.bento-section .bento-grid > .bento-cell')
		);
		for (const cell of cells) {
			cell.scrollIntoView({
				block: 'center',
				inline: 'nearest',
				behavior: 'instant' as ScrollBehavior
			});
			const rect = cell.getBoundingClientRect();
			if (rect.width < 60 || rect.height < 40) continue;
			// Stay clear of the sticky editor toolbar (top) and the viewport edge (bottom).
			const x = Math.min(Math.max(rect.left + rect.width * 0.3, 12), vw - 12);
			const y = Math.min(Math.max(rect.top + rect.height * 0.5, 170), vh - 100);
			if (y < rect.top + 4 || y > rect.bottom - 4) continue;
			const hit = document.elementFromPoint(x, y);
			if (hit && cell.contains(hit)) return { x, y };
		}
		return null;
	});
	expect(point, 'an in-viewport board cell to drop on').not.toBeNull();
	return point!;
}

test('long-press drag drops a catalog block into the aimed gap', async ({ page }) => {
	const errors = trackPageErrors(page);
	await openAppRoute(page, '/home');
	await enterEditWithRail(page);

	const { card, title } = await pickAvailableCard(page);
	const before = await blockCount(page);
	expect(before).toBeGreaterThan(0);

	const start = await cardPoint(card);
	await touchDown(page, card, start);
	await page.waitForTimeout(HOLD_MS + 100);
	await expect(page.locator('.bento-drag-ghost.is-catalog')).toBeVisible();
	await expect(page.locator('.rail-shell.sheet-closed')).toHaveCount(1);

	// Park the pointer mid-board to stop the edge auto-scroll, then aim at a cell.
	await touchMove(page, { x: 190, y: 300 });
	const target = await pickDropPoint(page);
	await touchMove(page, target);
	await expect(page.locator('.drop-slot')).toHaveCount(1);

	await touchUp(page, target);
	await expect.poll(() => blockCount(page)).toBe(before + 1);
	await expect(page.locator('.studio-toast')).toContainText(`${title} added.`);
	await expect(page.locator('.bento-drag-ghost')).toHaveCount(0);
	expect(errors).toEqual([]);
});

test('moving before the hold elapses never picks up a card', async ({ page }) => {
	await openAppRoute(page, '/home');
	await enterEditWithRail(page);

	const { card } = await pickAvailableCard(page);
	const before = await blockCount(page);
	const start = await cardPoint(card);

	await touchDown(page, card, start);
	// A scroll-intent gesture outruns the 12px tolerance before the 280ms hold.
	for (let step = 1; step <= 3; step += 1) {
		await touchMove(page, { x: start.x, y: start.y + step * 16 });
	}
	// Keep the finger down well past the hold window: it must not late-arm.
	await page.waitForTimeout(HOLD_MS + 200);
	await expect(page.locator('.bento-drag-ghost')).toHaveCount(0);
	await expect(page.locator('.rail-shell.sheet-closed')).toHaveCount(0);
	await expect(card).toBeVisible();

	await touchUp(page, { x: start.x, y: start.y + 48 });
	await page.waitForTimeout(200);
	expect(await blockCount(page)).toBe(before);
});

test('a stationary hold cancels on release without selecting text', async ({ page }) => {
	await openAppRoute(page, '/home');
	await enterEditWithRail(page);

	const { card } = await pickAvailableCard(page);
	const before = await blockCount(page);
	const start = await cardPoint(card);

	await touchDown(page, card, start);
	await expect(page.locator('.bento-drag-ghost.is-catalog')).toBeVisible();
	await expect(page.locator('.rail-shell.sheet-closed')).toHaveCount(1);

	expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('');
	const selectionStyles = await card.evaluate((el) => {
		const style = getComputedStyle(el);
		return {
			userSelect: style.userSelect,
			webkitUserSelect: style.getPropertyValue('-webkit-user-select')
		};
	});
	expect(selectionStyles.userSelect).toBe('none');
	expect(selectionStyles.webkitUserSelect).toBe('none');

	await touchUp(page, start);
	await expect(page.locator('.studio-toast')).toContainText('Placement cancelled.');
	expect(await blockCount(page)).toBe(before);
	await expect(page.locator('.bento-drag-ghost')).toHaveCount(0);
});

interface GripReorderSetup {
	index: number;
	start: Point;
	target: Point;
	titles: Array<string | null>;
}

async function findGripReorderTarget(page: Page): Promise<GripReorderSetup> {
	const setup = await page.evaluate(() => {
		const vh = window.innerHeight;
		const vw = window.innerWidth;
		const cells = Array.from(
			document.querySelectorAll<HTMLElement>('.bento-section .bento-grid > .bento-cell')
		);
		const titles = cells.map(
			(cell) => cell.querySelector('.bento-block')?.getAttribute('aria-label') ?? null
		);

		for (let index = 0; index < cells.length - 1; index += 1) {
			const first = cells[index];
			const second = cells[index + 1];
			if (first.closest('.bento-section') !== second.closest('.bento-section')) continue;
			const grip = first.querySelector<HTMLElement>('.grip');
			const secondGrip = second.querySelector<HTMLElement>('.grip');
			if (!grip || !secondGrip) continue;
			if (grip.classList.contains('locked') || secondGrip.classList.contains('locked')) continue;

			first.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' as ScrollBehavior });
			let firstRect = first.getBoundingClientRect();
			// Keep the first block's grip clear of the sticky editor toolbar.
			if (firstRect.top < 150) window.scrollBy(0, firstRect.top - 150);
			firstRect = first.getBoundingClientRect();
			const secondRect = second.getBoundingClientRect();
			if (firstRect.top < 150 || firstRect.width < 60) continue;
			if (secondRect.top + 28 > vh - 100) continue;

			const gripRect = grip.getBoundingClientRect();
			const start = {
				x: gripRect.left + gripRect.width / 2,
				y: gripRect.top + gripRect.height / 2
			};
			// The right half of the next cell resolves to the insertion index after it.
			const target = {
				x: Math.min(secondRect.left + secondRect.width * 0.72, vw - 12),
				y: secondRect.top + Math.min(28, secondRect.height * 0.25)
			};
			const hit = document.elementFromPoint(target.x, target.y);
			if (!hit || !hit.closest('.bento-section')) continue;
			return { index, start, target, titles };
		}
		return null;
	});
	if (!setup) throw new Error('No two draggable blocks found in one section');
	return setup;
}

async function blockTitles(page: Page) {
	return page.evaluate(() =>
		Array.from(
			document.querySelectorAll<HTMLElement>('.bento-section .bento-grid > .bento-cell')
		).map((cell) => cell.querySelector('.bento-block')?.getAttribute('aria-label') ?? null)
	);
}

async function dragGripToNextCell(page: Page, setup: GripReorderSetup) {
	const grip = page
		.locator('.bento-section .bento-grid > .bento-cell')
		.nth(setup.index)
		.locator('.grip');

	await touchDown(page, grip, setup.start);
	await touchMove(page, { x: setup.start.x + 4, y: setup.start.y + 14 });
	await touchMove(page, setup.target);
	await expect(page.locator('.bento-drag-ghost')).toBeVisible();
	await expect(page.locator('.drop-slot')).toHaveCount(1);
	await touchUp(page, setup.target);
}

test('dragging an existing block by its grip reorders it on touch', async ({ page }) => {
	await openAppRoute(page, '/home');
	await enterEdit(page);

	const setup = await findGripReorderTarget(page);
	await dragGripToNextCell(page, setup);
	await expect(page.locator('.studio-toast')).toContainText('Block moved.');

	const after = await blockTitles(page);
	expect(after[setup.index]).toBe(setup.titles[setup.index + 1]);
	expect(after[setup.index + 1]).toBe(setup.titles[setup.index]);
});

test('undo restores the original block order after a grip reorder', async ({ page }) => {
	await openAppRoute(page, '/home');
	await enterEdit(page);

	const setup = await findGripReorderTarget(page);
	await dragGripToNextCell(page, setup);
	await expect(page.locator('.studio-toast')).toContainText('Block moved.');
	const moved = await blockTitles(page);
	expect(moved[setup.index]).toBe(setup.titles[setup.index + 1]);

	const undo = page
		.getByRole('toolbar', { name: 'Dashboard editor' })
		.getByRole('button', { name: 'Undo (Ctrl+Z)' });
	await expect(undo).toBeEnabled();
	await undo.tap();
	await expect(page.locator('.studio-toast')).toContainText('Undone.');

	const restored = await blockTitles(page);
	expect(restored[setup.index]).toBe(setup.titles[setup.index]);
	expect(restored[setup.index + 1]).toBe(setup.titles[setup.index + 1]);
});

interface SpanChipTarget {
	index: number;
	point: Point;
}

async function revealSpanChip(page: Page): Promise<SpanChipTarget> {
	const setup = await page.evaluate(() => {
		const chips = Array.from(
			document.querySelectorAll<HTMLElement>('.bento-section .bento-grid > .bento-cell .span-chip')
		);
		for (let index = 0; index < chips.length; index += 1) {
			const chip = chips[index];
			// Aim the chip at y≈200, then confirm it actually hit-tests there.
			window.scrollBy(0, chip.getBoundingClientRect().top - 200);
			const rect = chip.getBoundingClientRect();
			const x = rect.left + rect.width / 2;
			const y = rect.top + rect.height / 2;
			if (x < 12 || x > window.innerWidth - 12) continue;
			if (y < 150 || y > window.innerHeight - 80) continue;
			const hit = document.elementFromPoint(x, y);
			if (hit && chip.contains(hit)) return { index, x, y };
		}
		return null;
	});
	if (!setup) throw new Error('No reachable span chip');
	return { index: setup.index, point: { x: setup.x, y: setup.y } };
}

async function chipWidth(chip: Locator): Promise<number> {
	const label = (await chip.getAttribute('aria-label')) ?? '';
	const match = label.match(/currently (\d) of 3/);
	expect(match, `width in "${label}"`).not.toBeNull();
	return Number(match![1]);
}

async function blockSpan(block: Locator): Promise<number> {
	return block.evaluate(
		(el) => Number.parseFloat(getComputedStyle(el).getPropertyValue('--block-span')) || 0
	);
}

test('tapping a block width chip resizes it and undo restores the width', async ({ page }) => {
	await openAppRoute(page, '/home');
	await enterEdit(page);

	const target = await revealSpanChip(page);
	const cell = page.locator('.bento-section .bento-grid > .bento-cell').nth(target.index);
	const block = cell.locator('.bento-block');
	const chip = cell.locator('.span-chip');

	const before = await chipWidth(chip);
	expect(await blockSpan(block)).toBe(before);
	const next = before === 3 ? 1 : before + 1;

	await page.touchscreen.tap(target.point.x, target.point.y);
	await expect(page.locator('.studio-toast')).toContainText(`Width set to ${next} of 3 columns.`);
	await expect.poll(() => chipWidth(chip)).toBe(next);
	expect(await blockSpan(block)).toBe(next);

	const undo = page
		.getByRole('toolbar', { name: 'Dashboard editor' })
		.getByRole('button', { name: 'Undo (Ctrl+Z)' });
	await expect(undo).toBeEnabled();
	await undo.tap();
	await expect(page.locator('.studio-toast')).toContainText('Undone.');

	await expect.poll(() => chipWidth(chip)).toBe(before);
	expect(await blockSpan(block)).toBe(before);
});

interface GripCancelSetup {
	index: number;
	grip: Point;
	release: Point;
	titles: Array<string | null>;
}

async function findGripCancelTarget(page: Page): Promise<GripCancelSetup> {
	const setup = await page.evaluate(() => {
		const vw = window.innerWidth;
		const vh = window.innerHeight;
		const cells = Array.from(
			document.querySelectorAll<HTMLElement>('.bento-section .bento-grid > .bento-cell')
		);
		const titles = cells.map(
			(cell) => cell.querySelector('.bento-block')?.getAttribute('aria-label') ?? null
		);

		for (let index = 0; index < cells.length; index += 1) {
			const cell = cells[index];
			const grip = cell.querySelector<HTMLElement>('.grip');
			if (!grip || grip.classList.contains('locked')) continue;

			cell.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' as ScrollBehavior });
			if (cell.getBoundingClientRect().top < 150) {
				window.scrollBy(0, cell.getBoundingClientRect().top - 150);
			}
			const gripRect = grip.getBoundingClientRect();
			const gripPoint = {
				x: gripRect.left + gripRect.width / 2,
				y: gripRect.top + gripRect.height / 2
			};
			if (gripPoint.y < 150 || gripPoint.y > vh - 80) continue;

			const candidates: Array<{ x: number; y: number }> = [
				{ x: 4, y: 220 },
				{ x: vw - 4, y: 220 },
				{ x: 4, y: 360 },
				{ x: vw - 4, y: 360 },
				{ x: 4, y: 480 },
				{ x: vw - 4, y: 480 }
			];
			const toolbar = document.querySelector<HTMLElement>('[role="toolbar"]');
			if (toolbar) {
				const rect = toolbar.getBoundingClientRect();
				candidates.push({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
			}
			const release = candidates.find(({ x, y }) => {
				if (y < 6 || y > vh - 6) return false;
				const hit = document.elementFromPoint(x, y);
				return !!hit && !hit.closest('.bento-section');
			});
			if (!release) continue;
			return { index, grip: gripPoint, release, titles };
		}
		return null;
	});
	if (!setup) throw new Error('No grip with an outside-section release point');
	return setup;
}

test('releasing a grip drag outside any section cancels and keeps block order', async ({ page }) => {
	await openAppRoute(page, '/home');
	await enterEdit(page);

	const setup = await findGripCancelTarget(page);
	const grip = page
		.locator('.bento-section .bento-grid > .bento-cell')
		.nth(setup.index)
		.locator('.grip');

	await touchDown(page, grip, setup.grip);
	await touchMove(page, { x: setup.grip.x + 4, y: setup.grip.y + 14 });
	await touchMove(page, setup.release);
	await expect(page.locator('.bento-drag-ghost')).toBeVisible();
	await expect(page.locator('.drop-slot')).toHaveCount(0);

	await touchUp(page, setup.release);
	await expect(page.locator('.studio-toast')).toContainText('Move cancelled.');
	await expect(page.locator('.bento-drag-ghost')).toHaveCount(0);
	expect(await blockTitles(page)).toEqual(setup.titles);
});

test('a native touch tap still appends the block', async ({ page }) => {
	await openAppRoute(page, '/home');
	await enterEditWithRail(page);

	const { card, title } = await pickAvailableCard(page);
	const before = await blockCount(page);
	const point = await cardPoint(card);

	await page.touchscreen.tap(point.x, point.y);
	await expect.poll(() => blockCount(page)).toBe(before + 1);
	await expect(page.locator('.studio-toast')).toContainText(`${title} added.`);
});
