<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import Modal from '$lib/components/ui/Modal.svelte';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import SegmentedGlass from '$lib/components/dashboard/bento/SegmentedGlass.svelte';
	import { JEE_FORMULAS, type FormulaItem } from '$lib/data/formulas';
	import { ensureKatex, escapeHtml, renderMath } from '$lib/utils/katex';
	import { tracker } from '$lib/stores/tracker';
	import { acquireWakeLock } from '$lib/utils/os';

	export let open = false;
	export let initialSubject: 'all' | 'P' | 'C' | 'M' = 'all';

	const SUBJECT_OPTS = [
		{ value: 'all', label: 'All' },
		{ value: 'P', label: 'Physics' },
		{ value: 'C', label: 'Chem' },
		{ value: 'M', label: 'Maths' }
	];

	const SPRINT_SECS = 120;

	let subject: 'all' | 'P' | 'C' | 'M' = initialSubject;
	let deck: FormulaItem[] = [];
	let index = 0;
	let flipped = false;
	let gotIt = 0;
	let reviewAgain = 0;
	let secondsLeft = SPRINT_SECS;
	let timer: ReturnType<typeof setInterval> | undefined;
	let releaseWakeLock: (() => void) | undefined;
	let katexReady = false;
	let touchStartX = 0;
	let started = false;
	let finished = false;
	let weakIds = new Set<string>();
	let weakMatchCount = 0;

	onMount(async () => {
		await ensureKatex();
		katexReady = true;
	});

	onDestroy(() => {
		if (timer) clearInterval(timer);
		releaseWakeLock?.();
		releaseWakeLock = undefined;
	});

	$: if (open && !finished) {
		if (!releaseWakeLock) releaseWakeLock = acquireWakeLock('formula-drill');
	} else if (releaseWakeLock) {
		releaseWakeLock();
		releaseWakeLock = undefined;
	}

	$: if (open && !started) {
		subject = initialSubject;
		buildDeck(subject);
		started = true;
		finished = false;
		startTimer();
	}
	$: if (!open && started) {
		stopTimer();
		started = false;
	}

	function normalizeChapter(raw: string): string {
		return raw.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
	}

	function mistakeSubjectCode(raw?: string): 'P' | 'C' | 'M' | null {
		const c = (raw || '').trim().charAt(0).toUpperCase();
		return c === 'P' || c === 'C' || c === 'M' ? c : null;
	}

	function isWeakMatch(f: FormulaItem, weakKeys: Array<{ sub: 'P' | 'C' | 'M' | null; ch: string }>): boolean {
		if (!weakKeys.length) return false;
		const fCh = normalizeChapter(f.chapterName);
		return weakKeys.some((w) => {
			if (w.sub && w.sub !== f.subject) return false;
			if (!w.ch) return false;
			return fCh.includes(w.ch) || w.ch.includes(fCh) || f.tags.some((t) => w.ch.includes(normalizeChapter(t)));
		});
	}

	function buildDeck(sub: 'all' | 'P' | 'C' | 'M') {
		const pool = JEE_FORMULAS.filter((f) => (sub === 'all' ? true : f.subject === sub));
		const important = pool.filter((f) => f.important);
		const source = important.length >= 8 ? important : pool;
		const weakKeys = ($tracker.mistakes || [])
			.filter((m) => !m.resolved && (m.chapter || m.description))
			.map((m) => ({
				sub: mistakeSubjectCode(m.subject),
				ch: normalizeChapter(m.chapter || '')
			}))
			.filter((w) => w.ch.length >= 3);

		const weakPool = pool.filter((f) => isWeakMatch(f, weakKeys)).sort(() => Math.random() - 0.5);
		const weakSet = new Set(weakPool.slice(0, 6).map((f) => f.id));
		const prioritized = weakPool.slice(0, 6);
		const rest = source.filter((f) => !weakSet.has(f.id)).sort(() => Math.random() - 0.5);

		weakIds = weakSet;
		weakMatchCount = prioritized.length;
		deck = [...prioritized, ...rest].slice(0, 12);
		index = 0;
		flipped = false;
		gotIt = 0;
		reviewAgain = 0;
		secondsLeft = SPRINT_SECS;
		finished = false;
	}

	function stopTimer() {
		if (timer) {
			clearInterval(timer);
			timer = undefined;
		}
	}

	function startTimer() {
		stopTimer();
		timer = setInterval(() => {
			if (!open || finished) return;
			secondsLeft = Math.max(0, secondsLeft - 1);
			if (secondsLeft === 0) {
				finished = true;
				stopTimer();
			}
		}, 1000);
	}

	function setSubject(next: string) {
		const safe = (next === 'P' || next === 'C' || next === 'M' ? next : 'all') as 'all' | 'P' | 'C' | 'M';
		if (safe === subject) return;
		subject = safe;
		buildDeck(safe);
		startTimer();
	}

	function answer(known: boolean) {
		if (!deck[index] || finished) return;
		if (known) {
			gotIt += 1;
		} else {
			reviewAgain += 1;
			// Re-queue once near the back so missed formulas stick.
			if (deck.length < 24) deck = [...deck, deck[index]];
		}
		flipped = false;
		if (index + 1 >= deck.length) {
			finished = true;
			stopTimer();
		} else {
			index += 1;
		}
	}

	function onTouchStart(e: TouchEvent) {
		touchStartX = e.changedTouches[0]?.clientX ?? 0;
	}

	function onTouchEnd(e: TouchEvent) {
		if (!flipped) return;
		const dx = (e.changedTouches[0]?.clientX ?? 0) - touchStartX;
		if (dx > 60) answer(true);
		else if (dx < -60) answer(false);
	}

	$: currentCard = deck[index] ?? null;
	$: renderedMath =
		currentCard && katexReady
			? renderMath(currentCard.latex, true)
			: currentCard
				? escapeHtml(currentCard.latex)
				: '';
	$: mins = Math.floor(secondsLeft / 60);
	$: secs = String(secondsLeft % 60).padStart(2, '0');
