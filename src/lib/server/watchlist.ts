// The viewer's own films and series. Every query on `watchlist` is scoped to the signed-in
// viewer, like tags: nobody sees, counts or filters anyone else's list.
import { waitUntil } from 'cloudflare:workers';
import { and, asc, desc, eq, inArray, isNull, lt, sql, or } from 'drizzle-orm';
import {
	newsBetween,
	newsFor,
	newsLabel,
	type Media,
	type NewsKind,
	type OwnLink,
	statusAfterEpisodes,
	type Provider,
	type SeasonEpisode,
	type TitleDetails,
	type TitleHit,
	type WatchStatus
} from '#lib/watch.ts';
import type { EpisodeRating } from '#lib/episode-ratings.ts';
import type { Db } from './db';
import { cached } from './cache.ts';
import {
	imdbEpisodes,
	imdbRatings,
	user,
	watchEpisodes,
	watchlist,
	watchNews,
	watchSeasons,
	watchServices,
	watchSettings,
	watchTitles
} from './db/schema';
import { fetchDetails, fetchSeason, tmdbDemo, tmdbLive, TmdbError } from './tmdb.ts';

// Stored details are used as they are for a day; after that a page view refreshes them.
const FRESH_MS = 24 * 60 * 60 * 1000;

export interface StoredTitle {
	id: number;
	details: TitleDetails;
	fetchedAt: Date;
}

export async function storedTitle(
	db: Db,
	media: Media,
	tmdbId: number
): Promise<StoredTitle | null> {
	const [row] = await db
		.select({ id: watchTitles.id, details: watchTitles.details, fetchedAt: watchTitles.fetchedAt })
		.from(watchTitles)
		.where(and(eq(watchTitles.media, media), eq(watchTitles.tmdbId, tmdbId)));
	return row ? { id: row.id, details: JSON.parse(row.details), fetchedAt: row.fetchedAt } : null;
}

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Stores a title's details. When they replace older ones, what came out in between becomes news
 * for every viewer with the title on the list it matters to (a series being watched, a film
 * wanted): page views and the cron run refresh the same way, so neither swallows the other's news.
 */
async function saveTitle(db: Db, d: TitleDetails, previous?: StoredTitle | null): Promise<number> {
	const old = previous === undefined ? await storedTitle(db, d.media, d.tmdbId) : previous;
	const values = {
		media: d.media,
		tmdbId: d.tmdbId,
		title: d.title,
		year: d.year,
		posterPath: d.posterPath,
		details: JSON.stringify(d),
		fetchedAt: new Date()
	};
	const [row] = await db
		.insert(watchTitles)
		.values(values)
		.onConflictDoUpdate({ target: [watchTitles.media, watchTitles.tmdbId], set: values })
		.returning({ id: watchTitles.id });
	const news = newsBetween(old?.details ?? null, d, today());
	if (news.length) {
		const viewers = await db
			.select({ userId: watchlist.userId })
			.from(watchlist)
			.where(and(eq(watchlist.titleId, row.id), eq(watchlist.status, newsFor(d.media))));
		const rows = viewers.flatMap(({ userId }) =>
			news.map((n) => ({ userId, titleId: row.id, ...n }))
		);
		// D1 binds at most 100 values a query: 7 a row (2026-10-20, 31 viewers of one series failed).
		for (let i = 0; i < rows.length; i += 12)
			await db
				.insert(watchNews)
				.values(rows.slice(i, i + 12))
				.onConflictDoNothing();
	}
	return row.id;
}

/**
 * A title's details: stored ones while fresh, else TMDB's (and stored again when the title is
 * already kept). If TMDB fails, stale stored details are better than none. `stale` says so.
 */
const detailsKey = (media: Media, tmdbId: number) => `tmdb/${media}/${tmdbId}`;
const DETAILS_CACHE_S = 6 * 3600;
/** At most this many shown titles are fetched ahead, a few at a time. */
const WARM_MAX = 60;
const WARM_AT_ONCE = 4;

/**
 * While For you or search results are on screen, asks TMDB in the background for the shown titles
 * that are neither stored nor already in the Workers cache, so the tap finds their details ready.
 * A first visit used to wait about 300 ms for TMDB (#13). Returns that work, for tests.
 */
