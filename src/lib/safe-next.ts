// The control characters are what is being looked for.
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u001f\u007f\\]/;

/** Only same-site paths: `?next=//evil.example` must not turn sign-in into an open redirect. */
export function safeNext(value: string | null | undefined): string {
	// Browsers drop tabs and newlines and read `\` as `/`, so `/<tab>/evil.example` leaves the site.
	if (!value || !value.startsWith('/') || value.startsWith('//') || UNSAFE.test(value)) return '/';
	return value;
}
