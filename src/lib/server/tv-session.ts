import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import * as z from 'zod';
import type { Db } from './db';
import { claimTvSignIn } from './tv-sign-in';

/**
 * Turns an approved request into an ordinary session cookie for the TV. Server-only: it has no
 * route, and the session's token never appears in a response body.
 */
export const tvSignInPlugin = (db: Db) =>
	({
		id: 'tv-sign-in',
		endpoints: {
			signInTv: createAuthEndpoint.serverOnly(
				{ method: 'POST', body: z.object({ secret: z.string() }) },
				async (ctx) => {
					const userId = await claimTvSignIn(db, ctx.body.secret);
					const user = userId ? await ctx.context.internalAdapter.findUserById(userId) : null;
					if (!user) throw new APIError('UNAUTHORIZED', { message: 'Not approved' });
					const session = await ctx.context.internalAdapter.createSession(user.id);
					await setSessionCookie(ctx, { session, user });
					return ctx.json({ ok: true });
				}
			)
		}
	}) satisfies BetterAuthPlugin;
