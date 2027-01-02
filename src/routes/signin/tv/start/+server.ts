import { env } from 'cloudflare:workers';
import { error, json } from '@sveltejs/kit';
import { encode } from 'uqr';
import { deviceName, hashAddress, startTvSignIn, TV_COOKIE } from '#lib/server/tv-sign-in.ts';
import { network } from '#lib/server/tv-address.ts';
import { showUserCode } from '#lib/tv-code.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ locals, request, url, cookies, getClientAddress }) => {
	const origin = request.headers.get('origin');
	if (origin !== url.origin) error(403, 'Wrong origin');

	const cf = (request as Request & { cf?: { city?: string; country?: string } }).cf;
	const started = await startTvSignIn(locals.db, {
		device: deviceName(request.headers.get('user-agent')),
		place: [cf?.city, cf?.country].filter(Boolean).join(', ') || null,
		ipHash: await hashAddress(network(getClientAddress()), env.BETTER_AUTH_SECRET)
	});
	if (!started) error(429, 'Too many codes. Wait ten minutes and try again.');

	cookies.set(TV_COOKIE, started.secret, {
		path: '/signin/tv',
		httpOnly: true,
		sameSite: 'strict',
		expires: started.expiresAt
	});
	// The configured address, never the request's Host: the phone must open this site.
	const address = `${env.ORIGIN}/tv`;
	const qr = encode(`${address}?code=${started.userCode}`, { ecc: 'M', border: 4 });
	return json(
		{
			code: showUserCode(started.userCode),
			number: started.checkNumber,
			address: address.replace(/^https?:\/\//, ''),
			expiresAt: started.expiresAt.getTime(),
			qr: {
				size: qr.size,
				path: qr.data
					.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : '')))
					.join('')
			}
		},
		{ headers: { 'cache-control': 'no-store' } }
	);
};
