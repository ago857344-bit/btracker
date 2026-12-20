import { expect, test } from '@playwright/test';
import { expectNoHorizontalOverflow, openAppRoute, trackPageErrors, useGuestMode } from './helpers';

test.beforeEach(async ({ page }) => {
	await useGuestMode(page);
	await page.addInitScript(() => {
		try {
			localStorage.setItem('btracker_seen_setup_wizard_v1', 'true');
		} catch {}
	});
});

test('leaderboard renders hybrid Overall/Subject boards, podium, and zero overflow', async ({
	page
}) => {
	const errors = trackPageErrors(page);

	await page.route('**/rest/v1/rpc/get_leaderboard', async (route) => {
		const body = route.request().postDataJSON() as { p_scope?: string; p_metric?: string };
		const scope = body?.p_scope ?? 'overall';
		const isSubject = scope === 'P' || scope === 'C' || scope === 'M';
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				week_start: '2026-12-14',
				total_players: 3,
				rows: [
					{
						rank: 1,
						user_id: 'u1',
						display_name: 'Riya_JEE',
						avatar_seed: 'riya',
						prestige_count: 1,
						level: 12,
						metric_value: isSubject ? 1420 : 880,
						avg_elo: 1380,
						elo_p: 1420,
						elo_c: 1350,
						elo_m: 1370,
						verified_focus_mins: 420,
						today_verified_mins: 150,
						questions: 190,
						best_streak: 24,
						active_days: 6,
						is_me: false
					},
					{
						rank: 2,
						user_id: 'u2',
						display_name: 'Kabir_M',
						avatar_seed: 'kabir',
						prestige_count: 0,
						level: 9,
						metric_value: isSubject ? 1280 : 710,
						avg_elo: 1250,
						elo_p: 1280,
						elo_c: 1210,
						elo_m: 1260,
						verified_focus_mins: 360,
						today_verified_mins: 90,
						questions: 140,
						best_streak: 14,
						active_days: 5,
						is_me: false
					}
				],
				me: null
			})
		});
	});

	await openAppRoute(page, '/leaderboard');
	await expect(page.getByRole('heading', { name: 'Leaderboard', level: 1 })).toBeVisible();
	await expect(page.getByText('Riya_JEE').first()).toBeVisible();
	await expect(page.getByText('880 pts').first()).toBeVisible();

	await page.getByRole('button', { name: 'Physics' }).click();
	await expect(page.getByText('1420').first()).toBeVisible();

	await expectNoHorizontalOverflow(page);
	expect(errors).toEqual([]);
});
