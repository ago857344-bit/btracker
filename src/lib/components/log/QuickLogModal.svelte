<script lang="ts">
	import Modal from '$lib/components/ui/Modal.svelte';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import { tracker, closeQuickLog, batchLogQuestions } from '$lib/stores/tracker';
	import UniversalLogEntryModal from '$lib/components/log/UniversalLogEntryModal.svelte';
	import { allChapters, visibleExercises } from '$lib/state/syllabus';
	import { coachingTypeOf } from '$lib/state/coaching';
	import { SUBJECTS, subjectColor, subjectName } from '$lib/state/subjects';
	import { goto } from '$app/navigation';

	$: isGeneric = coachingTypeOf($tracker) === 'GENERIC';
	let universalOpen = true;
	$: if (isGeneric && !universalOpen) closeQuickLog();

	let selectedSubject: 'P' | 'C' | 'M' = 'P';
	let selectedChapterNo = 1;
	let selectedExerciseCode = '1';
	let questionCount = 15;
	let stuckCount = 0;
	let chapterSearch = '';

	$: chapters = allChapters(selectedSubject);
	$: filteredChapters = chapterSearch.trim()
		? chapters.filter((c) => c.name.toLowerCase().includes(chapterSearch.toLowerCase()) || String(c.no).includes(chapterSearch))
		: chapters;

	$: if (!filteredChapters.some((c) => c.no === selectedChapterNo) && filteredChapters.length > 0) {
		selectedChapterNo = filteredChapters[0].no;
	}

	$: availableExercises = visibleExercises($tracker, selectedSubject, selectedChapterNo);
	$: if (!availableExercises.some((e) => e.code === selectedExerciseCode) && availableExercises.length > 0) {
		selectedExerciseCode = availableExercises[0].code;
	}

	function setSubject(code: 'P' | 'C' | 'M') {
		selectedSubject = code;
		chapterSearch = '';
		const first = allChapters(code)[0];
		if (first) selectedChapterNo = first.no;
	}

	function adjustCount(delta: number) {
		questionCount = Math.min(200, Math.max(1, questionCount + delta));
		if (stuckCount > questionCount) stuckCount = questionCount;
	}

	function adjustStuck(delta: number) {
		stuckCount = Math.min(questionCount, Math.max(0, stuckCount + delta));
	}

	function handleBatchLog() {
		batchLogQuestions(
			{ sc: selectedSubject, ch: selectedChapterNo, ex: selectedExerciseCode },
			questionCount,
			{ stuckCount }
		);
		closeQuickLog();
	}

	function openDetailedSheet() {
		closeQuickLog();
		void goto(`/log?sc=${selectedSubject}&ch=${selectedChapterNo}&ex=${selectedExerciseCode}`);
	}
</script>