export function warmTitles(db: Db, hits: TitleHit[]): Promise<void> {
	if (tmdbDemo() || !hits.length) return Promise.resolve();
	const shown = [...new Map(hits.map((h) => [`${h.media}:${h.tmdbId}`, h])).values()].slice(
		0,
		WARM_MAX
	);
	const work = (async () => {
		const stored = new Set(
			(
				await db
					.select({ media: watchTitles.media, tmdbId: watchTitles.tmdbId })
					.from(watchTitles)
					.where(
						inArray(
							watchTitles.tmdbId,
							shown.map((h) => h.tmdbId)
						)
					)
			).map((r) => `${r.media}:${r.tmdbId}`)
		);
		const todo = shown.filter((h) => !stored.has(`${h.media}:${h.tmdbId}`));
		for (let i = 0; i < todo.length; i += WARM_AT_ONCE)
			await Promise.all(
				todo
					.slice(i, i + WARM_AT_ONCE)
					.map((h) =>
						cached(detailsKey(h.media, h.tmdbId), DETAILS_CACHE_S, () =>
							fetchDetails(h.media, h.tmdbId)
						).catch(() => null)
					)
			);
	})().catch(() => {});
	waitUntil(work);
	return work;
}

export async function titleDetails(db: Db, media: Media, tmdbId: number) {
	const stored = await storedTitle(db, media, tmdbId);
	// Details stored before providers were kept have no providers: fetch them again rather than wait a day.
	// Demo titles always come from the demo catalogue: a stored copy hid a demo change from the tests.
	const usable =
		stored &&
		!tmdbDemo() &&
		stored.details.providers &&
		// Films stored before collections were kept have no collection field yet: fetch those once more too.
		(media !== 'movie' || 'collection' in stored.details);
	if (usable) {
		// A day old: shown as it is while TMDB is asked after the answer, so the page doesn't wait
		// for TMDB (#7). The next visit gets the new copy, and its news.
		// Stored before cast photos, people's pages and trailers (#16-#20): the same, so they show
		// from the next visit.
		const older = !('music' in stored.details);
		if (older || Date.now() - stored.fetchedAt.getTime() >= FRESH_MS)
			waitUntil(
				fetchDetails(media, tmdbId)
					.then((details) => saveTitle(db, details, stored))
					.catch(() => {})
			);
		return { details: stored.details, stale: false };
	}
	try {
		// Titles nobody keeps (search results, For you) are not stored, so TMDB's answer is kept in
		// the Workers cache for a few hours instead of being asked on every visit.
		const details =
			stored || tmdbDemo()
				? await fetchDetails(media, tmdbId)
				: await cached(detailsKey(media, tmdbId), DETAILS_CACHE_S, () =>
						fetchDetails(media, tmdbId)
					);
		if (stored) await saveTitle(db, details, stored);
		return { details, stale: false };
	} catch (e) {
		if (stored && e instanceof TmdbError && e.code === 'unavailable')
			return { details: stored.details, stale: true };
		throw e;
	}
}

/**
 * The stored id of a title, storing its details first if nobody keeps it yet: a title put on one of
 * the viewer's own lists (#46) needs a row even when it is not on their main list.
 */
export async function keepTitle(db: Db, media: Media, tmdbId: number): Promise<number> {
	const stored = await storedTitle(db, media, tmdbId);
	if (stored) return stored.id;
	const { details } = await titleDetails(db, media, tmdbId);
	return saveTitle(db, details, null);
}

export async function entryFor(db: Db, userId: string, media: Media, tmdbId: number) {
	const [row] = await db
		.select({ status: watchlist.status, rating: watchlist.rating, watchedAt: watchlist.watchedAt })
		.from(watchlist)
		.innerJoin(watchTitles, eq(watchTitles.id, watchlist.titleId))
		.where(
			and(
				eq(watchlist.userId, userId),
				eq(watchTitles.media, media),
				eq(watchTitles.tmdbId, tmdbId)
			)
		);
	return row ? { ...row, status: row.status as WatchStatus } : null;
}

