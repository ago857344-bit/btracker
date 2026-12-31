import { expect, test } from '@playwright/test';
import { expectNoHorizontalOverflow, mockEmptyWorkspaceGallery, openAppRoute, trackPageErrors, useGuestMode } from './helpers';

test.beforeEach(async ({ page }) => {
	await useGuestMode(page);
	await mockEmptyWorkspaceGallery(page);
	await page.addInitScript(() => {
		try {
			localStorage.setItem('btracker_seen_setup_wizard_v1', 'true');
			localStorage.setItem('btracker_seen_leaderboard_intro_v1', 'true');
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
		const reqMetric = body?.p_metric ?? 'score';
		const isSubject = scope === 'P' || scope === 'C' || scope === 'M';
		const isManual = reqMetric === 'manual';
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
						metric_value: isManual ? 210 : isSubject ? 1420 : 880,
						avg_elo: 1380,
						elo_p: 1420,
						elo_c: 1350,
						elo_m: 1370,
						verified_focus_mins: 420,
						manual_focus_mins: 210,
						today_verified_mins: 150,
						today_manual_mins: 60,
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

	await page.getByRole('tab', { name: 'Manual Focus' }).click();
	await expect(page.getByRole('tab', { name: 'Manual Focus' })).toHaveAttribute('aria-selected', 'true');
	await expect(page.getByText('3h 30m').first()).toBeVisible();

	await page.getByRole('tab', { name: 'Verified Focus' }).click();
	await expect(page.getByRole('tab', { name: 'Verified Focus' })).toHaveAttribute('aria-selected', 'true');
	await expect(page.getByText('7h').first()).toBeVisible();

	await expectNoHorizontalOverflow(page);
	expect(errors).toEqual([]);
});

test('handles rapid tab switches without stale overwrites, shows SQL setup guide on missing RPC, and fits mobile', async ({
	page
}) => {
	const errors = trackPageErrors(page);

	await page.route('**/rest/v1/rpc/get_leaderboard', async (route) => {
		const body = route.request().postDataJSON() as { p_scope?: string };
		const scope = body?.p_scope ?? 'overall';
		if (scope === 'P') {
			// Slow response that should be discarded if user already switched to Maths.
			await new Promise((r) => setTimeout(r, 350));
		}
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				week_start: '2026-12-14',
				total_players: 1,
				rows: [
					{
						rank: 1,
						user_id: scope,
						display_name: scope === 'P' ? 'Stale_Physics' : scope === 'M' ? 'Fresh_Maths' : 'Overall_Lead',
						avatar_seed: scope,
						prestige_count: 0,
						level: 5,
						metric_value: scope === 'M' ? 1550 : 900,
						avg_elo: 1200,
						elo_p: 1100,
						elo_c: 1200,
						elo_m: 1550,
						verified_focus_mins: 180,
						today_verified_mins: 60,
						questions: 80,
						best_streak: 7,
						active_days: 4,
						is_me: false
					}
				],
				me: null
			})
		});
	});

	await openAppRoute(page, '/leaderboard');
	await expect(page.getByText('Overall_Lead').first()).toBeVisible();

	await page.getByRole('button', { name: 'Physics' }).click();
	await page.getByRole('button', { name: 'Maths' }).click();
	await expect(page.getByText('Fresh_Maths').first()).toBeVisible();
	// Wait past the slow Physics response and verify it never overwrote Maths.
	await page.waitForTimeout(450);
	await expect(page.getByText('Fresh_Maths').first()).toBeVisible();
	await expect(page.getByText('Stale_Physics')).toHaveCount(0);

	// Mobile overflow check
	await page.setViewportSize({ width: 390, height: 844 });
	await expectNoHorizontalOverflow(page);

	// Settings Leaderboard & Privacy panel check
	await page.setViewportSize({ width: 1280, height: 800 });
	await openAppRoute(page, '/settings');
	await expect(page.getByRole('heading', { name: /Leaderboard & Privacy/i })).toBeVisible();

	expect(errors).toEqual([]);
});

test('shows friendly setup guidance when get_leaderboard RPC is missing', async ({ page }) => {
	await page.route('**/rest/v1/rpc/get_leaderboard', async (route) => {
		await route.fulfill({
			status: 404,
			contentType: 'application/json',
			body: JSON.stringify({
				code: 'PGRST202',
				message: 'Could not find the function public.get_leaderboard(p_metric, p_scope, p_window) in the schema cache'
			})
		});
	});

	await openAppRoute(page, '/leaderboard');
	await expect(page.getByText('Leaderboard Ready to Activate')).toBeVisible();
	await expect(page.getByText(/supabase\/leaderboard\.sql/i)).toBeVisible();
});