{#if isGeneric}
	<UniversalLogEntryModal bind:open={universalOpen} />
{:else}
<Modal open={true} title="Rapid Question Log" width="520px" on:close={closeQuickLog}>
	<div class="quick-log-wrap">
		<p class="quick-log-intro">
			Log questions solved on paper, coaching modules, or DPPs in seconds without drilling through deep sheets.
		</p>

		<!-- Subject Picker -->
		<div class="field-block">
			<label class="field-label" for="subject-pills">Subject</label>
			<div class="sub-pills" id="subject-pills">
				{#each SUBJECTS as sub}
					<button
						type="button"
						class="sub-pill"
						class:active={selectedSubject === sub.code}
						style="--sub-acc: {subjectColor(sub.code)}"
						on:click={() => setSubject(sub.code as 'P' | 'C' | 'M')}
					>
						<span class="sub-dot"></span>
						<span class="sub-name">{sub.name}</span>
					</button>
				{/each}
			</div>
		</div>

		<!-- Chapter Picker -->
		<div class="field-block">
			<div class="field-head">
				<label class="field-label" for="ch-search">Chapter</label>
				{#if chapters.length > 8}
					<div class="search-micro">
						<NavIcon name="search" size={12} />
						<input
							id="ch-search"
							type="text"
							placeholder="Filter chapters..."
							bind:value={chapterSearch}
						/>
					</div>
				{/if}
			</div>

			<select class="chapter-select" bind:value={selectedChapterNo}>
				{#each filteredChapters as ch}
					<option value={ch.no}>{ch.no}. {ch.name}</option>
				{/each}
			</select>
		</div>

		<!-- Exercise Picker -->
		<div class="field-block">
			<label class="field-label" for="ex-select">Exercise / Source</label>
			<div class="ex-pills">
				{#each availableExercises as ex}
					<button
						type="button"
						class="ex-pill"
						class:active={selectedExerciseCode === ex.code}
						on:click={() => (selectedExerciseCode = ex.code)}
					>
						{ex.name}
					</button>
				{/each}
			</div>
		</div>

		<!-- Number of Questions Stepper -->
		<div class="field-block">
			<label class="field-label" for="q-count-input">Questions Solved</label>
			<div class="stepper-row">
				<div class="quick-presets">
					<button type="button" class="preset-btn" on:click={() => (questionCount = 5)}>5</button>
					<button type="button" class="preset-btn" on:click={() => (questionCount = 10)}>10</button>
					<button type="button" class="preset-btn" on:click={() => (questionCount = 15)}>15</button>
					<button type="button" class="preset-btn" on:click={() => (questionCount = 20)}>20</button>
					<button type="button" class="preset-btn" on:click={() => (questionCount = 30)}>30</button>
				</div>
				<div class="stepper-controls">
					<button type="button" class="step-btn" on:click={() => adjustCount(-5)} title="Minus 5">-5</button>
					<button type="button" class="step-btn" on:click={() => adjustCount(-1)} title="Minus 1">-1</button>
					<input
						id="q-count-input"
						type="number"
						class="count-input"
						min="1"
						max="200"
						bind:value={questionCount}
					/>
					<button type="button" class="step-btn" on:click={() => adjustCount(1)} title="Plus 1">+1</button>
					<button type="button" class="step-btn" on:click={() => adjustCount(5)} title="Plus 5">+5</button>
				</div>
			</div>
		</div>

		<!-- Stuck / Mistake Questions -->
		<div class="stuck-box">
			<div class="stuck-copy">
				<div class="stuck-title">
					<NavIcon name="alert" size={14} />
					<span>Flag Stuck / Doubt Questions</span>
				</div>
				<p class="stuck-sub">Marks questions for review in your Mistake Notebook.</p>
			</div>
			<div class="stuck-counter">
				<button type="button" class="step-btn mini" on:click={() => adjustStuck(-1)} disabled={stuckCount <= 0}>-</button>
				<span class="stuck-val">{stuckCount}</span>
				<button type="button" class="step-btn mini" on:click={() => adjustStuck(1)} disabled={stuckCount >= questionCount}>+</button>
			</div>
		</div>

		<!-- Rewards & Summary -->
		<div class="summary-card">
			<div class="reward-pill">
				<NavIcon name="sparkles" size={14} />
				<span>+{questionCount * 10} XP</span>
			</div>
			<span class="summary-text">
				Logging <strong>{questionCount} questions</strong> in {subjectName(selectedSubject)}.
			</span>
		</div>

		<!-- Action Footer -->
		<div class="modal-actions">
			<button type="button" class="btn-sheet-link" on:click={openDetailedSheet}>
				<span>Open Full Sheet</span>
				<NavIcon name="arrow-right" size={12} />
			</button>
			<button type="button" class="btn-submit-glow" on:click={handleBatchLog}>
				<NavIcon name="check" size={15} />
				<span>Log {questionCount} Questions</span>
			</button>
		</div>
	</div>
</Modal>
{/if}

<style>
	.quick-log-wrap {
		display: flex;
		flex-direction: column;
		gap: 1.15rem;
	}

	.quick-log-intro {
		margin: 0;
		font-size: 0.85rem;
		color: var(--text-secondary);
		line-height: 1.45;
	}

	.field-block {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
	}

	.field-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.field-label {
		font-size: 0.76rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--text-secondary);
	}

	.search-micro {
		display: flex;
		align-items: center;
		gap: 0.35rem;
		background: var(--surface-bg-alt, rgba(0, 0, 0, 0.04));
		border: 1px solid var(--border-subtle);
		border-radius: 6px;
		padding: 0.15rem 0.45rem;
		color: var(--text-secondary);
	}

	.search-micro input {
		border: none;
		background: transparent;
		font-size: 0.75rem;
		color: var(--text-secondary);
		outline: none;
		width: 100px;
	}

	.sub-pills {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 0.5rem;
	}

	.sub-pill {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.5rem;
		padding: 0.6rem 0.5rem;
		border-radius: var(--radius-md, 10px);
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
		color: var(--text-secondary);
		font-size: 0.84rem;
		font-weight: 600;
		cursor: pointer;
		transition: all 0.18s ease;
	}

	.sub-pill:hover {
		border-color: var(--sub-acc);
		background: rgba(120, 120, 120, 0.08);
	}

	.sub-pill.active {
		border-color: var(--sub-acc);
		background: color-mix(in srgb, var(--sub-acc) 14%, transparent);
		color: var(--text-secondary);
		box-shadow: 0 0 16px color-mix(in srgb, var(--sub-acc) 20%, transparent);
	}

	.sub-dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--sub-acc);
	}

	.chapter-select {
		width: 100%;
		padding: 0.65rem 0.85rem;
		border-radius: var(--radius-md, 10px);
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
		color: var(--text-secondary);
		font-size: 0.88rem;
		font-weight: 500;
		outline: none;
		cursor: pointer;
	}

	.chapter-select:focus {
		border-color: var(--accent);
	}

	.ex-pills {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
	}

	.ex-pill {
		padding: 0.35rem 0.65rem;
		border-radius: 8px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
		color: var(--text-secondary);
		font-size: 0.78rem;
		font-weight: 500;
		cursor: pointer;
		transition: all 0.15s ease;
	}

	.ex-pill:hover {
		border-color: var(--text-secondary);
		color: var(--text-secondary);
	}

	.ex-pill.active {
		border-color: var(--accent);
		background: color-mix(in srgb, var(--accent) 15%, transparent);
		color: var(--accent);
		font-weight: 600;
	}

	.stepper-row {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}

	.quick-presets {
		display: flex;
		gap: 0.4rem;
	}

	.preset-btn {
		flex: 1;
		padding: 0.35rem;
		border-radius: 7px;
		border: 1px solid var(--border-subtle);
		background: rgba(120, 120, 120, 0.05);
		color: var(--text-secondary);
		font-size: 0.78rem;
		font-weight: 600;
		cursor: pointer;
		transition: all 0.15s ease;
	}

	.preset-btn:hover {
		border-color: var(--accent);
		color: var(--accent);
	}

	.stepper-controls {
		display: flex;
		align-items: center;
		gap: 0.4rem;
	}

	.step-btn {
		width: 40px;
		height: 40px;
		display: flex;
		align-items: center;
		justify-content: center;
		border-radius: 8px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
		color: var(--text-secondary);
		font-size: 0.85rem;
		font-weight: 700;
		cursor: pointer;
		transition: all 0.15s ease;
	}

	.step-btn:hover:not(:disabled) {
		border-color: var(--accent);
		background: rgba(120, 120, 120, 0.1);
	}

	.step-btn:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}

	.step-btn.mini {
		width: 30px;
		height: 30px;
		font-size: 0.95rem;
	}

	.count-input {
		flex: 1;
		height: 40px;
		text-align: center;
		font-size: 1.15rem;
		font-weight: 800;
		border-radius: 8px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
		color: var(--text-secondary);
		outline: none;
	}

	.count-input:focus {
		border-color: var(--accent);
	}

	.stuck-box {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0.75rem 0.9rem;
		border-radius: var(--radius-md, 10px);
		border: 1px solid rgba(245, 158, 11, 0.25);
		background: rgba(245, 158, 11, 0.05);
	}

	.stuck-copy {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
	}

	.stuck-title {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		font-size: 0.82rem;
		font-weight: 700;
		color: #f59e0b;
	}

	.stuck-sub {
		margin: 0;
		font-size: 0.72rem;
		color: var(--text-secondary);
	}

	.stuck-counter {
		display: flex;
		align-items: center;
		gap: 0.4rem;
	}

	.stuck-val {
		font-size: 1rem;
		font-weight: 800;
		min-width: 20px;
		text-align: center;
		color: #f59e0b;
	}

	.summary-card {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 0.65rem 0.85rem;
		border-radius: var(--radius-md, 10px);
		background: var(--surface-bg-alt, rgba(0, 0, 0, 0.03));
		border: 1px solid var(--border-subtle);
	}

	.reward-pill {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.25rem 0.55rem;
		border-radius: 999px;
		background: color-mix(in srgb, var(--accent) 15%, transparent);
		color: var(--accent);
		font-size: 0.76rem;
		font-weight: 800;
	}

	.summary-text {
		font-size: 0.82rem;
		color: var(--text-secondary);
	}

	.summary-text strong {
		color: var(--text-secondary);
	}

	.modal-actions {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		margin-top: 0.5rem;
	}

	.btn-sheet-link {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		background: transparent;
		border: none;
		color: var(--text-secondary);
		font-size: 0.82rem;
		font-weight: 600;
		cursor: pointer;
		padding: 0.4rem;
		transition: color 0.15s ease;
	}

	.btn-sheet-link:hover {
		color: var(--accent);
	}

	.btn-submit-glow {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.7rem 1.4rem;
		border-radius: var(--radius-md, 10px);
		background: var(--accent);
		color: #fff;
		border: none;
		font-size: 0.88rem;
		font-weight: 700;
		cursor: pointer;
		transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
		box-shadow: 0 4px 18px color-mix(in srgb, var(--accent) 35%, transparent);
	}

	.btn-submit-glow:hover {
		transform: translateY(-1px);
		box-shadow: 0 6px 24px color-mix(in srgb, var(--accent) 45%, transparent);
	}

	.btn-submit-glow:active {
		transform: translateY(0) scale(0.98);
	}
</style>