/** Puts the title on the viewer's list with this status, or changes it. */
export async function setEntry(
	db: Db,
	userId: string,
	details: TitleDetails,
	change: { status?: WatchStatus; rating?: number | null; watchedAt?: Date }
) {
	const titleId = await saveTitle(db, details);
	const now = new Date();
	const had = await entryFor(db, userId, details.media, details.tmdbId);
	const status = change.status ?? had?.status ?? 'want';
	const rating = change.rating === undefined ? (had?.rating ?? null) : change.rating;
	// The first time it becomes watched; going back to "watching" keeps the date of the last time.
	const watchedAt =
		status === 'watched' && had?.status !== 'watched'
			? (change.watchedAt ?? now)
			: (had?.watchedAt ?? null);
	// New on the list, or moved to another tab: above everything there (#21). A rating alone
	// leaves it where the viewer put it.
	const moved = had?.status !== status;
	const position = moved ? await topOf(db, userId, status) : undefined;
	// Moved off the tab its news is for: hidden news left unseen would be mailed months later, when
	// the title comes back (#70). A film marked watched leaves Want the same way.
	if (moved && status !== newsFor(details.media)) await clearSeenNews(db, userId, titleId);
	await db
		.insert(watchlist)
		.values({
			userId,
			titleId,
			status,
			rating,
			watchedAt,
			addedAt: now,
			updatedAt: now,
			position: position ?? 0
		})
		.onConflictDoUpdate({
			target: [watchlist.userId, watchlist.titleId],
			set: {
				status,
				rating,
				watchedAt,
				updatedAt: now,
				...(position === undefined ? {} : { position })
			}
		});
	return { status, rating, watchedAt };
}

/** A position above every title in the tab. */
async function topOf(db: Db, userId: string, status: WatchStatus) {
	const [row] = await db
		.select({ top: sql<number | null>`min(${watchlist.position})` })
		.from(watchlist)
		.where(and(eq(watchlist.userId, userId), eq(watchlist.status, status)));
	return (row?.top ?? 0) - 1;
}

/**
 * Puts a title at this place in its tab (#21), 0 being the top, as the viewer dropped it there.
 * Returns false when it isn't on the viewer's list.
 */
export async function moveEntry(db: Db, userId: string, media: Media, tmdbId: number, to: number) {
	const stored = await storedTitle(db, media, tmdbId);
	if (!stored) return false;
	const [row] = await db
		.select({ status: watchlist.status })
		.from(watchlist)
		.where(and(eq(watchlist.userId, userId), eq(watchlist.titleId, stored.id)));
	if (!row) return false;
	// The tab as the list shows it, so the place matches what the viewer saw even when positions tie.
	const tab = await db
		.select({ titleId: watchlist.titleId })
		.from(watchlist)
		.innerJoin(watchTitles, eq(watchTitles.id, watchlist.titleId))
		.where(and(eq(watchlist.userId, userId), eq(watchlist.status, row.status)))
		.orderBy(asc(watchlist.position), desc(watchlist.updatedAt), desc(watchTitles.id));
	const order = tab.map((t) => t.titleId).filter((id) => id !== stored.id);
	order.splice(Math.max(0, Math.min(to, order.length)), 0, stored.id);
	// Every title gets its place's number, so ties from older rows can't undo the move.
	const [first, ...rest] = order.map((titleId, k) =>
		db
			.update(watchlist)
			.set({ position: k })
			.where(and(eq(watchlist.userId, userId), eq(watchlist.titleId, titleId)))
	);
	await db.batch([first, ...rest]);
	return true;
}

export async function removeEntry(db: Db, userId: string, media: Media, tmdbId: number) {
	const stored = await storedTitle(db, media, tmdbId);
	if (!stored) return;
	await db
		.delete(watchlist)
		.where(and(eq(watchlist.userId, userId), eq(watchlist.titleId, stored.id)));
	await clearSeenNews(db, userId, stored.id);
	// Taking a series off the list forgets which episodes were seen.
	await db
		.delete(watchEpisodes)
		.where(and(eq(watchEpisodes.userId, userId), eq(watchEpisodes.titleId, stored.id)));
}

