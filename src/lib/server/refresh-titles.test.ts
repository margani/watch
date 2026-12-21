import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';
import type { SQL } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';

vi.mock('cloudflare:workers', () => ({ env: {}, waitUntil: () => {} }));
const tmdb = vi.hoisted(() => ({ calls: [] as number[] }));
vi.mock('./tmdb.ts', () => {
	class TmdbError extends Error {
		code = 'unavailable';
	}
	return {
		TmdbError,
		tmdbDemo: () => false,
		tmdbLive: () => true,
		fetchSeason: vi.fn(),
		fetchDetails: async (_media: string, id: number) => {
			tmdb.calls.push(id);
			throw new TmdbError('TMDB answered 500.');
		}
	};
});

const { refreshWatchTitles } = await import('./watchlist.ts');

/** Due titles, oldest first unless the query asks for another order. */
const dbWith = (due: { id: number; media: string; tmdbId: number }[]) => {
	const where = () => ({
		orderBy: (order: SQL) => ({
			limit: async () =>
				new SQLiteSyncDialect().sqlToQuery(order).sql === 'random()' && Math.random() < 0.5
					? [...due].reverse()
					: due
		})
	});
	return {
		selectDistinct: () => ({ from: () => ({ innerJoin: () => ({ where }) }) }),
		select: () => ({ from: () => ({ where: async () => [] }) })
	} as never;
};

describe('refreshWatchTitles', () => {
	it('stops at a failing title, without it always being the first one tried (#75)', async () => {
		const db = dbWith([
			{ id: 1, media: 'tv', tmdbId: 11 },
			{ id: 2, media: 'tv', tmdbId: 22 }
		]);
		for (let run = 0; run < 50; run++)
			expect(await refreshWatchTitles(db)).toMatchObject({ checked: 0, due: 2 });
		expect(tmdb.calls).toHaveLength(50);
		expect(new Set(tmdb.calls)).toEqual(new Set([11, 22]));
	});
});
