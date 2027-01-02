// The phone's side of signing a TV in (#81). Not public: only a signed-in viewer gets here. Looking
// changes nothing; approving and refusing are form posts, which SvelteKit refuses cross-site.
import { env } from 'cloudflare:workers';
import { fail } from '@sveltejs/kit';
import {
	approveTvSignIn,
	denyTvSignIn,
	hashAddress,
	pendingTvSignIn
} from '#lib/server/tv-sign-in.ts';
import { network } from '#lib/server/tv-address.ts';
import { readUserCode, showUserCode } from '#lib/tv-code.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url, getClientAddress }) => {
	const typed = url.searchParams.get('code');
	const code = readUserCode(typed);
	const found = code ? await pendingTvSignIn(locals.db, code) : null;
	return {
		email: locals.user!.email,
		code: found ? code : null,
		shown: found && code ? showUserCode(code) : null,
		unknown: Boolean(typed) && !found,
		request: found
			? {
					device: found.device,
					place: found.place,
					minutes: Math.floor((Date.now() - found.createdAt.getTime()) / 60000),
					otherNetwork:
						found.ipHash !==
						(await hashAddress(network(getClientAddress()), env.BETTER_AUTH_SECRET))
				}
			: null
	};
};

export const actions: Actions = {
	approve: async ({ locals, request, cookies }) => {
		// A session signed out elsewhere lives on in its cookie for minutes; giving a TV the
		// account asks the database.
		const session = await locals.auth.api.getSession({
			headers: request.headers,
			query: { disableCookieCache: true }
		});
		if (!session) {
			for (const c of cookies.getAll()) {
				if (c.name.includes('session')) cookies.delete(c.name, { path: '/' });
			}
			return fail(401, { message: 'Sign in again first.' });
		}
		const form = await request.formData();
		const code = readUserCode(String(form.get('code') ?? ''));
		if (!code) return fail(400, { message: 'That code is not right.' });
		const result = await approveTvSignIn(
			locals.db,
			code,
			Number(form.get('number')),
			session.user.id
		);
		if (result === 'wrong') {
			return fail(400, { message: 'That is not the number on the TV. Look again.' });
		}
		if (result === 'gone') {
			return fail(410, { message: 'That request is over. Get a new code on the TV.' });
		}
		return { done: 'approved' as const };
	},
	deny: async ({ locals, request }) => {
		const code = readUserCode(String((await request.formData()).get('code') ?? ''));
		if (code) await denyTvSignIn(locals.db, code);
		return { done: 'denied' as const };
	}
};