export async function listWatch(db: Db, userId: string, status: WatchStatus) {
	const rows = await db
		.select({
			media: watchTitles.media,
			tmdbId: watchTitles.tmdbId,
			title: watchTitles.title,
			year: watchTitles.year,
			posterPath: watchTitles.posterPath,
			details: watchTitles.details,
			rating: watchlist.rating,
			updatedAt: watchlist.updatedAt,
			seenEpisodes: sql<number>`(select count(*) from ${watchEpisodes} e where e.user_id = ${watchlist.userId} and e.title_id = ${watchlist.titleId})`
		})
		.from(watchlist)
		.innerJoin(watchTitles, eq(watchTitles.id, watchlist.titleId))
		.where(and(eq(watchlist.userId, userId), eq(watchlist.status, status)))
		.orderBy(asc(watchlist.position), desc(watchlist.updatedAt), desc(watchTitles.id));
	return rows.map(({ details, ...r }) => {
		const d = JSON.parse(details) as TitleDetails;
		return {
			...r,
			media: r.media as Media,
			nextEpisode: d.nextEpisode,
			seasons: d.seasons,
			episodes: d.episodes,
			imdbId: d.imdbId,
			providers: d.providers
		};
	});
}

export async function watchCounts(db: Db, userId: string) {
	const rows = await db
		.select({ status: watchlist.status, n: sql<number>`count(*)` })
		.from(watchlist)
		.where(eq(watchlist.userId, userId))
		.groupBy(watchlist.status);
	const counts: Record<WatchStatus, number> = { want: 0, watching: 0, watched: 0 };
	for (const r of rows) if (r.status in counts) counts[r.status as WatchStatus] = r.n;
	return counts;
}

// News is shown and emailed only while the title is still on the tab it was news for: a series
// moved off Watching, or removed, stayed in the list and the next cron run mailed it (#70).
const newsEntry = and(
	eq(watchlist.userId, watchNews.userId),
	eq(watchlist.titleId, watchNews.titleId)
);
const stillFollowed = or(
	and(eq(watchTitles.media, 'tv'), eq(watchlist.status, newsFor('tv'))),
	and(eq(watchTitles.media, 'movie'), eq(watchlist.status, newsFor('movie')))
);

export async function unseenNews(db: Db, userId: string) {
	const rows = await db
		.select({
			id: watchNews.id,
			kind: watchNews.kind,
			season: watchNews.season,
			number: watchNews.number,
			name: watchNews.name,
			airDate: watchNews.airDate,
			media: watchTitles.media,
			tmdbId: watchTitles.tmdbId,
			title: watchTitles.title,
			posterPath: watchTitles.posterPath
		})
		.from(watchNews)
		.innerJoin(watchTitles, eq(watchTitles.id, watchNews.titleId))
		.innerJoin(watchlist, newsEntry)
		.where(and(eq(watchNews.userId, userId), isNull(watchNews.seenAt), stillFollowed))
		.orderBy(desc(watchNews.createdAt), desc(watchNews.id))
		.limit(50);
	return rows.map((r) => ({ ...r, kind: r.kind as NewsKind, media: r.media as Media }));
}

export async function unseenNewsCount(db: Db, userId: string) {
	const [row] = await db
		.select({ n: sql<number>`count(*)` })
		.from(watchNews)
		.innerJoin(watchTitles, eq(watchTitles.id, watchNews.titleId))
		.innerJoin(watchlist, newsEntry)
		.where(and(eq(watchNews.userId, userId), isNull(watchNews.seenAt), stillFollowed));
	return row?.n ?? 0;
}

/**
 * Clears the viewer's news: the items with these ids, or all of it without ids. One at a time
 * matters: "Mark all as seen" was no use to someone who had seen only some of it (#49).
 */
export async function markNewsSeen(db: Db, userId: string, ids?: number[]) {
	if (ids && !ids.length) return;
	await db
		.update(watchNews)
		.set({ seenAt: new Date() })
		.where(
			and(
				eq(watchNews.userId, userId),
				isNull(watchNews.seenAt),
				ids ? inArray(watchNews.id, ids) : undefined
			)
		);
}

/** News of a title the viewer has now seen: episodes they ticked, or all of it once watched. */
async function clearSeenNews(
	db: Db,
	userId: string,
	titleId: number,
	episodes?: { season: number; numbers: number[] }
) {
	await db
		.update(watchNews)
		.set({ seenAt: new Date() })
		.where(
			and(
				eq(watchNews.userId, userId),
				eq(watchNews.titleId, titleId),
				isNull(watchNews.seenAt),
				// A new season's news names its first episode, so ticking that clears it too.
				episodes
					? and(
							inArray(watchNews.kind, ['episode', 'season']),
							eq(watchNews.season, episodes.season),
							inArray(watchNews.number, episodes.numbers)
						)
					: undefined
			)
		);
}

