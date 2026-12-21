<script lang="ts">
	import { onMount } from 'svelte';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import { currentUser } from '$lib/stores/auth';
	import { fetchLeaderboard } from '$lib/services/leaderboard';
	import {
		HEALTHY_FOCUS_CAP_MINS,
		HEALTHY_FOCUS_FULL_MINS,
		MIN_ACTIVE_DAYS_7D,
		formatVerifiedDuration,
		type LeaderboardPayload
	} from '$lib/state/leaderboard';

	let loading = true;
	let payload: LeaderboardPayload | null = null;
	let error = '';
	let mounted = false;
	let lastUid: string | null | undefined = undefined;
	let loadSeq = 0;

	$: authUid = $currentUser?.id ?? null;
	$: if (mounted && lastUid !== undefined && authUid !== lastUid) {
		lastUid = authUid;
		if (authUid) {
			void loadWidget(true);
		} else {
			payload = null;
			error = '';
			loading = false;
		}
	}

	$: rows = payload?.rows ?? [];
	$: meRow = rows.find((r) => r.is_me) ?? null;
	$: above = meRow && meRow.rank > 1 ? rows.find((r) => r.rank === meRow.rank - 1) ?? null : null;
	$: below = meRow ? rows.find((r) => r.rank === meRow.rank + 1) ?? null : null;
	$: todayMins = payload?.me?.today_verified_mins ?? meRow?.today_verified_mins ?? 0;
	$: capPct = Math.min(100, Math.round((todayMins / HEALTHY_FOCUS_CAP_MINS) * 100));
	$: capHit = todayMins >= HEALTHY_FOCUS_CAP_MINS;
	$: taper = todayMins >= HEALTHY_FOCUS_FULL_MINS && !capHit;

	async function loadWidget(force = false) {
		const seq = ++loadSeq;
		loading = true;
		const res = await fetchLeaderboard('overall', 'week', 'score', force);
		if (seq !== loadSeq) return;
		payload = res.data;
		error = res.error ?? '';
		loading = false;
	}

	onMount(() => {
		mounted = true;
		lastUid = authUid;
		if (authUid) void loadWidget();
		else loading = false;
	});
</script>

