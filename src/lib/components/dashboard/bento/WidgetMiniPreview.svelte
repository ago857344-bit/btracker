<script context="module" lang="ts">
	export type WidgetPreviewSize = '1x1' | '2x1' | '2x2';
</script>

<script lang="ts">
	export let type: string;
	export let size: WidgetPreviewSize = '1x1';
</script>

<div class="mini-preview size-{size}" aria-hidden="true">
	{#if type === 'daily-progress'}
		<div class="mp-row mp-center">
			<svg class="mp-ring" viewBox="0 0 36 36">
				<circle cx="18" cy="18" r="14" class="ring-track" />
				<circle cx="18" cy="18" r="14" class="ring-fill" stroke-dasharray="64 88" />
			</svg>
			<div class="mp-stack">
				<span class="mp-stat">34 / 50 Qs</span>
				<span class="mp-sub">3.2h focus · 6d</span>
				{#if size !== '1x1'}
					<div class="mp-bar"><i style="width: 68%"></i></div>
				{/if}
			</div>
		</div>
	{:else if type === 'quote'}
		<div class="mp-quote">
			<span class="mp-quote-mark">“</span>
			<span class="mp-line w-90"></span>
			<span class="mp-line w-65"></span>
			{#if size === '2x2'}
				<span class="mp-line w-45"></span>
			{/if}
			<span class="mp-pill-sm">— Exam Grit</span>
		</div>
	{:else if type === 'weekly-standing'}
		<div class="mp-bars">
			{#each [38, 64, 52, 86, 70, 94, 62] as h, idx}
				<span class="mp-bar-col" class:peak={idx === 5} style="height: {size === '2x2' ? h : Math.max(24, h * 0.85)}%"></span>
			{/each}
		</div>
	{:else if type === 'new-target'}
		<div class="mp-target">
			<span class="mp-num">48d</span>
			<span class="mp-sub">JEE Advanced</span>
			{#if size !== '1x1'}
				<div class="mp-chip-row">
					<span class="mp-chip">Syllabus 74%</span>
					<span class="mp-chip accent">On pace</span>
				</div>
			{/if}
		</div>
	{:else if type === 'due-homework' || type === 'up-next'}
		<div class="mp-list">
			<div class="mp-list-row"><i class="mp-dot accent"></i><span class="mp-line w-75"></span></div>
			<div class="mp-list-row"><i class="mp-dot"></i><span class="mp-line w-60"></span></div>
			{#if size !== '1x1'}
				<div class="mp-list-row"><i class="mp-dot"></i><span class="mp-line w-85"></span></div>
			{/if}
			{#if size === '2x2'}
				<div class="mp-list-row"><i class="mp-dot accent"></i><span class="mp-line w-55"></span></div>
			{/if}
		</div>
	{:else if type === 'subjects'}
		<div class="mp-subjects">
			<div class="mp-sub-row"><span>P</span><div class="mp-bar"><i style="width: 78%"></i></div></div>
			<div class="mp-sub-row"><span>C</span><div class="mp-bar"><i style="width: 64%"></i></div></div>
			<div class="mp-sub-row"><span>M</span><div class="mp-bar"><i style="width: 85%"></i></div></div>
		</div>
	{:else if type === 'standing'}
		<div class="mp-standing">
			<span class="mp-badge-accent">GOLD II</span>
			<span class="mp-num-sm">1,240 Elo</span>
			{#if size !== '1x1'}
				<span class="mp-sub">+32 this week</span>
			{/if}
		</div>
	{:else if type === 'coaching-schedule'}
		<div class="mp-schedule">
			<div class="mp-slot"><span class="mp-time">09:00</span><span class="mp-line w-65"></span></div>
			<div class="mp-slot active"><span class="mp-time">11:30</span><span class="mp-line w-75"></span></div>
			{#if size !== '1x1'}
				<div class="mp-slot"><span class="mp-time">15:00</span><span class="mp-line w-55"></span></div>
			{/if}
		</div>
	{:else if type === 'brain-dump'}
		<div class="mp-notes">
			<span class="mp-line w-85"></span>
			<span class="mp-line w-70"></span>
			<span class="mp-line w-90"></span>
			{#if size === '2x2'}
				<span class="mp-line w-50"></span>
			{/if}
		</div>
	{:else if type === 'revision-due'}
		<div class="mp-list">
			<div class="mp-list-row"><span class="mp-chip warn">Due</span><span class="mp-line w-65"></span></div>
			<div class="mp-list-row"><span class="mp-chip accent">Mock</span><span class="mp-line w-55"></span></div>
			{#if size === '2x2'}
				<div class="mp-list-row"><span class="mp-chip">FSRS</span><span class="mp-line w-75"></span></div>
			{/if}
		</div>
	{:else if type === 'activity'}
		<div class="mp-timeline">
			<div class="mp-tl-item"><i class="mp-dot accent"></i><span class="mp-line w-80"></span></div>
			<div class="mp-tl-item"><i class="mp-dot"></i><span class="mp-line w-65"></span></div>
			{#if size !== '1x1'}
				<div class="mp-tl-item"><i class="mp-dot accent"></i><span class="mp-line w-75"></span></div>
			{/if}
		</div>
	{:else if type === 'yearly-heatmap'}
		<div class="mp-heat">
			{#each Array(size === '1x1' ? 20 : size === '2x1' ? 32 : 48) as _, idx}
				<span class="mp-cell l-{(idx * 7 + (idx % 3)) % 5}"></span>
			{/each}
		</div>
	{:else if type === 'leaderboard-rank'}
		<div class="mp-list">
			<div class="mp-list-row">
				<span class="mp-chip accent">#1</span>
				<span class="mp-line w-65"></span>
			</div>
			<div class="mp-list-row">
				<span class="mp-chip">#2</span>
				<span class="mp-line w-55"></span>
			</div>
			{#if size !== '1x1'}
				<div class="mp-bar"><i style="width: 62%"></i></div>
			{/if}
		</div>
	{:else}
		<!-- custom-card -->
		<div class="mp-custom">
			<div class="mp-custom-head"><i class="mp-dot accent"></i><span class="mp-line w-60"></span></div>
			<div class="mp-custom-grid">
				<span class="mp-tile"></span>
				<span class="mp-tile accent"></span>
				{#if size !== '1x1'}
					<span class="mp-tile"></span>
				{/if}
			</div>
		</div>
	{/if}
</div>

<style>
	.mini-preview {
		display: flex;
		flex-direction: column;
		justify-content: center;
		width: 100%;
		min-height: 62px;
		padding: 0.55rem 0.6rem;
		border-radius: 10px;
		border: 1px solid color-mix(in srgb, var(--border-subtle) 85%, transparent);
		background: color-mix(in srgb, var(--surface-canvas, var(--surface-subtle)) 68%, transparent);
		overflow: hidden;
		transition: min-height 0.16s ease;
	}
	.mini-preview.size-2x1 {
		min-height: 70px;
	}
	.mini-preview.size-2x2 {
		min-height: 92px;
	}
	.mp-row {
		display: flex;
		align-items: center;
		gap: 0.55rem;
	}
	.mp-stack,
	.mp-quote,
	.mp-target,
	.mp-list,
	.mp-subjects,
	.mp-standing,
	.mp-schedule,
	.mp-notes,
	.mp-timeline,
	.mp-custom {
		display: flex;
		flex-direction: column;
		gap: 0.28rem;
		width: 100%;
		min-width: 0;
	}
	.mp-ring {
		width: 32px;
		height: 32px;
		flex: 0 0 32px;
		transform: rotate(-90deg);
	}
	.ring-track {
		fill: none;
		stroke: color-mix(in srgb, var(--border-subtle) 80%, transparent);
		stroke-width: 4;
	}
	.ring-fill {
		fill: none;
		stroke: var(--accent);
		stroke-width: 4;
		stroke-linecap: round;
	}
	.mp-stat {
		font-size: 0.7rem;
		font-weight: 800;
		color: var(--text-primary);
		line-height: 1.1;
	}
	.mp-sub {
		font-size: 0.58rem;
		color: var(--text-secondary);
		line-height: 1.1;
	}
	.mp-bar {
		flex: 1;
		height: 5px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--border-subtle) 75%, transparent);
		overflow: hidden;
	}
	.mp-bar i {
		display: block;
		height: 100%;
		border-radius: 999px;
		background: var(--accent);
	}
	.mp-quote-mark {
		font-size: 0.9rem;
		font-weight: 900;
		line-height: 0.7;
		color: var(--accent);
	}
	.mp-pill-sm {
		align-self: flex-start;
		font-size: 0.54rem;
		font-weight: 700;
		color: var(--text-secondary);
	}
	.mp-line {
		display: block;
		height: 5px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--text-secondary) 26%, transparent);
	}
	.mp-line.w-90 { width: 90%; }
	.mp-line.w-85 { width: 85%; }
	.mp-line.w-80 { width: 80%; }
	.mp-line.w-75 { width: 75%; }
	.mp-line.w-70 { width: 70%; }
	.mp-line.w-65 { width: 65%; }
	.mp-line.w-60 { width: 60%; }
	.mp-line.w-55 { width: 55%; }
	.mp-line.w-50 { width: 50%; }
	.mp-line.w-45 { width: 45%; }

	.mp-bars {
		display: flex;
		align-items: flex-end;
		gap: 0.25rem;
		height: 44px;
		padding-top: 0.2rem;
	}
	.mini-preview.size-2x2 .mp-bars {
		height: 62px;
	}
	.mp-bar-col {
		flex: 1;
		border-radius: 4px 4px 2px 2px;
		background: color-mix(in srgb, var(--accent) 36%, var(--surface-subtle));
	}
	.mp-bar-col.peak {
		background: var(--accent);
	}
	.mp-num {
		font-size: 1.05rem;
		font-weight: 900;
		letter-spacing: -0.03em;
		color: var(--accent);
		line-height: 1;
	}
	.mp-num-sm {
		font-size: 0.82rem;
		font-weight: 850;
		color: var(--text-primary);
		line-height: 1.1;
	}
	.mp-badge-accent {
		align-self: flex-start;
		padding: 0.1rem 0.38rem;
		border-radius: 999px;
		font-size: 0.54rem;
		font-weight: 800;
		background: color-mix(in srgb, var(--accent) 18%, transparent);
		color: var(--accent);
	}
	.mp-chip-row {
		display: flex;
		gap: 0.25rem;
		flex-wrap: wrap;
	}
	.mp-chip {
		padding: 0.08rem 0.34rem;
		border-radius: 999px;
		font-size: 0.52rem;
		font-weight: 750;
		border: 1px solid var(--border-subtle);
		color: var(--text-secondary);
		background: var(--surface-panel);
	}
	.mp-chip.accent {
		border-color: color-mix(in srgb, var(--accent) 45%, transparent);
		color: var(--accent);
		background: color-mix(in srgb, var(--accent) 12%, transparent);
	}
	.mp-chip.warn {
		border-color: rgba(245, 158, 11, 0.45);
		color: #f59e0b;
		background: rgba(245, 158, 11, 0.12);
	}
	.mp-list-row,
	.mp-tl-item,
	.mp-slot,
	.mp-sub-row,
	.mp-custom-head {
		display: flex;
		align-items: center;
		gap: 0.35rem;
	}
	.mp-sub-row span {
		font-size: 0.56rem;
		font-weight: 800;
		color: var(--text-secondary);
		width: 10px;
	}
	.mp-dot {
		width: 6px;
		height: 6px;
		border-radius: 999px;
		flex: 0 0 6px;
		background: color-mix(in srgb, var(--text-secondary) 45%, transparent);
	}
	.mp-dot.accent {
		background: var(--accent);
	}
	.mp-slot {
		padding: 0.16rem 0.32rem;
		border-radius: 6px;
		background: color-mix(in srgb, var(--surface-panel) 75%, transparent);
	}
	.mp-slot.active {
		border-left: 2px solid var(--accent);
		background: color-mix(in srgb, var(--accent) 10%, transparent);
	}
	.mp-time {
		font-size: 0.52rem;
		font-weight: 800;
		color: var(--text-secondary);
	}
	.mp-heat {
		display: grid;
		grid-template-columns: repeat(8, 1fr);
		gap: 2px;
	}
	.mini-preview.size-1x1 .mp-heat {
		grid-template-columns: repeat(5, 1fr);
	}
	.mp-cell {
		aspect-ratio: 1;
		border-radius: 2px;
		background: color-mix(in srgb, var(--border-subtle) 65%, transparent);
	}
	.mp-cell.l-1 { background: color-mix(in srgb, var(--accent) 22%, transparent); }
	.mp-cell.l-2 { background: color-mix(in srgb, var(--accent) 44%, transparent); }
	.mp-cell.l-3 { background: color-mix(in srgb, var(--accent) 68%, transparent); }
	.mp-cell.l-4 { background: var(--accent); }

	.mp-custom-grid {
		display: grid;
		grid-template-columns: repeat(2, 1fr);
		gap: 0.25rem;
	}
	.mini-preview.size-2x1 .mp-custom-grid,
	.mini-preview.size-2x2 .mp-custom-grid {
		grid-template-columns: repeat(3, 1fr);
	}
	.mp-tile {
		height: 18px;
		border-radius: 5px;
		border: 1px solid var(--border-subtle);
		background: color-mix(in srgb, var(--surface-panel) 80%, transparent);
	}
	.mp-tile.accent {
		border-color: color-mix(in srgb, var(--accent) 45%, transparent);
		background: color-mix(in srgb, var(--accent) 14%, transparent);
	}
</style>
