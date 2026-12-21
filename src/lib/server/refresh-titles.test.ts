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

const HOUR = 3_600_000;

describe('refreshWatchTitles', () => {
	it('stops at a failing title and moves it back, so the next run gets past it', async () => {
		const marked: Date[] = [];
		const due = [
			{ id: 1, media: 'tv', tmdbId: 11 },
			{ id: 2, media: 'tv', tmdbId: 22 }
		];
		const db = {
			selectDistinct: () => ({
				from: () => ({
					innerJoin: () => ({ where: () => ({ orderBy: () => ({ limit: async () => due }) }) })
				})
			}),
			select: () => ({ from: () => ({ where: async () => [] }) }),
			update: () => ({
				set: (v: { fetchedAt: Date }) => ({ where: async () => void marked.push(v.fetchedAt) })
			})
		} as never;

		expect(await refreshWatchTitles(db)).toMatchObject({ checked: 0, due: 2 });
		expect(tmdb.calls).toEqual([11]);
		expect(marked).toHaveLength(1);
		// Due again in about an hour: titles are due after 20 hours.
		expect((Date.now() - marked[0].getTime()) / HOUR).toBeCloseTo(19, 1);
	});
});
