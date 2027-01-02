import { describe, expect, it } from 'vitest';
import { isTv } from './tv';

describe('isTv', () => {
	it('knows the TV app by its user agent, and a test browser by its cookie', () => {
		expect(isTv('Mozilla/5.0 (Linux; Android 12) WatchTV/1', undefined)).toBe(true);
		expect(isTv('Mozilla/5.0 (X11; Linux)', '1')).toBe(true);
		expect(isTv('Mozilla/5.0 (X11; Linux) NotWatchTVs', undefined)).toBe(false);
		expect(isTv(null, '0')).toBe(false);
	});
});
