import type { RequestEvent } from '@sveltejs/kit';

/** What the TV app appends to its user agent (#81). */
export const TV_MARKER = /\bWatchTV\/\d+/;

export function isTv(userAgent: string | null, cookie: string | undefined): boolean {
	return cookie === '1' || TV_MARKER.test(userAgent ?? '');
}

/** `?tv=1` turns TV mode on in an ordinary browser, `?tv=0` off again. */
export function tvMode(event: Pick<RequestEvent, 'url' | 'cookies' | 'request'>): boolean {
	const asked = event.url.searchParams.get('tv');
	if (asked === '1') event.cookies.set('tv', '1', { path: '/', maxAge: 60 * 60 * 24 * 365 });
	if (asked === '0') event.cookies.delete('tv', { path: '/' });
	const cookie = asked === '0' ? undefined : (asked ?? event.cookies.get('tv'));
	return isTv(event.request.headers.get('user-agent'), cookie);
}