export async function emailsNews(db: Db, userId: string) {
	const [row] = await db
		.select({ on: watchSettings.emailNews })
		.from(watchSettings)
		.where(eq(watchSettings.userId, userId));
	return row?.on ?? true;
}

export async function setEmailsNews(db: Db, userId: string, on: boolean) {
	await db
		.insert(watchSettings)
		.values({ userId, emailNews: on })
		.onConflictDoUpdate({ target: watchSettings.userId, set: { emailNews: on } });
}

/** The viewer's own links on title pages, in their order. */
export async function ownLinks(db: Db, userId: string): Promise<OwnLink[]> {
	const [row] = await db
		.select({ links: watchSettings.links })
		.from(watchSettings)
		.where(eq(watchSettings.userId, userId));
	return row?.links ?? [];
}

export async function setOwnLinks(db: Db, userId: string, links: OwnLink[]) {
	await db
		.insert(watchSettings)
		.values({ userId, links })
		.onConflictDoUpdate({ target: watchSettings.userId, set: { links } });
}

// Each title on someone's list is looked up about once a day: 40 titles a run, 96 runs a day.
const REFRESH_AFTER_MS = 20 * 60 * 60 * 1000;
const RETRY_AFTER_MS = 60 * 60 * 1000;

/**
 * The cron run's part: refreshes the titles on anyone's list that were looked up
 * longest ago, which records their news. Stops at the first TMDB failure (a 429 or an outage
 * is not worth hammering); nothing to do without a TMDB token.
 */
export async function refreshWatchTitles(db: Db, limit = 40) {
	if (!tmdbLive() && !tmdbDemo()) return { checked: 0, skipped: 'no TMDB token' };
	const due = await db
		.selectDistinct({ id: watchTitles.id, media: watchTitles.media, tmdbId: watchTitles.tmdbId })
		.from(watchTitles)
		.innerJoin(watchlist, eq(watchlist.titleId, watchTitles.id))
		.where(lt(watchTitles.fetchedAt, new Date(Date.now() - REFRESH_AFTER_MS)))
		.orderBy(asc(watchTitles.fetchedAt))
		.limit(limit);
	let checked = 0;
	for (const t of due) {
		const media = t.media as Media;
		const stored = await storedTitle(db, media, t.tmdbId);
		try {
			await saveTitle(db, await fetchDetails(media, t.tmdbId), stored);
			checked++;
		} catch (e) {
			if (!(e instanceof TmdbError)) throw e;
			// A title TMDB removed stays as it was stored; mark it looked at so it waits a day.
			if (e.code === 'not-found') {
				await db.update(watchTitles).set({ fetchedAt: new Date() }).where(eq(watchTitles.id, t.id));
				continue;
			}
			// Back in the queue: left oldest, a title that always fails stopped every later run (#75).
			const fetchedAt = new Date(Date.now() - REFRESH_AFTER_MS + RETRY_AFTER_MS);
			await db.update(watchTitles).set({ fetchedAt }).where(eq(watchTitles.id, t.id));
			return { checked, due: due.length, stopped: e.message };
		}
	}
	return { checked, due: due.length };
}

export interface NewsMail {
	userId: string;
	to: string;
	subject: string;
	text: string;
	ids: number[];
}

/** One email per viewer with news not yet emailed, unless they switched email off. */
export async function pendingNewsMails(db: Db, origin: string): Promise<NewsMail[]> {
	const rows = await db
		.select({
			id: watchNews.id,
			userId: watchNews.userId,
			email: user.email,
			on: watchSettings.emailNews,
			kind: watchNews.kind,
			season: watchNews.season,
			number: watchNews.number,
			name: watchNews.name,
			airDate: watchNews.airDate,
			media: watchTitles.media,
			tmdbId: watchTitles.tmdbId,
			title: watchTitles.title
		})
		.from(watchNews)
		.innerJoin(user, eq(user.id, watchNews.userId))
		.innerJoin(watchTitles, eq(watchTitles.id, watchNews.titleId))
		.innerJoin(watchlist, newsEntry)
		.leftJoin(watchSettings, eq(watchSettings.userId, watchNews.userId))
		.where(and(isNull(watchNews.emailedAt), isNull(watchNews.seenAt), stillFollowed))
		.orderBy(asc(watchNews.userId), asc(watchNews.id));
	const byUser = new Map<string, typeof rows>();
	for (const r of rows)
		if (r.on !== false) byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), r]);
	return [...byUser.values()].map((items) => {
		const lines = items.map(
			(n) =>
				`- ${n.title}: ${newsLabel({ ...n, kind: n.kind as NewsKind })}${n.airDate ? ` (${n.airDate})` : ''}\n  ${origin}/${n.media}/${n.tmdbId}`
		);
		return {
			userId: items[0].userId,
			to: items[0].email,
			subject:
				items.length === 1
					? `New on your list: ${items[0].title}`
					: `${items.length} new things on your list`,
			text: `New for films and series on your Watch list:\n\n${lines.join('\n')}\n\nYour list: ${origin}\nStop these emails on that page.\n`,
			ids: items.map((n) => n.id)
		};
	});
}

