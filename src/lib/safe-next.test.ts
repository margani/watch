import { describe, expect, it } from 'vitest';
import { safeNext } from './safe-next';

describe('safeNext', () => {
	it('keeps same-site paths', () => {
		expect(safeNext('/book/abc?x=1')).toBe('/book/abc?x=1');
	});

	it('rejects what a browser would read as another site', () => {
		// Browsers drop tabs and newlines from an address, which leaves `//evil.example`.
		for (const bad of ['/\t/evil.example', '/\n/evil.example', '/\t\\evil.example', '/a\\b']) {
			expect(safeNext(bad)).toBe('/');
		}
	});

	it('rejects other sites and junk', () => {
		for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', '', null]) {
			expect(safeNext(bad)).toBe('/');
		}
	});
});
