import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { openAppRoute, suppressInstallPrompt, useGuestMode, waitForRenderedText } from './helpers';

const AXE_PATH = fileURLToPath(new URL('../../node_modules/axe-core/axe.min.js', import.meta.url));

// axe walks the full DOM/CSSOM on large pages; give these audits headroom.
test.describe.configure({ timeout: 120_000 });

const STRUCTURAL_RULES = [
	'button-name',
	'image-alt',
	'label',
	'link-name',
	'html-has-lang',
	'document-title'
];

type AxeResult = { violations: Array<{ id: string; nodes: Array<{ target: string[] }> }> };

async function audit(page: import('@playwright/test').Page): Promise<AxeResult['violations']> {
	await page.addScriptTag({ path: AXE_PATH });
	return page.evaluate(async (rules) => {
		const result = await (window as any).axe.run(document, {
			runOnly: { type: 'rule', values: rules }
		});
		return result.violations;
	}, STRUCTURAL_RULES);
}

function describeViolations(violations: AxeResult['violations']): string {
	return violations
		.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`)
		.join('\n');
}

test.beforeEach(async ({ page }, testInfo) => {
	test.skip(testInfo.project.name !== 'desktop', 'axe runs once on the desktop DOM');
	await suppressInstallPrompt(page);
});

test('public pages have no structural accessibility violations', async ({ page }) => {
	for (const route of ['/welcome', '/landing', '/login']) {
		await page.goto(route, { waitUntil: 'domcontentloaded' });
		await waitForRenderedText(page);
		const violations = await audit(page);
		expect(violations, `${route}\n${describeViolations(violations)}`).toEqual([]);
	}
});

test('app shell and settings have no structural accessibility violations', async ({ page }) => {
	await useGuestMode(page);
	for (const route of ['/log', '/settings']) {
		await openAppRoute(page, route);
		const violations = await audit(page);
		expect(violations, `${route}\n${describeViolations(violations)}`).toEqual([]);
	}
});
