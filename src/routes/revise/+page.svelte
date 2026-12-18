<svelte:head><title>Revise · BTracker</title></svelte:head>

<script lang="ts">
	import { fade, fly } from 'svelte/transition';
	import { page } from '$app/stores';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import Modal from '$lib/components/ui/Modal.svelte';
	import AddChapterModal from '$lib/components/revise/AddChapterModal.svelte';
	import ReviseModal from '$lib/components/revise/ReviseModal.svelte';
	import ReviseManualModal from '$lib/components/revise/ReviseManualModal.svelte';
	import AICrashCourseModal from '$lib/components/revise/AICrashCourseModal.svelte';
	import Heatmap from '$lib/components/recall/Heatmap.svelte';
	import ChapterCard from '$lib/components/recall/ChapterCard.svelte';
	import { tracker, revisedToday, completeRevision, deleteRevision, celebration, openFeynmanDuck } from '$lib/stores/tracker';
	import { addDaysKey, dayKeyOf, shortDateKey, todayKey } from '$lib/state/dates';
	import { SUBJECTS, SPACING_METHODS, subjectColor, subjectName } from '$lib/state/subjects';
	import { chaptersByPriority, chaptersDueToday, criticalChapters, heatmapData } from '$lib/stores/recall-selectors';
	import { removeChapterFromRecall } from '$lib/stores/recall-actions';
	import { createRevision } from '$lib/state/defaults';
	import { calculateCurrentScore, calculatePriorityScore, isChapterStudied } from '$lib/state/decay';
	import type { ChapterRecallData } from '$lib/types/tracker';

	type RevTab = 'due' | 'critical' | 'all';
	const RATINGS: [number, string][] = [[1, 'Again'], [3, 'Hard'], [4, 'Good'], [5, 'Easy']];
	import FlashcardsPanel from '$lib/components/revise/FlashcardsPanel.svelte';
	import QuestionReviewPanel from '$lib/components/revise/QuestionReviewPanel.svelte';
	import RemindersPanel from '$lib/components/revise/RemindersPanel.svelte';
	import { goto } from '$app/navigation';
	import { createSectionViewHelper } from '$lib/state/sections';

	$: sec = createSectionViewHelper($tracker.ui, '/revise');

	type ViewMode = 'topic' | 'flashcards' | 'stuck' | 'reminders';
	let viewMode: ViewMode = 'topic';
	let lastRevDefaultView: string | undefined;
	$: if (sec.defaultView !== lastRevDefaultView) {
		lastRevDefaultView = sec.defaultView;
		if (!$page.url.searchParams.get('view')) {
			viewMode =
				sec.defaultView === 'flashcards' || sec.defaultView === 'stuck' || sec.defaultView === 'reminders'
					? sec.defaultView
					: 'topic';
		}
	}
	let tab: RevTab = "due";
	let query = '';
	let subFilter = '';
	let methodFilter = '';
	let addOpen = false;
	let manualOpen = false;
	let reviseOpen = false;
	let activeChapterKey = '';
	let crashCourseKey = '';
	let ratingFor: string | null = null;

	$: {
		const v = $page.url.searchParams.get('view');
		if (v === 'flashcards' || v === 'stuck' || v === 'reminders' || v === 'topic') {
			viewMode = v;
		}
	}

	function selectViewMode(mode: ViewMode) {
		viewMode = mode;
		const url = new URL($page.url);
		url.searchParams.set('view', mode);
		void goto(url.toString(), { replaceState: true, noScroll: true, keepFocus: true });
	}

	$: today = todayKey();
	$: horizon = addDaysKey(today, 7);
	$: entries = Object.entries($tracker.rev?.items ?? {}).map(([key, item]) => ({
		key,
		sub: item.sub ?? key.split(':')[0],
		ch: item.ch ?? key.split(':').slice(1).join(':'),
		method: item.method ?? 'steady',
		step: item.step ?? 1,
		last: item.last ?? null,
		remindDate: item.remindDate ?? '',
		remindDone: Boolean(item.remindDone)
	}));
	$: isDue = (e: { remindDate: string; remindDone: boolean }) => Boolean(e.remindDate) && e.remindDate <= today && !e.remindDone;
	$: isNext7 = (e: { remindDate: string; remindDone: boolean }) => Boolean(e.remindDate) && e.remindDate <= horizon && !e.remindDone;
	$: dueCount = entries.filter(isDue).length;
	$: next7Count = entries.filter(isNext7).length;
	$: methodMeta = (id: string) => SPACING_METHODS.find((m) => m.id === id);
	$: filtered = entries
		.filter((e) => (tab === 'due' ? isDue(e) : true))
		.filter((e) => !subFilter || e.sub === subFilter)
		.filter((e) => !methodFilter || e.method === methodFilter)
		.filter((e) => !query.trim() || e.ch.toLowerCase().includes(query.trim().toLowerCase()))
		.sort((a, b) => (a.remindDate || '9999').localeCompare(b.remindDate || '9999'));

	// Active Recall Hub data
	$: recallChapters = Object.values($tracker.rev?.chapters ?? {}).filter((ch) => isChapterStudied($tracker, ch.chapterKey));
	$: dueChapters = $chaptersDueToday;
	$: criticalChaptersList = $criticalChapters;
	$: heatmap = $heatmapData;

	$: displayedRecallChapters = recallChapters
		.filter((chapter) => {
			const [subCode, ...restParts] = chapter.chapterKey.split(/[-:]/);
			const chTitle = restParts.join(' ').trim() || chapter.chapterKey;
			if (subFilter && subCode !== subFilter) return false;
			if (methodFilter) {
				const chName = restParts.join('-').trim();
				const colonKey = `${subCode}:${chName}`;
				const m = chapter.method || $tracker.rev?.items?.[colonKey]?.method || $tracker.rev?.items?.[chapter.chapterKey]?.method || 'steady';
				if (m !== methodFilter) return false;
			}
			if (query.trim() && !chTitle.toLowerCase().includes(query.trim().toLowerCase())) return false;
			if (tab === 'due') return dueChapters.some((c) => c.chapterKey === chapter.chapterKey);
			if (tab === 'critical') return criticalChaptersList.some((c) => c.chapterKey === chapter.chapterKey);
			return true;
		})
		.sort((a, b) => {
			const prioA = calculatePriorityScore(a.weightage, calculateCurrentScore(a.decay));
			const prioB = calculatePriorityScore(b.weightage, calculateCurrentScore(b.decay));
			return prioB - prioA;
		});

	function dueLabel(e: { remindDate: string }) {
		if (!e.remindDate) return 'No schedule';
		if (e.remindDate < today) return 'Overdue';
		if (e.remindDate === today) return 'Due today';
		return `Due ${shortDateKey(e.remindDate)}`;
	}

	function formatLastRevised(last: number | null): string {
		if (!last) return 'Never revised';
		return `Last ${shortDateKey(dayKeyOf(new Date(last)))}`;
	}

	function markDone(key: string, method: string) {
		if (method === 'smart') { ratingFor = key; return; }
		completeRevision(key);
		celebration.set('Revision complete!');
	}

	function rate(key: string, rating: number) {
		completeRevision(key, rating);
		ratingFor = null;
		celebration.set('Revision complete!');
	}

	function remove(key: string) {
		deleteRevision(key);
	}

	let activeChapter: ChapterRecallData | null = null;

	function handleRevise(chapterKey: string) {
		activeChapterKey = chapterKey;
		activeChapter = $tracker.rev.chapters[chapterKey] ?? recallChapters.find((c) => c.chapterKey === chapterKey) ?? null;
		reviseOpen = true;
	}

	let lastHandledReviseParam = '';
	$: reviseParam = $page.url.searchParams.get('revise');
	$: if (reviseParam && reviseParam !== lastHandledReviseParam) {
		lastHandledReviseParam = reviseParam;
		handleRevise(reviseParam);
	}

	let deleteModalOpen = false;
	let chapterKeyToDelete = '';

	function promptDeleteChapter(chapterKey: string) {
		chapterKeyToDelete = chapterKey;
		deleteModalOpen = true;
	}

	function confirmDeleteChapter() {
		if (chapterKeyToDelete) {
			removeChapterFromRecall(chapterKeyToDelete);
			deleteModalOpen = false;
			chapterKeyToDelete = '';
		}
	}

