/**
 * What one household counts as: an IPv4 address, or an IPv6 /64. A single IPv6 line has billions of
 * addresses, so counting each would let one script use up everyone's TV sign-ins, and two devices
 * in one home would look like two networks.
 */
export function network(address: string): string {
	const v4 = address.match(/(\d+\.\d+\.\d+\.\d+)$/);
	if (v4) return v4[1];
	if (!address.includes(':')) return address;
	const [head, tail] = address.split('::').map((part) => part.split(':').filter(Boolean));
	const groups = tail
		? [...head, ...Array<string>(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail]
		: head;
	return groups
		.slice(0, 4)
		.map((group) => parseInt(group, 16).toString(16))
		.join(':');
}
