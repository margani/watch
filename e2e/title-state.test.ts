import { d1, expect, signUp, test } from './helpers';

// #67: SvelteKit reused the page between two titles, so the next one showed the last one's status
// and ticks. #70: removing a series lost the ticks without asking, and its news stayed.
test('the next title starts clean, and removing a series asks first and drops its news', async ({
	page
}) => {
	const email = await signUp(page);
	await page.goto('/tv/900101');
	await page.getByRole('button', { name: 'Watching', exact: true }).click();
	await expect(page.getByRole('button', { name: 'Watching', exact: true })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await page.locator('summary').filter({ hasText: 'Season 1' }).first().click();
	await page.getByRole('list', { name: 'Season 1 episodes' }).getByRole('checkbox').first().check();
	await expect(page.getByText(/^1 of \d+ episodes watched$/)).toBeVisible();

	await page
		.getByRole('link', { name: /The Quiet Orchard/ })
		.first()
		.click();
	await expect(page.getByRole('heading', { level: 1, name: 'The Quiet Orchard' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Watching', exact: true })).toHaveAttribute(
		'aria-pressed',
		'false'
	);
	await expect(page.getByText('None watched yet')).toBeVisible();

	d1(
		`insert into watch_news (user_id, title_id, kind, season, number, name, air_date)
		 select u.id, t.id, 'episode', 3, 6, 'Lantern Night', '2026-10-01'
		 from user u, watch_titles t where u.email = '${email}' and t.media = 'tv' and t.tmdb_id = 900101`
	);
	await page.goto('/?tab=watching');
	await expect(page.getByText(/Lantern Night/)).toBeVisible();

	// Moved off Watching and back: the old news stays gone, it is not waiting to be mailed.
	await page.goto('/tv/900101');
	for (const name of ['Want to watch', 'Watching']) {
		const button = page.getByRole('button', { name, exact: true });
		await button.click();
		await expect(button).toHaveAttribute('aria-pressed', 'true');
	}
	await page.goto('/?tab=watching');
	await expect(page.getByRole('link', { name: /Harbour Lights/ }).first()).toBeVisible();
	await expect(page.getByText(/Lantern Night/)).toHaveCount(0);

	d1(`update watch_news set seen_at = null where name = 'Lantern Night'`);
	await page.goto('/tv/900101');
	await page.getByRole('button', { name: 'Remove from my list' }).click();
	await expect(page.getByText('This also forgets the 1 episode you ticked.')).toBeVisible();
	await page.getByRole('button', { name: 'Keep it' }).click();
	await expect(page.getByRole('button', { name: 'Remove from my list' })).toBeVisible();
	await page.getByRole('button', { name: 'Remove from my list' }).click();
	await page.getByRole('button', { name: 'Remove', exact: true }).click();
	await expect(page.getByText('None watched yet')).toBeVisible();

	await page.goto('/');
	await expect(page.getByText(/Lantern Night/)).toHaveCount(0);
});

// #68: a "series" guessed from colons in film titles must not put some other show on the list.
test('an import adds no guessed series without a matching episode', async ({ page }) => {
	await signUp(page);
	const apply = async (guessed: boolean) => {
		const res = await page.request.post('/api/import/apply', {
			headers: { origin: new URL(page.url()).origin },
			data: {
				media: 'tv',
				tmdbId: 900101,
				guessed,
				seasons: [{ season: 1, names: ['No Such Episode'] }]
			}
		});
		expect(res.ok()).toBe(true);
		await page.goto('/tv/900101');
		return page.getByRole('button', { name: 'Watching', exact: true });
	};
	await expect(await apply(true)).toHaveAttribute('aria-pressed', 'false');
	await expect(await apply(false)).toHaveAttribute('aria-pressed', 'true');
});
