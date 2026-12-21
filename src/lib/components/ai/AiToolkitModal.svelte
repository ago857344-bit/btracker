<script lang="ts">
	import { onDestroy } from 'svelte';
	import { browser } from '$app/environment';
	import Modal from '$lib/components/ui/Modal.svelte';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import SegmentedGlass from '$lib/components/dashboard/bento/SegmentedGlass.svelte';
	import {
		analyzeMistakePatterns,
		convertDoubtToFlashcard,
		generateMockPostMortem,
		parseVoiceQuickLog,
		type GeneratedFlashcardDraft,
		type MistakeDetectiveReport,
		type MockPostMortemReport,
		type SubjectCode,
		type VoiceLogDraft
	} from '$lib/services/aiUpgrades';
	import { celebration, logUniversalSession, tracker, updateTracker } from '$lib/stores/tracker';

	export let open = false;

	type AiTab = 'detective' | 'flashcard' | 'postmortem' | 'voice';
	const TABS = [
		{ value: 'detective', label: 'Detective' },
		{ value: 'flashcard', label: 'Flashcard' },
		{ value: 'postmortem', label: 'Post-Mortem' },
		{ value: 'voice', label: 'Voice Log' }
	];

	let tab: AiTab = 'detective';
	let busy = false;
	let reqSeq = 0;

	// Detective
	let detectiveReport: MistakeDetectiveReport | null = null;

	// Flashcard
	let doubtText = '';
	let doubtSub: SubjectCode = 'P';
	let cardDraft: GeneratedFlashcardDraft | null = null;

	// Post-mortem
	let selectedMockId = '';
	let postMortem: MockPostMortemReport | null = null;
	$: mocks = $tracker.mocks ?? [];
	$: if (!selectedMockId && mocks.length > 0) selectedMockId = mocks[0].id;

	// Voice quick-log
	let voiceText = '';
	let voiceDraft: VoiceLogDraft | null = null;
	let listening = false;
	let recognition: any = null;
	$: speechSupported =
		browser &&
		Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);

	function stopMic() {
		if (recognition) {
			try {
				recognition.abort?.();
			} catch {}
			recognition = null;
		}
		listening = false;
	}

	$: if (!open && listening) {
		stopMic();
	}

	onDestroy(() => {
		stopMic();
	});

	async function runDetective() {
		const seq = ++reqSeq;
		busy = true;
		const next = await analyzeMistakePatterns($tracker.mistakes ?? []);
		if (seq !== reqSeq) return;
		detectiveReport = next;
		busy = false;
	}

	async function runFlashcard() {
		if (!doubtText.trim()) return;
		const seq = ++reqSeq;
		busy = true;
		const next = await convertDoubtToFlashcard(doubtText, doubtSub);
		if (seq !== reqSeq) return;
		cardDraft = next;
		busy = false;
	}

	function saveFlashcard() {
		if (!cardDraft) return;
		const draft = cardDraft;
		updateTracker((s) => {
			if (!s.flashcards) s.flashcards = [];
			s.flashcards.unshift({
				id: `fc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
				front: draft.front,
				back: draft.back,
				subject: draft.subject,
				chapter: draft.chapter || draft.formulaTag || 'General',
				interval: 1,
				repetition: 0,
				efactor: 2.5,
				nextReviewAt: Date.now()
			});
		});
		celebration.set('Flashcard saved & scheduled for review!');
		doubtText = '';
		cardDraft = null;
	}

	async function runPostMortem() {
		const mock = mocks.find((m) => m.id === selectedMockId);
		if (!mock) return;
		const seq = ++reqSeq;
		busy = true;
		const next = await generateMockPostMortem(mock, $tracker.mistakes ?? []);
		if (seq !== reqSeq) return;
		postMortem = next;
		busy = false;
	}

	function toggleMic() {
		if (!speechSupported) return;
		if (listening && recognition) {
			stopMic();
			return;
		}
		try {
			const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
			recognition = new SR();
			recognition.lang = 'en-IN';
			recognition.interimResults = false;
			recognition.maxAlternatives = 1;
			listening = true;
			recognition.onresult = (e: any) => {
				const spoken = e?.results?.[0]?.[0]?.transcript ?? '';
				if (spoken) voiceText = spoken;
				listening = false;
			};
			recognition.onerror = () => (listening = false);
			recognition.onend = () => (listening = false);
			recognition.start();
		} catch {
			stopMic();
			celebration.set('Microphone permission unavailable — type your log instead.');
		}
	}

	async function runVoiceParse() {
		if (!voiceText.trim()) return;
		const seq = ++reqSeq;
		busy = true;
		const next = await parseVoiceQuickLog(voiceText);
		if (seq !== reqSeq) return;
		voiceDraft = next;
		busy = false;
	}

	function commitVoiceLog() {
		if (!voiceDraft || voiceDraft.att <= 0) return;
		logUniversalSession({
			sub: voiceDraft.subject,
			ch: voiceDraft.chapter,
			source: voiceDraft.sourceTag,
			label: voiceDraft.chapter,
			att: voiceDraft.att,
			solved: voiceDraft.solved,
			doubt: voiceDraft.doubt
		});
		celebration.set(`Logged: ${voiceDraft.summary}`);
		voiceText = '';
		voiceDraft = null;
	}
</script>

<Modal bind:open title="AI Study Toolkit" width="560px">
	<div class="ai-kit">
		<SegmentedGlass
			options={TABS}
			value={tab}
			ariaLabel="AI Toolkit mode"
			on:change={(e) => (tab = e.detail as AiTab)}
		/>

		{#if tab === 'detective'}
			<div class="ak-panel">
				<p class="ak-desc">
					Scans your mistake logs ({($tracker.mistakes ?? []).length} entries) to uncover repeating leaks, chapter hotspots, and next actions.
				</p>
				<button type="button" class="ak-btn primary" disabled={busy} on:click={runDetective}>
					<NavIcon name="brain" size={14} /> {busy ? 'Analyzing…' : 'Run Error Detective'}
				</button>

				{#if detectiveReport}
					<div class="ak-result">
						<div class="ak-badge-row">
							<span class="ak-chip">{detectiveReport.source === 'ai' ? 'AI (Groq)' : 'Smart Local'}</span>
							<span class="ak-chip accent">Top Leak: {detectiveReport.topErrorType}</span>
						</div>
						<p class="ak-lead">{detectiveReport.summary}</p>
						{#if detectiveReport.patterns.length}
							<ul>{#each detectiveReport.patterns as p}<li>{p}</li>{/each}</ul>
						{/if}
						<h4>Recommended Fixes</h4>
						<ul>{#each detectiveReport.nextSteps as s}<li>{s}</li>{/each}</ul>
					</div>
				{/if}
			</div>
		{:else if tab === 'flashcard'}
			<div class="ak-panel">
				<p class="ak-desc">Paste any messy doubt, derivation note, or mistake — convert it into a ready-to-review flashcard.</p>
				<textarea
					rows="3"
					bind:value={doubtText}
					placeholder="e.g. Why does entropy increase in an irreversible adiabatic process even though q = 0?"
				></textarea>
				<div class="ak-row">
					<select bind:value={doubtSub} aria-label="Subject">
						<option value="P">Physics</option>
						<option value="C">Chemistry</option>
						<option value="M">Maths</option>
					</select>
					<button type="button" class="ak-btn primary" disabled={busy || !doubtText.trim()} on:click={runFlashcard}>
						<NavIcon name="sparkles" size={14} /> {busy ? 'Converting…' : 'Generate Flashcard'}
					</button>
				</div>

				{#if cardDraft}
					<div class="ak-result">
						<div class="ak-badge-row">
							<span class="ak-chip">{cardDraft.source === 'ai' ? 'AI (Groq)' : 'Smart Local'}</span>
							<span class="ak-chip accent">{cardDraft.subject} · {cardDraft.formulaTag}</span>
						</div>
						<div class="ak-fc-field">
							<small>Front</small>
							<input type="text" bind:value={cardDraft.front} />
						</div>
						<div class="ak-fc-field">
							<small>Back</small>
							<textarea rows="2" bind:value={cardDraft.back}></textarea>
						</div>
						<button type="button" class="ak-btn ok" on:click={saveFlashcard}>
							<NavIcon name="check-circle" size={14} /> Save to Flashcards
						</button>
					</div>
				{/if}
			</div>
		{:else if tab === 'postmortem'}
			<div class="ak-panel">
				<p class="ak-desc">Maps lost mock test marks into Concept Gaps, Silly Errors, and Time Pressure with a 7-day recovery plan.</p>
				{#if mocks.length === 0}
					<p class="ak-muted">Log a mock test in Tests first to generate an adaptive post-mortem.</p>
				{:else}
					<div class="ak-row">
						<select bind:value={selectedMockId} aria-label="Choose mock test">
							{#each mocks as m (m.id)}
								<option value={m.id}>{m.name} ({m.score}/{m.totalMarks})</option>
							{/each}
						</select>
						<button type="button" class="ak-btn primary" disabled={busy} on:click={runPostMortem}>
							<NavIcon name="tests" size={14} /> {busy ? 'Generating…' : 'Analyze Mock'}
						</button>
					</div>
				{/if}

				{#if postMortem}
					<div class="ak-result">
						<div class="ak-badge-row">
							<span class="ak-chip">{postMortem.source === 'ai' ? 'AI (Groq)' : 'Smart Local'}</span>
							<span class="ak-chip accent">Focus: {postMortem.prioritySubject}</span>
						</div>
						<p class="ak-lead">{postMortem.headline}</p>
						<div class="ak-marks tabular-nums">
							<div><small>Concept</small><b>-{postMortem.lostMarksEstimate.concept}</b></div>
							<div><small>Silly</small><b>-{postMortem.lostMarksEstimate.silly}</b></div>
							<div><small>Time</small><b>-{postMortem.lostMarksEstimate.timePressure}</b></div>
						</div>
						<h4>7-Day Recovery Plan</h4>
						<ul>{#each postMortem.plan7Day as step}<li>{step}</li>{/each}</ul>
					</div>
				{/if}
			</div>
		{:else}
			<div class="ak-panel">
				<p class="ak-desc">Speak or type your practice set — e.g. <em>“Solved 25 Electrostatics PYQs, 19 right, 2 silly mistakes”</em>.</p>
				<div class="ak-row">
					<input
						type="text"
						bind:value={voiceText}
						placeholder="Speak or type what you solved…"
						style="flex: 1"
					/>
					{#if speechSupported}
						<button
							type="button"
							class="ak-btn"
							class:listening
							on:click={toggleMic}
							aria-label="Toggle voice input"
						>
							<NavIcon name="mic" size={14} /> {listening ? 'Stop' : 'Speak'}
						</button>
					{/if}
				</div>
				<button type="button" class="ak-btn primary" disabled={busy || !voiceText.trim()} on:click={runVoiceParse}>
					<NavIcon name="bolt" size={14} /> {busy ? 'Parsing…' : 'Parse Log'}
				</button>

				{#if voiceDraft}
					<div class="ak-result">
						<div class="ak-badge-row">
							<span class="ak-chip">{voiceDraft.sourceKind === 'ai' ? 'AI (Groq)' : 'Smart Local'}</span>
							<span class="ak-chip accent">{voiceDraft.sourceTag.toUpperCase()}</span>
						</div>
						<p class="ak-lead">{voiceDraft.summary}</p>
						<button type="button" class="ak-btn ok" disabled={voiceDraft.att <= 0} on:click={commitVoiceLog}>
							<NavIcon name="check-circle" size={14} /> Log to Practice History
						</button>
					</div>
				{/if}
			</div>
		{/if}
	</div>
</Modal>

<style>
	.ai-kit {
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}
	.ak-panel {
		display: flex;
		flex-direction: column;
		gap: 0.65rem;
	}
	.ak-desc,
	.ak-muted {
		margin: 0;
		font-size: 0.78rem;
		color: var(--text-secondary);
		line-height: 1.4;
	}
	.ak-panel textarea,
	.ak-panel input,
	.ak-panel select {
		padding: 0.55rem 0.72rem;
		border-radius: 10px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
		color: var(--text-primary);
		font-size: 0.8rem;
		font-family: inherit;
		box-sizing: border-box;
	}
	.ak-row {
		display: flex;
		gap: 0.5rem;
		flex-wrap: wrap;
		align-items: center;
	}
	.ak-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.4rem;
		height: 38px;
		padding: 0 0.9rem;
		border-radius: 10px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-panel);
		color: var(--text-primary);
		font-size: 0.78rem;
		font-weight: 750;
		cursor: pointer;
		align-self: flex-start;
	}
	.ak-btn.primary {
		background: var(--accent);
		color: var(--accent-contrast, #fff);
		border-color: transparent;
	}
	.ak-btn.ok {
		background: #10b981;
		color: #052e16;
		border-color: transparent;
	}
	.ak-btn.listening {
		border-color: #ef4444;
		color: #ef4444;
	}
	.ak-btn:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.ak-result {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		padding: 0.85rem 0.95rem;
		border-radius: 13px;
		border: 1px solid var(--border-subtle);
		background: var(--surface-subtle);
	}
	.ak-badge-row {
		display: flex;
		gap: 0.35rem;
		flex-wrap: wrap;
	}
	.ak-chip {
		font-size: 0.62rem;
		font-weight: 800;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		padding: 0.14rem 0.5rem;
		border-radius: 999px;
		background: var(--surface-panel);
		border: 1px solid var(--border-subtle);
		color: var(--text-secondary);
	}
	.ak-chip.accent {
		color: var(--accent);
		border-color: color-mix(in srgb, var(--accent) 45%, transparent);
	}
	.ak-lead {
		margin: 0;
		font-size: 0.82rem;
		font-weight: 700;
		color: var(--text-primary);
		line-height: 1.4;
	}
	.ak-result h4 {
		margin: 0.25rem 0 0;
		font-size: 0.72rem;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--text-muted);
	}
	.ak-result ul {
		margin: 0;
		padding-left: 1.15rem;
		display: grid;
		gap: 0.25rem;
		font-size: 0.76rem;
		color: var(--text-secondary);
	}
	.ak-fc-field {
		display: grid;
		gap: 0.2rem;
	}
	.ak-fc-field small {
		font-size: 0.66rem;
		font-weight: 750;
		color: var(--text-muted);
		text-transform: uppercase;
	}
	.ak-marks {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 0.45rem;
	}
	.ak-marks div {
		padding: 0.55rem;
		border-radius: 10px;
		background: var(--surface-panel);
		border: 1px solid var(--border-subtle);
		text-align: center;
	}
	.ak-marks small {
		display: block;
		font-size: 0.64rem;
		color: var(--text-muted);
		text-transform: uppercase;
	}
	.ak-marks b {
		font-size: 0.95rem;
		color: var(--text-primary);
	}
</style>
