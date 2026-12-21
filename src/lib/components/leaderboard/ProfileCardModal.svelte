<script lang="ts">
	import Modal from '$lib/components/ui/Modal.svelte';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import { avatarHue, formatVerifiedDuration, initialsOf, type LeaderboardRow } from '$lib/state/leaderboard';
	import { getEloRank } from '$lib/state/gamification';
	import { celebration } from '$lib/stores/tracker';
	import { SITE_HOST } from '$lib/seo';

	export let open = false;
	export let row: LeaderboardRow | null = null;
	export let workspaceLabel = 'Custom';
	export let challengeBadges: string[] = [];

	$: hue = row ? avatarHue(row.avatar_seed || row.display_name) : 245;
	$: tier = row ? getEloRank(row.avg_elo || 300) : null;

	async function copySummary() {
		if (!row) return;
		const text = [
			`${row.display_name} · BTracker Study Card`,
			`Rank #${row.rank} | Level ${row.level}${row.prestige_count > 0 ? ` (★${row.prestige_count})` : ''}`,
			`Elo: ${Math.round(row.avg_elo)} (${tier?.name ?? 'Aspirant'})`,
			`Verified Focus: ${formatVerifiedDuration(row.verified_focus_mins)} · ${row.questions} Qs · Best Streak: ${row.best_streak}d`,
			challengeBadges.length ? `Weekly Badges: ${challengeBadges.join(', ')}` : ''
		]
			.filter(Boolean)
			.join('\n');
		try {
			await navigator.clipboard.writeText(text);
			celebration.set('Profile card summary copied!');
		} catch {
			celebration.set('Could not access clipboard.');
		}
	}

	function drawRoundRect(
		ctx: CanvasRenderingContext2D,
		x: number,
		y: number,
		w: number,
		h: number,
		r: number
	) {
		ctx.beginPath();
		if (typeof ctx.roundRect === 'function') {
			ctx.roundRect(x, y, w, h, r);
			return;
		}
		ctx.moveTo(x + r, y);
		ctx.lineTo(x + w - r, y);
		ctx.quadraticCurveTo(x + w, y, x + w, y + r);
		ctx.lineTo(x + w, y + h - r);
		ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
		ctx.lineTo(x + r, y + h);
		ctx.quadraticCurveTo(x, y + h, x, y + h - r);
		ctx.lineTo(x, y + r);
		ctx.quadraticCurveTo(x, y, x + r, y);
		ctx.closePath();
	}

	function downloadCardPng() {
		if (!row) return;
		const canvas = document.createElement('canvas');
		canvas.width = 760;
		canvas.height = 440;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;

		const grad = ctx.createLinearGradient(0, 0, 760, 440);
		grad.addColorStop(0, `hsl(${hue}, 65%, 24%)`);
		grad.addColorStop(1, `hsl(${(hue + 48) % 360}, 70%, 14%)`);
		ctx.fillStyle = grad;
		ctx.fillRect(0, 0, 760, 440);

		ctx.fillStyle = 'rgba(255,255,255,0.08)';
		drawRoundRect(ctx, 28, 28, 704, 384, 28);
		ctx.fill();
		ctx.strokeStyle = 'rgba(255,255,255,0.18)';
		ctx.lineWidth = 2;
		ctx.stroke();

		// Avatar circle
		const avGrad = ctx.createLinearGradient(56, 56, 152, 152);
		avGrad.addColorStop(0, `hsl(${hue}, 78%, 58%)`);
		avGrad.addColorStop(1, `hsl(${(hue + 40) % 360}, 80%, 48%)`);
		ctx.fillStyle = avGrad;
		ctx.beginPath();
		ctx.arc(108, 108, 46, 0, Math.PI * 2);
		ctx.fill();
		ctx.fillStyle = '#fff';
		ctx.font = '800 32px system-ui, -apple-system, sans-serif';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.fillText(initialsOf(row.display_name), 108, 110);

		// Name & meta
		ctx.textAlign = 'left';
		ctx.textBaseline = 'alphabetic';
		ctx.fillStyle = '#ffffff';
		ctx.font = '800 34px system-ui, -apple-system, sans-serif';
		ctx.fillText(row.display_name, 178, 104);
		ctx.fillStyle = 'rgba(255,255,255,0.78)';
		ctx.font = '600 18px system-ui, -apple-system, sans-serif';
		ctx.fillText(
			row.is_me
				? `Rank #${row.rank} · Lv ${row.level} · ${tier?.name ?? 'Aspirant'} · ${workspaceLabel}`
				: `Rank #${row.rank} · Lv ${row.level} · ${tier?.name ?? 'Aspirant'}`,
			178,
			134
		);

		// 4 stat tiles
		const stats = [
			['BEST STREAK', `${row.best_streak}d`],
			['VERIFIED FOCUS', formatVerifiedDuration(row.verified_focus_mins)],
			['AVG ELO', `${Math.round(row.avg_elo)}`],
			['ACTIVE DAYS', `${row.active_days}/7d`]
		];
		stats.forEach(([label, value], i) => {
			const x = 58 + i * 165;
			const y = 190;
			ctx.fillStyle = 'rgba(255,255,255,0.10)';
			drawRoundRect(ctx, x, y, 150, 108, 18);
			ctx.fill();
			ctx.fillStyle = 'rgba(255,255,255,0.68)';
			ctx.font = '700 12px system-ui, -apple-system, sans-serif';
			ctx.fillText(label, x + 16, y + 32);
			ctx.fillStyle = '#ffffff';
			ctx.font = '800 28px system-ui, -apple-system, sans-serif';
			ctx.fillText(value, x + 16, y + 76);
		});

		ctx.fillStyle = 'rgba(255,255,255,0.65)';
		ctx.font = '600 15px system-ui, -apple-system, sans-serif';
		ctx.fillText(
			challengeBadges.length ? `Badges: ${challengeBadges.join(' · ')}` : 'BTracker · Verified Study Profile',
			60,
			356
		);
		ctx.textAlign = 'right';
		ctx.fillStyle = 'rgba(255,255,255,0.55)';
		ctx.fillText(SITE_HOST, 700, 356);

		const link = document.createElement('a');
		link.download = `btracker-${row.display_name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-card.png`;
		link.href = canvas.toDataURL('image/png');
		link.click();
		celebration.set('Profile card PNG downloaded!');
	}