<div class="lb-widget">
	{#if !$currentUser}
		<div class="lb-w-empty">
			<NavIcon name="trophy" size={18} />
			<p>Sign in to see your weekly rank &amp; verified focus credit.</p>
			<a href="/leaderboard" class="lb-w-link">Preview board →</a>
		</div>
	{:else if loading && !payload}
		<p class="lb-w-muted">Loading rankings…</p>
	{:else if error && !payload}
		<div class="lb-w-empty">
			<p class="lb-w-muted">Leaderboard unavailable</p>
			<a href="/leaderboard" class="lb-w-link">Open Leaderboard →</a>
		</div>
	{:else if meRow}
		<div class="lb-w-top">
			<div>
				<span class="lb-w-rank tabular-nums">#{meRow.rank}</span>
				<small>of {payload?.total_players ?? rows.length} this week</small>
			</div>
			<strong class="tabular-nums">{meRow.metric_value} pts</strong>
		</div>

		<p class="lb-w-gap tabular-nums">
			{#if above}
				{Math.max(0, above.metric_value - meRow.metric_value)} pts to #{above.rank} ({above.display_name})
			{:else}
				Leading this week’s board
			{/if}
		</p>

		<div class="lb-w-neighbors">
			{#each [above, meRow, below].filter((x) => Boolean(x)) as row (row?.user_id)}
				{#if row}
					<div class="lb-w-row" class:is-me={row.is_me}>
						<span class="tabular-nums">#{row.rank}</span>
						<span class="name">{row.display_name}{row.is_me ? ' (You)' : ''}</span>
						<span class="tabular-nums">{row.metric_value}</span>
					</div>
				{/if}
			{/each}
		</div>

		<div class="lb-w-cap">
			<div class="lb-w-cap-meta tabular-nums">
				<span><NavIcon name="check-circle" size={11} /> Verified today</span>
				<span>{formatVerifiedDuration(todayMins)} / 10h</span>
			</div>
			<div class="lb-w-track">
				<div class="lb-w-fill" class:taper class:cap-hit={capHit} style="width: {capPct}%"></div>
			</div>
		</div>

		<a href="/leaderboard" class="lb-w-link">View full leaderboard →</a>
	{:else}
		<div class="lb-w-empty">
			<NavIcon name="shield" size={18} />
			<p>
				{#if payload?.me?.show_on_leaderboard === false}
					Ghost Mode is on — hidden from rankings.
				{:else if typeof payload?.me?.recent_active_days === 'number' && payload.me.recent_active_days < MIN_ACTIVE_DAYS_7D}
					Active {payload.me.recent_active_days}/{MIN_ACTIVE_DAYS_7D} days in the past 7 days — study {MIN_ACTIVE_DAYS_7D - payload.me.recent_active_days} more {MIN_ACTIVE_DAYS_7D - payload.me.recent_active_days === 1 ? 'day' : 'days'} to appear on the board.
				{:else}
					Start a focus session or solve questions to get ranked.
				{/if}
			</p>
			<a href="/leaderboard" class="lb-w-link">Open Leaderboard →</a>
		</div>
	{/if}
</div>

<style>
	.lb-widget {
		display: flex;
		flex-direction: column;
		gap: 0.55rem;
		min-width: 0;
		height: 100%;
	}
	.lb-w-top {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 0.5rem;
	}
	.lb-w-rank {
		font-size: 1.55rem;
		font-weight: 850;
		color: var(--accent);
		margin-right: 0.35rem;
	}
	.lb-w-top small {
		font-size: 0.72rem;
		color: var(--text-muted);
	}
	.lb-w-gap {
		margin: 0;
		font-size: 0.74rem;
		color: var(--text-secondary);
	}
	.lb-w-neighbors {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}
	.lb-w-row {
		display: grid;
		grid-template-columns: 34px minmax(0, 1fr) auto;
		align-items: center;
		gap: 0.45rem;
		padding: 0.26rem 0.48rem;
		border-radius: 8px;
		font-size: 0.74rem;
		color: var(--text-secondary);
	}
	.lb-w-row.is-me {
		background: color-mix(in srgb, var(--accent) 12%, transparent);
		color: var(--text-primary);
		font-weight: 750;
	}
	.lb-w-row .name {
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.lb-w-cap {
		display: flex;
		flex-direction: column;
		gap: 0.24rem;
		margin-top: auto;
	}
	.lb-w-cap-meta {
		display: flex;
		justify-content: space-between;
		font-size: 0.68rem;
		color: var(--text-muted);
	}
	.lb-w-cap-meta span {
		display: inline-flex;
		align-items: center;
		gap: 0.22rem;
	}
	.lb-w-track {
		height: 5px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--text-muted) 18%, transparent);
		overflow: hidden;
	}
	.lb-w-fill {
		height: 100%;
		border-radius: inherit;
		background: linear-gradient(90deg, var(--accent), #10b981);
	}
	.lb-w-fill.taper {
		background: linear-gradient(90deg, #f59e0b, #eab308);
	}
	.lb-w-fill.cap-hit {
		background: #10b981;
	}
	.lb-w-empty {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		color: var(--text-secondary);
		font-size: 0.76rem;
		margin: auto 0;
	}
	.lb-w-empty p,
	.lb-w-muted {
		margin: 0;
		font-size: 0.74rem;
		color: var(--text-secondary);
	}
	.lb-w-link {
		font-size: 0.72rem;
		font-weight: 750;
		color: var(--accent);
		text-decoration: none;
		align-self: flex-start;
	}
	.lb-w-link:hover {
		text-decoration: underline;
	}
</style>
