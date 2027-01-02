<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { page } from '$app/stores';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import Modal from '$lib/components/ui/Modal.svelte';
	import PlannerGuide from '$lib/components/plan/PlannerGuide.svelte';
	import TaskForm from '$lib/components/plan/TaskForm.svelte';
	import TaskDetail from '$lib/components/plan/TaskDetail.svelte';
	import ReflectionJournal from '$lib/components/plan/ReflectionJournal.svelte';
	import GoalsTracker from '$lib/components/plan/GoalsTracker.svelte';
	import DailyPlannerTimetableWidget from '$lib/components/plan/DailyPlannerTimetableWidget.svelte';
	import { applyRoutine, autoBalancePlannerTasks, celebration, moveTaskToDay, reorderDayTasks, saveRoutine, toggleTask, tracker, transferTodosToPlanner } from '$lib/stores/tracker';
	import { TASK_COLORS, SUBJECTS, subjectColor, subjectName } from '$lib/state/subjects';
	import { addDaysKey, dayKeyOf, monthLabelOf, parseKey, startOfWeek, todayKey } from '$lib/state/dates';
	import type { HomeworkItem } from '$lib/types/tracker';
	import { getAIPlannerBalance } from '$lib/services/ai';
	import { buildAcademicConstraintPrompt } from '$lib/services/aiContext';
	import { defaultElo } from '$lib/state/gamification';
	import { createSectionViewHelper } from '$lib/state/sections';

	$: sec = createSectionViewHelper($tracker.ui, '/plan');
	let tab: 'planner' | 'goals' = 'planner';
	let lastPlanDefaultView: string | undefined;
	$: if (sec.defaultView !== lastPlanDefaultView) {
		lastPlanDefaultView = sec.defaultView;
		if (!$page.url.searchParams.get('tab')) {
			tab = sec.defaultView === 'goals' ? 'goals' : 'planner';
		}
	}
	let view: 'week' | 'month' = 'week';
	let cursor = new Date();
	let selectedDay = todayKey();
	let guideOpen = false;
	let libraryOpen = false;

	let balancerOpen = false;
	let balanceDays = 7;

	let aiBalancing = false;
	let aiError = '';

	const isClassItem = (task: HomeworkItem) =>
		Boolean(
			task.isClass === true ||
			task.kind === 'class' ||
			task.locked === true ||
			(task.title && task.title.toLowerCase().startsWith('[class]'))
		);

	async function runAutoBalance() {
		if (aiBalancing) return;
		aiBalancing = true;
		aiError = '';
		try {
			const today = todayKey();
			const maxDate = addDaysKey(today, balanceDays - 1);
			// Coaching classes are strictly immune to auto-balancing and cannot be displaced
			const pendingTasks = ($tracker.h || []).filter(
				(task) => !task.done && !isClassItem(task) && (!task.due || task.due <= maxDate)
			);
			if (pendingTasks.length === 0) {
				balancerOpen = false;
				celebration.set('No pending tasks to balance.');
				return;
			}
			
			const elo = $tracker.gamification?.elo || defaultElo();
			const days = [];
			for (let i = 0; i < balanceDays; i++) {
				days.push(addDaysKey(today, i));
			}

			const scheduledClasses = ($tracker.h || [])
				.filter((t) => isClassItem(t) && t.due)
				.map((t) => ({ date: t.due || '', subject: (t.s || '') as string, topic: t.title || 'Lecture' }));

			const taskInput = pendingTasks.map((t) => ({
				id: t.id,
				text: (t.title || t.text || '') as string,
				sub: (t.s || t.sub || '') as string,
				ch: t.ch,
				subs: (t.subs || []).map((s) => typeof s === 'string' ? s : (s as any).title)
			}));
			const constraint = buildAcademicConstraintPrompt($tracker);
			const map = await getAIPlannerBalance(taskInput, days, elo, constraint, scheduledClasses);

			const count = await autoBalancePlannerTasks(map);
			celebration.set(`⚡ Auto-balanced ${count} tasks across ${balanceDays} days!`);
			balancerOpen = false;
		} catch (e: any) {
			aiError = e.message || 'Failed to auto-balance schedule.';
		} finally {
			aiBalancing = false;
		}
	}

	let query = '';
	let subjectFilter = '';
	let detailTask: HomeworkItem | null = null;
	let detailOpen = false;
	let dragId: string | null = null;
	let plannerRoot: HTMLElement;

	const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

	$: today = todayKey();
	$: allTasks = (() => {
		const map = new Map<string, HomeworkItem>();
		for (const t of $tracker.hd || []) map.set(t.id, t);
		for (const t of $tracker.h || []) map.set(t.id, t);
		return Array.from(map.values());
	})();
	$: tasksOn = (day: string) => allTasks.filter((t) => t.due === day);
	$: weekDays = Array.from({ length: 7 }, (_, i) => dayKeyOf(addDays(startOfWeek(cursor), i)));
	$: monthDays = (() => {
		const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
		const start = startOfWeek(first);
		const days: string[] = [];
		for (let i = 0; i < 42; i++) days.push(dayKeyOf(addDays(start, i)));
		return days;
	})();
	$: dayTasks = tasksOn(selectedDay || today)
		.filter((t) => {
			const q = query.trim().toLowerCase();
			if (q && !(t.title ?? '').toLowerCase().includes(q)) return false;
			if (subjectFilter && t.s !== subjectFilter) return false;
			return true;
		})
		.sort((a, b) => {
			if (a.st && b.st) return a.st.localeCompare(b.st);
			if (a.st && !b.st) return -1;
			if (!a.st && b.st) return 1;
			return 0;
		});
	$: tickableTasks = dayTasks.filter((t) => !isClassItem(t));
	$: dayDone = tickableTasks.filter((t) => t.done).length;
	$: sel = parseKey(selectedDay || today);
	$: selMonth = sel.toLocaleDateString('en-US', { month: 'short' }).toUpperCase();
	$: selWeekday = sel.toLocaleDateString('en-US', { weekday: 'long' });

	function addDays(date: Date, n: number) {
		const d = new Date(date);
		d.setHours(12, 0, 0, 0);
		d.setDate(d.getDate() + n);
		return d;
	}

	function step(dir: -1 | 1) {
		if (view === 'week') cursor = addDays(cursor, dir * 7);
		else cursor = new Date(cursor.getFullYear(), cursor.getMonth() + dir, 1);
	}
	function goToday() { cursor = new Date(); selectedDay = today; }
	function selectDay(day: string) {
		selectedDay = day;
		cursor = parseKey(day);
		plannerRoot?.querySelector('.day-detail')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
	}

	function onToggle(id: string) {
		const targetTask = ($tracker.h || []).find((t) => t.id === id) || ($tracker.hd || []).find((t) => t.id === id);
		if (targetTask && isClassItem(targetTask)) return; // Classes are scheduled fixtures, not tickable to-dos!
		if (toggleTask(id)) celebration.set('Task Completed!');
	}
	function applyMove(id: string, day: string) { moveTaskToDay(id, day); }
	function reorder(dragId: string, overId: string) { reorderDayTasks(dragId, overId); }

	let saveRoutineModalOpen = false;
	let routineNameInput = '';

	function openDetail(task: HomeworkItem) { detailTask = task; detailOpen = true; }

	function onSaveRoutine() {
		routineNameInput = '';
		saveRoutineModalOpen = true;
	}

	function handleImportTodos() {
		const transferred = transferTodosToPlanner(selectedDay);
		if (transferred > 0) {
			celebration.set(`Imported ${transferred} to-do task${transferred > 1 ? 's' : ''} to planner! 🚀`);
		} else {
			celebration.set('All open to-dos are already in planner.');
		}
	}

	const fmtTime = (v?: string) => {
		if (!v || typeof v !== 'string' || !v.includes(':')) return v || '';
		const [h, m] = v.split(':').map(Number);
		if (!Number.isFinite(h) || !Number.isFinite(m)) return v;
		return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
	};
	const isMissed = (t: HomeworkItem) => !isClassItem(t) && !t.done && (t.due ?? '') < today;

	let isDesktop = true;

	$: {
		const tabParam = $page.url.searchParams.get('tab');
		if (tabParam === 'goals' || tabParam === 'planner') {
			tab = tabParam;
		}
	}

	onMount(() => {
		isDesktop = window.innerWidth > 768;
		const onResize = () => { isDesktop = window.innerWidth > 768; };
		window.addEventListener('resize', onResize, { passive: true });

		if ($page.url.searchParams.get('new') === 'task') {
			tab = 'planner';
			requestAnimationFrame(() => plannerRoot?.querySelector<HTMLInputElement>('.task-form input[type="text"]')?.focus());
		}

		return () => window.removeEventListener('resize', onResize);
	});

	async function handleAddBlock() {
		tab = 'planner';
		await tick();
		const input = plannerRoot?.querySelector<HTMLInputElement>('.task-form input[type="text"], .task-form input');
		if (input) {
			input.scrollIntoView({ behavior: 'smooth', block: 'center' });
			input.focus();
		}
	}
