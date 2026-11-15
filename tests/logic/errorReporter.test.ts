import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearRecentErrors, getRecentErrors, reportError } from '$lib/services/errorReporter';

beforeEach(() => {
	clearRecentErrors();
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe('error reporter', () => {
	it('captures message and stack', () => {
		reportError(new Error('boom'), 'test');
		const [entry] = getRecentErrors();
		expect(entry.message).toBe('boom');
		expect(entry.source).toBe('test');
		expect(entry.stack).toContain('Error: boom');
		expect(entry.at).toBeGreaterThan(0);
	});

	it('deduplicates the same source and message inside the window', () => {
		reportError('duplicate', 'test');
		reportError('duplicate', 'test');
		expect(getRecentErrors()).toHaveLength(1);

		reportError('duplicate', 'other-source');
		expect(getRecentErrors()).toHaveLength(2);
	});

	it('caps the ring buffer at 25 entries', () => {
		for (let i = 0; i < 30; i++) reportError(`failure-${i}`, 'test');
		const entries = getRecentErrors();
		expect(entries).toHaveLength(25);
		expect(entries[0].message).toBe('failure-5');
		expect(entries.at(-1)?.message).toBe('failure-29');
	});

	it('ignores known browser noise', () => {
		reportError('ResizeObserver loop completed with undelivered notifications.', 'window.error');
		reportError('Script error.', 'window.error');
		expect(getRecentErrors()).toHaveLength(0);
	});
});
