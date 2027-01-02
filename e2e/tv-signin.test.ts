import type { Browser, Page } from '@playwright/test';
import { d1, expect, hydrated, password, signUp, test } from './helpers';

const TV = {
	userAgent: 'Mozilla/5.0 (Linux; Android 12) WatchTV/1',
	viewport: { width: 1920, height: 1080 }
};

async function tvPage(browser: Browser) {
	const context = await browser.newContext(TV);
	const page = await context.newPage();
	return { context, page };
}

/** Opens the TV's sign-in and reads what a person in front of it would read. */
async function showCode(tv: Page) {
	await tv.goto('/');
	await expect(tv).toHaveURL(/\/signin\/tv$/);
	const code = (await tv.getByTestId('tv-code').textContent())!.trim();
	const number = (await tv.getByTestId('tv-number').textContent())!.trim();
	return { code, number };
}

const wrong = (number: string) => (number === '10' ? '11' : '10');

// The rate limit counts per address, and every test here has the same one.
test.beforeEach(() => void d1('DELETE FROM tv_sign_ins'));

test('a phone signs the TV in, and only into its own account', async ({ browser }) => {
	test.setTimeout(90_000);
	const phone = await (await browser.newContext()).newPage();
	const email = await signUp(phone);
	const other = await (await browser.newContext()).newPage();
	await signUp(other);

	const { page: tv } = await tvPage(browser);
	const bodies: string[] = [];
	tv.on('response', async (r) => {
		if (r.url().includes('/signin/tv/')) bodies.push(await r.text().catch(() => ''));
	});
	const { code, number } = await showCode(tv);
	await expect(tv.locator('html')).toHaveAttribute('data-tv', '');

	// Opening the link shows who asks and changes nothing.
	await phone.goto(`/tv?code=${code}`);
	await expect(phone.getByText('TV app on Android')).toBeVisible();
	await expect(phone.getByRole('main').getByText(email)).toBeVisible();
	expect(d1('SELECT status FROM tv_sign_ins')).toEqual([{ status: 'pending' }]);

	await phone.getByLabel('Number shown on the TV').fill(wrong(number));
	await phone.getByRole('button', { name: 'Yes, sign in the TV' }).click();
	await expect(phone.getByRole('alert')).toContainText('not the number');
	await phone.getByLabel('Number shown on the TV').fill(number);
	await phone.getByRole('button', { name: 'Yes, sign in the TV' }).click();
	await expect(phone.getByRole('status')).toContainText('Done');

	await expect(tv.getByRole('heading', { level: 1, name: 'Films and series' })).toBeAttached({
		timeout: 15_000
	});
	await tv.goto('/account');
	await expect(tv.getByText(email).first()).toBeAttached();
	// Spent: nothing is left to claim, and no answer to the TV carried the session.
	expect(d1('SELECT count(*) AS n FROM tv_sign_ins')).toEqual([{ n: 0 }]);
	const cookies = await tv.context().cookies();
	const token = cookies.find((c) => c.name.endsWith('session_token'))!.value.split('.')[0];
	expect(bodies.length).toBeGreaterThan(0);
	expect(bodies.join('')).not.toContain(token);

	await other.goto(`/tv?code=${code}`);
	await expect(other.getByRole('alert')).toContainText('No TV is waiting');
});

test('refusing, three wrong numbers and time each end a request', async ({ browser }) => {
	test.setTimeout(90_000);
	const phone = await (await browser.newContext()).newPage();
	await signUp(phone);
	const { page: tv } = await tvPage(browser);

	let { code } = await showCode(tv);
	await phone.goto(`/tv?code=${code}`);
	await phone.getByRole('button', { name: 'No', exact: true }).click();
	await expect(phone.getByRole('status')).toContainText('Refused');
	await expect(tv.getByRole('alert')).toContainText('Refused', { timeout: 15_000 });

	await tv.getByRole('button', { name: 'New code' }).click();
	await expect(tv.getByTestId('tv-code')).toBeVisible();
	code = (await tv.getByTestId('tv-code').textContent())!.trim();
	const number = (await tv.getByTestId('tv-number').textContent())!.trim();
	await phone.goto(`/tv?code=${code}`);
	await hydrated(phone);
	for (let i = 0; i < 3; i++) {
		await phone.getByLabel('Number shown on the TV').fill(wrong(number));
		await phone.getByRole('button', { name: 'Yes, sign in the TV' }).click();
		await expect(phone.getByRole('alert').first()).toContainText(i < 2 ? 'not the number' : 'over');
	}
	await phone.goto(`/tv?code=${code}`);
	await expect(phone.getByRole('alert')).toContainText('No TV is waiting');

	await tv.getByRole('button', { name: 'New code' }).click();
	await expect(tv.getByTestId('tv-code')).toBeVisible();
	code = (await tv.getByTestId('tv-code').textContent())!.trim();
	d1('UPDATE tv_sign_ins SET expires_at = unixepoch() - 1');
	await phone.goto(`/tv?code=${code}`);
	await expect(phone.getByRole('alert')).toContainText('No TV is waiting');
	await expect(tv.getByRole('alert')).toContainText('ran out', { timeout: 15_000 });
	await tv.goto('/');
	await expect(tv).toHaveURL(/\/signin\/tv$/);
});

