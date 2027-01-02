// Which thing an arrow key goes to (#81): plain geometry, so it can be tested without a browser.

export interface Box {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

export type Direction = 'up' | 'down' | 'left' | 'right';

/** Edges this close count as touching: rounded boxes overlap by a fraction of a pixel. */
const SLACK = 2;

const apart = (a1: number, a2: number, b1: number, b2: number) => Math.max(0, b1 - a2, a1 - b2);

/**
 * The index of the best box in that direction, or -1. Left and right stay within the row (they need
 * to share height), so the end of a row is an end; up and down take the nearest row, and within it
 * the box most nearly above or below.
 */
export function nextBox(from: Box, boxes: Box[], direction: Direction): number {
	const vertical = direction === 'up' || direction === 'down';
	let best = -1;
	let bestScore = Infinity;
	boxes.forEach((box, i) => {
		const gap = {
			up: from.top - box.bottom,
			down: box.top - from.bottom,
			left: from.left - box.right,
			right: box.left - from.right
		}[direction];
		if (gap < -SLACK) return;
		const side = vertical
			? apart(from.left, from.right, box.left, box.right)
			: apart(from.top, from.bottom, box.top, box.bottom);
		if (!vertical && side > 0) return;
		const centres = vertical
			? Math.abs(box.left + box.right - from.left - from.right) / 2
			: Math.abs(box.top + box.bottom - from.top - from.bottom) / 2;
		const score = Math.max(0, gap) + 2 * side + 0.1 * centres;
		if (score < bestScore) [best, bestScore] = [i, score];
	});
	return best;
}