export async function markNewsEmailed(db: Db, ids: number[]) {
	for (let i = 0; i < ids.length; i += 50) {
		const part = ids.slice(i, i + 50);
		await db
			.update(watchNews)
			.set({ emailedAt: new Date() })
			.where(
				sql`${watchNews.id} in (${sql.join(
					part.map((id) => sql`${id}`),
					sql`, `
				)})`
			);
	}
}

/** The viewer's country, or null until they choose one. */
export async function watchCountry(db: Db, userId: string) {
	const [row] = await db
		.select({ country: watchSettings.country })
		.from(watchSettings)
		.where(eq(watchSettings.userId, userId));
	return row?.country ?? null;
}

/** The streaming services the viewer has, by name. */
export async function myServices(db: Db, userId: string): Promise<Provider[]> {
	const rows = await db
		.select({
			id: watchServices.providerId,
			name: watchServices.name,
			logoPath: watchServices.logoPath
		})
		.from(watchServices)
		.where(eq(watchServices.userId, userId))
		.orderBy(asc(watchServices.name));
	return rows;
}

/** Replaces the viewer's country and services. */
export async function setServices(db: Db, userId: string, country: string, services: Provider[]) {
	await db
		.insert(watchSettings)
		.values({ userId, country })
		.onConflictDoUpdate({ target: watchSettings.userId, set: { country } });
	await db.delete(watchServices).where(eq(watchServices.userId, userId));
	// D1 binds at most 100 values a query: 4 a row.
	const rows = services.map((p) => ({
		userId,
		providerId: p.id,
		name: p.name,
		logoPath: p.logoPath
	}));
	for (let i = 0; i < rows.length; i += 20)
		await db.insert(watchServices).values(rows.slice(i, i + 20));
}

/**
 * A season's episodes: kept for a day once the series is stored, like its details; a
 * series nobody has on their list is asked for each time.
 */
export async function seasonEpisodes(
	db: Db,
	tmdbId: number,
	season: number
): Promise<SeasonEpisode[]> {
	// The demo catalogue is fixed, so its seasons are not kept (a stale copy outlived a demo change).
	const title = tmdbDemo() ? null : await storedTitle(db, 'tv', tmdbId);
	if (title) {
		const [row] = await db
			.select({ episodes: watchSeasons.episodes, fetchedAt: watchSeasons.fetchedAt })
			.from(watchSeasons)
			.where(and(eq(watchSeasons.titleId, title.id), eq(watchSeasons.season, season)));
		if (row && Date.now() - row.fetchedAt.getTime() < FRESH_MS) return JSON.parse(row.episodes);
		try {
			const episodes = await fetchSeason(tmdbId, season);
			const values = {
				titleId: title.id,
				season,
				episodes: JSON.stringify(episodes),
				fetchedAt: new Date()
			};
			await db
				.insert(watchSeasons)
				.values(values)
				.onConflictDoUpdate({ target: [watchSeasons.titleId, watchSeasons.season], set: values });
			return episodes;
		} catch (e) {
			if (row && e instanceof TmdbError && e.code === 'unavailable')
				return JSON.parse(row.episodes);
			throw e;
		}
	}
	return fetchSeason(tmdbId, season);
}