</script>

<Modal bind:open title="2-Min Formula Drill" width="480px">
	<div class="fd-wrap">
		<div class="fd-top">
			<SegmentedGlass
				options={SUBJECT_OPTS}
				value={subject}
				compact
				ariaLabel="Formula drill subject"
				on:change={(e) => setSubject(e.detail)}
			/>
			<span class="fd-clock tabular-nums" class:low={secondsLeft <= 20}>
				<NavIcon name="clock" size={12} /> {mins}:{secs}
			</span>
		</div>
		{#if weakMatchCount > 0 && !finished}
			<div class="fd-weak-note">
				<span>Prioritizing <b>{weakMatchCount}</b> weak-chapter {weakMatchCount === 1 ? 'formula' : 'formulas'} from your Mistake Book</span>
			</div>
		{/if}

		{#if finished || !currentCard}
			<div class="fd-done">
				<span class="fd-emoji">⚡</span>
				<h3>Sprint complete</h3>
				<p class="tabular-nums"><b>{gotIt}</b> got it · <b>{reviewAgain}</b> reviewed again</p>
				<button type="button" class="fd-btn primary" on:click={() => { buildDeck(subject); startTimer(); }}>
					Start New 2-Min Sprint
				</button>
			</div>
		{:else}
			<div
				class="fd-card"
				role="button"
				tabindex="0"
				aria-label={flipped ? 'Formula answer card' : 'Tap to reveal formula'}
				on:click={() => (flipped = !flipped)}
				on:keydown={(e) => {
					if (e.key === ' ' || e.key === 'Enter') {
						e.preventDefault();
						flipped = !flipped;
					} else if (flipped && e.key === 'ArrowRight') {
						answer(true);
					} else if (flipped && e.key === 'ArrowLeft') {
						answer(false);
					}
				}}
				on:touchstart={onTouchStart}
				on:touchend={onTouchEnd}
			>
				<div class="fd-card-meta">
					<span class="fd-chip">
						{currentCard.subject} · {currentCard.chapterName}
						{#if weakIds.has(currentCard.id)}
							<span class="fd-weak-pill">Weak</span>
						{/if}
					</span>
					<span class="fd-progress tabular-nums">{index + 1}/{deck.length}</span>
				</div>

				{#if !flipped}
					<div class="fd-front">
						<small>Recall this formula</small>
						<h4>{currentCard.title}</h4>
						<span class="fd-tap-hint">Tap card to reveal</span>
					</div>
				{:else}
					<div class="fd-back">
						<div class="fd-latex">
							{@html renderedMath}
						</div>
						{#if currentCard.description}
							<p>{currentCard.description}</p>
						{/if}
						<span class="fd-tap-hint">Swipe left = Again · Right = Got it</span>
					</div>
				{/if}
			</div>

			<div class="fd-actions">
				{#if !flipped}
					<button type="button" class="fd-btn primary" style="flex: 1" on:click={() => (flipped = true)}>
						Reveal Formula
					</button>
				{:else}
					<button type="button" class="fd-btn again" on:click={() => answer(false)}>
						Review Again
					</button>
					<button type="button" class="fd-btn ok" on:click={() => answer(true)}>
						Got It ✓
					</button>
				{/if}
			</div>
		{/if}
	</div>
</Modal>

<style>
	.fd-wrap {
		display: flex;
		flex-direction: column;
		gap: 0.85rem;
	}
	.fd-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.65rem;
	}
	.fd-top :global(.seg-glass) {
		flex: 1;
	}
	.fd-clock {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		font-size: 0.78rem;
		font-weight: 800;
		padding: 0.32rem 0.65rem;
		border-radius: 999px;
		background: var(--surface-subtle);
		border: 1px solid var(--border-subtle);
		color: var(--text-primary);
		flex-shrink: 0;
	}
	.fd-clock.low {
		color: #ef4444;
		border-color: color-mix(in srgb, #ef4444 45%, transparent);
	}
	.fd-card {
		min-height: 210px;
		padding: 1.05rem 1.15rem;
		border-radius: 16px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		cursor: pointer;
		user-select: none;
		touch-action: pan-y;
	}
	.fd-card-meta {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 0.5rem;
	}
	.fd-chip {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		font-size: 0.65rem;
		font-weight: 800;
		color: var(--accent);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.fd-weak-note {
		font-size: 0.7rem;
		font-weight: 650;
		color: var(--text-secondary);
		background: color-mix(in srgb, #f59e0b 10%, transparent);
		border: 1px solid color-mix(in srgb, #f59e0b 28%, transparent);
		border-radius: 10px;
		padding: 0.38rem 0.65rem;
		text-align: center;
	}
	.fd-weak-note b {
		color: #f59e0b;
	}
	.fd-weak-pill {
		font-size: 0.56rem;
		font-weight: 850;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		padding: 0.1rem 0.36rem;
		border-radius: 999px;
		background: color-mix(in srgb, #f59e0b 18%, transparent);
		color: #f59e0b;
		flex-shrink: 0;
	}
	.fd-progress {
		font-size: 0.68rem;
		font-weight: 750;
		color: var(--text-muted);
	}
	.fd-front,
	.fd-back {
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		gap: 0.5rem;
		margin: auto 0;
		padding: 0.8rem 0;
	}
	.fd-front small {
		font-size: 0.66rem;
		font-weight: 750;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		color: var(--text-muted);
	}
	.fd-front h4 {
		margin: 0;
		font-size: 1.15rem;
		font-weight: 850;
		color: var(--text-primary);
		line-height: 1.25;
	}
	.fd-latex {
		max-width: 100%;
		overflow-x: auto;
		font-size: 0.95rem;
		color: var(--text-primary);
	}
	.fd-back p {
		margin: 0;
		font-size: 0.78rem;
		color: var(--text-secondary);
		line-height: 1.4;
	}
	.fd-tap-hint {
		font-size: 0.68rem;
		color: var(--text-muted);
		margin-top: 0.25rem;
	}
	.fd-actions {
		display: flex;
		gap: 0.55rem;
	}
	.fd-btn {
		flex: 1;
		height: 42px;
		border-radius: 11px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-panel);
		color: var(--text-primary);
		font-size: 0.82rem;
		font-weight: 750;
		cursor: pointer;
	}
	.fd-btn.primary {
		background: var(--accent);
		color: var(--accent-contrast, #fff);
		border-color: transparent;
	}
	.fd-btn.again {
		border-color: color-mix(in srgb, #f59e0b 48%, var(--border-subtle));
		color: color-mix(in srgb, #f59e0b 90%, var(--text-primary));
	}
	.fd-btn.ok {
		background: #10b981;
		color: #052e16;
		border-color: transparent;
	}
	.fd-done {
		display: flex;
		flex-direction: column;
		align-items: center;
		text-align: center;
		gap: 0.5rem;
		padding: 1.6rem 0.5rem;
	}
	.fd-emoji {
		font-size: 2rem;
	}
	.fd-done h3 {
		margin: 0;
		font-size: 1.2rem;
		font-weight: 850;
	}
	.fd-done p {
		margin: 0 0 0.5rem;
		font-size: 0.84rem;
		color: var(--text-secondary);
	}
</style>
