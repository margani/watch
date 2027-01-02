import { describe, expect, it } from 'vitest';
import { newUserCode, readUserCode, showUserCode } from './tv-code';

describe('TV codes', () => {
	it('makes codes that read back however they are typed', () => {
		const code = newUserCode();
		expect(code).toMatch(/^[2-9A-HJ-NP-Z]{8}$/);
		expect(readUserCode(showUserCode(code).toLowerCase())).toBe(code);
		expect(readUserCode(` ${code} `)).toBe(code);
	});
	it('refuses what cannot be a code', () => {
		for (const bad of ['', 'ABCD', 'ABCD-EFG0', 'ABCDEFGHJ', null]) {
			expect(readUserCode(bad)).toBeNull();
		}
	});
});