test('shows one-time Leaderboard intro popup once, never shows Battle Station update popup, and navigates to /leaderboard', async ({
	page
}) => {
	const errors = trackPageErrors(page);
	await page.addInitScript(() => {
		try {
			if (!sessionStorage.getItem('__lb_intro_test_cleared')) {
				sessionStorage.setItem('__lb_intro_test_cleared', '1');
				localStorage.removeItem('btracker_seen_leaderboard_intro_v1');
				localStorage.removeItem('btracker_seen_setup_wizard_v1');
			}
		} catch {}
	});
	await page.route('**/rest/v1/rpc/get_leaderboard', async (route) => {
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({ week_start: '2026-12-21', total_players: 0, rows: [], me: null })
		});
	});

	await openAppRoute(page, '/settings');
	await expect(page.getByRole('heading', { name: 'Meet the Leaderboard' })).toBeVisible({ timeout: 5000 });
	await expect(page.getByText('Participate in the Leaderboard')).toBeVisible();
	await expect(page.getByText('Battle Station Setup Wizard')).toHaveCount(0);

	await page.getByRole('button', { name: 'Open Leaderboard' }).click();
	await expect(page).toHaveURL(/\/leaderboard$/);

	// Reload on /settings — intro popup must NOT appear a second time.
	await openAppRoute(page, '/settings');
	await page.waitForTimeout(1000);
	await expect(page.getByRole('heading', { name: 'Meet the Leaderboard' })).toHaveCount(0);
	await expect(page.getByText('Battle Station Setup Wizard')).toHaveCount(0);

	expect(errors).toEqual([]);
});

test('opens Profile Card, Peer Pace, Weekly Challenges, and AI Study Toolkit with zero errors', async ({
	page
}, testInfo) => {
	const errors = trackPageErrors(page);
	await page.route('**/api/gemini', async (route) => {
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				text: JSON.stringify({
					subject: 'P',
					chapter: 'Electrostatics',
					sourceTag: 'pyq',
					att: 25,
					solved: 18,
					doubt: 0,
					summary: 'Physics · Electrostatics — 18/25 solved'
				})
			})
		});
	});
	await page.route('**/rest/v1/rpc/get_leaderboard', async (route) => {
		await route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({
				week_start: '2026-12-21',
				total_players: 2,
				rows: [
					{
						rank: 1, user_id: 'u1', display_name: 'Riya_JEE', avatar_seed: 'riya',
						prestige_count: 1, level: 12, metric_value: 880, avg_elo: 1380,
						elo_p: 1420, elo_c: 1350, elo_m: 1370, verified_focus_mins: 420,
						today_verified_mins: 150, questions: 190, best_streak: 24, active_days: 6, is_me: false
					},
					{
						rank: 2, user_id: 'u2', display_name: 'Kabir_M', avatar_seed: 'kabir',
						prestige_count: 0, level: 9, metric_value: 710, avg_elo: 1250,
						elo_p: 1280, elo_c: 1210, elo_m: 1260, verified_focus_mins: 360,
						today_verified_mins: 90, questions: 140, best_streak: 14, active_days: 5, is_me: false
					}
				],
				me: null
			})
		});
	});

	await openAppRoute(page, '/leaderboard');
	await expect(page.getByRole('heading', { name: 'Peer Pace' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Weekly Digest' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Weekly Mini-Challenges' })).toBeVisible();

	// Clicking a row opens the Duolingo-style Study Profile Card
	await page.locator('.lb-row').first().click();
	await expect(page.getByRole('heading', { name: 'Study Profile Card' })).toBeVisible();
	await expect(page.getByRole('button', { name: /Save Card PNG/i })).toBeVisible();
	await page.keyboard.press('Escape');

	// Open AI Study Toolkit (Quick Actions on desktop, Command Palette on mobile)
	if (testInfo.project.name === 'mobile') {
		await page.getByRole('button', { name: 'Open command palette' }).click();
		await page.getByPlaceholder(/What do you need/i).fill('AI Study Toolkit');
		await page.getByText('AI Study Toolkit').first().click();
	} else {
		await page.getByRole('button', { name: 'Toggle Quick Actions menu' }).click();
		await page.getByRole('menuitem', { name: /AI Study Toolkit/i }).click();
	}
	await expect(page.getByRole('heading', { name: 'AI Study Toolkit' })).toBeVisible();
	await page.getByRole('button', { name: 'Voice Log', exact: true }).click();
	await page.getByPlaceholder(/Speak or type what you solved/i).fill('18/25 in Electrostatics');
	await page.getByRole('button', { name: /Parse Log/i }).click();
	await expect(page.getByText(/18\/25 solved/i)).toBeVisible();

	expect(errors).toEqual([]);
});
