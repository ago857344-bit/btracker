<script lang="ts">
	import Modal from '$lib/components/ui/Modal.svelte';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import { tracker, studySessionOpen, closeStudySession, openQuickLog } from '$lib/stores/tracker';
	import { aiStart } from '$lib/stores/timerState';
	import { SUBJECTS, subjectColor, subjectName } from '$lib/state/subjects';
	import type { TimetablePeriod } from '$lib/types/tracker';
	import { goto } from '$app/navigation';

	let focusDuration = 25;
	let focusSubject: 'P' | 'C' | 'M' = 'P';

	$: dueCardsCount = ($tracker.flashcards || []).filter(
		(c) => (c.nextReviewAt || 0) <= Date.now()
	).length;

	$: todayDayKey = new Date().toLocaleDateString('en-US', { weekday: 'long' });
	$: todayClasses = ($tracker.timetable?.periods || []).filter(
		(p: TimetablePeriod) => (p.day || '').toLowerCase() === todayDayKey.toLowerCase()
	);

	function startFocusSession() {
		closeStudySession();
		aiStart(focusSubject, focusDuration * 60, '', 'timer');
		void goto('/focus');
	}

	function startQuickLog() {
		closeStudySession();
		openQuickLog();
	}

	function startActiveRecall() {
		closeStudySession();
		void goto('/revise');
	}

	function openPlan() {
		closeStudySession();
		void goto('/plan');
	}
</script>