/** The episodes of a series the viewer has seen, as "season:episode" keys. */
export async function watchedEpisodes(db: Db, userId: string, tmdbId: number) {
	const rows = await db
		.select({ season: watchEpisodes.season, episode: watchEpisodes.episode })
		.from(watchEpisodes)
		.innerJoin(watchTitles, eq(watchTitles.id, watchEpisodes.titleId))
		.where(
			and(
				eq(watchEpisodes.userId, userId),
				eq(watchTitles.media, 'tv'),
				eq(watchTitles.tmdbId, tmdbId)
			)
		);
	return rows.map((r) => `${r.season}:${r.episode}`);
}

/**
 * Marks episodes of one season as seen or not, then moves the series to "watching", or to
 * "watched" once every episode of an ended series is seen. Returns the keys seen and the status.
 */
export async function setEpisodes(
	db: Db,
	userId: string,
	details: TitleDetails,
	season: number,
	episodes: number[],
	seen: boolean
) {
	const titleId = await saveTitle(db, details);
	if (seen) {
		const rows = episodes.map((episode) => ({ userId, titleId, season, episode }));
		// D1 binds at most 100 values a query: 4 a row (5 with the default).
		for (let i = 0; i < rows.length; i += 20)
			await db
				.insert(watchEpisodes)
				.values(rows.slice(i, i + 20))
				.onConflictDoNothing();
		if (episodes.length) await clearSeenNews(db, userId, titleId, { season, numbers: episodes });
	} else if (episodes.length)
		await db
			.delete(watchEpisodes)
			.where(
				and(
					eq(watchEpisodes.userId, userId),
					eq(watchEpisodes.titleId, titleId),
					eq(watchEpisodes.season, season),
					inArray(watchEpisodes.episode, episodes)
				)
			);
	const keys = await watchedEpisodes(db, userId, details.tmdbId);
	const had = await entryFor(db, userId, 'tv', details.tmdbId);
	const status = statusAfterEpisodes(had?.status ?? null, keys.length, details);
	if (status && status !== had?.status) await setEntry(db, userId, details, { status });
	return { watched: keys, status };
}

/** Every title on the viewer's list with its stored details. */
export async function allEntries(db: Db, userId: string) {
	const rows = await db
		.select({ status: watchlist.status, details: watchTitles.details })
		.from(watchlist)
		.innerJoin(watchTitles, eq(watchTitles.id, watchlist.titleId))
		.where(eq(watchlist.userId, userId));
	return rows.map((r) => ({
		status: r.status as WatchStatus,
		details: JSON.parse(r.details) as TitleDetails
	}));
}

/** Every rated episode of a series, for the matrix on its page (#52). */
export function episodeRatingsFor(db: Db, seriesId: string): Promise<EpisodeRating[]> {
	return db
		.select({
			season: imdbEpisodes.season,
			episode: imdbEpisodes.episode,
			imdbId: imdbEpisodes.imdbId,
			rating: imdbRatings.rating,
			votes: imdbRatings.votes
		})
		.from(imdbEpisodes)
		.innerJoin(imdbRatings, eq(imdbRatings.imdbId, imdbEpisodes.imdbId))
		.where(eq(imdbEpisodes.seriesId, seriesId));
}

export interface ImdbRating {
	rating: number;
	votes: number;
}

/** IMDb's ratings for these ids, from the nightly copy of its dataset. */
export async function imdbRatingsFor(db: Db, ids: (string | null | undefined)[]) {
	const wanted = [...new Set(ids.filter((i): i is string => !!i && /^tt\d+$/.test(i)))];
	const out = new Map<string, ImdbRating>();
	// D1 binds at most 100 values a query.
	for (let i = 0; i < wanted.length; i += 90) {
		const rows = await db
			.select()
			.from(imdbRatings)
			.where(inArray(imdbRatings.imdbId, wanted.slice(i, i + 90)));
		for (const r of rows) out.set(r.imdbId, { rating: r.rating, votes: r.votes });
	}
	return out;
}

/** The viewer's status for every title on their list, by `media:tmdbId`: marks on a person's page. */
export async function statusesOnList(db: Db, userId: string) {
	const rows = await db
		.select({ media: watchTitles.media, tmdbId: watchTitles.tmdbId, status: watchlist.status })
		.from(watchlist)
		.innerJoin(watchTitles, eq(watchTitles.id, watchlist.titleId))
		.where(eq(watchlist.userId, userId));
	return new Map(rows.map((r) => [`${r.media}:${r.tmdbId}`, r.status as WatchStatus]));
}