test('an approval is worth nothing without the TV that asked', async ({ browser, request }) => {
	const phone = await (await browser.newContext()).newPage();
	await signUp(phone);
	const { context, page: tv } = await tvPage(browser);
	const { code } = await showCode(tv);
	// Stop the TV from claiming, then approve behind its back.
	await tv.goto('about:blank');
	d1(`UPDATE tv_sign_ins SET status = 'approved', user_id = (SELECT id FROM user LIMIT 1)`);
	const origin = new URL(phone.url()).origin;

	const stranger = await request.post('/signin/tv/poll', { headers: { origin } });
	expect(await stranger.json()).toEqual({ state: 'expired' });
	expect(stranger.headers()['set-cookie']).toBeUndefined();

	const cross = await context.request.post('/signin/tv/poll', {
		headers: { origin: 'https://elsewhere.example' }
	});
	expect(cross.status()).toBe(403);

	// The TV itself still gets it, once.
	const first = await context.request.post('/signin/tv/poll', { headers: { origin } });
	expect(await first.json()).toEqual({ state: 'approved' });
	const second = await context.request.post('/signin/tv/poll', { headers: { origin } });
	expect(await second.json()).toEqual({ state: 'expired' });
	expect(code).toBeTruthy();
});

test('one address cannot ask without end', async ({ request, baseURL }) => {
	const headers = { origin: new URL(baseURL!).origin };
	for (let i = 0; i < 10; i++) {
		expect((await request.post('/signin/tv/start', { headers })).status()).toBe(200);
	}
	expect((await request.post('/signin/tv/start', { headers })).status()).toBe(429);
});

test('?tv=1 turns TV mode on in an ordinary browser, and ?tv=0 off', async ({ page }) => {
	await page.goto('/?tv=1');
	await expect(page).toHaveURL(/\/signin\/tv$/);
	await expect(page.locator('html')).toHaveAttribute('data-tv', '');
	// Where the remote starts on the password form: the one way in that needs no typing.
	await page.goto('/signin');
	await expect(page.getByRole('link', { name: 'Sign in with your phone' })).toBeFocused();
	await page.goto('/signin?tv=0');
	await expect(page.locator('html')).not.toHaveAttribute('data-tv', '');
});

/** A signed-in phone and a TV it has approved but that has not collected its session yet. */
async function approved(browser: Browser) {
	const phone = await (await browser.newContext()).newPage();
	const email = await signUp(phone);
	const { context, page: tv } = await tvPage(browser);
	const { code, number } = await showCode(tv);
	await tv.goto('about:blank');
	await phone.goto(`/tv?code=${code}`);
	await hydrated(phone);
	await phone.getByLabel('Number shown on the TV').fill(number);
	await phone.getByRole('button', { name: 'Yes, sign in the TV' }).click();
	await expect(phone.getByRole('status')).toContainText('Done');
	return { phone, email, context };
}

test('an approval has to be collected at once, and a password reset ends it', async ({
	browser,
	request,
	baseURL
}) => {
	const { email } = await approved(browser);
	const [left] = d1('SELECT expires_at - unixepoch() AS seconds FROM tv_sign_ins');
	expect(Number(left.seconds)).toBeLessThanOrEqual(30);

	const [user] = d1(`SELECT id FROM user WHERE email = '${email}'`);
	d1(
		`INSERT INTO verification (id, identifier, value, expires_at, created_at, updated_at) VALUES ('r-${user.id}', 'reset-password:t-${user.id}', '${user.id}', (unixepoch() + 600) * 1000, unixepoch() * 1000, unixepoch() * 1000)`
	);
	const reset = await request.post('/api/auth/reset-password', {
		headers: { origin: new URL(baseURL!).origin },
		data: { token: `t-${user.id}`, newPassword: `${password} again` }
	});
	expect(reset.status()).toBe(200);
	expect(d1('SELECT id FROM tv_sign_ins')).toEqual([]);
});

test('the account page signs the TV out again', async ({ browser, baseURL }) => {
	const { phone, email, context } = await approved(browser);
	const origin = new URL(baseURL!).origin;
	const got = await context.request.post('/signin/tv/poll', { headers: { origin } });
	expect(await got.json()).toEqual({ state: 'approved' });
	const sessions = () =>
		d1(
			`SELECT count(*) AS n FROM session JOIN user ON user.id = session.user_id WHERE email = '${email}' AND session.user_agent LIKE '%WatchTV%'`
		);
	expect(sessions()).toEqual([{ n: 1 }]);

	await phone.goto('/account');
	await hydrated(phone);
	await phone.getByRole('button', { name: 'Sign out everywhere else' }).click();
	await expect(phone.getByRole('status')).toContainText('signed out');
	expect(sessions()).toEqual([{ n: 0 }]);
	// The phone that asked for it stays in.
	await phone.goto('/account');
	await expect(phone.getByRole('heading', { name: 'Your data' })).toBeVisible();
});
