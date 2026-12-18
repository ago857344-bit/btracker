import { describe, expect, it } from 'vitest';
import {
	buildNavOrder,
	clampSidebarWidth,
	reorderNavHrefs,
	resolveSidebarOrder,
	resolveVisibleNavHrefs,
	sanitizeHiddenNav,
	SIDEBAR_MAX_WIDTH,
	SIDEBAR_MIN_WIDTH
} from '$lib/state/sidebar';

describe('sidebar helpers', () => {
	it('clamps sidebar widths to [200, 420] and guards non-finite values', () => {
		expect(clampSidebarWidth(120)).toBe(SIDEBAR_MIN_WIDTH);
		expect(clampSidebarWidth(200)).toBe(200);
		expect(clampSidebarWidth(283.6)).toBe(284);
		expect(clampSidebarWidth(500)).toBe(SIDEBAR_MAX_WIDTH);
		expect(clampSidebarWidth(Number.NaN)).toBe(280);
	});

	it('resolves saved navOrder including legacy partial lists and deduplicates duplicates', () => {
		const tools = [
			{ href: '/', label: 'Home' },
			{ href: '/log', label: 'Log' },
			{ href: '/plan', label: 'Plan' },
			{ href: '/settings', label: 'Settings' }
		];

		expect(resolveSidebarOrder(tools, undefined).map((t) => t.href)).toEqual([
			'/',
			'/log',
			'/plan',
			'/settings'
		]);

		// Legacy 3-item saved order (missing newly added /settings) must still be honored
		expect(resolveSidebarOrder(tools, ['/plan', '/', '/log', '/plan', '/unknown']).map((t) => t.href)).toEqual([
			'/plan',
			'/',
			'/log',
			'/settings'
		]);
	});

	it('reorders items cleanly both upward and downward including first/last positions', () => {
		const list = ['/', '/log', '/plan', '/settings'];

		// Dragging downward onto immediate neighbor swaps them
		expect(reorderNavHrefs(list, '/', '/log')).toEqual(['/log', '/', '/plan', '/settings']);
		// Dragging first item onto last item moves it to the very bottom
		expect(reorderNavHrefs(list, '/', '/settings')).toEqual(['/log', '/plan', '/settings', '/']);
		// Dragging upward onto immediate neighbor swaps them
		expect(reorderNavHrefs(list, '/log', '/')).toEqual(['/log', '/', '/plan', '/settings']);
		// Dragging last item onto first item moves it to the very top
		expect(reorderNavHrefs(list, '/settings', '/')).toEqual(['/settings', '/', '/log', '/plan']);
		// Preserves hidden items not currently visible
		expect(reorderNavHrefs(['/', '/log'], '/', '/log', ['/log', '/hidden', '/'])).toEqual([
			'/log',
			'/',
			'/hidden'
		]);
		// Dropping onto self is a no-op
		expect(reorderNavHrefs(list, '/log', '/log')).toBeNull();
	});

	it('sanitizes hidden nav lists by dropping locked, unknown, and duplicate hrefs', () => {
		expect(sanitizeHiddenNav(undefined)).toEqual([]);
		expect(sanitizeHiddenNav(['/dump', '/', '/settings', '/dump', '/nope', 42 as never])).toEqual([
			'/dump'
		]);
		expect(sanitizeHiddenNav(['/tests'], ['/', '/tests', '/settings'])).toEqual(['/tests']);
	});

	it('resolves visible nav hrefs honoring hidden pages and saved order', () => {
		const all = ['/', '/log', '/plan', '/tests', '/settings'];
		expect(resolveVisibleNavHrefs(all, ['/plan', '/log', '/'], ['/log'])).toEqual([
			'/plan',
			'/',
			'/tests',
			'/settings'
		]);
		expect(resolveVisibleNavHrefs(all, undefined, ['/', '/settings'])).toEqual(all);
		expect(resolveVisibleNavHrefs(all, undefined, undefined)).toEqual(all);
	});

	it('builds a complete nav order with selected pages first', () => {
		const all = ['/', '/log', '/plan', '/tests', '/settings'];
		expect(buildNavOrder(['/tests', '/', '/tests'], ['/settings'], all)).toEqual([
			'/tests',
			'/',
			'/settings',
			'/log',
			'/plan'
		]);
	});
});