</script>

<Modal bind:open title="Study Profile Card" width="460px">
	{#if row}
		<div class="duo-card" style="--card-hue: {hue}">
			<div class="duo-hero">
				<div class="duo-avatar">{initialsOf(row.display_name)}</div>
				<div class="duo-id">
					<h3>
						{row.display_name}
						{#if row.prestige_count > 0}<span class="duo-star">★{row.prestige_count}</span>{/if}
					</h3>
					<p>Rank #{row.rank} · Lv {row.level} · {tier?.name ?? 'Aspirant'}</p>
					{#if row.is_me}<span class="duo-preset">{workspaceLabel} workspace</span>{/if}
				</div>
			</div>

			<div class="duo-grid tabular-nums">
				<div class="duo-stat">
					<span>Streak</span>
					<strong>🔥 {row.best_streak}d</strong>
				</div>
				<div class="duo-stat">
					<span>Verified Focus</span>
					<strong>⏱ {formatVerifiedDuration(row.verified_focus_mins)}</strong>
				</div>
				<div class="duo-stat">
					<span>Avg Elo</span>
					<strong>⚡ {Math.round(row.avg_elo)}</strong>
				</div>
				<div class="duo-stat">
					<span>Active This Wk</span>
					<strong>📅 {row.active_days}/7d</strong>
				</div>
			</div>

			<div class="duo-pcm tabular-nums">
				<span>P {Math.round(row.elo_p)}</span>
				<span>C {Math.round(row.elo_c)}</span>
				<span>M {Math.round(row.elo_m)}</span>
			</div>

			{#if challengeBadges.length > 0}
				<div class="duo-badges">
					{#each challengeBadges as b}
						<span>{b}</span>
					{/each}
				</div>
			{/if}
		</div>
	{/if}

	<svelte:fragment slot="footer">
		<button type="button" class="duo-btn" on:click={copySummary}>
			<NavIcon name="copy" size={14} /> Copy Summary
		</button>
		<button type="button" class="duo-btn primary" on:click={downloadCardPng}>
			<NavIcon name="download" size={14} /> Save Card PNG
		</button>
	</svelte:fragment>
</Modal>

<style>
	.duo-card {
		border-radius: 20px;
		padding: 1.25rem;
		background: linear-gradient(
			145deg,
			hsl(var(--card-hue) 58% 22%),
			hsl(calc(var(--card-hue) + 42) 64% 14%)
		);
		color: #fff;
		border: 1px solid rgba(255, 255, 255, 0.16);
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}
	.duo-hero {
		display: flex;
		align-items: center;
		gap: 0.9rem;
	}
	.duo-avatar {
		width: 58px;
		height: 58px;
		border-radius: 50%;
		display: grid;
		place-items: center;
		font-weight: 900;
		font-size: 1.15rem;
		background: linear-gradient(135deg, hsl(var(--card-hue) 78% 58%), hsl(calc(var(--card-hue) + 38) 80% 48%));
		border: 2px solid rgba(255, 255, 255, 0.35);
		flex-shrink: 0;
	}
	.duo-id h3 {
		margin: 0;
		font-size: 1.18rem;
		font-weight: 850;
		display: flex;
		align-items: center;
		gap: 0.35rem;
	}
	.duo-star {
		font-size: 0.7rem;
		padding: 0.08rem 0.38rem;
		border-radius: 999px;
		background: rgba(245, 158, 11, 0.25);
		color: #fcd34d;
	}
	.duo-id p {
		margin: 0.15rem 0 0.35rem;
		font-size: 0.78rem;
		color: rgba(255, 255, 255, 0.78);
	}
	.duo-preset {
		display: inline-block;
		font-size: 0.64rem;
		font-weight: 750;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		padding: 0.16rem 0.48rem;
		border-radius: 999px;
		background: rgba(255, 255, 255, 0.14);
	}
	.duo-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 0.55rem;
	}
	.duo-stat {
		padding: 0.68rem 0.78rem;
		border-radius: 13px;
		background: rgba(255, 255, 255, 0.1);
		display: grid;
		gap: 0.15rem;
	}
	.duo-stat span {
		font-size: 0.66rem;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: rgba(255, 255, 255, 0.7);
		font-weight: 700;
	}
	.duo-stat strong {
		font-size: 1rem;
		font-weight: 850;
	}
	.duo-pcm {
		display: flex;
		justify-content: space-around;
		padding: 0.48rem;
		border-radius: 10px;
		background: rgba(0, 0, 0, 0.22);
		font-size: 0.76rem;
		font-weight: 800;
	}
	.duo-badges {
		display: flex;
		flex-wrap: wrap;
		gap: 0.38rem;
	}
	.duo-badges span {
		font-size: 0.68rem;
		font-weight: 750;
		padding: 0.18rem 0.55rem;
		border-radius: 999px;
		background: rgba(16, 185, 129, 0.22);
		border: 1px solid rgba(52, 211, 153, 0.4);
		color: #a7f3d0;
	}
	.duo-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.38rem;
		height: 40px;
		padding: 0 0.9rem;
		border-radius: 10px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-panel);
		color: var(--text-primary);
		font-size: 0.78rem;
		font-weight: 750;
		cursor: pointer;
	}
	.duo-btn.primary {
		background: var(--accent);
		color: var(--accent-contrast, #fff);
		border-color: transparent;
	}
</style>
