/// <reference types="@sveltejs/kit" />
import { build, files, version } from '$service-worker';

const CACHE = `btracker-cache-v3-${version}`;

const ASSETS = [
  ...build,
  ...files.filter((f: string) => {
    const lower = f.toLowerCase();
    if (lower.endsWith('.mp4') || lower.endsWith('.webm')) return false;
    if (lower.includes('/videos/') || lower.endsWith('/.ds_store')) return false;
    if (lower.includes('/downloads/') || lower.endsWith('.zip') || lower.endsWith('install.sh')) return false;
    if (lower.includes('/landing/') || lower.startsWith('/landing/')) return false;
    if (lower === '/robots.txt' || lower === '/sitemap.xml') return false;
    return true;
  })
];

function isCacheable(response: Response): boolean {
  if (response.redirected) return false;
  const cacheControl = response.headers?.get('cache-control')?.toLowerCase() ?? '';
  return !cacheControl.includes('no-store');
}

const ROUTES = [
  '/', '/home', '/log', '/plan', '/focus', '/revise', '/flashcards', '/todo',
  '/tests', '/mocks', '/review', '/dump', '/reminders', '/goals', '/stats', '/settings'
];

self.addEventListener('install', (event: any) => {
  async function addFilesToCache() {
    const cache = await caches.open(CACHE);
    // Non-blocking precaching so a single failed static asset doesn't abort install
    await Promise.allSettled(ASSETS.map((asset) => cache.add(asset)));

    // Precache primary app shell routes concurrently
    await Promise.allSettled(
      ROUTES.map(async (route) => {
        try {
          const resp = await fetch(route);
          if (resp.ok && isCacheable(resp)) await cache.put(route, resp);
        } catch {}
      })
    );
  }
  event.waitUntil(
    addFilesToCache().then(() => {
      // @ts-ignore
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', (event: any) => {
  async function deleteOldCaches() {
    for (const key of await caches.keys()) {
      // Only remove caches this worker owns; other apps may share the origin.
      if (key !== CACHE && key.startsWith('btracker-cache-')) await caches.delete(key);
    }
  }
  event.waitUntil(
    deleteOldCaches().then(() => {
      // @ts-ignore
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', (event: any) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);

  // Never intercept cross-origin requests (Supabase / Groq / Analytics)
  if (url.origin !== self.location.origin) return;

  const lowerPath = url.pathname.toLowerCase();

  // Skip non-HTTP schemes, API/auth/data endpoints, range requests, installers, downloads, and media streams
  if (
    event.request.headers.get('range') ||
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    lowerPath === '/api' ||
    lowerPath.startsWith('/api/') ||
    lowerPath === '/auth' ||
    lowerPath.startsWith('/auth/') ||
    lowerPath.endsWith('/__data.json') ||
    lowerPath === '/robots.txt' ||
    lowerPath === '/sitemap.xml' ||
    lowerPath === '/install.sh' ||
    lowerPath.endsWith('/install.sh') ||
    lowerPath.endsWith('.mp4') ||
    lowerPath.endsWith('.webm') ||
    lowerPath.startsWith('/videos/') ||
    lowerPath.startsWith('/downloads/') ||
    lowerPath.endsWith('.zip')
  ) {
    return;
  }

  async function respond() {
    const cache = await caches.open(CACHE);

    // Network-first for HTML pages (in case of updates that bypass SW)
    if (event.request.mode === 'navigate') {
        try {
            const response = await fetch(event.request);
            if (response.ok && isCacheable(response)) {
                // Await the write: the worker may be terminated as soon as the
                // response settles, which would silently drop the cache entry.
                try { await cache.put(event.request, response.clone()); } catch {}
            }
            return response;
        } catch {
            const cachedResponse = await cache.match(event.request);
            if (cachedResponse) return cachedResponse;
            if (url.search) {
                const pathResponse = await cache.match(url.pathname);
                if (pathResponse) return pathResponse;
            }
            // Fallback to offline page or root if needed
            const rootResponse = await cache.match('/');
            if (rootResponse) return rootResponse;
            return new Response('Offline — this page is not available without a connection.', {
                status: 503,
                headers: { 'Content-Type': 'text/plain; charset=utf-8' }
            });
        }
    }

    // Cache-first for build assets and static files
    const cachedResponse = await cache.match(event.request);
    if (cachedResponse) return cachedResponse;

    try {
      const response = await fetch(event.request);
      if (
        response.status === 200 &&
        (response.type === 'basic' || response.type === 'cors') &&
        isCacheable(response)
      ) {
        try { await cache.put(event.request, response.clone()); } catch {}
      }
      return response;
    } catch {
      return new Response('Offline', { status: 404 });
    }
  }

  event.respondWith(respond());
});
