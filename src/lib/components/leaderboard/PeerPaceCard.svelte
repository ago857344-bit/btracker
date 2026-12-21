<script lang="ts">
	import { computePeerPace, buildWeeklyDigestText } from '$lib/state/challenges';
	import { formatVerifiedDuration, type LeaderboardRow } from '$lib/state/leaderboard';
	import { celebration } from '$lib/stores/tracker';
	import NavIcon from '$lib/components/NavIcon.svelte';

	export let rows: LeaderboardRow[] = [];
	export let weekStart = '';
	export let myFocusMins = 0;
	export let myQuestions = 0;
	export let myElo = 0;

	$: pace = computePeerPace(rows);
	$: mvp = [...rows].sort(
		(a, b) => b.active_days - a.active_days || b.verified_focus_mins - a.verified_focus_mins
	)[0] ?? null;
	$: focusLeader = [...rows].sort((a, b) => b.verified_focus_mins - a.verified_focus_mins)[0] ?? null;

	function pctBar(val: number, ref: number) {
		return Math.min(100, Math.round((val / Math.max(1, ref)) * 100));
	}

	async function copyDigest() {
		try {
			await navigator.clipboard.writeText(buildWeeklyDigestText(weekStart || 'Current Week', rows));
			celebration.set('Weekly leaderboard digest copied!');
		} catch {
			celebration.set('Could not access clipboard.');
		}
	}
</script>

{#if rows.length > 0}
	<div class="social-grid">
		<div class="panel s-card">
			<div class="s-head">
				<div>
					<span class="s-eyebrow">Anonymous Benchmarks</span>
					<h3>Peer Pace</h3>
				</div>
				<small>{pace.sampleSize} active</small>
			</div>

			<div class="pace-rows tabular-nums">
				<div class="pace-item">
					<div class="pace-meta">
						<span>Verified Focus</span>
						<b>You {formatVerifiedDuration(myFocusMins)} · Median {formatVerifiedDuration(pace.medianFocusMins)}</b>
					</div>
					<div class="pace-track">
						<i class="me" style="width: {pctBar(myFocusMins, Math.max(pace.p75FocusMins, myFocusMins, 60))}%"></i>
						<span class="mark" style="left: {pctBar(pace.medianFocusMins, Math.max(pace.p75FocusMins, myFocusMins, 60))}%" title="Group median"></span>
					</div>
				</div>

				<div class="pace-item">
					<div class="pace-meta">
						<span>Questions</span>
						<b>You {myQuestions} · Median {pace.medianQuestions}</b>
					</div>
					<div class="pace-track">
						<i class="me" style="width: {pctBar(myQuestions, Math.max(pace.p75Questions, myQuestions, 30))}%"></i>
						<span class="mark" style="left: {pctBar(pace.medianQuestions, Math.max(pace.p75Questions, myQuestions, 30))}%" title="Group median"></span>
					</div>
				</div>

				<div class="pace-item">
					<div class="pace-meta">
						<span>Avg Elo</span>
						<b>You {Math.round(myElo)} · Top 25% {pace.p75Elo}</b>
					</div>
					<div class="pace-track">
						<i class="me" style="width: {pctBar(myElo, Math.max(pace.p75Elo, myElo, 600))}%"></i>
						<span class="mark" style="left: {pctBar(pace.medianElo, Math.max(pace.p75Elo, myElo, 600))}%" title="Group median"></span>
					</div>
				</div>
			</div>
		</div>

		<div class="panel s-card">
			<div class="s-head">
				<div>
					<span class="s-eyebrow">Week of {weekStart || 'Now'}</span>
					<h3>Weekly Digest</h3>
				</div>
				<button type="button" class="digest-btn" on:click={copyDigest}>
					<NavIcon name="share" size={12} /> Share
				</button>
			</div>

			<div class="digest-highlights">
				<div class="dg-row">
					<span class="dg-ic">👑</span>
					<div>
						<small>Podium Leader</small>
						<b>{rows[0].display_name} · {Math.round(rows[0].metric_value)} pts</b>
					</div>
				</div>
				{#if mvp}
					<div class="dg-row">
						<span class="dg-ic">🔥</span>
						<div>
							<small>Consistency MVP</small>
							<b>{mvp.display_name} · {mvp.active_days}d active</b>
						</div>
					</div>
				{/if}
				{#if focusLeader}
					<div class="dg-row">
						<span class="dg-ic">⏱️</span>
						<div>
							<small>Focus Leader</small>
							<b>{focusLeader.display_name} · {formatVerifiedDuration(focusLeader.verified_focus_mins)}</b>
						</div>
					</div>
				{/if}
			</div>
		</div>
	</div>
{/if}

<style>
	.social-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
		gap: 0.9rem;
		order: -5;
	}
	.s-card {
		padding: 0.95rem 1.05rem;
		border-radius: 16px;
		display: flex;
		flex-direction: column;
		gap: 0.72rem;
	}
	.s-head {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 0.5rem;
	}
	.s-eyebrow {
		font-size: 0.62rem;
		font-weight: 800;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--accent);
	}
	.s-head h3 {
		margin: 0.1rem 0 0;
		font-size: 0.98rem;
		font-weight: 850;
	}
	.s-head small {
		font-size: 0.7rem;
		color: var(--text-muted);
	}
	.pace-rows {
		display: grid;
		gap: 0.58rem;
	}
	.pace-meta {
		display: flex;
		justify-content: space-between;
		gap: 0.5rem;
		font-size: 0.72rem;
		color: var(--text-secondary);
		margin-bottom: 0.22rem;
	}
	.pace-meta b {
		color: var(--text-primary);
		font-weight: 700;
	}
	.pace-track {
		position: relative;
		height: 7px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--text-muted) 18%, transparent);
		overflow: visible;
	}
	.pace-track i.me {
		display: block;
		height: 100%;
		border-radius: inherit;
		background: linear-gradient(90deg, var(--accent), #10b981);
	}
	.pace-track .mark {
		position: absolute;
		top: -2px;
		bottom: -2px;
		width: 2px;
		border-radius: 2px;
		background: var(--text-primary);
		opacity: 0.65;
	}
	.digest-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		padding: 0.32rem 0.65rem;
		border-radius: 999px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
		color: var(--text-primary);
		font-size: 0.7rem;
		font-weight: 750;
		cursor: pointer;
	}
	.digest-highlights {
		display: grid;
		gap: 0.48rem;
	}
	.dg-row {
		display: flex;
		align-items: center;
		gap: 0.62rem;
		padding: 0.5rem 0.65rem;
		border-radius: 11px;
		background: var(--surface-subtle);
	}
	.dg-ic {
		font-size: 1.05rem;
	}
	.dg-row small {
		display: block;
		font-size: 0.64rem;
		color: var(--text-muted);
		text-transform: uppercase;
		font-weight: 700;
	}
	.dg-row b {
		display: block;
		font-size: 0.78rem;
		color: var(--text-primary);
	}
</style>
