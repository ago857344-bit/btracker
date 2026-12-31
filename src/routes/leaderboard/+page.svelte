<svelte:head><title>Leaderboard · BTracker</title></svelte:head>

<script lang="ts">
	import { onMount } from 'svelte';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import SegmentedGlass from '$lib/components/dashboard/bento/SegmentedGlass.svelte';
	import PeerPaceCard from '$lib/components/leaderboard/PeerPaceCard.svelte';
	import ProfileCardModal from '$lib/components/leaderboard/ProfileCardModal.svelte';
	import { computeWeeklyChallenges } from '$lib/state/challenges';
	import { dayKeyOf, focusMinutesOn, startOfWeek } from '$lib/state/dates';
	import { tracker, celebration } from '$lib/stores/tracker';
	import { createSectionViewHelper } from '$lib/state/sections';
	import { currentUser } from '$lib/stores/auth';
	import { supabaseConfigured } from '$lib/services/supabase';
	import { fetchLeaderboard, updateLeaderboardProfile } from '$lib/services/leaderboard';
	import {
		HEALTHY_FOCUS_CAP_MINS,
		HEALTHY_FOCUS_FULL_MINS,
		MIN_ACTIVE_DAYS_7D,
		MIN_ELO_RANK_QUESTIONS,
		avatarHue,
		formatMetricValue,
		formatVerifiedDuration,
		initialsOf,
		sanitizeDisplayName,
		type LeaderboardMetric,
		type LeaderboardPayload,
		type LeaderboardRow,
		type LeaderboardScope,
		type LeaderboardWindow
	} from '$lib/state/leaderboard';

	const SCOPE_SEGMENTS = [
		{ value: 'overall', label: 'Overall' },
		{ value: 'P', label: 'Physics' },
		{ value: 'C', label: 'Chemistry' },
		{ value: 'M', label: 'Maths' }
	];

	const WINDOW_SEGMENTS = [
		{ value: 'week', label: 'This Week' },
		{ value: 'season', label: 'Season' },
		{ value: 'all', label: 'All-Time' }
	];

	const OVERALL_METRICS: Array<{ id: LeaderboardMetric; label: string }> = [
		{ id: 'score', label: 'Score' },
		{ id: 'focus', label: 'Verified Focus' },
		{ id: 'manual', label: 'Manual Focus' },
		{ id: 'elo', label: 'Elo' },
		{ id: 'questions', label: 'Questions' },
		{ id: 'streak', label: 'Streak' }
	];

	const SUBJECT_METRICS: Array<{ id: LeaderboardMetric; label: string }> = [
		{ id: 'elo', label: 'Subject Elo' },
		{ id: 'focus', label: 'Verified Focus' },
		{ id: 'manual', label: 'Manual Focus' },
		{ id: 'solved', label: 'Solved' }
	];

	let scope: LeaderboardScope = 'overall';
	let timeWindow: LeaderboardWindow = 'week';
	let metric: LeaderboardMetric = 'score';

	let loading = true;
	let errorMsg = '';
	let payload: LeaderboardPayload | null = null;
	let editingName = false;
	let draftName = '';
	let savingProfile = false;
	let profileCardOpen = false;
	let selectedProfileRow: LeaderboardRow | null = null;
	let challengesJoined = true;
	let loadSeq = 0;

	function openProfileCard(row: LeaderboardRow) {
		selectedProfileRow = row;
		profileCardOpen = true;
	}

	function toggleChallengesOptIn() {
		challengesJoined = !challengesJoined;
		try {
			localStorage.setItem('btracker_weekly_challenges_opt_in', challengesJoined ? '1' : '0');
		} catch {}
	}

	$: weekStartKey = dayKeyOf(startOfWeek());
	$: localWeekDays = (() => {
		const ws = startOfWeek();
		const active = new Set<string>();
		for (let i = 0; i < 7; i++) {
			const d = new Date(ws);
			d.setDate(ws.getDate() + i);
			const key = dayKeyOf(d);
			const stat = $tracker.stat?.[key];
			const qs = stat ? Object.values(stat).reduce<number>((sum, n) => sum + (Number(n) || 0), 0) : 0;
			const mins = focusMinutesOn($tracker.log || [], key);
			if (qs > 0 || mins > 0) active.add(key);
		}
		return active.size;
	})();
	$: localWeekQuestions = (() => {
		const ws = startOfWeek();
		let total = 0;
		for (let i = 0; i < 7; i++) {
			const d = new Date(ws);
			d.setDate(ws.getDate() + i);
			const stat = $tracker.stat?.[dayKeyOf(d)];
			if (stat) total += Object.values(stat).reduce<number>((sum, n) => sum + (Number(n) || 0), 0);
		}
		return total;
	})();
	$: localWeekFocusMins = (() => {
		const ws = startOfWeek();
		let total = 0;
		for (let i = 0; i < 7; i++) {
			const d = new Date(ws);
			d.setDate(ws.getDate() + i);
			total += focusMinutesOn($tracker.log || [], dayKeyOf(d));
		}
		return total;
	})();
	$: localWeekRevisions = Object.values($tracker.rev?.items ?? {}).filter(
		(item) => typeof item?.last === 'number' && dayKeyOf(new Date(item.last)) >= weekStartKey
	).length;
	$: weeklyChallenges = computeWeeklyChallenges({
		activeDaysThisWeek: meRow?.active_days ?? localWeekDays,
		questionsThisWeek: meRow?.questions ?? localWeekQuestions,
		focusMinsThisWeek: meRow?.verified_focus_mins ?? localWeekFocusMins,
		revisionsThisWeek: localWeekRevisions
	});
	$: earnedChallengeBadges = weeklyChallenges.filter((c) => c.completed).map((c) => `${c.icon} ${c.badge}`);
	$: myEloAvg = meRow?.avg_elo ?? Math.round(((($tracker.gamification?.elo?.P ?? 300) + ($tracker.gamification?.elo?.C ?? 300) + ($tracker.gamification?.elo?.M ?? 300)) / 3));
	$: workspaceLabel = ($tracker.ui?.dashboardLayout || 'custom').replace(/^\w/, (c) => c.toUpperCase());
	let lastAuthUid: string | null | undefined = undefined;
	let mounted = false;

	$: sec = createSectionViewHelper($tracker.ui, '/leaderboard');
	$: isSignedIn = Boolean($currentUser);
	$: authUid = $currentUser?.id ?? null;
	$: if (mounted && lastAuthUid !== undefined && authUid !== lastAuthUid) {
		lastAuthUid = authUid;
		editingName = false;
		void load(true);
	}
	$: cleanDraftName = sanitizeDisplayName(draftName);
	$: metricOptions = scope === 'overall' ? OVERALL_METRICS : SUBJECT_METRICS;
	$: if (!metricOptions.some((m) => m.id === metric)) {
		metric = metricOptions[0].id;
	}
	$: rows = payload?.rows ?? [];
	$: topThree = rows.slice(0, 3);
	$: meRow = rows.find((r) => r.is_me) ?? null;
	$: aboveMeRow = meRow && meRow.rank > 1 ? rows.find((r) => r.rank === meRow.rank - 1) ?? null : null;
	$: meProfile = payload?.me ?? null;
	$: showOnBoard = meProfile?.show_on_leaderboard ?? true;
	$: isManualTab = metric === 'manual';
	$: todayMins = isManualTab
		? (meProfile?.today_manual_mins ?? meRow?.today_manual_mins ?? 0)
		: (meProfile?.today_verified_mins ?? meRow?.today_verified_mins ?? 0);
	$: capPct = Math.min(100, Math.round((todayMins / HEALTHY_FOCUS_CAP_MINS) * 100));
	$: capHit = todayMins >= HEALTHY_FOCUS_CAP_MINS;
	$: taperZone = todayMins >= HEALTHY_FOCUS_FULL_MINS && !capHit;

	async function load(force = false) {
		const seq = ++loadSeq;
		loading = true;
		errorMsg = '';
		const res = await fetchLeaderboard(scope, timeWindow, metric, force);
		if (seq !== loadSeq) return;
		payload = res.data;
		if (res.error) errorMsg = res.error;
		if (payload?.me?.display_name && !editingName) {
			draftName = payload.me.display_name;
		}
		loading = false;
	}

	onMount(() => {
		mounted = true;
		lastAuthUid = authUid;
		try {
			const saved = localStorage.getItem('btracker_weekly_challenges_opt_in');
			if (saved === '0') challengesJoined = false;
		} catch {}
		void load();
	});

	function setScope(next: string) {
		const valid = (next === 'P' || next === 'C' || next === 'M' ? next : 'overall') as LeaderboardScope;
		if (valid === scope) return;
		scope = valid;
		metric = valid === 'overall' ? 'score' : 'elo';
		void load();
	}

	function setWindow(next: string) {
		const valid = (next === 'season' || next === 'all' ? next : 'week') as LeaderboardWindow;
		if (valid === timeWindow) return;
		timeWindow = valid;
		void load();
	}

	function setMetric(next: LeaderboardMetric) {
		if (next === metric) return;
		metric = next;
		void load();
	}

	async function toggleVisibility() {
		if (!isSignedIn || savingProfile) return;
		savingProfile = true;
		const nextVisible = !showOnBoard;
		const res = await updateLeaderboardProfile({ showOnLeaderboard: nextVisible });
		savingProfile = false;
		if (res.ok) {
			celebration.set(
				nextVisible
					? 'You are now visible on the leaderboard.'
					: 'Ghost Mode enabled — hidden from public rankings.'
			);
			await load(true);
		} else if (res.error) {
			celebration.set(res.error);
		}
	}

	async function saveDisplayName() {
		const cleaned = sanitizeDisplayName(draftName);
		if (!isSignedIn || cleaned.length < 2 || savingProfile) {
			if (isSignedIn && cleaned.length < 2) {
				celebration.set('Handle must have at least 2 letters or numbers.');
			}
			return;
		}
		savingProfile = true;
		const res = await updateLeaderboardProfile({ displayName: cleaned });
		savingProfile = false;
		if (res.ok) {
			editingName = false;
			celebration.set(`Leaderboard handle updated to "${res.profile?.display_name ?? cleaned}".`);
			await load(true);
		} else if (res.error) {
			celebration.set(res.error);
		}
	}

	function subjectEloOf(row: LeaderboardRow): number {
		if (scope === 'P') return row.elo_p;
		if (scope === 'C') return row.elo_c;
		if (scope === 'M') return row.elo_m;
		return row.avg_elo;
	}
