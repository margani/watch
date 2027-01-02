// Using the app with a TV remote (#81): arrows, OK (Enter) and Back, at the size of a TV.
import type { Locator, Page } from '@playwright/test';
import { expect, hydrated, signUp, test } from './helpers';

test.use({
	userAgent: 'Mozilla/5.0 (Linux; Android 12) WatchTV/1',
	viewport: { width: 1920, height: 1080 }
});

/**
 * Presses every arrow from every control reached so far, and names the controls no sequence of
 * arrows gets to from where the page starts.
 */
async function unreachable(page: Page) {
	const count = await page.evaluate(() => {
		const all = [
			...document.querySelectorAll<HTMLElement>(
				'a[href], button, input, select, textarea, summary, [tabindex]'
			)
		].filter((el) => {
			const b = el.getBoundingClientRect();
			return el.tabIndex >= 0 && !el.matches(':disabled') && b.width > 1 && el.checkVisibility();
		});
		all.forEach((el, i) => (el.dataset.n = String(i)));
		return all.length;
	});
	expect(count).toBeGreaterThan(5);
	const current = () => page.evaluate(() => (document.activeElement as HTMLElement).dataset.n);
	const start = await current();
	expect(start, 'the page starts with something focused').toBeDefined();
	const seen = new Set([start!]);
	for (const from of seen) {
		for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
			await page.evaluate(
				(n) => document.querySelector<HTMLElement>(`[data-n="${n}"]`)!.focus(),
				from
			);
			await page.keyboard.press(key);
			const to = await current();
			if (to !== undefined) seen.add(to);
		}
	}
	return page.evaluate(
		(reached) =>
			[...document.querySelectorAll<HTMLElement>('[data-n]')]
				.filter((el) => !reached.includes(el.dataset.n!))
				.map((el) => el.outerHTML.slice(0, 160)),
		[...seen]
	);
}

/** Opening adds the history entry a moment later: no person presses Back that fast. */
const layered = (page: Page) =>
	page.waitForFunction(() => JSON.stringify(history.state).includes('tvLayer'));

const focused = (page: Page) => page.locator(':focus');

async function ok(target: Locator) {
	await target.focus();
	await target.press('Enter');
}

async function addTitle(page: Page, path: string, status = 'Want to watch') {
	await page.goto(path);
	const put = page.waitForResponse(
		(r) => r.url().includes('/api/') && r.request().method() === 'PUT'
	);
	await ok(page.getByRole('button', { name: status, exact: true }));
	expect((await put).status()).toBe(200);
}

test('every control can be reached with the arrows alone', async ({ page }) => {
	test.setTimeout(240_000);
	await signUp(page);
	for (const id of ['900001', '900002', '900003']) await addTitle(page, `/movie/${id}`);
	await addTitle(page, '/tv/900101', 'Watching');

	for (const path of [
		'/?tab=want',
		'/movie/900001',
		'/tv/900101',
		'/services',
		'/search?q=paper'
	]) {
		await page.goto(path);
		await expect(focused(page), path).toBeVisible();
		expect(await unreachable(page), path).toEqual([]);
	}
});

test('OK, Back and the arrows do what a remote needs them to', async ({ page }) => {
	test.setTimeout(120_000);
	await signUp(page);
	for (const id of ['900001', '900002', '900003']) await addTitle(page, `/movie/${id}`);

	// Saving disables the button for a moment; the focus stays on it.
	const watched = page.getByRole('button', { name: 'Watched', exact: true });
	await addTitle(page, '/movie/900001', 'Watched');
	await expect(watched).toBeEnabled();
	await expect(watched).toBeFocused();

	// Moving past the rating does not change it.
	const rating = page.getByLabel('My rating');
	await rating.focus();
	await rating.press('ArrowDown');
	await expect(rating).not.toBeFocused();
	await expect(rating).toHaveValue('');

	// The trailer: Back closes it and stays on the title.
	const play = page.getByRole('button', { name: 'Play trailer' });
	await ok(play);
	await expect(page.getByRole('button', { name: 'Close trailer' })).toBeFocused();
	await layered(page);
	await page.goBack();
	await expect(page.locator('iframe')).toHaveCount(0);
	await expect(page).toHaveURL(/\/movie\/900001$/);
	await expect(play).toBeFocused();

	// The account menu closes with Back too.
	const menu = page.locator('header details[data-popover]').last();
	await ok(menu.locator('summary'));
	await expect(menu).toHaveAttribute('open', '');
	await layered(page);
	await page.goBack();
	await expect(menu).not.toHaveAttribute('open');
	await expect(page).toHaveURL(/\/movie\/900001$/);

	// Back from a title returns to the title it was opened from.
	await page.goto('/?tab=want');
	const row = page.getByRole('link', { name: /Lighthouse Road/ });
	await ok(row);
	await expect(page).toHaveURL(/\/movie\/900003$/);
	await page.goBack();
	await expect(row).toBeFocused();

	// The order is changed with the arrows: OK picks a title up and puts it down.
	const titles = page.locator('main ul').getByRole('heading', { level: 2 });
	const before = await titles.allTextContents();
	expect(before.length).toBe(2);
	await ok(page.getByRole('button', { name: 'Change order' }));
	const moved = page.waitForResponse((r) => r.url().endsWith('/move'));
	const first = page.locator('main ul > li a').first();
	// Nothing is picked up yet, so the arrows still move the focus.
	await first.focus();
	await first.press('ArrowRight');
	await expect(page.locator('main ul > li a').nth(1)).toBeFocused();
	await expect(titles).toHaveText(before);
	await first.focus();
	await first.press('Enter');
	await first.press('ArrowRight');
	expect((await moved).status()).toBeLessThan(300);
	await expect(titles).toHaveText([before[1], before[0]]);
	await expect(page.getByRole('link', { name: new RegExp(before[0].trim()) })).toBeFocused();
	await page.keyboard.press('Enter');
	await page.keyboard.press('ArrowLeft');
	await expect(page.getByRole('link', { name: new RegExp(before[1].trim()) })).toBeFocused();
	await expect(page).toHaveURL(/tab=want/);

	// An episode is ticked with OK, and the focus stays.
	await page.goto('/tv/900101');
	await hydrated(page);
	await page.locator('main summary').first().press('Enter');
	const box = page.locator('main details[open] input[type=checkbox]:enabled').first();
	const saved = page.waitForResponse(
		(r) => r.url().includes('/api/') && r.request().method() !== 'GET'
	);
	await ok(box);
	await saved;
	await expect(box).toBeChecked();
	await expect(box).toBeFocused();
});

