import { afterEach, describe, expect, it, vi } from 'vitest';

const ORIGIN = 'https://tracker.test';
const CACHE = 'btracker-cache-v3-test-version';

type Handler = (event: any) => void;

function absolute(path: string): string {
	return new URL(path, ORIGIN).toString();
}

function cacheKey(input: any): string {
	return typeof input === 'string' ? absolute(input) : input.url;
}

class FakeCache {
	entries = new Map<string, any>();

	async add(input: any) {
		const response = await (globalThis.fetch as any)(input);
		if (!response.ok) throw new Error(`add failed: ${response.status}`);
		this.entries.set(cacheKey(input), response.clone());
	}

	async put(input: any, response: any) {
		this.entries.set(cacheKey(input), response.clone());
	}

	async match(input: any) {
		return this.entries.get(cacheKey(input));
	}
}

class FakeCacheStorage {
	caches = new Map<string, FakeCache>();

	async open(name: string) {
		if (!this.caches.has(name)) this.caches.set(name, new FakeCache());
		return this.caches.get(name)!;
	}

	async keys() {
		return [...this.caches.keys()];
	}

	async delete(name: string) {
		return this.caches.delete(name);
	}

	async match(input: any) {
		for (const cache of this.caches.values()) {
			const hit = await cache.match(input);
			if (hit) return hit;
		}
		return undefined;
	}
}

function fakeResponse(body: string, { status = 200, type = 'basic' } = {}) {
	return {
		ok: status >= 200 && status < 300,
		status,
		type,
		clone() {
			return fakeResponse(body, { status, type });
		},
		async text() {
			return body;
		}
	} as unknown as Response;
}

function request(path: string, init: { method?: string; mode?: string; headers?: Record<string, string>; url?: string } = {}) {
	return {
		method: init.method ?? 'GET',
		url: init.url ?? absolute(path),
		mode: init.mode ?? 'cors',
		headers: new Headers(init.headers)
	};
}

function lifecycleEvent() {
	const waits: Promise<unknown>[] = [];
	const failed: unknown[] = [];
	return {
		waitUntil(promise: Promise<unknown>) {
			waits.push(promise.catch((error) => failed.push(error)));
		},
		async settle() {
			await Promise.all(waits);
		},
		failed
	};
}

function fetchEvent(req: any) {
	const respondWith = vi.fn();
	return {
		request: req,
		respondWith,
		async response(): Promise<any> {
			expect(respondWith).toHaveBeenCalledTimes(1);
			return respondWith.mock.calls[0][0];
		}
	};
}

async function loadWorker(fetchImpl: any = vi.fn(async () => fakeResponse('asset'))) {
	const listeners = new Map<string, Handler>();
	const scope = {
		location: { origin: ORIGIN },
		addEventListener: (type: string, handler: Handler) => listeners.set(type, handler),
		skipWaiting: vi.fn(),
		clients: { claim: vi.fn() }
	};
	const storage = new FakeCacheStorage();
	vi.stubGlobal('self', scope);
	vi.stubGlobal('caches', storage);
	vi.stubGlobal('fetch', fetchImpl);
	vi.resetModules();
	await import('../src/service-worker');
	expect(listeners.has('install')).toBe(true);
	expect(listeners.has('activate')).toBe(true);
	expect(listeners.has('fetch')).toBe(true);
	return { listeners, scope, storage, fetchMock: fetchImpl as ReturnType<typeof vi.fn> };
}

