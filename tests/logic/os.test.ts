import { describe, expect, it } from 'vitest';
import { formatSharedDumpEntry, pickThemeForColorScheme } from '$lib/utils/os';

describe('OS helpers', () => {
	it('formats Web Share Target payloads into a Study Dump note', () => {
		expect(
			formatSharedDumpEntry({
				title: 'Rotational Motion doubt',
				text: 'Why does angular momentum conserve here?',
				url: 'https://example.com/q/1'
			})
		).toBe('Rotational Motion doubt\nWhy does angular momentum conserve here?\nhttps://example.com/q/1');

		expect(formatSharedDumpEntry({ title: '  ', text: '', url: null })).toBeNull();
	});

	it('picks remembered light/dark theme for OS color-scheme sync', () => {
		expect(pickThemeForColorScheme(true, 'notion', 'obsidian')).toBe('obsidian');
		expect(pickThemeForColorScheme(false, 'notion', 'obsidian')).toBe('notion');
		expect(pickThemeForColorScheme(true, null, null)).toBe('dark');
		expect(pickThemeForColorScheme(false, null, null)).toBe('light');
	});
});
