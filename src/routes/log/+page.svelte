<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { fade, slide } from 'svelte/transition';
	import { page } from '$app/stores';
	import { goto } from '$app/navigation';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import { uiClick } from '$lib/utils/feedback';
	import QuestionSheet from '$lib/components/log/QuestionSheet.svelte';
	import AddExerciseModal from '$lib/components/log/AddExerciseModal.svelte';
	import UniversalLog from '$lib/components/log/UniversalLog.svelte';
	import { setQuestionCount, tracker, batchLogQuestions } from '$lib/stores/tracker';
	import {
		allChapters, allChaptersWithCustom, questionCount, syllabusChapter, syllabusModule, syllabusSubject, SYLLABUS, visibleExercises,
		type SyllabusExercise
	} from '$lib/state/syllabus';
	import {
		accuracyOf, cellClasses, chapterStats, exerciseStats, logTotals, moduleStats, pctOf, subjectStats,
		type QuestionStats
	} from '$lib/state/questions';
	import { getEloRank, defaultElo } from '$lib/state/gamification';
	import { createSectionViewHelper } from '$lib/state/sections';

	$: sec = createSectionViewHelper($tracker.ui, '/log');

	interface View { s: string | null; m: number | null; c: number | null; e: string | null }
	let view: View = { s: null, m: null, c: null, e: null };

	$: {
		const s = $page.url.searchParams.get('s') || $page.url.searchParams.get('sc');
		const mStr = $page.url.searchParams.get('m') || $page.url.searchParams.get('mod');
		const cStr = $page.url.searchParams.get('c') || $page.url.searchParams.get('ch');
		const e = $page.url.searchParams.get('e') || $page.url.searchParams.get('ex');

		let m = mStr ? parseInt(mStr, 10) : null;
		let c = cStr ? parseInt(cStr, 10) : null;

		if (s && c !== null && m === null) {
			const ch = syllabusChapter(s, c);
			if (ch) m = ch.moduleId;
		}

		view = {
			s: s || null,
			m: m !== null && !isNaN(m) ? m : null,
			c: c !== null && !isNaN(c) ? c : null,
			e: e || null
		};
	}

	let showAddExercise = false;
	let newCount = '';
	let countMsg = '';

	let inlineLogOpen = false;
	let quickSub: 'P' | 'C' | 'M' = 'P';
	let inlineLogSuccess = '';
	let successTimer: ReturnType<typeof setTimeout> | undefined;
	onDestroy(() => {
		clearTimeout(successTimer);
	});

	function handleInlineQuickLog(count: number) {
		const chapters = allChapters(quickSub);
		const targetCh = chapters[0]?.no || 1;
		const exercises = visibleExercises($tracker, quickSub, targetCh);
		const targetEx = exercises[0]?.code || '1';
		batchLogQuestions({ sc: quickSub, ch: targetCh, ex: targetEx }, count, { stuckCount: 0 });
		inlineLogSuccess = `+${count} ${syllabusSubject(quickSub)?.short || quickSub} questions logged!`;
		clearTimeout(successTimer);
		successTimer = setTimeout(() => { inlineLogSuccess = ''; }, 2400);
	}

	$: subject = view.s ? syllabusSubject(view.s) : null;
	$: module = view.s !== null && view.m !== null ? syllabusModule(view.s, view.m) : null;
	$: chapter = view.s !== null && view.c !== null ? syllabusChapter(view.s, view.c) : null;
	$: exercise = (view.s !== null && view.c !== null && view.e !== null) ? visibleExercises($tracker, view.s, view.c).find((ex) => ex.code === view.e) ?? null : null;
	$: exCount = view.s !== null && view.c !== null && view.e !== null ? questionCount($tracker, view.s, view.c, view.e) : 0;
	$: total = logTotals($tracker);

	function open(next: Partial<View>) {
		const targetView = { s: null, m: null, c: null, e: null, ...next };
		const params = new URLSearchParams();
		if (targetView.s) params.set('s', targetView.s);
		if (targetView.m !== null && targetView.m !== undefined) params.set('m', String(targetView.m));
		if (targetView.c !== null && targetView.c !== undefined) params.set('c', String(targetView.c));
		if (targetView.e) params.set('e', targetView.e);

		const queryString = params.toString();
		const targetUrl = queryString ? `/log?${queryString}` : '/log';
		const currentUrl = `${$page.url.pathname}${$page.url.search}`;

		if (targetUrl !== currentUrl) {
			goto(targetUrl, { replaceState: false, keepFocus: true, noScroll: true });
		}
		newCount = ''; countMsg = '';
	}
	function createTable() {
		const value = parseInt(newCount, 10);
		if (!(value > 0 && value <= 2000)) { countMsg = 'Type a number between 1 and 2000.'; return; }
		setQuestionCount({ sc: view.s!, ch: view.c!, ex: view.e! }, value);
	}

	const bits = (st: QuestionStats) => [
		{ cls: 'ok', label: 'correct', value: st.correct },
		{ cls: 'no', label: 'wrong', value: st.wrong },
		{ cls: 'cant', label: 'stuck', value: st.cant },
		{ cls: 'flag', label: 'review', value: st.flag }
	].filter((b) => b.value > 0);
