// A TV signs in with a code approved on a phone (#81): Google refuses sign-in inside a TV app's web
// view, and nobody wants to type a password with a remote. Everything is counted and spent in D1,
// since a Worker's memory is not shared between requests.
import { and, count, eq, gt, lte, sql } from 'drizzle-orm';
import { newUserCode } from '../tv-code';
import type { Db } from './db';
import { tvSignIns } from './db/schema';

export const TV_COOKIE = 'tv_sign_in';
export const LIFETIME_MS = 10 * 60 * 1000;
export const MAX_TRIES = 3;
const COLLECT_SECONDS = 30;
/** Requests one address may start in ten minutes, and live ones in all. */
const PER_ADDRESS = 10;
const LIVE_MAX = 200;

const hex = (bytes: ArrayBuffer | Uint8Array) =>
	Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');

export async function hashSecret(secret: string): Promise<string> {
	return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)));
}

export async function hashAddress(address: string, key: string): Promise<string> {
	const encode = (s: string) => new TextEncoder().encode(s);
	const hmac = await crypto.subtle.importKey(
		'raw',
		encode(key),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign']
	);
	return hex(await crypto.subtle.sign('HMAC', hmac, encode(address)));
}

/** Enough for "is that the thing in front of me?", not the whole user agent. */
export function deviceName(userAgent: string | null): string {
	const ua = userAgent ?? '';
	const kind = /Android/.test(ua)
		? 'Android'
		: /iPhone|iPad/.test(ua)
			? 'Apple'
			: /Windows/.test(ua)
				? 'Windows'
				: /Mac OS/.test(ua)
					? 'Mac'
					: /Linux/.test(ua)
						? 'Linux'
						: 'Unknown';
	return /\bWatchTV\//.test(ua) ? `TV app on ${kind}` : `${kind} browser`;
}

/** A new request, or null when this address (or everyone together) has asked too often. */
export async function startTvSignIn(
	db: Db,
	from: { device: string; place: string | null; ipHash: string },
	now = new Date()
) {
	await db.delete(tvSignIns).where(lte(tvSignIns.expiresAt, now));
	const [mine] = await db
		.select({ n: count() })
		.from(tvSignIns)
		.where(eq(tvSignIns.ipHash, from.ipHash));
	const [all] = await db.select({ n: count() }).from(tvSignIns);
	if (mine.n >= PER_ADDRESS || all.n >= LIVE_MAX) return null;

	const secret = hex(crypto.getRandomValues(new Uint8Array(32)));
	const userCode = newUserCode();
	const checkNumber = 10 + (crypto.getRandomValues(new Uint32Array(1))[0] % 90);
	const expiresAt = new Date(now.getTime() + LIFETIME_MS);
	await db.insert(tvSignIns).values({
		...from,
		id: await hashSecret(secret),
		userCode,
		checkNumber,
		createdAt: now,
		expiresAt
	});
	return { secret, userCode, checkNumber, expiresAt };
}

export type TvState = 'pending' | 'approved' | 'denied' | 'expired';

/** What the TV asks every few seconds: a read, no write. */
export async function tvSignInState(db: Db, secret: string, now = new Date()): Promise<TvState> {
	const row = await db.query.tvSignIns.findFirst({
		where: eq(tvSignIns.id, await hashSecret(secret))
	});
	if (!row || row.expiresAt <= now) return 'expired';
	return row.status as TvState;
}

const waiting = (userCode: string, now: Date) =>
	and(
		eq(tvSignIns.userCode, userCode),
		eq(tvSignIns.status, 'pending'),
		gt(tvSignIns.expiresAt, now),
		sql`${tvSignIns.attempts} < ${MAX_TRIES}`
	);

/** The request behind a code, as the approval page shows it. Reading changes nothing. */
export async function pendingTvSignIn(db: Db, userCode: string, now = new Date()) {
	const [row] = await db
		.select({
			device: tvSignIns.device,
			place: tvSignIns.place,
			ipHash: tvSignIns.ipHash,
			createdAt: tvSignIns.createdAt
		})
		.from(tvSignIns)
		.where(waiting(userCode, now));
	return row ?? null;
}

/**
 * Hands the TV this account, if the number on its screen was typed. One statement, so two phones
 * cannot both win. A wrong number counts, and the third ends the request.
 */
export async function approveTvSignIn(
	db: Db,
	userCode: string,
	checkNumber: number,
	userId: string,
	now = new Date()
): Promise<'approved' | 'wrong' | 'gone'> {
	const right = sql`${tvSignIns.checkNumber} = ${checkNumber}`;
	// A TV asks every few seconds, so an approval it has not collected soon is not waiting for one.
	const collectBy = Math.floor(now.getTime() / 1000) + COLLECT_SECONDS;
	const [row] = await db
		.update(tvSignIns)
		.set({
			status: sql`CASE WHEN ${right} THEN 'approved' ELSE ${tvSignIns.status} END`,
			userId: sql`CASE WHEN ${right} THEN ${userId} ELSE ${tvSignIns.userId} END`,
			attempts: sql`${tvSignIns.attempts} + CASE WHEN ${right} THEN 0 ELSE 1 END`,
			expiresAt: sql`CASE WHEN ${right} THEN min(${tvSignIns.expiresAt}, ${collectBy}) ELSE ${tvSignIns.expiresAt} END`
		})
		.where(waiting(userCode, now))
		.returning({ status: tvSignIns.status, attempts: tvSignIns.attempts });
	if (row?.status === 'approved') return 'approved';
	return row && row.attempts < MAX_TRIES ? 'wrong' : 'gone';
}

/** An approval not yet collected must not outlive a password reset or "sign out everywhere". */
export async function forgetTvSignIns(db: Db, userId: string): Promise<void> {
	await db.delete(tvSignIns).where(eq(tvSignIns.userId, userId));
}

/** The row stays until it expires, so a refused request still counts against the limit. */
export async function denyTvSignIn(db: Db, userCode: string, now = new Date()): Promise<void> {
	await db.update(tvSignIns).set({ status: 'denied' }).where(waiting(userCode, now));
}

/** Spends an approval: the delete is what makes a code work once. */
export async function claimTvSignIn(db: Db, secret: string, now = new Date()) {
	const [row] = await db
		.delete(tvSignIns)
		.where(
			and(
				eq(tvSignIns.id, await hashSecret(secret)),
				eq(tvSignIns.status, 'approved'),
				gt(tvSignIns.expiresAt, now)
			)
		)
		.returning({ userId: tvSignIns.userId });
	return row?.userId ?? null;
}
