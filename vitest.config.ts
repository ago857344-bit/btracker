import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const resolve = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
	resolve: {
		alias: {
			$lib: resolve('./src/lib'),
			'$app/environment': resolve('./tests/mocks/app-environment.ts'),
			'$app/navigation': resolve('./tests/mocks/app-navigation.ts'),
			'$app/stores': resolve('./tests/mocks/app-stores.ts'),
			'$env/dynamic/private': resolve('./tests/mocks/env-private.ts'),
			'$service-worker': resolve('./tests/mocks/service-worker.ts')
		}
	},
	test: {
		environment: 'node',
		include: ['tests/**/*.test.ts'],
		setupFiles: ['tests/setup.ts'],
		restoreMocks: true,
		env: { TZ: 'Asia/Kolkata' }
	}
});
