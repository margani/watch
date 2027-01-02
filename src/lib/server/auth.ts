import { betterAuth } from 'better-auth/minimal';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { sveltekitCookies } from 'better-auth/svelte-kit';
import { getRequestEvent } from '$app/server';
import type { Db } from './db';
import { authOptions, type AuthEnv } from './auth-options';
import { tvSignInPlugin } from './tv-session';
import { forgetTvSignIns } from './tv-sign-in';

export function createAuth(db: Db, env: AuthEnv) {
	const options = authOptions(env, {
		onPasswordReset: (userId) => forgetTvSignIns(db, userId)
	});
	return betterAuth({
		...options,
		database: drizzleAdapter(db, { provider: 'sqlite' }),
		// Lets form actions that call auth.api.* set the session cookie; must stay last.
		plugins: [tvSignInPlugin(db), sveltekitCookies(getRequestEvent)]
	});
}

export type Auth = ReturnType<typeof createAuth>;