</script>

<section class="lb-page">
	<div class="lb-hero">
		<div class="lb-hero-copy">
			<span class="lb-eyebrow">
				<NavIcon name="trophy" size={12} />
				Verified Rankings · Healthy Study Mode
			</span>
			<h1>Leaderboard</h1>
			<p class="lb-sub">
				Overall &amp; subject rankings with separate tabs for <strong>Verified Focus</strong> (Stopwatch / Deep Work timers) and <strong>Manual Focus</strong> (self-reported logs). Daily cap is 10h focus and 250 Qs; stay active 2+ days in the past 7 days to remain listed.
			</p>
		</div>

		<div class="lb-hero-controls">
			{#if isSignedIn}
				<button
					type="button"
					class="lb-ghost-btn"
					class:is-hidden={!showOnBoard}
					disabled={savingProfile}
					on:click={toggleVisibility}
				>
					<NavIcon name={showOnBoard ? 'shield' : 'lock'} size={14} />
					<span>{showOnBoard ? 'Visible on board' : 'Ghost Mode (Hidden)'}</span>
				</button>

				{#if editingName}
					<form class="lb-name-form" on:submit|preventDefault={saveDisplayName}>
						<input
							type="text"
							bind:value={draftName}
							maxlength="28"
							placeholder="Public handle"
							aria-label="Public leaderboard display name"
						/>
						<button type="submit" class="lb-save-btn" disabled={savingProfile || cleanDraftName.length < 2}>
							Save
						</button>
						<button type="button" class="lb-cancel-btn" on:click={() => (editingName = false)}>
							Cancel
						</button>
					</form>
				{:else}
					<button
						type="button"
						class="lb-handle-btn"
						on:click={() => {
							draftName = meProfile?.display_name ?? '';
							editingName = true;
						}}
					>
						<NavIcon name="edit" size={13} />
						<span>{meProfile?.display_name || 'Set public handle'}</span>
					</button>
				{/if}
			{/if}

			<button type="button" class="lb-refresh-btn" on:click={() => load(true)} aria-label="Refresh leaderboard">
				<NavIcon name="revise" size={14} />
			</button>
			{#if meRow}
				<button type="button" class="lb-handle-btn" on:click={() => meRow && openProfileCard(meRow)}>
					<NavIcon name="share" size={13} />
					<span>Profile Card</span>
				</button>
			{/if}
		</div>
	</div>

	{#if isSignedIn && sec.has('leaderboard-cap')}
		<div class="panel lb-cap-bar" style:order={sec.orderOf('leaderboard-cap')} class:cap-hit={capHit} class:taper={taperZone}>
			<div class="lb-cap-head">
				<div>
					<span class="lb-cap-title">
						<NavIcon name="check-circle" size={14} />
						{isManualTab ? 'Today’s Manual Focus Logged' : 'Today’s Verified Focus Credit'}
					</span>
					<small class="lb-cap-note">
						{#if capHit}
							Daily leaderboard cap reached — great work, rest up for tomorrow!
						{:else if taperZone}
							Past 8h today (0.5× credit until 10h cap). Pace yourself!
						{:else if isManualTab}
							Self-reported logs · Separate from Verified Focus &amp; competitive score
						{:else}
							0–8h counts 1.0× · 8–10h counts 0.5× · Live Stopwatch &amp; Deep Work timers only
						{/if}
					</small>
				</div>
				<strong class="tabular-nums">{formatVerifiedDuration(todayMins)} / 10h</strong>
			</div>
			<div class="lb-cap-track" role="progressbar" aria-valuenow={todayMins} aria-valuemin="0" aria-valuemax={HEALTHY_FOCUS_CAP_MINS}>
				<div class="lb-cap-fill" style="width: {capPct}%"></div>
				<span class="lb-cap-mark" style="left: 80%" title="8h taper mark"></span>
			</div>
		</div>
	{/if}

	<div class="lb-toolbar">
		<SegmentedGlass
			options={SCOPE_SEGMENTS}
			value={scope}
			ariaLabel="Leaderboard scope"
			on:change={(e) => setScope(e.detail)}
		/>
		<SegmentedGlass
			options={WINDOW_SEGMENTS}
			value={timeWindow}
			ariaLabel="Time window"
			on:change={(e) => setWindow(e.detail)}
		/>
	</div>

	<div class="lb-metrics" role="tablist" aria-label="Ranking metric">
		{#each metricOptions as opt (opt.id)}
			<button
				type="button"
				role="tab"
				aria-selected={metric === opt.id}
				class="lb-pill"
				class:active={metric === opt.id}
				on:click={() => setMetric(opt.id)}
			>
				{opt.label}
			</button>
		{/each}
	</div>

	{#if !supabaseConfigured}
		<div class="panel lb-empty">
			<NavIcon name="alert" size={24} />
			<h3>Cloud Sync Required</h3>
			<p>Configure Supabase (`PUBLIC_SUPABASE_URL` &amp; `PUBLIC_SUPABASE_ANON_KEY`) and run <code>supabase/leaderboard.sql</code> to enable live rankings.</p>
		</div>
	{:else if loading && !payload}
		<div class="panel lb-empty">
			<span class="lb-spinner" aria-hidden="true"></span>
			<p>Loading verified rankings…</p>
		</div>
	{:else if errorMsg && rows.length === 0}
		<div class="panel lb-empty">
			<NavIcon name="trophy" size={24} />
			<h3>Leaderboard Ready to Activate</h3>
			<p>
				{#if errorMsg.includes('get_leaderboard')}
					Run <code>supabase/leaderboard.sql</code> once in your Supabase SQL Editor to create the leaderboard tables and verified focus RPCs.
				{:else}
					{errorMsg}
				{/if}
			</p>
			<button type="button" class="lb-pill active" on:click={() => load(true)}>Retry</button>
		</div>
	{:else}
		{#if !isSignedIn}
			<div class="panel lb-guest-banner">
				<NavIcon name="sparkles" size={16} />
				<span>Viewing public rankings as a guest. <strong>Sign in</strong> to join the board and log server-verified focus sessions.</span>
			</div>
		{/if}

		{#if isSignedIn && !showOnBoard}
			<div class="panel lb-guest-banner">
				<NavIcon name="lock" size={15} />
				<span><strong>Ghost Mode is active.</strong> Your name and stats are hidden from public rankings until you toggle visibility back on.</span>
			</div>
		{/if}

		{#if isSignedIn && showOnBoard && meProfile && typeof meProfile.recent_active_days === 'number' && meProfile.recent_active_days < MIN_ACTIVE_DAYS_7D}
			<div class="panel lb-guest-banner">
				<NavIcon name="focus" size={15} />
				<span>
					Active <strong>{meProfile.recent_active_days}/{MIN_ACTIVE_DAYS_7D} days</strong> in the past 7 days — study on
					<strong>{MIN_ACTIVE_DAYS_7D - meProfile.recent_active_days} more {MIN_ACTIVE_DAYS_7D - meProfile.recent_active_days === 1 ? 'day' : 'days'}</strong>
					to appear on the leaderboard.
				</span>
			</div>
		{/if}

		{#if metric === 'elo' && meProfile && meProfile.total_questions < MIN_ELO_RANK_QUESTIONS}
			<div class="panel lb-guest-banner">
				<NavIcon name="target" size={15} />
				<span>Log <strong>{MIN_ELO_RANK_QUESTIONS - meProfile.total_questions} more questions</strong> to qualify for Elo rankings ({meProfile.total_questions}/{MIN_ELO_RANK_QUESTIONS}).</span>
			</div>
		{/if}

		{#if meProfile?.flagged}
			<div class="panel lb-guest-banner warn">
				<NavIcon name="alert" size={15} />
				<span>An unusual sync spike paused your public rank temporarily. Your private tracker data is unaffected.</span>
			</div>
		{/if}

		{#if topThree.length > 0 && sec.has('leaderboard-podium')}
			<div class="lb-podium" style:order={sec.orderOf('leaderboard-podium')}>
				{#each topThree as row (row.user_id)}
					<div class="panel lb-podium-card rank-{row.rank}" class:is-me={row.is_me}>
						<div class="lb-podium-top">
							<span class="lb-medal">
								{#if row.rank === 1}🥇{:else if row.rank === 2}🥈{:else}🥉{/if}
							</span>
							<span class="lb-rank-num tabular-nums">#{row.rank}</span>
						</div>
						<div
							class="lb-avatar lg"
							style="--hue: {avatarHue(row.avatar_seed || row.display_name)}"
						>
							{initialsOf(row.display_name)}
						</div>
						<h3>
							{row.display_name}
							{#if row.prestige_count > 0}<span class="lb-prestige">★{row.prestige_count}</span>{/if}
							{#if row.is_me}<span class="lb-you-tag">You</span>{/if}
						</h3>
						<p class="lb-podium-val tabular-nums">{formatMetricValue(metric, row.metric_value)}</p>
						<div class="lb-podium-meta tabular-nums">
							<span><NavIcon name="focus" size={11} /> {formatVerifiedDuration(isManualTab ? (row.manual_focus_mins ?? 0) : row.verified_focus_mins)}</span>
							<span>Elo {subjectEloOf(row)}</span>
						</div>
					</div>
				{/each}
			</div>
		{/if}

		{#if rows.length > 0 && scope === 'overall' && timeWindow === 'week'}
			<PeerPaceCard
				{rows}
				weekStart={payload?.week_start ?? weekStartKey}
				myFocusMins={meRow?.verified_focus_mins ?? localWeekFocusMins}
				myQuestions={meRow?.questions ?? localWeekQuestions}
				myElo={myEloAvg}
			/>
		{/if}

		<div class="panel lb-challenges">
			<div class="ch-head">
				<div>
					<span class="lb-eyebrow">Monday – Sunday</span>
					<h3>Weekly Mini-Challenges</h3>
				</div>
				<button type="button" class="lb-pill" class:active={challengesJoined} on:click={toggleChallengesOptIn}>
					{challengesJoined ? 'Joined ✓' : 'Opt in'}
				</button>
			</div>
			{#if challengesJoined}
				<div class="ch-grid">
					{#each weeklyChallenges as c (c.id)}
						<div class="ch-card" class:done={c.completed}>
							<div class="ch-top">
								<span>{c.icon}</span>
								<b>{c.title}</b>
								{#if c.completed}<span class="ch-badge">{c.badge}</span>{/if}
							</div>
							<small>{c.description}</small>
							<div class="ch-track"><i style="width: {c.progressPct}%"></i></div>
							<span class="ch-num tabular-nums">{c.current}/{c.target} {c.unit}</span>
						</div>
					{/each}
				</div>
			{/if}
		</div>

		{#if rows.length === 0}
			<div class="panel lb-empty">
				<NavIcon name="trophy" size={26} />
				<h3>No ranked entries yet</h3>
				<p>
					{metric === 'elo'
						? `Solve at least ${MIN_ELO_RANK_QUESTIONS} questions to appear on the Elo board.`
						: 'Start a focus session or sync solved questions to claim #1.'}
				</p>
			</div>
		{:else if sec.has('leaderboard-table')}
			<div class="panel lb-table-wrap" style:order={sec.orderOf('leaderboard-table')}>
				<div class="lb-table-head">
					<span>Rank</span>
					<span>Aspirant</span>
					<span class="hide-sm">{isManualTab ? 'Manual Focus' : 'Verified Focus'}</span>
					<span class="hide-sm">Questions</span>
					<span class="hide-sm">Elo</span>
					<span class="right">{metricOptions.find((m) => m.id === metric)?.label ?? 'Score'}</span>
				</div>
				{#each rows as row (row.user_id)}
					<div
						class="lb-row clickable"
						class:is-me={row.is_me}
						role="button"
						tabindex="0"
						on:click={() => openProfileCard(row)}
						on:keydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openProfileCard(row); } }}
					>
						<span class="lb-col-rank tabular-nums">#{row.rank}</span>
						<span class="lb-col-user">
							<span
								class="lb-avatar sm"
								style="--hue: {avatarHue(row.avatar_seed || row.display_name)}"
							>
								{initialsOf(row.display_name)}
							</span>
							<span class="lb-user-text">
								<b>
									{row.display_name}
									{#if row.prestige_count > 0}<span class="lb-prestige">★{row.prestige_count}</span>{/if}
									{#if row.is_me}<span class="lb-you-tag">You</span>{/if}
								</b>
								<small>Lv {row.level} · {row.active_days}d active this wk</small>
							</span>
						</span>
						<span class="lb-col-num hide-sm tabular-nums">
							{#if isManualTab}
								<span class="lb-manual-badge" title="Self-reported manual study logs (capped at 10h/day)">
									<NavIcon name="edit" size={11} />
									{formatVerifiedDuration(row.manual_focus_mins ?? 0)}
								</span>
							{:else}
								<span class="lb-verified-badge" title="Live Stopwatch / Deep Work verified focus time">
									<NavIcon name="check-circle" size={11} />
									{formatVerifiedDuration(row.verified_focus_mins)}
								</span>
							{/if}
						</span>
						<span class="lb-col-num hide-sm tabular-nums">{row.questions}</span>
						<span class="lb-col-num hide-sm tabular-nums">{subjectEloOf(row)}</span>
						<span class="lb-col-primary right tabular-nums">{formatMetricValue(metric, row.metric_value)}</span>
					</div>
				{/each}
			</div>
		{/if}

		{#if isSignedIn && showOnBoard && meRow}
			<div class="lb-sticky-me">
				<div class="lb-sticky-left">
					<span class="lb-sticky-rank tabular-nums">#{meRow.rank}</span>
					<div>
						<strong>{meRow.display_name} (You)</strong>
						<small class="tabular-nums">
							{#if aboveMeRow}
								{formatMetricValue(metric, Math.max(0, aboveMeRow.metric_value - meRow.metric_value))} behind #{aboveMeRow.rank} ({aboveMeRow.display_name})
							{:else}
								Leading the board right now
							{/if}
						</small>
					</div>
				</div>
				<strong class="lb-sticky-val tabular-nums">{formatMetricValue(metric, meRow.metric_value)}</strong>
			</div>
		{/if}
	{/if}
</section>

<ProfileCardModal
	bind:open={profileCardOpen}
	row={selectedProfileRow}
	{workspaceLabel}
	challengeBadges={selectedProfileRow?.is_me ? earnedChallengeBadges : []}
/>

<style>
	.lb-page {
		display: flex;
		flex-direction: column;
		gap: 1.05rem;
		padding: 0.4rem clamp(1rem, 3vw, 2.8rem) 5.5rem;
		max-width: 1120px;
		margin: 0 auto;
	}
	.lb-hero {
		display: flex;
		justify-content: space-between;
		align-items: flex-end;
		gap: 1rem;
		flex-wrap: wrap;
		order: -10;
	}
	.lb-eyebrow {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		font-size: 0.68rem;
		font-weight: 800;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--accent);
	}
	.lb-hero h1 {
		margin: 0.25rem 0 0.3rem;
		font-size: clamp(1.55rem, 2.6vw, 2.15rem);
		font-weight: 850;
	}
	.lb-sub {
		margin: 0;
		max-width: 560px;
		font-size: 0.84rem;
		color: var(--text-secondary);
		line-height: 1.5;
	}
	.lb-hero-controls {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex-wrap: wrap;
	}
	.lb-ghost-btn,
	.lb-handle-btn,
	.lb-refresh-btn,
	.lb-save-btn,
	.lb-cancel-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.38rem;
		padding: 0.48rem 0.78rem;
		border-radius: 999px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-panel);
		color: var(--text-primary);
		font-size: 0.76rem;
		font-weight: 700;
		font-family: inherit;
		cursor: pointer;
	}
	.lb-ghost-btn.is-hidden {
		border-color: color-mix(in srgb, #f59e0b 45%, var(--border-subtle));
		color: color-mix(in srgb, #f59e0b 88%, var(--text-primary));
	}
	.lb-refresh-btn {
		padding: 0.48rem;
	}
	.lb-name-form {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
	}
	.lb-name-form input {
		width: 150px;
		padding: 0.42rem 0.7rem;
		border-radius: 999px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-panel);
		color: var(--text-primary);
		font-size: 0.76rem;
	}
	.lb-save-btn {
		background: var(--accent);
		color: var(--accent-contrast, #fff);
		border-color: transparent;
	}
	.lb-cap-bar {
		padding: 0.9rem 1.1rem;
		display: flex;
		flex-direction: column;
		gap: 0.55rem;
		border-radius: 16px;
	}
	.lb-cap-head {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.8rem;
		flex-wrap: wrap;
	}
	.lb-cap-title {
		display: inline-flex;
		align-items: center;
		gap: 0.38rem;
		font-size: 0.82rem;
		font-weight: 800;
	}
	.lb-cap-note {
		display: block;
		font-size: 0.72rem;
		color: var(--text-secondary);
		margin-top: 0.15rem;
	}
	.lb-cap-track {
		position: relative;
		height: 7px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--text-muted) 18%, transparent);
		overflow: hidden;
	}
	.lb-cap-fill {
		height: 100%;
		border-radius: inherit;
		background: linear-gradient(90deg, var(--accent), #10b981);
		transition: width 0.35s ease;
	}
	.lb-cap-bar.taper .lb-cap-fill {
		background: linear-gradient(90deg, #f59e0b, #eab308);
	}
	.lb-cap-bar.cap-hit .lb-cap-fill {
		background: #10b981;
	}
	.lb-cap-mark {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 2px;
		background: color-mix(in srgb, var(--text-primary) 35%, transparent);
	}
	.lb-toolbar {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.75rem;
		flex-wrap: wrap;
		order: -9;
	}
	.lb-metrics {
		display: flex;
		flex-wrap: wrap;
		gap: 0.42rem;
		order: -8;
	}
	.lb-pill {
		padding: 0.38rem 0.78rem;
		border-radius: 999px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-panel);
		color: var(--text-secondary);
		font-size: 0.74rem;
		font-weight: 700;
		font-family: inherit;
		cursor: pointer;
	}
	.lb-pill.active {
		background: color-mix(in srgb, var(--accent) 16%, var(--surface-panel));
		color: var(--accent);
		border-color: color-mix(in srgb, var(--accent) 50%, var(--border-subtle));
	}
	.lb-podium {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(195px, 1fr));
		gap: 0.9rem;
	}
	.lb-podium-card {
		padding: 1rem 1.1rem;
		border-radius: 18px;
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		gap: 0.35rem;
	}
	.lb-podium-card.rank-1 {
		border-color: color-mix(in srgb, #f59e0b 52%, var(--border-subtle));
	}
	.lb-podium-card.is-me {
		box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 45%, transparent);
	}
	.lb-podium-top {
		width: 100%;
		display: flex;
		justify-content: space-between;
		align-items: center;
	}
	.lb-medal {
		font-size: 1.1rem;
	}
	.lb-rank-num {
		font-size: 0.74rem;
		font-weight: 800;
		color: var(--text-secondary);
	}
	.lb-avatar {
		display: grid;
		place-items: center;
		border-radius: 50%;
		font-weight: 800;
		color: #fff;
		background: linear-gradient(135deg, hsl(var(--hue, 245) 72% 54%), hsl(calc(var(--hue, 245) + 38) 76% 46%));
		flex-shrink: 0;
	}
	.lb-avatar.lg {
		width: 48px;
		height: 48px;
		font-size: 0.95rem;
	}
	.lb-avatar.sm {
		width: 32px;
		height: 32px;
		font-size: 0.7rem;
	}
	.lb-podium-card h3 {
		margin: 0.15rem 0 0;
		font-size: 0.94rem;
		font-weight: 800;
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		flex-wrap: wrap;
		justify-content: center;
	}
	.lb-podium-val {
		margin: 0;
		font-size: 1.25rem;
		font-weight: 850;
		color: var(--accent);
	}
	.lb-podium-meta {
		display: flex;
		gap: 0.75rem;
		font-size: 0.72rem;
		color: var(--text-secondary);
	}
	.lb-podium-meta span {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
	}
	.lb-table-wrap {
		border-radius: 18px;
		padding: 0.45rem 0;
		overflow: hidden;
	}
	.lb-table-head,
	.lb-row {
		display: grid;
		grid-template-columns: 62px minmax(0, 1.8fr) 128px 92px 76px 110px;
		align-items: center;
		gap: 0.7rem;
		padding: 0.68rem 1rem;
	}
	.lb-table-head {
		font-size: 0.68rem;
		font-weight: 800;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: var(--text-muted);
		border-bottom: 1px solid var(--border-subtle);
	}
	.lb-row {
		border-bottom: 1px solid color-mix(in srgb, var(--border-subtle) 55%, transparent);
		font-size: 0.82rem;
	}
	.lb-row:last-child {
		border-bottom: none;
	}
	.lb-row.is-me {
		background: color-mix(in srgb, var(--accent) 10%, transparent);
	}
	.lb-row.clickable {
		cursor: pointer;
	}
	.lb-row.clickable:hover {
		background: color-mix(in srgb, var(--accent) 7%, transparent);
	}
	.lb-challenges {
		padding: 0.95rem 1.05rem;
		border-radius: 16px;
		display: flex;
		flex-direction: column;
		gap: 0.72rem;
		order: 6;
	}
	.ch-head {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.6rem;
	}
	.ch-head h3 {
		margin: 0.1rem 0 0;
		font-size: 0.98rem;
		font-weight: 850;
	}
	.ch-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(195px, 1fr));
		gap: 0.65rem;
	}
	.ch-card {
		padding: 0.72rem 0.82rem;
		border-radius: 13px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
	}
	.ch-card.done {
		border-color: color-mix(in srgb, #10b981 48%, var(--border-subtle));
		background: color-mix(in srgb, #10b981 8%, var(--surface-subtle));
	}
	.ch-top {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		font-size: 0.8rem;
	}
	.ch-badge {
		margin-left: auto;
		font-size: 0.6rem;
		font-weight: 800;
		padding: 0.1rem 0.42rem;
		border-radius: 999px;
		background: rgba(16, 185, 129, 0.2);
		color: color-mix(in srgb, #10b981 88%, var(--text-primary));
	}
	.ch-card small {
		font-size: 0.7rem;
		color: var(--text-secondary);
		line-height: 1.35;
	}
	.ch-track {
		height: 5px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--text-muted) 18%, transparent);
		overflow: hidden;
		margin-top: 0.15rem;
	}
	.ch-track i {
		display: block;
		height: 100%;
		border-radius: inherit;
		background: linear-gradient(90deg, var(--accent), #10b981);
	}
	.ch-num {
		font-size: 0.68rem;
		font-weight: 750;
		color: var(--text-muted);
	}
	.lb-col-rank {
		font-weight: 800;
		color: var(--text-secondary);
	}
	.lb-col-user {
		display: flex;
		align-items: center;
		gap: 0.65rem;
		min-width: 0;
	}
	.lb-user-text {
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.lb-user-text b {
		font-weight: 750;
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.lb-user-text small {
		font-size: 0.68rem;
		color: var(--text-muted);
	}
	.lb-verified-badge {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		color: color-mix(in srgb, #10b981 82%, var(--text-primary));
		font-weight: 700;
		font-size: 0.76rem;
	}
	.lb-manual-badge {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		color: color-mix(in srgb, #f59e0b 84%, var(--text-primary));
		font-weight: 700;
		font-size: 0.76rem;
	}
	.lb-prestige {
		font-size: 0.66rem;
		padding: 0.05rem 0.32rem;
		border-radius: 999px;
		background: color-mix(in srgb, #f59e0b 18%, transparent);
		color: color-mix(in srgb, #f59e0b 90%, var(--text-primary));
	}
	.lb-you-tag {
		font-size: 0.6rem;
		font-weight: 800;
		padding: 0.05rem 0.36rem;
		border-radius: 999px;
		background: var(--accent);
		color: var(--accent-contrast, #fff);
	}
	.lb-col-primary {
		font-weight: 850;
		color: var(--text-primary);
	}
	.right {
		text-align: right;
	}
	.lb-guest-banner {
		display: flex;
		align-items: center;
		gap: 0.55rem;
		padding: 0.72rem 1rem;
		border-radius: 14px;
		font-size: 0.78rem;
		color: var(--text-secondary);
		order: -7;
	}
	.lb-guest-banner.warn {
		border-color: color-mix(in srgb, #f59e0b 45%, var(--border-subtle));
	}
	.lb-empty {
		padding: 2.2rem 1.4rem;
		border-radius: 18px;
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		gap: 0.55rem;
		color: var(--text-secondary);
	}
	.lb-empty h3 {
		margin: 0.1rem 0 0;
		color: var(--text-primary);
	}
	.lb-empty p {
		margin: 0;
		font-size: 0.82rem;
		max-width: 460px;
	}
	.lb-spinner {
		width: 22px;
		height: 22px;
		border-radius: 50%;
		border: 2px solid color-mix(in srgb, var(--accent) 25%, transparent);
		border-top-color: var(--accent);
		animation: lbSpin 0.7s linear infinite;
	}
	@keyframes lbSpin {
		to { transform: rotate(360deg); }
	}
	.lb-sticky-me {
		position: sticky;
		bottom: 1rem;
		order: 99;
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 0.75rem 1.1rem;
		border-radius: 16px;
		border: 1px solid color-mix(in srgb, var(--accent) 42%, var(--border-subtle));
		background: var(--lg-chrome-bg, var(--surface-panel));
		backdrop-filter: blur(20px) saturate(180%);
		-webkit-backdrop-filter: blur(20px) saturate(180%);
		box-shadow: 0 12px 32px -12px rgba(0, 0, 0, 0.35);
	}
	.lb-sticky-left {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}
	.lb-sticky-left small {
		display: block;
		font-size: 0.72rem;
		color: var(--text-secondary);
	}
	.lb-sticky-rank {
		font-size: 1.05rem;
		font-weight: 850;
		color: var(--accent);
	}
	.lb-sticky-val {
		font-size: 1.05rem;
		font-weight: 850;
	}
	@media (max-width: 760px) {
		.hide-sm {
			display: none;
		}
		.lb-table-head,
		.lb-row {
			grid-template-columns: 48px minmax(0, 1fr) 92px;
		}
	}
</style>