async function currentCache(storage: FakeCacheStorage) {
	return storage.open(CACHE);
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('service worker install', () => {
	it('precaches app assets and the app shell routes under a versioned cache', async () => {
		const { listeners, storage, scope, fetchMock } = await loadWorker();
		const event = lifecycleEvent();

		listeners.get('install')!(event);
		await event.settle();

		expect(event.failed).toEqual([]);
		const cache = await currentCache(storage);
		expect([...cache.entries.keys()]).toHaveLength(4 + 16);

		for (const asset of ['/_app/immutable/entry.js', '/_app/immutable/app.css', '/favicon.png', '/manifest.webmanifest']) {
			expect(cache.entries.has(absolute(asset))).toBe(true);
		}
		for (const route of ['/', '/home', '/log', '/stats', '/settings']) {
			expect(cache.entries.has(absolute(route))).toBe(true);
		}

		const requested = fetchMock.mock.calls.map((call) => String(call[0]));
		expect(requested.some((url) => url.includes('/landing/'))).toBe(false);
		expect(requested.some((url) => url.includes('/videos/') || url.endsWith('.mp4'))).toBe(false);
		expect(requested.some((url) => url.includes('/downloads/') || url.endsWith('.zip'))).toBe(false);
		expect(requested.some((url) => url.endsWith('install.sh'))).toBe(false);

		expect(scope.skipWaiting).toHaveBeenCalled();
	});

	it('survives individual asset and route failures', async () => {
		const fetchImpl = vi.fn(async (input: any) => {
			const target = String(input);
			if (target.endsWith('/favicon.png')) return fakeResponse('broken', { status: 500 });
			if (target.endsWith('/log')) throw new Error('network down');
			return fakeResponse('ok');
		});
		const { listeners, storage } = await loadWorker(fetchImpl);
		const event = lifecycleEvent();

		listeners.get('install')!(event);
		await event.settle();

		expect(event.failed).toEqual([]);
		const cache = await currentCache(storage);
		expect(cache.entries.has(absolute('/favicon.png'))).toBe(false);
		expect(cache.entries.has(absolute('/log'))).toBe(false);
		expect(cache.entries.has(absolute('/'))).toBe(true);
		expect(cache.entries.has(absolute('/stats'))).toBe(true);
		expect(cache.entries.has(absolute('/_app/immutable/app.css'))).toBe(true);
	});
});

describe('service worker activate', () => {
	it('deletes only stale caches owned by this worker and claims clients', async () => {
		const { listeners, storage, scope } = await loadWorker();
		await storage.open(CACHE);
		await storage.open('btracker-cache-v3-old');
		await storage.open('unrelated-cache');
		const event = lifecycleEvent();

		listeners.get('activate')!(event);
		await event.settle();

		const names = await storage.keys();
		expect(names).toContain(CACHE);
		expect(names).toContain('unrelated-cache');
		expect(names).not.toContain('btracker-cache-v3-old');
		expect(scope.clients.claim).toHaveBeenCalled();
	});
});

describe('service worker fetch bypass', () => {
	const cases: Array<[string, any]> = [
		['non-GET requests', request('/log', { method: 'POST' })],
		['cross-origin requests', request('/x', { url: 'https://api.groq.com/v1/chat' })],
		['range requests', request('/_app/immutable/entry.js', { headers: { range: 'bytes=0-1023' } })],
		['api routes', request('/api/gemini')],
		['video files', request('/clip.mp4')],
		['webm files', request('/clip.webm')],
		['the videos directory', request('/videos/lesson')],
		['downloads', request('/downloads/BTracker-macOS.zip')],
		['chrome-extension URLs', request('/x', { url: 'chrome-extension://abcdefg/inject.js' })]
	];

	for (const [label, req] of cases) {
		it(`ignores ${label}`, async () => {
			const { listeners, fetchMock } = await loadWorker();
			const event = fetchEvent(req);

			listeners.get('fetch')!(event);

			expect(event.respondWith).not.toHaveBeenCalled();
			expect(fetchMock).not.toHaveBeenCalled();
		});
	}
});

describe('service worker navigation strategy', () => {
	it('serves network-first and caches successful pages', async () => {
		const fetchImpl = vi.fn(async () => fakeResponse('network-log'));
		const { listeners, storage } = await loadWorker(fetchImpl);
		const event = fetchEvent(request('/log', { mode: 'navigate' }));

		listeners.get('fetch')!(event);
		const response = await event.response();

		expect(await response.text()).toBe('network-log');
		expect(fetchImpl).toHaveBeenCalledTimes(1);
		const cache = await currentCache(storage);
		expect(await (await cache.match(absolute('/log')))!.text()).toBe('network-log');
	});

	it('falls back to the exact cached page when offline', async () => {
		const { listeners, storage } = await loadWorker(vi.fn(async () => {
			throw new Error('offline');
		}));
		const cache = await currentCache(storage);
		await cache.put(absolute('/log'), fakeResponse('cached-log'));
		const event = fetchEvent(request('/log', { mode: 'navigate' }));

		listeners.get('fetch')!(event);
		const response = await event.response();

		expect(await response.text()).toBe('cached-log');
	});

	it('falls back to the cached root shell when the page is missing', async () => {
		const { listeners, storage } = await loadWorker(vi.fn(async () => {
			throw new Error('offline');
		}));
		const cache = await currentCache(storage);
		await cache.put(absolute('/'), fakeResponse('root-shell'));
		const event = fetchEvent(request('/plan', { mode: 'navigate' }));

		listeners.get('fetch')!(event);
		const response = await event.response();

		expect(await response.text()).toBe('root-shell');
	});

	it('returns an offline response instead of undefined when nothing is cached', async () => {
		const { listeners } = await loadWorker(vi.fn(async () => {
			throw new Error('offline');
		}));
		const event = fetchEvent(request('/unknown', { mode: 'navigate' }));

		listeners.get('fetch')!(event);
		const response = await event.response();

		expect(response).toBeInstanceOf(Response);
		expect(response.status).toBe(503);
		expect(await response.text()).toContain('Offline');
	});
});

describe('service worker asset strategy', () => {
	it('serves cached assets without touching the network', async () => {
		const fetchImpl = vi.fn();
		const { listeners, storage } = await loadWorker(fetchImpl);
		const cache = await currentCache(storage);
		await cache.put(absolute('/_app/immutable/app.css'), fakeResponse('cached-css'));
		const event = fetchEvent(request('/_app/immutable/app.css'));

		listeners.get('fetch')!(event);
		const response = await event.response();

		expect(await response.text()).toBe('cached-css');
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it('caches successful network responses on a miss', async () => {
		const { listeners, storage } = await loadWorker(vi.fn(async () => fakeResponse('fresh-css')));
		const event = fetchEvent(request('/_app/immutable/app.css'));

		listeners.get('fetch')!(event);
		const response = await event.response();

		expect(await response.text()).toBe('fresh-css');
		const cache = await currentCache(storage);
		expect(await (await cache.match(absolute('/_app/immutable/app.css')))!.text()).toBe('fresh-css');
	});

	it('returns a 404 offline response when the asset is unavailable', async () => {
		const { listeners } = await loadWorker(vi.fn(async () => {
			throw new Error('offline');
		}));
		const event = fetchEvent(request('/_app/immutable/app.css'));

		listeners.get('fetch')!(event);
		const response = await event.response();

		expect(response.status).toBe(404);
		expect(await response.text()).toBe('Offline');
	});
});

describe('service worker bypass and cache safety regressions', () => {
	it.each(['/auth/callback?code=abc', '/home/__data.json', '/install.sh'])(
		'bypasses sensitive or dynamic path %s',
		async (path) => {
			const { listeners } = await loadWorker();
			const event = fetchEvent(request(path));

			listeners.get('fetch')!(event);
			expect(event.respondWith).not.toHaveBeenCalled();
		}
	);

	it('does not cache redirected or no-store navigation responses', async () => {
		const { listeners, storage } = await loadWorker(
			vi.fn(async () => ({
				ok: true,
				status: 200,
				type: 'basic',
				redirected: true,
				headers: new Headers(),
				clone() {
					return this;
				}
			}))
		);
		const navEvent = fetchEvent(request('/plan', { mode: 'navigate' }));
		listeners.get('fetch')!(navEvent);
		await navEvent.response();

		const cache = await currentCache(storage);
		expect(await cache.match(request('/plan'))).toBeUndefined();

		const noStoreWorker = await loadWorker(
			vi.fn(async () => ({
				ok: true,
				status: 200,
				type: 'basic',
				redirected: false,
				headers: new Headers({ 'cache-control': 'private, no-store' }),
				clone() {
					return this;
				}
			}))
		);
		const noStoreEvent = fetchEvent(request('/settings', { mode: 'navigate' }));
		noStoreWorker.listeners.get('fetch')!(noStoreEvent);
		await noStoreEvent.response();
		expect(await (await currentCache(noStoreWorker.storage)).match(request('/settings'))).toBeUndefined();
	});

	it('falls back to cached pathname when offline on a query-string route', async () => {
		const { listeners, storage } = await loadWorker(
			vi.fn(async () => {
				throw new Error('offline');
			})
		);
		const cache = await currentCache(storage);
		await cache.put(absolute('/home'), fakeResponse('home-shell'));
		const event = fetchEvent(request('/home?drill=1', { mode: 'navigate' }));

		listeners.get('fetch')!(event);
		const response = await event.response();

		expect(await response.text()).toBe('home-shell');
	});
});