</script>

<section class="revise">
	<header class="page-header">
		<div class="page-header-copy">
			<span class="page-eyebrow">
				{#if viewMode === 'topic'}Spaced Repetition Engine
				{:else if viewMode === 'flashcards'}Active Recall Decks
				{:else if viewMode === 'stuck'}Smart Doubt Queue
				{:else}Revision Milestones & Deadlines{/if}
			</span>
			<h1 class="page-title">
				{#if viewMode === 'topic'}Active Recall Hub
				{:else if viewMode === 'flashcards'}Flashcards
				{:else if viewMode === 'stuck'}Question Review
				{:else}Reminders{/if}
			</h1>
			<p class="page-subtitle">
				{#if viewMode === 'topic'}Track cognitive memory half-lives, smash forgetting curves, and master active recall.
				{:else if viewMode === 'flashcards'}Master definitions, formulas, and flashcard queues with SM-2 spaced repetition.
				{:else if viewMode === 'stuck'}Questions you marked stuck or retry across physics, chemistry, and mathematics modules.
				{:else}Stay ahead of target dates, upcoming tests, and spaced revision milestones.{/if}
			</p>
		</div>
		<div class="page-header-actions">
			<div class="segmented-control mode-selector" role="tablist" aria-label="Revise View Mode">
				<button type="button" class:active={viewMode === 'topic'} on:click={() => selectViewMode('topic')}>
					<NavIcon name="revise" size={13} />
					<span>Topic Decay</span>
				</button>
				<button type="button" class:active={viewMode === 'flashcards'} on:click={() => selectViewMode('flashcards')}>
					<NavIcon name="layers" size={13} />
					<span>Flashcards</span>
				</button>
				<button type="button" class:active={viewMode === 'stuck'} on:click={() => selectViewMode('stuck')}>
					<NavIcon name="target" size={13} />
					<span>Review</span>
				</button>
				<button type="button" class:active={viewMode === 'reminders'} on:click={() => selectViewMode('reminders')}>
					<NavIcon name="reminders" size={13} />
					<span>Reminders</span>
				</button>
			</div>
			{#if viewMode === 'topic'}
				<button type="button" class="duck-header-btn" on:click={() => openFeynmanDuck()} title="Socratic Feynman Duck (Explain to Learn)">
					🦆 Teach Duck
				</button>
				<button type="button" class="btn-icon" on:click={() => (manualOpen = true)} title="How this works"><NavIcon name="info" size={16} /></button>
				<button type="button" class="add" on:click={() => (addOpen = true)}><NavIcon name="plus" size={15} /> Add Chapter</button>
			{/if}
		</div>
	</header>

	{#if viewMode === 'topic'}
	<div style="display: flex; flex-direction: column; gap: 1rem;">
	{#if sec.has('revise-heatmap')}
	<!-- Consistency Heatmap -->
	<div class="heatmap-section" style:order={sec.orderOf('revise-heatmap')}>
		<div class="heatmap-header">
			<span class="heatmap-title">Consistency Heatmap</span>
			<span class="heatmap-subtitle">Last 90 days</span>
		</div>
		<Heatmap data={heatmap} days={90} cellSize={11} />
	</div>
	{/if}

	{#if sec.has('revise-kpis')}
	<div class="kpis" style:order={sec.orderOf('revise-kpis')}>
		<div class="kpi"><b>{recallChapters.length}</b><span>CHAPTERS TRACKED</span></div>
		<div class="kpi due"><b>{dueChapters.length}</b><span>DUE TODAY</span></div>
		<div class="kpi"><b>{$revisedToday}</b><span>REVISED TODAY</span></div>
	</div>
	{/if}

	{#if sec.has('revise-filters')}
	<div style:order={sec.orderOf('revise-filters')} style="display: flex; flex-direction: column; gap: 0.75rem;">
	<div class="segmented-control" role="tablist">
		<button type="button" role="tab" class:active={tab === 'due'} on:click={() => (tab = 'due')}>Due ({dueChapters.length})</button>
		<button type="button" role="tab" class:active={tab === 'critical'} on:click={() => (tab = 'critical')}>Critical ({criticalChaptersList.length})</button>
		<button type="button" role="tab" class:active={tab === 'all'} on:click={() => (tab = 'all')}>All ({recallChapters.length})</button>
	</div>

	<div class="filters">
		<span class="search"><NavIcon name="search" size={14} /><input type="search" placeholder="Search chapters..." bind:value={query} /></span>
		<select class="subsel" bind:value={subFilter} aria-label="Subject filter">
			<option value="">All Subjects</option>
			{#each SUBJECTS as s}<option value={s.code}>{s.name}</option>{/each}
		</select>
		<div class="mchips">
			{#each SPACING_METHODS as m}
				<button type="button" class="mchip" class:on={methodFilter === m.id} style="--m: {m.color}" on:click={() => (methodFilter = methodFilter === m.id ? '' : m.id)}>{m.emoji} {m.name}</button>
			{/each}
		</div>
	</div>
	</div>
	{/if}

	{#if sec.has('revise-chapters')}
	<div style:order={sec.orderOf('revise-chapters')}>
	<!-- Active Recall Hub Chapter Cards -->
	{#if displayedRecallChapters.length > 0}
		<div class="cards">
			{#each displayedRecallChapters as chapter (chapter.chapterKey)}
				<ChapterCard
					{chapter}
					on:revise={(e: any) => handleRevise(e.detail)}
					on:delete={(e: any) => promptDeleteChapter(e.detail)}
					on:crashcourse={(e: any) => { crashCourseKey = e.detail; }}
				/>
			{/each}
		</div>
	{:else}
		<div class="empty-state">
			<div class="empty-state-icon">
				<NavIcon name="target" size={24} />
			</div>
			{#if tab === 'due'}
				<h3 class="empty-state-title">No chapters due today 🎉</h3>
				<p class="empty-state-desc">All your scheduled revisions are currently above fading threshold.</p>
			{:else if tab === 'critical'}
				<h3 class="empty-state-title">No critical chapters 🎉</h3>
				<p class="empty-state-desc">Your memory retention is healthy across all tracked topics!</p>
			{:else if recallChapters.length === 0}
				<h3 class="empty-state-title">No chapters in Active Recall Hub yet</h3>
				<p class="empty-state-desc">Add a chapter to start tracking memory decay and spacing intervals.</p>
			{:else}
				<h3 class="empty-state-title">No matching chapters</h3>
				<p class="empty-state-desc">Try clearing the subject filter or search query to see all topics.</p>
			{/if}

			<div class="empty-actions">
				{#if subFilter || query.trim()}
					<button type="button" class="sample-btn" on:click={() => { subFilter = ''; query = ''; }}>
						<span>Clear Filters</span>
					</button>
				{/if}
				<button type="button" class="sample-btn primary" on:click={() => (addOpen = true)}>
					<NavIcon name="plus" size={14} />
					<span>Add Chapter</span>
				</button>
			</div>
		</div>
	{/if}
	</div>
	{/if}
	</div>
	{:else if viewMode === 'flashcards'}
		<FlashcardsPanel />
	{:else if viewMode === 'stuck'}
		<QuestionReviewPanel />
	{:else if viewMode === 'reminders'}
		<RemindersPanel />
	{/if}
</section>

<ReviseModal open={reviseOpen} chapter={activeChapter} chapterKey={activeChapterKey} on:close={() => (reviseOpen = false)} />
<AddChapterModal open={addOpen} on:close={() => (addOpen = false)} />
	<ReviseManualModal open={manualOpen} on:close={() => (manualOpen = false)} />

	<AICrashCourseModal 
		chapterKey={crashCourseKey || null}
		on:close={() => (crashCourseKey = '')}
	/>

<Modal bind:open={deleteModalOpen} title="Remove from Recall Tracking" width="400px" on:close={() => deleteModalOpen = false}>
	<div style="padding: 0.5rem 0;">
		<p style="margin: 0; font-size: 0.88rem; color: var(--text-secondary); line-height: 1.45;">
			Are you sure you want to remove <b>{chapterKeyToDelete}</b> from active recall memory decay tracking? Historical review sessions will remain in your study log.
		</p>
	</div>
	<svelte:fragment slot="footer">
		<button type="button" class="btn ghost" on:click={() => deleteModalOpen = false}>Cancel</button>
		<button
			type="button"
			class="btn solid"
			on:click={confirmDeleteChapter}
			style="background: var(--danger, #ef4444); color: white; border-color: var(--danger, #ef4444);"
		>
			Remove Chapter
		</button>
	</svelte:fragment>
</Modal>

<style>
	.revise { display: grid; gap: 1.2rem; }
	header { display: flex; align-items: flex-start; justify-content: space-between; gap: 1rem; flex-wrap: wrap; }
	h1 { margin: 0; font-size: 1.5rem; font-weight: 800; letter-spacing: -.04em; }
	header p { margin: .3rem 0 0; color: var(--text-secondary); font-size: .82rem; }
	.add { display: inline-flex; align-items: center; gap: .45rem; padding: .65rem 1.15rem; border: 0; border-radius: 12px; color: var(--accent-contrast, #fff); background: var(--accent); font-size: .84rem; font-weight: 750; box-shadow: 0 8px 18px color-mix(in srgb, var(--accent), transparent 66%); }

	.heatmap-section {
		padding: 1rem 1.1rem;
		border: 1px solid var(--border-subtle);
		border-radius: var(--radius-card);
		background: var(--surface-panel);
		box-shadow: var(--shadow-card);
	}

	.heatmap-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin-bottom: 0.8rem;
	}

	.heatmap-title {
		font-size: 0.85rem;
		font-weight: 750;
		color: var(--text-primary);
	}

	.heatmap-subtitle {
		font-size: 0.7rem;
		color: var(--text-secondary);
		font-weight: 600;
	}

	.kpis { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .8rem; }
	.kpi { display: grid; gap: .2rem; padding: 1rem 1.1rem; border: 1px solid var(--border-subtle); border-radius: var(--radius-card); background: var(--surface-panel); box-shadow: var(--shadow-card); }
	.kpi b { font-size: 1.7rem; font-weight: 800; letter-spacing: -.05em; font-variant-numeric: tabular-nums; }
	.kpi.due b { color: var(--danger, #e0455a); }
	.kpi span { color: var(--text-secondary); font-size: .62rem; font-weight: 800; letter-spacing: .1em; }

	.filters { display: flex; align-items: center; gap: .6rem; flex-wrap: wrap; }
	.search { display: inline-flex; align-items: center; gap: .5rem; flex: 1; min-width: 190px; padding: .55rem .8rem; border: 1px solid var(--border-subtle); border-radius: 11px; background: var(--surface-panel); color: var(--text-secondary); }
	.search input { flex: 1; border: 0; background: transparent; color: var(--text-primary); font-size: .82rem; outline: none; }
	.subsel { padding: .6rem .7rem; border: 1px solid var(--border-subtle); border-radius: 11px; background: var(--surface-panel); color: var(--text-primary); font-size: .8rem; }
	.mchips { display: flex; gap: .4rem; flex-wrap: wrap; }
	.mchip { padding: .45rem .8rem; border: 1px solid var(--border-subtle); border-radius: 999px; background: var(--surface-panel); color: var(--text-secondary); font-size: .72rem; font-weight: 700; }
	.mchip.on { color: #fff; border-color: var(--m); background: var(--m); }

	.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: .9rem; }

	.duck-header-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		height: 36px;
		padding: 0 0.9rem;
		border-radius: 10px;
		background: rgba(245, 158, 11, 0.15);
		border: 1px solid rgba(245, 158, 11, 0.4);
		color: color-mix(in srgb, #f59e0b 55%, var(--text-primary));
		font-size: 0.78rem;
		font-weight: 750;
		cursor: pointer;
		transition: all 0.2s ease;
	}
	.duck-header-btn:hover {
		background: #f59e0b;
		color: #241703;
		transform: translateY(-1px);
		box-shadow: 0 4px 12px rgba(245, 158, 11, 0.35);
	}

	@media (max-width: 768px) {
		.duck-header-btn { height: 40px; font-size: 0.8rem; }
		.add { height: 40px; font-size: 0.82rem; }
		.heatmap-section {
			overflow-x: auto;
			-webkit-overflow-scrolling: touch;
			touch-action: pan-x pan-y;
			scrollbar-width: none;
		}
		.heatmap-section::-webkit-scrollbar {
			display: none;
		}
		.heatmap-section :global(.heatmap) {
			flex: 0 0 auto;
			min-width: max-content;
		}
		.kpis { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.5rem; }
		.kpi { padding: 0.75rem 0.5rem; text-align: center; justify-items: center; }
		.kpi b { font-size: 1.35rem; }
		.kpi span { font-size: 0.55rem; letter-spacing: 0.05em; }
		.cards { grid-template-columns: 1fr; touch-action: pan-y; }
		.search { min-width: 0; width: 100%; height: 42px; }
		.subsel { width: 100%; height: 42px; }
		.mchip { min-height: 36px; display: inline-flex; align-items: center; }
		@media (max-width: 360px) {
			.kpis { grid-template-columns: 1fr; }
		}
	}
</style>
