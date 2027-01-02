import { error, json } from '@sveltejs/kit';
import { APIError } from 'better-auth/api';
import { TV_COOKIE, tvSignInState } from '#lib/server/tv-sign-in.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ locals, request, url, cookies }) => {
	if (request.headers.get('origin') !== url.origin) error(403, 'Wrong origin');
	const secret = cookies.get(TV_COOKIE);
	let state = secret ? await tvSignInState(locals.db, secret) : 'expired';
	if (secret && state === 'approved') {
		try {
			await locals.auth.api.signInTv({ body: { secret }, headers: request.headers });
			cookies.delete(TV_COOKIE, { path: '/signin/tv' });
		} catch (e) {
			// Another poll spent it first.
			if (!(e instanceof APIError)) throw e;
			state = 'expired';
		}
	}
	return json({ state }, { headers: { 'cache-control': 'no-store' } });
};