<Modal open={true} title="Start Study Session" width="560px" on:close={closeStudySession}>
	<div class="session-modal-wrap">
		<p class="session-modal-intro">
			Eliminate decision fatigue. Select your study flow and let the environment optimize around you.
		</p>

		<div class="session-modes-grid">
			<!-- Option 1: Deep Focus -->
			<div class="mode-card featured">
				<div class="mode-card-header">
					<div class="mode-icon-box glow-accent">
						<NavIcon name="focus" size={18} />
					</div>
					<div>
						<h3 class="mode-title">Deep Work Focus Block</h3>
						<p class="mode-sub">Distraction-free ambient timer & companion</p>
					</div>
				</div>

				<div class="focus-config">
					<div class="config-row">
						<span class="config-label">Duration:</span>
						<div class="pill-group">
							<button type="button" class="mini-pill" class:active={focusDuration === 25} on:click={() => (focusDuration = 25)}>25m</button>
							<button type="button" class="mini-pill" class:active={focusDuration === 45} on:click={() => (focusDuration = 45)}>45m</button>
							<button type="button" class="mini-pill" class:active={focusDuration === 60} on:click={() => (focusDuration = 60)}>60m</button>
							<button type="button" class="mini-pill" class:active={focusDuration === 90} on:click={() => (focusDuration = 90)}>90m</button>
						</div>
					</div>

					<div class="config-row">
						<span class="config-label">Subject:</span>
						<div class="pill-group">
							{#each SUBJECTS as sub}
								<button
									type="button"
									class="mini-pill"
									class:active={focusSubject === sub.code}
									style="--p-color: {subjectColor(sub.code)}"
									on:click={() => (focusSubject = sub.code as 'P' | 'C' | 'M')}
								>
									{sub.name}
								</button>
							{/each}
						</div>
					</div>
				</div>

				<button type="button" class="mode-cta-primary" on:click={startFocusSession}>
					<NavIcon name="play" size={15} />
					<span>Begin {focusDuration}m {subjectName(focusSubject)} Sprint</span>
				</button>
			</div>

			<!-- Option 2: Rapid Question Logging -->
			<button type="button" class="mode-card interactive" on:click={startQuickLog}>
				<div class="mode-card-header">
					<div class="mode-icon-box amber">
						<NavIcon name="bolt" size={18} />
					</div>
					<div class="mode-info">
						<h3 class="mode-title">Rapid Question Log</h3>
						<p class="mode-sub">Quickly record DPPs & paper problem counts</p>
					</div>
				</div>
				<div class="mode-footer-action">
					<span>Open Quick Logger</span>
					<NavIcon name="arrow-right" size={13} />
				</div>
			</button>

			<!-- Option 3: Active Recall Flashcards -->
			<button type="button" class="mode-card interactive" on:click={startActiveRecall}>
				<div class="mode-card-header">
					<div class="mode-icon-box purple">
						<NavIcon name="revise" size={18} />
					</div>
					<div class="mode-info">
						<div class="title-badge-row">
							<h3 class="mode-title">Active Recall Deck</h3>
							{#if dueCardsCount > 0}
								<span class="badge-due">{dueCardsCount} due</span>
							{/if}
						</div>
						<p class="mode-sub">Spaced repetition review for high retention</p>
					</div>
				</div>
				<div class="mode-footer-action">
					<span>Review Cards</span>
					<NavIcon name="arrow-right" size={13} />
				</div>
			</button>

			<!-- Option 4: Timetable Period -->
			<button type="button" class="mode-card interactive" on:click={openPlan}>
				<div class="mode-card-header">
					<div class="mode-icon-box green">
						<NavIcon name="plan" size={18} />
					</div>
					<div class="mode-info">
						<div class="title-badge-row">
							<h3 class="mode-title">Batch Timetable & Plan</h3>
							{#if todayClasses.length > 0}
								<span class="badge-classes">{todayClasses.length} today</span>
							{/if}
						</div>
						<p class="mode-sub">Review today's schedule and tasks</p>
					</div>
				</div>
				<div class="mode-footer-action">
					<span>View Planner</span>
					<NavIcon name="arrow-right" size={13} />
				</div>
			</button>
		</div>
	</div>
</Modal>

<style>
	.session-modal-wrap {
		display: flex;
		flex-direction: column;
		gap: 1.15rem;
	}

	.session-modal-intro {
		margin: 0;
		font-size: 0.85rem;
		color: var(--text-secondary);
		line-height: 1.45;
	}

	.session-modes-grid {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.mode-card {
		padding: 1rem;
		border-radius: var(--radius-lg, 14px);
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
		text-align: left;
		transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
	}

	.mode-card.featured {
		border-color: color-mix(in srgb, var(--accent) 35%, transparent);
		background: color-mix(in srgb, var(--accent) 5%, var(--surface-subtle));
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}

	.mode-card.interactive {
		cursor: pointer;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
	}

	.mode-card.interactive:hover {
		border-color: var(--accent);
		background: rgba(120, 120, 120, 0.07);
		transform: translateY(-1px);
	}

	.mode-card-header {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}

	.mode-info {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
	}

	.mode-icon-box {
		width: 38px;
		height: 38px;
		border-radius: 10px;
		display: flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
	}

	.mode-icon-box.glow-accent {
		background: color-mix(in srgb, var(--accent) 15%, transparent);
		color: var(--accent);
	}

	.mode-icon-box.amber {
		background: rgba(245, 158, 11, 0.15);
		color: #f59e0b;
	}

	.mode-icon-box.purple {
		background: rgba(168, 85, 247, 0.15);
		color: #a855f7;
	}

	.mode-icon-box.green {
		background: rgba(16, 185, 129, 0.15);
		color: #10b981;
	}

	.mode-title {
		margin: 0;
		font-size: 0.95rem;
		font-weight: 700;
		color: var(--text-secondary);
	}

	.mode-sub {
		margin: 0;
		font-size: 0.76rem;
		color: var(--text-secondary);
	}

	.title-badge-row {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	.badge-due {
		padding: 0.15rem 0.45rem;
		border-radius: 999px;
		background: rgba(168, 85, 247, 0.2);
		color: #c084fc;
		font-size: 0.7rem;
		font-weight: 800;
	}

	.badge-classes {
		padding: 0.15rem 0.45rem;
		border-radius: 999px;
		background: rgba(16, 185, 129, 0.2);
		color: #34d399;
		font-size: 0.7rem;
		font-weight: 800;
	}

	.focus-config {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		padding: 0.75rem;
		border-radius: 10px;
		background: var(--surface-bg-alt, rgba(0, 0, 0, 0.04));
		border: 1px solid var(--border-subtle);
	}

	.config-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
	}

	.config-label {
		font-size: 0.78rem;
		font-weight: 700;
		color: var(--text-secondary);
	}

	.pill-group {
		display: flex;
		gap: 0.35rem;
	}

	.mini-pill {
		padding: 0.25rem 0.6rem;
		border-radius: 6px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
		color: var(--text-secondary);
		font-size: 0.76rem;
		font-weight: 600;
		cursor: pointer;
		transition: all 0.15s ease;
	}

	.mini-pill:hover {
		color: var(--text-secondary);
		border-color: var(--accent);
	}

	.mini-pill.active {
		border-color: var(--p-color, var(--accent));
		background: color-mix(in srgb, var(--p-color, var(--accent)) 16%, transparent);
		color: var(--p-color, var(--accent));
		font-weight: 700;
	}

	.mode-cta-primary {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.5rem;
		padding: 0.75rem;
		border-radius: 10px;
		border: none;
		background: var(--accent);
		color: #fff;
		font-size: 0.88rem;
		font-weight: 700;
		cursor: pointer;
		transition: all 0.18s cubic-bezier(0.16, 1, 0.3, 1);
		box-shadow: 0 4px 18px color-mix(in srgb, var(--accent) 35%, transparent);
	}

	.mode-cta-primary:hover {
		transform: translateY(-1px);
		box-shadow: 0 6px 24px color-mix(in srgb, var(--accent) 45%, transparent);
	}

	.mode-cta-primary:active {
		transform: translateY(0) scale(0.98);
	}

	.mode-footer-action {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		font-size: 0.8rem;
		font-weight: 600;
		color: var(--text-secondary);
		flex-shrink: 0;
	}

	.mode-card.interactive:hover .mode-footer-action {
		color: var(--accent);
	}
</style>