</script>

<svelte:head>
	<title>Log · BTracker</title>
</svelte:head>

{#if $tracker.coaching_type === 'GENERIC'}
	<UniversalLog />
{:else}
<nav class="crumbs" aria-label="Breadcrumb">
	<button type="button" class:here={!view.s} on:click={() => open({})}>Question log</button>
	{#if subject}
		<span>/</span><button type="button" class:here={view.m === null} on:click={() => open({ s: subject.code })}>{subject.short}</button>
	{/if}
	{#if module}
		<span>/</span><button type="button" class:here={view.c === null} on:click={() => open({ s: view.s, m: module.id })}>{module.name}</button>
	{/if}
	{#if chapter}
		<span>/</span><button type="button" class:here={view.e === null} on:click={() => open({ s: view.s, m: view.m, c: chapter.no })}>{chapter.no}. {chapter.name}</button>
	{/if}
	{#if exercise}
		<span>/</span><span class="here" aria-current="page">{exercise.name}</span>
	{/if}
</nav>

{#if !subject}
	<header class="page-header pagehead">
		<div class="page-header-copy">
			<p class="page-eyebrow eyebrow">Question log</p>
			<h1 class="page-title">Every question you have solved, in one place.</h1>
			<p class="page-subtitle sub">Tick questions as you solve them, mark the ones that went wrong and why, and watch each chapter fill in.</p>
		</div>
	</header>
	<div class="sec-flow">
	{#if sec.has('log-summary')}
	<div class="totalcard" style:order={sec.orderOf('log-summary')}>
		<span class="pct">{pctOf(total)}%</span>
		<div>
			<b>{total.done.toLocaleString()}</b> of {total.n.toLocaleString()} questions solved
			<small>{total.correct.toLocaleString()} correct · {total.wrong.toLocaleString()} wrong · {total.cant.toLocaleString()} stuck</small>
		</div>
	</div>
	{/if}

	{#if sec.has('log-instant')}
	<!-- Inline Quick Problem Counter (Strategy 6: Merge Overlapping Features) -->
	<div class="log-quick-strip glass" style:order={sec.orderOf('log-instant')}>
		<div class="lqs-head">
			<div class="lqs-title">
				<NavIcon name="bolt" size={14} />
				<strong>Instant Question Counter</strong>
				<span class="lqs-sub">Log solved DPPs or textbook problems without opening an exercise</span>
			</div>
			<button type="button" class="lqs-toggle-btn" on:click={() => (inlineLogOpen = !inlineLogOpen)}>
				<span>{inlineLogOpen ? 'Hide' : '+ Instant Log'}</span>
				<NavIcon name={inlineLogOpen ? 'minus' : 'plus'} size={12} />
			</button>
		</div>

		{#if inlineLogOpen}
			<div class="lqs-body" transition:slide={{ duration: 180 }}>
				<div class="lqs-sub-row">
					{#each ['P', 'C', 'M'] as sc}
						{@const subMeta = syllabusSubject(sc)}
						<button
							type="button"
							class="lqs-sub-pill"
							class:active={quickSub === sc}
							style="--sc: {subMeta?.accent || 'var(--accent)'}"
							on:click={() => (quickSub = sc as 'P' | 'C' | 'M')}
						>
							<span class="sub-dot"></span>
							<span>{subMeta?.name || sc}</span>
						</button>
					{/each}
				</div>

				<div class="lqs-actions-row">
					<span class="lqs-action-label">Quick add to {syllabusSubject(quickSub)?.short || quickSub}:</span>
					<div class="lqs-btns">
						<button type="button" class="lqs-btn" on:click={() => handleInlineQuickLog(1)}>+1</button>
						<button type="button" class="lqs-btn" on:click={() => handleInlineQuickLog(5)}>+5</button>
						<button type="button" class="lqs-btn primary" on:click={() => handleInlineQuickLog(10)}>+10</button>
					</div>
					{#if inlineLogSuccess}
						<span class="lqs-success-tag" transition:fade>{inlineLogSuccess}</span>
					{/if}
				</div>
			</div>
		{/if}
	</div>
	{/if}
	{#if sec.has('log-subjects')}
	<div class="grid g3" style:order={sec.orderOf('log-subjects')}>
		{#each SYLLABUS as sub (sub.code)}
			{@const st = subjectStats($tracker, sub.code)}
			{@const elo = getEloRank(($tracker.gamification?.elo || defaultElo())[sub.code as "P" | "C" | "M"])}
			<button type="button" class="card subj" style="--c: {sub.accent}" on:click={() => open({ s: sub.code })}>
				<span class="bar"></span>
				<div class="card-top">
					<h2>{sub.name}</h2>
					<div class="top-rights">
						<span class="elo-tag" style="--elo: {elo.color}"><NavIcon name={elo.icon as any} size={11} /> {elo.name} ({Math.floor(($tracker.gamification?.elo || defaultElo())[sub.code as "P" | "C" | "M"])})</span>
						<span class="pct" class:zero={!pctOf(st)}>{pctOf(st)}%</span>
					</div>
				</div>
				<p class="meta">{allChaptersWithCustom($tracker, sub.code).length} chapters · {st.n.toLocaleString()} questions</p>
				<div class="rail"><i style="width:{pctOf(st)}%"></i></div>
				<div class="statline">
					{#each bits(st) as b}<span class={b.cls}><b>{b.value}</b> {b.label}</span>{/each}
				</div>
			</button>
		{/each}
	</div>
	{/if}
	{#if sec.has('log-legend')}
	<div class="legend" style:order={sec.orderOf('log-legend')}>
		<span><i class="c"></i> correct</span>
		<span><i class="w"></i> wrong</span>
		<span><i class="x"></i> could not solve</span>
		<span><i class="d"></i> solved, not marked</span>
		<span><i class="f"></i> review</span>
	</div>
	{/if}
	</div>
{:else if !module}
	<header class="page-header pagehead">
		<div class="page-header-copy">
			<p class="page-eyebrow eyebrow" style="color:{subject.accent}">{subject.name}</p>
			<h1 class="page-title">{subject.name}</h1>
			<p class="page-subtitle sub">{subjectStats($tracker, subject.code).done.toLocaleString()} solved · {pctOf(subjectStats($tracker, subject.code))}% of the syllabus</p>
		</div>
	</header>
	<div class="grid g2">
		{#each subject.modules as mo (mo.id)}
			{@const st = moduleStats($tracker, subject.code, mo.id)}
			<button type="button" class="card" on:click={() => open({ s: subject.code, m: mo.id })}>
				<div class="card-top"><h3>{mo.name}</h3>{#if mo.chapters.length}<span class="pct" class:zero={!pctOf(st)}>{pctOf(st)}%</span>{/if}</div>
				{#if mo.chapters.length}
					<div class="rail"><i style="width:{pctOf(st)}%"></i></div>
					<p class="note">{mo.chapters.map((c) => `${c.no}. ${c.name}`).join(' · ')}</p>
				{:else}
					<p class="note">No chapters here yet.</p>
				{/if}
			</button>
		{/each}
	</div>
{:else if !chapter}
	<header class="page-header pagehead">
		<div class="page-header-copy">
			<p class="page-eyebrow eyebrow" style="color:{subject.accent}">{subject.name}</p>
			<h1 class="page-title">{module.name}</h1>
		</div>
	</header>
	<div class="grid g2">
		{#each module.chapters as ch (ch.no)}
			{@const st = chapterStats($tracker, subject.code, ch.no)}
			<button type="button" class="card" on:click={() => open({ s: subject.code, m: module.id, c: ch.no })}>
				<div class="card-top"><h3>{ch.no}. {ch.name}</h3><span class="pct" class:zero={!pctOf(st)}>{pctOf(st)}%</span></div>
				<div class="rail"><i style="width:{pctOf(st)}%"></i></div>
				<div class="statline">
					<span><b>{st.done}</b>/{st.n} solved</span>
					{#each bits(st) as b}<span class={b.cls}><b>{b.value}</b> {b.label}</span>{/each}
				</div>
			</button>
		{/each}
	</div>
{:else if !exercise}
	<header class="page-header pagehead">
		<div class="page-header-copy">
			<p class="page-eyebrow eyebrow" style="color:{subject.accent}">{subject.name} · {module.name}</p>
			<h1 class="page-title">{chapter.no}. {chapter.name}</h1>
		</div>
		<div class="page-header-actions">
			<button type="button" class="btn-ghost" on:click={() => { uiClick(); showAddExercise = true; }} style="display: flex; align-items: center; gap: 0.4rem; padding: 0.45rem 0.85rem; border-radius: 10px; font-size: 0.76rem; font-weight: 700; background: var(--surface-subtle); border: 1px solid var(--border-subtle); color: var(--text-secondary); cursor: pointer; transition: all 0.15s ease;">
				<NavIcon name="plus" size={13} /> Add Exercise
			</button>
		</div>
	</header>
	<div class="grid g2">
		{#each visibleExercises($tracker, subject.code, chapter.no) as ex (ex.code)}
			{@const st = exerciseStats($tracker, subject.code, chapter.no, ex.code)}
			{@const mosaic = cellClasses($tracker, subject.code, chapter.no, ex.code)}
			<button type="button" class="card ex" on:click={() => open({ s: subject.code, m: module.id, c: chapter.no, e: ex.code })}>
				<div class="card-top">
					<div>
						<h3>{ex.name}</h3>
						<p class="exsub">{ex.tag} · {st.n ? `${st.n} questions` : 'no questions set'}</p>
					</div>
					{#if st.n}<span class="pct" class:zero={!pctOf(st)}>{pctOf(st)}%</span>{/if}
				</div>
				{#if st.n}
					<div class="mosaic">{#each mosaic as cls}<i class="cell {cls}"></i>{/each}</div>
					<div class="statline">
						<span><b>{st.done}</b>/{st.n} solved</span>
						{#each bits(st) as b}<span class={b.cls}><b>{b.value}</b> {b.label}</span>{/each}
					</div>
				{:else}
					<p class="note">Open it to say how many questions it has.</p>
				{/if}
			</button>
		{:else}
			<p class="emptywide">No exercises here yet.</p>
		{/each}
	</div>
{:else if exCount === 0}
	<header class="page-header pagehead">
		<div class="page-header-copy">
			<p class="page-eyebrow eyebrow" style="color:{subject.accent}">{chapter.no}. {chapter.name}</p>
			<h1 class="page-title">{exercise.name}</h1>
			<p class="page-subtitle sub">This exercise has no questions yet.</p>
		</div>
	</header>
	<div class="panel">
		<p class="blabel">How many questions are in this exercise?</p>
		<div class="row">
			<input bind:value={newCount} type="number" min="1" max="2000" placeholder="e.g. 56" aria-label="Question count" on:keydown={(e) => { if (e.key === 'Enter') createTable(); }} />
			<button type="button" class="primary" on:click={createTable}>Create the table</button>
		</div>
		{#if countMsg}<p class="msg">{countMsg}</p>{/if}
	</div>
{:else}
	<QuestionSheet loc={{ sc: subject.code, ch: chapter.no, ex: exercise.code }} exName={exercise.name} exTag={`${chapter.no}. ${chapter.name} · ${exercise.tag}`} />
{/if}

{#if showAddExercise && chapter && subject}
	<AddExerciseModal 
		subject={subject} 
		chapter={chapter} 
		on:close={() => (showAddExercise = false)} 
	/>
{/if}
{/if}

<style>
	.crumbs { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem; margin-bottom: 1.1rem; color: var(--border-subtle); font-size: .76rem; font-weight: 700; }
	.crumbs button { border: 0; background: transparent; color: var(--text-secondary); font-size: .76rem; font-weight: 700; padding: .15rem .3rem; border-radius: 7px; }
	.crumbs button:hover { color: var(--accent); background: var(--accent-soft); }
	.crumbs button.here, .crumbs span.here { color: var(--text-primary); }
	.pagehead { margin-bottom: 1.3rem; }
	.eyebrow { margin: 0 0 .3rem; color: var(--accent); font-size: .68rem; font-weight: 800; letter-spacing: .12em; text-transform: uppercase; }
	h1 { margin: 0 0 .35rem; font-size: clamp(1.5rem, 3vw, 2.1rem); letter-spacing: -.04em; }
	.sub { margin: 0; max-width: 62ch; color: var(--text-secondary); font-size: .88rem; line-height: 1.55; }
	.sec-flow { display: flex; flex-direction: column; gap: .95rem; }
	.totalcard { display: flex; align-items: center; gap: .9rem; padding: .95rem 1.1rem; border: 1px solid var(--border-subtle); border-radius: 18px; background: var(--surface-panel); box-shadow: var(--shadow-card); }
	.totalcard .pct { padding: .3rem .7rem; border-radius: 99px; background: var(--accent); color: var(--accent-contrast, white); font-size: .9rem; font-weight: 800; }
	.totalcard b { font-size: 1.05rem; }
	.totalcard small { display: block; color: var(--text-secondary); font-size: .74rem; }
	.grid { display: grid; gap: .9rem; }
	.g3 { grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); }
	.g2 { grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); }
	.card { position: relative; display: grid; gap: .55rem; padding: 1.05rem 1.15rem; border: 1px solid var(--border-subtle); border-radius: 18px; background: var(--surface-panel); box-shadow: var(--shadow-card); text-align: left; color: var(--text-primary); transition: transform .16s ease, border-color .16s ease; }
	.card:hover { transform: translateY(-2px); border-color: color-mix(in srgb, var(--accent), transparent 55%); }
	.card .bar { position: absolute; left: 0; top: 14px; bottom: 14px; width: 4px; border-radius: 99px; background: var(--c, var(--accent)); }
	.card-top { display: flex; align-items: flex-start; justify-content: space-between; gap: .8rem; }
	.top-rights { display: flex; align-items: center; gap: .4rem; }
	.elo-tag { display: inline-flex; align-items: center; gap: .25rem; padding: .18rem .55rem; border-radius: 99px; background: color-mix(in srgb, var(--elo), transparent 85%); color: color-mix(in srgb, var(--elo) 55%, var(--text-primary)); font-size: .64rem; font-weight: 850; letter-spacing: .05em; text-transform: uppercase; border: 1px solid color-mix(in srgb, var(--elo), transparent 60%); }
	h2 { margin: 0; font-size: 1.05rem; letter-spacing: -.03em; }
	h3 { margin: 0; font-size: .95rem; letter-spacing: -.02em; }
	.pct { padding: .18rem .55rem; border-radius: 99px; background: var(--accent); color: var(--accent-contrast, white); font-size: .74rem; font-weight: 800; }
	.pct.zero { background: var(--surface-subtle); color: var(--text-secondary); }
	.meta, .note, .exsub { margin: 0; color: var(--text-secondary); font-size: .76rem; line-height: 1.5; }
	.rail { height: 6px; border-radius: 99px; background: var(--surface-subtle); overflow: hidden; }
	.rail i { display: block; height: 100%; border-radius: 99px; background: var(--c, var(--accent)); transition: width .3s ease; }
	.statline { display: flex; flex-wrap: wrap; gap: .7rem; color: var(--text-secondary); font-size: .72rem; font-weight: 650; }
	.statline b { color: var(--text-primary); }
	.statline .ok b { color: var(--success); }
	.statline .no b { color: var(--danger); }
	.statline .cant b { color: var(--warning); }
	.statline .flag b { color: var(--accent); }
	.mosaic { display: flex; flex-wrap: wrap; gap: 3px; }
	.cell { width: 9px; height: 9px; border-radius: 3px; background: var(--surface-subtle); }
	.cell.c { background: var(--success); }
	.cell.w { background: var(--danger); }
	.cell.x { background: var(--warning); }
	.cell.d { background: var(--text-secondary); }
	.cell.f { box-shadow: inset 0 0 0 1.5px var(--accent); background: var(--surface-subtle); }
	.legend { display: flex; flex-wrap: wrap; gap: 1rem; margin-top: 1.2rem; color: var(--text-secondary); font-size: .74rem; font-weight: 650; }
	.legend span { display: inline-flex; align-items: center; gap: .4rem; }
	.legend i { width: 11px; height: 11px; border-radius: 4px; background: var(--surface-subtle); }
	.legend i.c { background: var(--success); }
	.legend i.w { background: var(--danger); }
	.legend i.x { background: var(--warning); }
	.legend i.d { background: var(--text-secondary); }
	.legend i.f { box-shadow: inset 0 0 0 1.5px var(--accent); }
	.panel { max-width: 460px; padding: 1.1rem 1.2rem; border: 1px solid var(--border-subtle); border-radius: 18px; background: var(--surface-panel); }
	.blabel { margin: 0 0 .6rem; color: var(--text-secondary); font-size: .72rem; font-weight: 750; letter-spacing: .06em; text-transform: uppercase; }
	.row { display: flex; gap: .55rem; }
	.row input { width: 140px; height: 44px; padding: 0 .7rem; border: 1px solid var(--border-subtle); border-radius: 11px; background: var(--surface-subtle); color: var(--text-primary); font-size: .9rem; }
	.primary { height: 44px; padding: 0 1rem; border: 0; border-radius: 11px; background: var(--accent); color: var(--accent-contrast, white); font-size: .82rem; font-weight: 750; }
	.msg { margin: .6rem 0 0; color: var(--danger); font-size: .78rem; font-weight: 650; }
	.emptywide { color: var(--text-secondary); font-size: .86rem; }

	@media (max-width: 768px) {
		.crumbs {
			overflow-x: auto;
			white-space: nowrap;
			flex-wrap: nowrap;
			-webkit-overflow-scrolling: touch;
			padding-bottom: 0.35rem;
			scrollbar-width: none;
			touch-action: pan-x;
		}
		.crumbs::-webkit-scrollbar { display: none; }
		.crumbs button {
			flex-shrink: 0;
			min-height: 38px;
			display: inline-flex;
			align-items: center;
			padding: 0.3rem 0.55rem;
		}
		.crumbs span { flex-shrink: 0; }
		.pagehead {
			flex-direction: column !important;
			align-items: flex-start !important;
			gap: 0.75rem;
		}
		.pagehead button {
			align-self: flex-start;
			min-height: 42px;
			padding: 0.55rem 0.9rem !important;
		}
		.g2, .g3 { grid-template-columns: 1fr; }
		.totalcard { flex-direction: column; align-items: flex-start; gap: 0.5rem; }
		.row { flex-direction: column; align-items: stretch; }
		.row input { width: 100%; min-height: 44px; }
		.primary { width: 100%; min-height: 44px; }
		.card-top { flex-wrap: wrap; }
	}

	.log-quick-strip {
		background: var(--surface-panel, rgba(24, 24, 27, 0.7));
		border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.08));
		border-radius: 16px;
		padding: 12px 14px;
		display: flex;
		flex-direction: column;
		gap: 8px;
		backdrop-filter: blur(14px);
		box-shadow: var(--shadow-card, 0 4px 16px rgba(0,0,0,0.06));
	}
	.lqs-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 8px;
	}
	.lqs-title {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--accent, #6366f1);
		font-size: 0.8rem;
	}
	.lqs-title strong {
		color: var(--text-primary);
	}
	.lqs-sub {
		font-size: 0.72rem;
		color: var(--text-tertiary);
		margin-left: 4px;
	}
	.lqs-toggle-btn {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 4px 10px;
		border-radius: 99px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
		color: var(--text-secondary);
		font-size: 0.72rem;
		font-weight: 650;
		cursor: pointer;
		transition: all 0.15s ease;
		font-family: inherit;
	}
	.lqs-toggle-btn:hover {
		color: var(--text-primary);
		border-color: var(--accent);
	}
	.lqs-body {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding-top: 8px;
		border-top: 1px solid var(--border-subtle);
	}
	.lqs-sub-row {
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
	}
	.lqs-sub-pill {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 5px 12px;
		border-radius: 99px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
		color: var(--text-secondary);
		font-size: 0.75rem;
		font-weight: 650;
		cursor: pointer;
		transition: all 0.15s ease;
	}
	.lqs-sub-pill .sub-dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--sc);
	}
	.lqs-sub-pill.active {
		background: color-mix(in srgb, var(--sc) 16%, transparent);
		border-color: var(--sc);
		color: var(--text-primary);
	}
	.lqs-actions-row {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
	}
	.lqs-action-label {
		font-size: 0.75rem;
		color: var(--text-secondary);
		font-weight: 600;
	}
	.lqs-btns {
		display: inline-flex;
		gap: 5px;
	}
	.lqs-btn {
		padding: 4px 12px;
		border-radius: 7px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
		color: var(--text-primary);
		font-size: 0.75rem;
		font-weight: 700;
		cursor: pointer;
		transition: all 0.15s ease;
	}
	.lqs-btn:hover {
		border-color: var(--accent);
		color: var(--accent);
	}
	.lqs-btn.primary {
		background: var(--accent);
		color: white;
		border-color: var(--accent);
	}
	.lqs-success-tag {
		font-size: 0.73rem;
		font-weight: 700;
		color: var(--success, #10b981);
	}
</style>
