import { describe, expect, it } from 'vitest';
import { nextBox, type Box } from './spatial';

const box = (left: number, top: number, width = 100, height = 50): Box => ({
	left,
	top,
	right: left + width,
	bottom: top + height
});

// Three in a row, two in the next, one wide one below.
const page = [box(0, 0), box(120, 0), box(240, 0), box(0, 70), box(120, 70), box(0, 140, 340)];
const go = (from: number, dir: Parameters<typeof nextBox>[2]) =>
	nextBox(
		page[from],
		page.map((b, i) => (i === from ? box(-9999, -9999, 0, 0) : b)),
		dir
	);

describe('nextBox', () => {
	it('moves along a row and stops at its end', () => {
		expect(go(0, 'right')).toBe(1);
		expect(go(2, 'left')).toBe(1);
		expect(nextBox(page[2], page.slice(3), 'right')).toBe(-1);
	});
	it('takes the nearest row, and the box most nearly below or above', () => {
		expect(go(1, 'down')).toBe(4);
		expect(go(2, 'down')).toBe(4);
		expect(go(4, 'down')).toBe(5);
		expect(go(5, 'up')).toBe(3 + 1);
		expect(go(3, 'up')).toBe(0);
	});
	it('says so when there is nothing that way', () => {
		expect(nextBox(page[0], page.slice(1), 'up')).toBe(-1);
		expect(nextBox(page[0], [], 'down')).toBe(-1);
	});
});
