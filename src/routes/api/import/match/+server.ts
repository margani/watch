import { error, json } from '@sveltejs/kit';
import { searchTitles, TmdbError } from '#lib/server/tmdb.ts';
import { pickHit } from '#lib/watch-import.ts';
import type { Media, TitleHit } from '#lib/watch.ts';
import type { RequestHandler } from './$types';

// POST { items: [{ media, name }] }, at most 20: the TMDB title each name from an imported
// history most likely is, or null. Only of the same kind; see pickHit.
export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json().catch(() => null)) as { items?: unknown } | null;
	const items = body?.items;
	if (
		!Array.isArray(items) ||
		items.length > 20 ||
		!items.every(
			(i) =>
				i &&
				(i.media === 'movie' || i.media === 'tv') &&
				typeof i.name === 'string' &&
				i.name.trim() &&
				i.name.length <= 300
		)
	)
		error(400, 'items: up to 20 of { media: "movie" | "tv", name }');
	try {
		const out: (TitleHit | null)[] = [];
		for (const { media, name } of items as { media: Media; name: string }[]) {
			const hits = (await searchTitles(name)).filter((h) => h.media === media);
			out.push(pickHit(name, hits));
		}
		return json({ matches: out });
	} catch (e) {
		if (e instanceof TmdbError) error(e.code === 'not-configured' ? 503 : 502, e.message);
		throw e;
	}
};