test('the search suggestions can be left again', async ({ page }) => {
	await signUp(page);
	const search = page.getByLabel('Search films and series');
	await search.focus();
	await search.pressSequentially('paper');
	await expect(page.getByRole('option').first()).toBeVisible();
	const options = await page.getByRole('option').count();
	for (let i = 0; i <= options; i++) await search.press('ArrowDown');
	await expect(search).not.toBeFocused();
});

test('Back after a menu link returns to the page the menu was on', async ({ page }) => {
	await signUp(page);
	await page.goto('/movie/900001');
	const title = page.getByRole('heading', { level: 1 });
	const name = (await title.textContent())!.trim();
	const menu = page.locator('header details[data-popover]').last();
	await ok(menu.locator('summary'));
	await layered(page);
	await ok(menu.getByRole('menuitem', { name: 'Account' }));
	await expect(page).toHaveURL(/\/account$/);
	await page.goBack();
	await expect(page).toHaveURL(/\/movie\/900001$/);
	await expect(title).toHaveText(name);
});

test('the header can be reached from a long page of text', async ({ page }) => {
	await signUp(page);
	await page.goto('/privacy');
	const inHeader = () => page.evaluate(() => !!document.activeElement?.closest('header'));
	for (let i = 0; i < 20 && !(await inHeader()); i++) await page.keyboard.press('ArrowUp');
	expect(await inHeader()).toBe(true);
});

test('the focus stays on the page when what had it goes away', async ({ page }) => {
	await signUp(page);
	await addTitle(page, '/movie/900001');
	const remove = page.getByRole('button', { name: 'Remove from my list' });
	await ok(remove);
	await expect(remove).toHaveCount(0);
	await expect(page.locator('main :focus')).toBeVisible();
});

test('signing out on a TV leads back to signing in with a phone', async ({ page }) => {
	await page.setViewportSize({ width: 960, height: 540 });
	await signUp(page);
	const menu = page.locator('header details[data-popover]').last();
	await ok(menu.locator('summary'));
	await ok(menu.getByRole('menuitem', { name: 'Sign out' }));
	await expect(page).toHaveURL(/\/signin\/tv$/);
	await page.goto('/signin');
	await expect(page.getByRole('link', { name: 'Sign in with your phone' })).toBeInViewport();
});

test('choosing a theme leaves the focus on the theme button', async ({ page }) => {
	await signUp(page);
	await page.goto('/movie/900001');
	await hydrated(page);
	const button = page.locator('header summary[aria-label^="Theme"]');
	// Past the page's own first focus, then arrows only, as with a remote.
	await page.waitForTimeout(1800);
	await button.focus();
	await page.keyboard.press('Enter');
	const ink = page.getByRole('menuitemradio', { name: 'Ink' });
	await expect(ink).toBeVisible();
	await page.waitForTimeout(500);
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('ArrowDown');
	await expect(page.locator('[role="menuitemradio"]:focus')).toHaveCount(1);
	await page.keyboard.press('Enter');
	await expect(ink).toBeHidden();
	// A focus that is about to be dropped still counts as on the button for a moment.
	await page.waitForTimeout(2000);
	await expect(button).toBeFocused();
});

test('text links are tall enough to see ringed on a small TV screen', async ({ page }) => {
	await page.setViewportSize({ width: 960, height: 540 });
	await signUp(page);
	for (const [path, name] of [
		['/movie/900001', '← Films and series'],
		['/search', 'My list'],
		['/about', 'TMDB']
	]) {
		await page.goto(path);
		const box = await page.locator('main').getByRole('link', { name }).first().boundingBox();
		expect(box?.height, `${name} on ${path}`).toBeGreaterThanOrEqual(26);
	}
});
