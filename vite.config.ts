import tailwindcss from '@tailwindcss/vite';
import adapter from '@sveltejs/adapter-cloudflare';
import { sveltekit } from '@sveltejs/kit/vite';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

const pkg = JSON.parse(readFileSync('./package.json', 'utf8'));
// Workers Builds sets WORKERS_CI_COMMIT_SHA; locally fall back to git so /version always
// names a real commit.
function commit() {
	if (process.env.WORKERS_CI_COMMIT_SHA) return process.env.WORKERS_CI_COMMIT_SHA;
	try {
		return execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim();
	} catch {
		return 'unknown';
	}
}

export default defineConfig({
	define: {
		__APP_VERSION__: JSON.stringify(pkg.version),
		__APP_COMMIT__: JSON.stringify(commit()),
		// For the About page (#22).
		__APP_BUILT__: JSON.stringify(new Date().toISOString())
	},
	environments: {
		ssr: {
			optimizeDeps: {
				// adapter-cloudflare >= 8.0.3 gives the dev SSR environment the Cloudflare plugin's
				// dependency prebundling, but not Kit's exclude list, so `@sveltejs/kit` was prebundled
				// for server code while Kit's runtime loaded its own copy: `redirect()` in a form action
				// threw a Redirect the runtime did not recognise, and POST /signup answered 500 (#63).
				// Kit excludes these for the client for the same reason; adapter 9 copies them over.
				exclude: ['@sveltejs/kit', '$app', '$env'],
				// Scan the server code up front too: a dependency found while handling the first request
				// reloads the module graph mid-render (a 500 from Header.svelte on the first page).
				entries: ['src/routes/**/+*.{svelte,js,ts}', 'src/hooks.server.ts'],
				include: ['@sveltejs/kit > devalue', '@sveltejs/kit > esm-env']
			}
		}
	},
	plugins: [
		tailwindcss(),
		sveltekit({
			compilerOptions: {
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			// The adapter builds from wrangler.kit.jsonc (it overwrites that file's `main`); dev
			// bindings and deploys use wrangler.jsonc, whose entry adds the cron.
			// Registered by #lib/pwa.svelte.ts, in production builds only, so Update decides when a
			// new version takes over.
			serviceWorker: { register: false },
			adapter: adapter({
				config: 'wrangler.kit.jsonc',
				platformProxy: { configPath: 'wrangler.jsonc' }
			}),
			csp: {
				mode: 'auto',
				directives: {
					'default-src': ['self'],
					'script-src': ['self'],
					'style-src': ['self', 'unsafe-inline'],
					'img-src': [
						'self',
						'data:',
						'https://*.googleusercontent.com',
						// Posters, stills and streaming-service logos.
						'https://image.tmdb.org'
					],
					'font-src': ['self', 'data:'],
					'connect-src': ['self'],
					// Trailers, only once play is tapped (#19).
					'frame-src': ['https://www.youtube-nocookie.com'],
					'form-action': ['self', 'https://accounts.google.com'],
					'frame-ancestors': ['none'],
					'base-uri': ['self'],
					'object-src': ['none']
				}
			}
		})
	],
	test: {
		expect: { requireAssertions: true },
		environment: 'node',
		include: ['src/**/*.{test,spec}.ts']
	}
});
