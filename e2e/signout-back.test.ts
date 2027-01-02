import { expect, hydrated, signUp, test } from './helpers';

test('Back after signing out does not show the signed-in page again', async ({ page }) => {
	await signUp(page);
	await page.goto('/movie/900001');
	await hydrated(page);
	const title = page.getByRole('heading', { level: 1 });
	await expect(title).toHaveText('The Lighthouse Keeper’s Clock');
	await page.locator('header summary[aria-label*="ccount"]').click();
	await page.getByRole('menuitem', { name: 'Sign out' }).click();
	await page.waitForURL(/\/signin/);
	await page.goBack();
	await page.waitForLoadState('load');
	await expect(page).toHaveURL(/\/signin/);
	await expect(page.getByText('The Lighthouse Keeper’s Clock')).toHaveCount(0);
});

test('pages and data of a signed-in viewer are not kept by the browser', async ({ page }) => {
	await signUp(page);
	for (const path of ['/', '/movie/900001', '/account/__data.json']) {
		const res = await page.request.get(path);
		expect(res.ok(), path).toBe(true);
		expect(res.headers()['cache-control'], path).toContain('no-store');
	}
});
