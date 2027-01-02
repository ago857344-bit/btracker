import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const dnsMock = vi.hoisted(() => ({
	lookup: vi.fn(async () => [{ address: '93.184.216.34', family: 4 }])
}));

vi.mock('node:dns/promises', () => ({ lookup: dnsMock.lookup }));

import { GET } from '../../src/routes/api/proxy-image/+server';

function event(target: string | null) {
	const url =
		target === null
			? new URL('https://app.example/api/proxy-image')
			: new URL(`https://app.example/api/proxy-image?url=${encodeURIComponent(target)}`);
	return { url } as never;
}

function imageResponse(bytes = 'png-bytes', headers: Record<string, string> = {}) {
	return new Response(bytes, {
		status: 200,
		headers: { 'content-type': 'image/png', ...headers }
	});
}

function streamedResponse(chunks: Uint8Array[], headers: Record<string, string> = {}) {
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			for (const chunk of chunks) controller.enqueue(chunk);
			controller.close();
		}
	});
	return new Response(stream, { status: 200, headers });
}

beforeEach(() => {
	dnsMock.lookup.mockReset();
	dnsMock.lookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
	vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('proxy-image request validation', () => {
	it('requires a url parameter', async () => {
		await expect(GET(event(null))).rejects.toMatchObject({ status: 400 });
	});

	it('rejects non-https targets', async () => {
		await expect(GET(event('http://images.example.com/cat.png'))).rejects.toMatchObject({ status: 400 });
	});

	it('rejects malformed urls', async () => {
		await expect(GET(event('not a url'))).rejects.toMatchObject({ status: 400 });
	});

	it.each([
		'https://localhost/x.png',
		'https://localhost./x.png',
		'https://foo.localhost/x.png',
		'https://foo.internal/x.png',
		'https://metadata.google.internal/computeMetadata/v1',
		'https://metadata.google.internal./computeMetadata/v1',
		'https://metadata/x.png',
		'https://127.0.0.1/x.png',
		'https://127.1/x.png',
		'https://10.0.1/x.png',
		'https://0.0.0.0/x.png',
		'https://10.1.2.3/x.png',
		'https://169.254.169.254/latest/meta-data',
		'https://192.168.1.1/x.png',
		'https://172.20.1.1/x.png',
		'https://100.64.0.1/x.png',
		'https://198.18.0.1/x.png',
		'https://224.0.0.1/x.png',
		'https://[::1]/x.png',
		'https://[::ffff:127.0.0.1]/x.png',
		'https://[fd00::1]/x.png'
	])('blocks private or local target %s', async (target) => {
		await expect(GET(event(target))).rejects.toMatchObject({ status: 403 });
		expect(fetch).not.toHaveBeenCalled();
	});
});

describe('proxy-image upstream handling', () => {
	it('streams back a public image with hardened headers', async () => {
		vi.mocked(fetch).mockResolvedValue(imageResponse());
		const response = await GET(event('https://images.example.com/cat.png'));

		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('image/png');
		expect(response.headers.get('cache-control')).toContain('immutable');
		expect(response.headers.get('x-content-type-options')).toBe('nosniff');
		expect(response.headers.get('access-control-allow-origin')).toBe('*');
		expect(await response.text()).toBe('png-bytes');
		expect(fetch).toHaveBeenCalledWith(
			'https://images.example.com/cat.png',
			expect.objectContaining({ redirect: 'manual' })
		);
	});

	it('sandboxes proxied SVG responses', async () => {
		vi.mocked(fetch).mockResolvedValue(
			new Response('<svg xmlns="http://www.w3.org/2000/svg"/>', {
				headers: { 'content-type': 'image/svg+xml' }
			})
		);
		const response = await GET(event('https://images.example.com/icon.svg'));

		expect(response.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
		expect(response.headers.get('content-disposition')).toContain('inline');
	});

	it('rejects non-image content types', async () => {
		vi.mocked(fetch).mockResolvedValue(
			new Response('<html></html>', { headers: { 'content-type': 'text/html' } })
		);
		await expect(GET(event('https://images.example.com/page'))).rejects.toMatchObject({ status: 415 });
	});

	it('rejects oversized images announced by content-length', async () => {
		vi.mocked(fetch).mockResolvedValue(
			imageResponse('small', { 'content-length': String(16 * 1024 * 1024) })
		);
		await expect(GET(event('https://images.example.com/huge.png'))).rejects.toMatchObject({ status: 413 });
	});

	it('enforces the byte cap while streaming even without content-length', async () => {
		const oversized = new Uint8Array(16 * 1024 * 1024);
		vi.mocked(fetch).mockResolvedValue(streamedResponse([oversized], { 'content-type': 'image/png' }));
		await expect(GET(event('https://images.example.com/lying.png'))).rejects.toMatchObject({ status: 413 });
	});

	it('returns the upstream error status', async () => {
		vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 404 }));
		await expect(GET(event('https://images.example.com/missing.png'))).rejects.toMatchObject({ status: 404 });
	});

	it('wraps network failures in a 500', async () => {
		vi.mocked(fetch).mockRejectedValue(new Error('socket hang up'));
		await expect(GET(event('https://images.example.com/offline.png'))).rejects.toMatchObject({ status: 500 });
	});
});

describe('proxy-image redirects', () => {
	it('refuses a redirect into a private network', async () => {
		vi.mocked(fetch).mockResolvedValue(
			new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/secret' } })
		);
		await expect(GET(event('https://images.example.com/redirect.png'))).rejects.toMatchObject({ status: 403 });
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it('refuses a redirect that downgrades to http', async () => {
		vi.mocked(fetch).mockResolvedValue(
			new Response(null, { status: 302, headers: { location: 'http://images.example.com/next.png' } })
		);
		await expect(GET(event('https://images.example.com/redirect.png'))).rejects.toMatchObject({ status: 400 });
	});

	it('stops after the redirect budget', async () => {
		vi.mocked(fetch).mockResolvedValue(
			new Response(null, { status: 302, headers: { location: 'https://images.example.com/next.png' } })
		);
		await expect(GET(event('https://images.example.com/loop.png'))).rejects.toMatchObject({ status: 502 });
		expect(fetch).toHaveBeenCalledTimes(4);
	});

	it('follows a safe redirect and returns the final image', async () => {
		vi.mocked(fetch)
			.mockResolvedValueOnce(
				new Response(null, { status: 301, headers: { location: '/final.png' } })
			)
			.mockResolvedValueOnce(imageResponse('final'));
		const response = await GET(event('https://images.example.com/redirect.png'));

		expect(await response.text()).toBe('final');
		expect(fetch).toHaveBeenLastCalledWith(
			'https://images.example.com/final.png',
			expect.anything()
		);
	});

	it.each([
		[{ address: '127.0.0.1', family: 4 }],
		[{ address: '169.254.169.254', family: 4 }],
		[{ address: '::ffff:127.0.0.1', family: 6 }]
	])('blocks hostnames resolving to private DNS record %j', async (record) => {
		dnsMock.lookup.mockResolvedValueOnce([record]);
		await expect(GET(event('https://rebind.example.com/pic.png'))).rejects.toMatchObject({
			status: 403
		});
		expect(fetch).not.toHaveBeenCalled();
	});

	it('returns 504 on upstream AbortError timeout', async () => {
		const abortErr = new Error('timed out');
		abortErr.name = 'AbortError';
		vi.mocked(fetch).mockRejectedValueOnce(abortErr);
		await expect(GET(event('https://images.example.com/slow.png'))).rejects.toMatchObject({
			status: 504
		});
	});
});
