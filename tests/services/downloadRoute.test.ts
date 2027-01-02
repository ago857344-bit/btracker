import { describe, expect, it } from 'vitest';
import { GET } from '../../src/routes/api/download/+server';

function load(query = '', userAgent = '') {
	const event = {
		url: new URL(`https://tracker.test/api/download${query}`),
		request: { headers: new Headers(userAgent ? { 'user-agent': userAgent } : {}) }
	};
	return GET(event as never);
}

async function redirectFrom(query = '', userAgent = '') {
	const response = await load(query, userAgent);
	expect(response.status).toBe(302);
	expect(response.headers.get('cache-control')).toBe('private, no-store');
	expect(response.headers.get('vary')).toBe('User-Agent');
	return response.headers.get('location') as string;
}

describe('download route', () => {
	it('sends macOS by default', async () => {
		expect(await redirectFrom()).toBe('/downloads/BTracker-macOS.zip');
	});

	it('sends Windows for os=win', async () => {
		expect(await redirectFrom('?os=win')).toBe('/downloads/BTracker-Windows.zip');
	});

	it('accepts os=windows case-insensitively', async () => {
		expect(await redirectFrom('?os=WiNdOwS')).toBe('/downloads/BTracker-Windows.zip');
	});

	it('detects Windows from the user agent when os is absent', async () => {
		expect(await redirectFrom('', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe(
			'/downloads/BTracker-Windows.zip'
		);
	});

	it('prefers an explicit os over the user agent', async () => {
		expect(await redirectFrom('?os=mac', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe(
			'/downloads/BTracker-macOS.zip'
		);
	});

	it('falls back to macOS for unknown platforms', async () => {
		expect(await redirectFrom('?os=linux', 'Mozilla/5.0 (X11; Linux x86_64)')).toBe(
			'/downloads/BTracker-macOS.zip'
		);
	});
});