</script>

<svelte:head><title>Plan · BTracker</title></svelte:head>

<div class="plan" bind:this={plannerRoot}>
	<header class="page-header">
		<div class="page-header-copy">
			<span class="page-eyebrow">Execution Architecture</span>
			<h1 class="page-title">Planner &amp; Routine</h1>
			<p class="page-subtitle">Timeblock high-yield deep work sessions, align daily goals, and execute with disciplined cadence.</p>
		</div>
		<div class="page-header-actions">
			<div class="segmented-control" role="tablist">
				<button type="button" role="tab" aria-selected={tab === 'planner'} class:active={tab === 'planner'} on:click={() => tab = 'planner'}>Daily Planner</button>
				<button type="button" role="tab" aria-selected={tab === 'goals'} class:active={tab === 'goals'} on:click={() => tab = 'goals'}>Goals Tracker</button>
			</div>
			<button type="button" class="tool btn-primary" on:click={handleAddBlock}>
				<NavIcon name="plus" size={14} /> Add Block
			</button>
		</div>
	</header>

	{#if tab === 'planner'}
		{#if sec.has('plan-toolbar')}
		<div class="toolbar">
			<span class="legend"><i class="missed-dot"></i> Amber = missed task</span>
			<button type="button" class="tool" on:click={goToday}>Today</button>
			<button type="button" class="tool icon" aria-label="Previous" on:click={() => step(-1)}><NavIcon name="chevron" size={14} /></button>
			<button type="button" class="tool icon" aria-label="Next" on:click={() => step(1)}><span class="flip"><NavIcon name="chevron" size={14} /></span></button>
			<b class="cursor-label">{monthLabelOf(cursor)}</b>
			<button type="button" class="tool" on:click={() => balancerOpen = true}><NavIcon name="plan" size={13} /> Auto Balance</button>
			<button type="button" class="tool" on:click={() => guideOpen = true}><NavIcon name="info" size={13} /> Guide</button>
			<div class="segmented-control" style="margin-left: auto;">
				<button type="button" class:active={view === 'week'} on:click={() => view = 'week'}>Week</button>
				<button type="button" class:active={view === 'month'} on:click={() => view = 'month'}>Month</button>
			</div>
		</div>
		{/if}

		{#if sec.has('plan-strip')}
		{#if view === 'week'}
			<div class="week-strip">
				{#each weekDays as day, i (day)}
					{@const count = tasksOn(day).length}
					<button
						type="button"
						class="day-cell"
						class:today={day === today}
						class:selected={day === selectedDay}
						aria-label="{day}, {count} tasks"
						on:click={() => selectDay(day)}
						on:dragover|preventDefault={(e) => { if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'; }}
						on:drop|preventDefault={(e) => {
							const droppedId = dragId || e.dataTransfer?.getData('text/plain');
							if (droppedId) { applyMove(droppedId, day); dragId = null; }
						}}
					>
						<small>{WEEKDAYS[i]}</small>
						<span class="num">{parseKey(day).getDate()}</span>
						{#if count}<em class="count">{count}</em>{/if}
						{#if day === selectedDay}<span class="plan-day"><span class="plan-day-full">Plan this day</span><span class="plan-day-short">Plan</span></span>{/if}
					</button>
				{/each}
			</div>
		{:else}
			<div class="month-grid">
				{#each WEEKDAYS as w}<small>{w}</small>{/each}
				{#each monthDays as day (day)}
					{@const d = parseKey(day)}
					{@const outside = d.getMonth() !== cursor.getMonth()}
					<button
						type="button"
						class="month-cell"
						class:outside
						class:today={day === today}
						class:selected={day === selectedDay}
						on:click={() => selectDay(day)}
						on:dragover|preventDefault={(e) => { if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'; }}
						on:drop|preventDefault={(e) => {
							const droppedId = dragId || e.dataTransfer?.getData('text/plain');
							if (droppedId) { applyMove(droppedId, day); dragId = null; }
						}}
					>
						<span class="num">{d.getDate()}</span>
						{#if tasksOn(day).length}<span class="dots">{#each tasksOn(day).slice(0, 4) as t}<i style="background: {TASK_COLORS[(t.col ?? 0) % TASK_COLORS.length]}"></i>{/each}</span>{/if}
					</button>
				{/each}
			</div>
		{/if}
		{/if}

		<div class="planner-grid">
			{#if sec.has('plan-timetable') || sec.has('plan-tasks') || sec.has('plan-reflection')}
			<section class="day-detail" style="display: flex; flex-direction: column; gap: 0.85rem;">
				<header style="order: 0;">
					<span class="month-badge">{selMonth}</span>
					<div class="day-head">
						<b>{sel.getDate()}</b>
						<small>{selWeekday} · {dayDone}/{dayTasks.length} tasks</small>
					</div>
					<div class="day-actions">
						<button type="button" class="tool" on:click={handleImportTodos} title="Import open to-dos into planner"><NavIcon name="list" size={13} /> Import To-Dos</button>
						<button type="button" class="tool" on:click={() => libraryOpen = true}><NavIcon name="library" size={13} /> Library</button>
						<button type="button" class="tool" on:click={onSaveRoutine}><NavIcon name="plus" size={13} /> Save</button>
					</div>
				</header>

				{#if sec.has('plan-timetable')}
				<div style:order={sec.orderOf('plan-timetable')}>
					<DailyPlannerTimetableWidget dayKey={selectedDay} />
				</div>
				{/if}

				{#if sec.has('plan-tasks')}
				<div style:order={sec.orderOf('plan-tasks')}>
				<div class="list-tools">
					<span class="search"><NavIcon name="search" size={14} /><input type="text" placeholder="Search tasks..." bind:value={query} aria-label="Search tasks" /></span>
					<span class="funnel">
						<NavIcon name="funnel" size={13} />
						<select bind:value={subjectFilter} aria-label="Filter by subject">
							<option value="">All Subjects</option>
							{#each SUBJECTS as s}<option value={s.code}>{s.name}</option>{/each}
						</select>
					</span>
				</div>

				{#if dayTasks.length}
					<ul class="task-list">
						{#each dayTasks as task (task.id)}
							<li
								class="task-row"
								class:done={!isClassItem(task) && task.done}
								class:missed={isMissed(task)}
								draggable={isDesktop && !task.done}
								on:dragstart={(e) => {
									if (!isDesktop || isClassItem(task) || (e.target as HTMLElement)?.closest('.circle-check, input, select, textarea')) {
										e.preventDefault();
										return;
									}
									dragId = task.id;
									if (e.dataTransfer) {
										e.dataTransfer.setData('text/plain', task.id);
										e.dataTransfer.effectAllowed = 'move';
									}
								}}
								on:dragend={() => dragId = null}
								on:dragover|preventDefault={(e) => { if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'; }}
								on:drop|preventDefault={(e) => {
									const droppedId = dragId || e.dataTransfer?.getData('text/plain');
									if (droppedId && droppedId !== task.id) { reorder(droppedId, task.id); }
									dragId = null;
								}}
							>
								<span class="grip" aria-hidden="true"><NavIcon name="drag" size={14} /></span>
								{#if isClassItem(task)}
									<span class="class-schedule-badge" title="Scheduled Class (Timetable fixture)">
										<NavIcon name="clock" size={11} />
									</span>
								{:else}
									<button
										type="button"
										class="circle-check"
										class:checked={task.done}
										aria-label="Toggle task"
										draggable="false"
										on:click|stopPropagation={() => onToggle(task.id)}
										on:mousedown|stopPropagation
									>
										{#if task.done}<NavIcon name="check" size={12} />{/if}
									</button>
								{/if}
								<span class="color-bar" style="background: {TASK_COLORS[(task.col ?? 0) % TASK_COLORS.length]}"></span>
								<div
									role="button"
									tabindex="0"
									class="task-copy"
									on:click={() => openDetail(task)}
									on:keydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(task); } }}
								>
									<b>{task.title}</b>
									<small>
										{#if task.st}{fmtTime(task.st)}{#if task.en} – {fmtTime(task.en)}{/if} · {/if}
										{#if task.hrs}{task.hrs}h · {/if}
										{#if task.s}<i class="dot" style="background: {subjectColor(task.s)}"></i>{subjectName(task.s)}{/if}
										{#if task.isClass || task.kind === 'class' || (task.title && task.title.toLowerCase().startsWith('[class]'))}
											<span class="class-tag font-mono">Lecture</span>
										{/if}
										{#if task.subs && task.subs.length > 0}
											<span class="subs-tag font-mono">{task.subs.length} steps</span>
										{/if}
										{#if task.test}<span class="test-tag">Test</span>{/if}
										{#if isMissed(task)}<span class="missed-tag">Missed</span>{/if}
									</small>
								</div>
							</li>
						{/each}
					</ul>
				{:else}
					<div class="empty-state">
						<div class="empty-state-icon">
							<NavIcon name="plan" size={24} />
						</div>
						<h3 class="empty-state-title">Nothing scheduled for {selWeekday}</h3>
						<p class="empty-state-desc">Add a study block using the form on the right, or import your pending to-do tasks.</p>
					</div>
				{/if}
				</div>
				{/if}

				{#if sec.has('plan-reflection')}
				<div style:order={sec.orderOf('plan-reflection')}>
					<ReflectionJournal day={selectedDay} />
				</div>
				{/if}
			</section>
			{/if}

			{#if sec.has('plan-composer') || sec.has('plan-upcoming')}
			<aside class="form-col" style="display: flex; flex-direction: column; gap: 1rem;">
				{#if sec.has('plan-composer')}
				<div style:order={sec.orderOf('plan-composer')}>
					<TaskForm day={selectedDay} />
				</div>
				{/if}
				{#if sec.has('plan-upcoming')}
				<section class="your-goals" style:order={sec.orderOf('plan-upcoming')}>
					<p class="label">Upcoming this week</p>
					{#each weekDays.filter((d) => d !== selectedDay && tasksOn(d).length).slice(0, 4) as day}
						<button type="button" class="mini-day" on:click={() => selectDay(day)}>
							<b>{parseKey(day).toLocaleDateString('en-US', { weekday: 'short' })} {parseKey(day).getDate()}</b>
							<span>{tasksOn(day).length} tasks</span>
							<NavIcon name="arrow-right" size={13} />
						</button>
					{:else}
						<p class="mini-empty">No other days planned this week.</p>
					{/each}
				</section>
				{/if}
			</aside>
			{/if}
		</div>
	{:else if tab === 'goals'}
		<GoalsTracker />
	{/if}
</div>

<PlannerGuide bind:open={guideOpen} />
<TaskDetail bind:open={detailOpen} task={detailTask} />

<Modal bind:open={libraryOpen} title="Task Library" width="480px">
	{#if $tracker.lib.length}
		<ul class="lib-list">
			{#each $tracker.lib as routine (routine.id)}
				<li>
					<div>
						<b>{routine.n}</b>
						<small>{routine.tasks.length} tasks{#if routine.tasks[0]?.s} · starts with {subjectName(routine.tasks[0].s)}{/if}</small>
					</div>
					<button type="button" class="apply" on:click={() => { applyRoutine(routine.id, selectedDay); libraryOpen = false; }}>Apply →</button>
				</li>
			{/each}
		</ul>
	{:else}
		<p class="lib-empty">No routines saved yet. Plan a day, then hit <b>+ Save</b> to store it here for reuse.</p>
	{/if}
</Modal>

<Modal bind:open={balancerOpen} title="✨ AI Schedule Balancer" width="400px">
	<div style="display: flex; flex-direction: column; gap: 1rem; padding: 0.5rem 0;" class:gemini-glow-box={aiBalancing}>
		{#if aiBalancing}
			<div class="gemini-loader-container">
				<div class="gemini-orb"></div>
				<p class="gemini-shimmer-text">AI is balancing your schedule...</p>
			</div>
		{:else}
			<p style="color: var(--text-secondary); font-size: 0.9rem; margin: 0; line-height: 1.5;">
				AI will gather your overdue and pending tasks and intelligently distribute them across the upcoming days, prioritizing subjects where your Elo is weakest.
			</p>
			{#if aiError}
				<div style="color: #e0455a; background: color-mix(in srgb, #e0455a 15%, transparent); padding: 0.6rem; border-radius: 8px; font-size: 0.85rem; font-weight: 700;">
					{aiError}
				</div>
			{/if}
			<label style="display: flex; flex-direction: column; gap: 0.4rem; font-weight: 600; font-size: 0.85rem; color: var(--text-secondary);">
				Distribute across how many days?
				<input type="number" bind:value={balanceDays} min="1" max="30" style="padding: 0.6rem; border-radius: 8px; border: 1px solid var(--border-subtle); background: var(--surface-subtle); color: var(--text-primary);" />
			</label>
		{/if}
	</div>
	<svelte:fragment slot="footer">
		<button type="button" class="text-btn" disabled={aiBalancing} on:click={() => balancerOpen = false} style="padding: 0.6rem 1rem; background: transparent; border: none; color: var(--text-secondary); cursor: pointer; font-weight: 600;">Cancel</button>
		<button type="button" class="primary-btn" disabled={aiBalancing} on:click={runAutoBalance} style="padding: 0.6rem 1.25rem; background: var(--accent); color: var(--accent-contrast, white); border: none; border-radius: 8px; font-weight: 600; cursor: pointer; display: flex; align-items: center; gap: 0.4rem;"><NavIcon name="sparkles" size={14} /> Balance Now</button>
	</svelte:fragment>
</Modal>

<Modal bind:open={saveRoutineModalOpen} title="Save Routine to Library" width="400px">
	<div style="display: flex; flex-direction: column; gap: 0.6rem; padding: 0.5rem 0;">
		<label style="display: flex; flex-direction: column; gap: 0.4rem; font-weight: 600; font-size: 0.85rem; color: var(--text-secondary);">
			Routine Name
			<input
				type="text"
				placeholder="e.g. Sunday Mock + Revision Drill"
				bind:value={routineNameInput}
				on:keydown={(e) => { if (e.key === 'Enter' && routineNameInput.trim()) { saveRoutine(routineNameInput.trim(), selectedDay); saveRoutineModalOpen = false; } }}
				style="padding: 0.6rem; border-radius: 8px; border: 1px solid var(--border-subtle); background: var(--surface-subtle); color: var(--text-primary);"
			/>
		</label>
	</div>
	<svelte:fragment slot="footer">
		<button type="button" class="text-btn" on:click={() => saveRoutineModalOpen = false} style="padding: 0.6rem 1rem; background: transparent; border: none; color: var(--text-secondary); cursor: pointer; font-weight: 600;">Cancel</button>
		<button
			type="button"
			class="primary-btn"
			disabled={!routineNameInput.trim()}
			on:click={() => {
				if (routineNameInput.trim()) {
					saveRoutine(routineNameInput.trim(), selectedDay);
					saveRoutineModalOpen = false;
				}
			}}
			style="padding: 0.6rem 1.25rem; background: var(--accent); color: var(--accent-contrast, white); border: none; border-radius: 8px; font-weight: 600; cursor: pointer;"
		>
			Save Routine
		</button>
	</svelte:fragment>
</Modal>


<style>
	.plan { display: grid; gap: 1.1rem; }

	.toolbar { display: flex; align-items: center; gap: .55rem; flex-wrap: wrap; }
	.legend { display: inline-flex; align-items: center; gap: .4rem; color: var(--text-secondary); font-size: .64rem; font-weight: 750; letter-spacing: .06em; text-transform: uppercase; }
	.missed-dot { width: 9px; height: 9px; border: 1.6px solid var(--text-secondary); border-radius: 99px; background: transparent; }
	.tool { display: inline-flex; align-items: center; gap: .35rem; height: 40px; padding: 0 .75rem; border: 1px solid var(--border-subtle); border-radius: 12px; background: var(--surface-panel); color: var(--text-secondary); font-size: .72rem; font-weight: 600; cursor: pointer; font-family: inherit; transition: all .18s var(--ease-ios-spring); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05); }
	.tool:hover { color: var(--text-primary); border-color: var(--accent); }
	.tool:active { transform: scale(0.965); }
	.tool.icon { width: 38px; justify-content: center; padding: 0; }
	.flip { display: grid; transform: rotate(180deg); }
	.cursor-label { font-size: .86rem; letter-spacing: -.02em; font-weight: 650; }

	.week-strip { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: .5rem; }
	.day-cell { position: relative; display: grid; gap: .3rem; justify-items: center; align-content: start; min-width: 0; overflow: hidden; padding: .8rem .4rem 1.8rem; border: 1px solid var(--border-subtle); border-radius: 16px; background: var(--surface-panel); color: var(--text-primary); cursor: pointer; font-family: inherit; transition: border-color .18s var(--ease-ios-spring), transform .18s var(--ease-ios-spring), box-shadow .18s var(--ease-ios-spring); min-height: 90px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05); }
	.day-cell:hover { transform: translateY(-1px); }
	.day-cell:active { transform: scale(0.97); }
	.day-cell.selected { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-soft), inset 0 1px 0 rgba(255, 255, 255, 0.1); }
	.day-cell small { color: var(--text-secondary); font-size: .62rem; font-weight: 750; letter-spacing: .08em; }
	.day-cell .num { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 99px; font-size: .84rem; font-weight: 750; }
	.day-cell.today .num { color: var(--accent-contrast, white); background: var(--accent); box-shadow: 0 2px 8px color-mix(in srgb, var(--accent), transparent 50%); }
	.day-cell.selected:not(.today) .num { border: 2px solid var(--accent); }
	.count { padding: .12rem .5rem; border-radius: 99px; background: var(--surface-subtle); color: var(--text-secondary); font-size: .6rem; font-style: normal; font-weight: 700; }
	.plan-day { position: absolute; bottom: .4rem; left: 50%; transform: translateX(-50%); max-width: calc(100% - 6px); overflow: hidden; text-overflow: ellipsis; padding: .12rem .5rem; border-radius: 99px; background: var(--accent); color: var(--accent-contrast, white); font-size: .54rem; font-weight: 800; letter-spacing: .07em; text-transform: uppercase; white-space: nowrap; box-shadow: 0 2px 6px color-mix(in srgb, var(--accent), transparent 60%); }
	.plan-day-short { display: none; }

	@media (max-width: 1024px) {
		.plan-day-full { display: none; }
		.plan-day-short { display: inline; }
		.day-cell { padding-bottom: .55rem; }
		.plan-day { position: static; transform: none; max-width: 100%; padding: .1rem .4rem; }
	}

	.month-grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: .35rem; }
	.month-grid > small { color: var(--text-secondary); font-size: .6rem; font-weight: 800; letter-spacing: .08em; text-align: center; padding: .2rem 0; }
	.month-cell { display: grid; gap: .25rem; justify-items: center; min-width: 0; min-height: 58px; padding: .45rem .2rem; border: 1px solid transparent; border-radius: 11px; background: var(--surface-panel); color: var(--text-primary); cursor: pointer; font-family: inherit; }
	.month-cell.outside { opacity: .35; }
	.month-cell.selected { border-color: var(--accent); }
	.month-cell.today .num { display: grid; place-items: center; width: 24px; height: 24px; border-radius: 99px; color: var(--accent-contrast, white); background: var(--accent); }
	.month-cell .num { font-size: .74rem; font-weight: 700; }
	.dots { display: flex; gap: 3px; }
	.dots i { width: 6px; height: 6px; border-radius: 99px; }

	.planner-grid { display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(280px, 1fr); gap: 1rem; align-items: start; }
	@media (max-width: 980px) { .planner-grid { grid-template-columns: 1fr; } }

	.day-detail { display: grid; gap: .8rem; padding: 1.05rem 1.15rem; border: 1px solid var(--border-subtle); border-radius: 18px; background: var(--surface-panel); }
	.day-detail header { display: flex; align-items: center; gap: .75rem; }
	.month-badge { padding: .3rem .55rem; border-radius: 9px; background: var(--accent-soft); color: var(--accent); font-size: .62rem; font-weight: 850; letter-spacing: .08em; }
	.day-head { display: grid; }
	.day-head b { font-size: 1.05rem; line-height: 1.1; letter-spacing: -.02em; }
	.day-head small { color: var(--text-secondary); font-size: .68rem; }
	.day-actions { display: flex; gap: .45rem; margin-left: auto; }
	.day-actions .tool { height: 32px; padding: 0 .65rem; font-size: .7rem; }

	.list-tools { display: flex; gap: .5rem; flex-wrap: wrap; }
	.search { display: flex; align-items: center; gap: .5rem; flex: 1; min-width: 170px; height: 44px; padding: 0 .7rem; border: 1px solid var(--border-subtle); border-radius: 10px; background: var(--surface-subtle); color: var(--text-secondary); }
	.search input { flex: 1; border: 0; background: transparent; color: var(--text-primary); font-size: .78rem; font-family: inherit; }
	.search input:focus { outline: none; }
	.funnel { display: inline-flex; align-items: center; gap: .4rem; height: 34px; padding: 0 .7rem; border: 1px solid var(--border-subtle); border-radius: 10px; background: var(--surface-subtle); color: var(--text-secondary); }
	.funnel select { border: 0; background: transparent; color: var(--text-primary); font-size: .76rem; font-weight: 650; font-family: inherit; cursor: pointer; }
	.funnel select:focus { outline: none; }

	.task-list { list-style: none; margin: 0; padding: 0; display: grid; gap: .4rem; touch-action: pan-y; }
	.task-row {
		display: flex;
		align-items: center;
		gap: .55rem;
		padding: .55rem .75rem;
		border: 1px solid var(--border-subtle);
		border-radius: 12px;
		background: var(--surface-subtle);
		touch-action: pan-y;
		transition: opacity 0.22s ease, border-color 0.2s ease, background 0.2s ease;
	}
	.task-row:hover {
		border-color: color-mix(in srgb, var(--accent) 35%, var(--border-subtle));
		background: color-mix(in srgb, var(--surface-subtle) 90%, var(--accent) 10%);
	}
	.task-row:active { cursor: grabbing; }
	.circle-check { display: grid; flex: 0 0 22px; place-items: center; width: 22px; height: 22px; border: 2px solid var(--border-subtle); border-radius: 99px; background: transparent; color: var(--accent-contrast, #fff); cursor: pointer; touch-action: manipulation; transition: all .15s ease; }
	.circle-check:hover { border-color: var(--accent); transform: scale(1.08); }
	.circle-check.checked { border-color: #2f9e6e; background: #2f9e6e; }
	.class-schedule-badge { display: grid; flex: 0 0 22px; place-items: center; width: 22px; height: 22px; border-radius: 99px; background: color-mix(in srgb, var(--accent) 14%, transparent); border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent); color: var(--accent); }
	.color-bar { flex: 0 0 3px; width: 3px; align-self: stretch; border-radius: 99px; margin-right: 2px; }
	.task-copy { display: grid; flex: 1; gap: .18rem; min-width: 0; border: 0; background: transparent; text-align: left; color: inherit; cursor: pointer; font-family: inherit; }
	.task-copy b { font-size: .82rem; letter-spacing: -.01em; }
	.task-copy small { display: flex; align-items: center; gap: .35rem; color: var(--text-secondary); font-size: .66rem; flex-wrap: wrap; font-variant-numeric: tabular-nums; }
	.task-row.done { opacity: 0.65; }
	.task-row.done .task-copy b { color: var(--text-secondary); text-decoration: line-through; }
	.task-row.missed {
		border-color: color-mix(in srgb, var(--warning, #f59e0b) 40%, var(--border-subtle));
		background: color-mix(in srgb, var(--warning, #f59e0b) 6%, var(--surface-subtle));
	}
	.dot { width: 8px; height: 8px; border-radius: 99px; }
	.test-tag, .missed-tag, .class-tag, .subs-tag { padding: .1rem .45rem; border-radius: 99px; font-size: .56rem; font-weight: 800; letter-spacing: .05em; text-transform: uppercase; }
	.class-tag { color: var(--accent); background: color-mix(in srgb, var(--accent) 14%, transparent); border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent); }
	.subs-tag { color: var(--text-secondary); background: color-mix(in srgb, var(--surface-subtle) 80%, transparent); border: 1px solid var(--border-subtle); }
	.test-tag { color: var(--accent); background: var(--accent-soft); }
	.missed-tag { color: var(--warning, #f59e0b); background: color-mix(in srgb, var(--warning, #f59e0b) 12%, transparent); border: 1px solid color-mix(in srgb, var(--warning, #f59e0b) 28%, transparent); }

	.form-col { display: grid; gap: .8rem; }
	.your-goals { display: grid; gap: .45rem; padding: 1rem; border: 1px solid var(--border-subtle); border-radius: 16px; background: var(--surface-panel); }
	.label { margin: 0; color: var(--text-secondary); font-size: .64rem; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; }
	.mini-day { display: flex; align-items: center; gap: .55rem; padding: .55rem .7rem; border: 1px solid var(--border-subtle); border-radius: 11px; background: var(--surface-subtle); color: var(--text-primary); cursor: pointer; font-family: inherit; font-size: .74rem; }
	.mini-day b { font-size: .74rem; }
	.mini-day span { margin-left: auto; color: var(--text-secondary); font-size: .68rem; }
	.mini-day:hover { border-color: var(--accent); }
	.mini-empty { margin: 0; color: var(--text-secondary); font-size: .72rem; }

	.lib-list { list-style: none; margin: 0; padding: 0; display: grid; gap: .5rem; }
	.lib-list li { display: flex; align-items: center; gap: .7rem; padding: .7rem .8rem; border: 1px solid var(--border-subtle); border-radius: 12px; background: var(--surface-subtle); }
	.lib-list b { display: block; font-size: .8rem; }
	.lib-list small { color: var(--text-secondary); font-size: .68rem; }
	.apply { margin-left: auto; height: 44px; padding: 0 .75rem; border: 0; border-radius: 99px; background: var(--accent); color: var(--accent-contrast, white); font-size: .72rem; font-weight: 750; cursor: pointer; }
	.lib-empty { margin: 0; color: var(--text-secondary); font-size: .8rem; line-height: 1.6; }

	@media (max-width: 768px) {
		.plan {
			padding-bottom: calc(96px + max(env(safe-area-inset-bottom), 16px));
		}
		.toolbar {
			display: flex;
			flex-wrap: wrap;
			gap: 0.45rem;
			align-items: center;
		}
		.toolbar .cursor-label {
			order: 1;
			font-size: 0.95rem;
			font-weight: 700;
			margin-right: auto;
		}
		.toolbar .tool.icon {
			order: 2;
			width: 38px;
			height: 38px;
		}
		.toolbar .tool:not(.icon) {
			height: 38px;
			padding: 0 0.75rem;
			font-size: 0.75rem;
		}
		.legend {
			order: 6;
			width: 100%;
			justify-content: center;
			font-size: 0.65rem;
			padding: 0.2rem 0;
		}
		.week-strip {
			gap: 0.25rem;
		}
		.day-cell {
			padding: 0.55rem 0.15rem;
			min-height: 75px;
			border-radius: 12px;
		}
		.day-cell .num {
			width: 26px;
			height: 26px;
			font-size: 0.78rem;
		}
		.day-cell small {
			font-size: 0.56rem;
		}
		.count {
			padding: 0.08rem 0.35rem;
			font-size: 0.55rem;
		}
		.plan-day {
			font-size: 0.5rem;
			padding: 0.1rem 0.35rem;
		}
		.day-detail header {
			flex-wrap: wrap;
		}
		.day-actions {
			width: 100%;
			justify-content: flex-end;
		}
		.day-actions .tool {
			height: 36px;
			padding: 0 0.75rem;
		}
		.list-tools {
			flex-direction: column;
		}
		.search {
			min-width: 0;
			width: 100%;
			height: 42px;
		}
		.funnel {
			width: 100%;
			height: 40px;
		}
		.circle-check {
			width: 26px;
			height: 26px;
			flex: 0 0 26px;
		}
		.task-row {
			padding: 0.7rem 0.65rem;
		}
	}
</style>
