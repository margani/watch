import { describe, expect, it } from 'vitest';
import { network } from './tv-address';

describe('network', () => {
	it('keeps an IPv4 address whole', () => {
		expect(network('203.0.113.7')).toBe('203.0.113.7');
		expect(network('::ffff:203.0.113.7')).toBe('203.0.113.7');
	});
	it('counts one IPv6 customer once, however the address is written', () => {
		expect(network('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2');
		expect(network('2001:0db8:0001:0002:ffff:ffff:ffff:ffff')).toBe('2001:db8:1:2');
		expect(network('2001:db8::1')).toBe('2001:db8:0:0');
		expect(network('::1')).toBe('0:0:0:0');
	});
});
