// The code a TV shows and a phone reads or types (#81).

/** No 0/O or 1/I: the code is read across a room. 32 characters, so a random byte has no bias. */
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

export function newUserCode(): string {
	return Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => ALPHABET[b % 32]).join('');
}

/** As typed: any case, with or without the dash. Null when it cannot be a code. */
export function readUserCode(value: string | null | undefined): string | null {
	const code = (value ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
	return code.length === 8 && [...code].every((c) => ALPHABET.includes(c)) ? code : null;
}

export const showUserCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;
