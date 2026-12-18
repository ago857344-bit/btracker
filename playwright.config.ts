import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
	testDir: 'tests/e2e',
	timeout: 60_000,
	expect: { timeout: 15_000 },
	fullyParallel: true,
	retries: process.env.CI ? 1 : 0,
	// The app shell is heavy (SSR + hydration + lazy chunks); a few workers keep the
	// single-threaded preview server and Chromium from starving each other.
	workers: process.env.CI ? 2 : 4,
	reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
	use: {
		baseURL: 'http://127.0.0.1:4173',
		// The service worker precaches every route; UI specs run against fresh network loads
		// (the worker itself is covered by tests/serviceWorker.test.ts).
		serviceWorkers: 'block',
		trace: 'retain-on-failure'
	},
	projects: [
		{
			name: 'desktop',
			use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } }
		},
		{
			name: 'mobile',
			use: { ...devices['Pixel 7'] }
		},
		{
			// WebKit + iPhone metrics for the bento touch gesture suite only.
			name: 'iphone',
			testMatch: /bento-touch\.spec\.ts$/,
			use: { ...devices['iPhone 13'] }
		}
	],
	webServer: {
		command: 'npm run preview -- --port 4173 --host 127.0.0.1',
		url: 'http://127.0.0.1:4173/welcome',
		reuseExistingServer: !process.env.CI,
		timeout: 120_000
	}
});
