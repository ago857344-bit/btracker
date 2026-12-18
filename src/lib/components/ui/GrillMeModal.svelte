<script lang="ts">
	import { createEventDispatcher, onMount, tick } from 'svelte';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import type { MistakeLog } from '$lib/types/tracker';
	import { askGeminiChat, type ChatMessage } from '$lib/services/gemini';
	import { renderMarkdown } from '$lib/services/markdown';

	import { tracker, updateTracker, openFeynmanDuck, addFlashcard, celebration, triggerToast } from '$lib/stores/tracker';
	import { buildAcademicConstraintPrompt } from '$lib/services/aiContext';
	import { SEASON_START_ELO } from '$lib/state/gamification';

	export let mistake: MistakeLog | null = null;
	const dispatch = createEventDispatcher();

	let history: ChatMessage[] = [];
	let chatHtml: string[] = [];
	let draft = '';
	let loading = false;
	let error = '';
	let chatBox: HTMLElement;
	let activeMistakeKey = '';

	$: latestModelReply = [...history].reverse().find((m) => m.role === 'model')?.parts?.[0]?.text || '';

	function saveFlashcard() {
		if (!mistake) return;
		const subChar = mistake.subject ? mistake.subject.charAt(0).toUpperCase() : 'P';
		addFlashcard({
			front: `${mistake.subject} [${mistake.errorType}]: ${mistake.description}`,
			back: latestModelReply || mistake.description,
			subject: subChar,
			chapter: mistake.chapter || mistake.testName || 'Mistake Book'
		});
		triggerToast('Flashcard saved to deck! 🗂️');
	}

	function teachDuck() {
		if (!mistake) return;
		const subChar = mistake.subject ? mistake.subject.charAt(0).toUpperCase() : 'P';
		openFeynmanDuck({
			subject: subChar as any,
			chapter: mistake.chapter || mistake.testName || 'Mistake Analysis',
			concept: mistake.description
		});
		close();
	}

	function markMastered() {
		if (!mistake) return;
		const targetId = mistake.id;
		updateTracker((t) => {
			if (Array.isArray(t.mistakes)) {
				const idx = t.mistakes.findIndex((m) => m.id === targetId || (m.date === mistake?.date && m.description === mistake?.description));
				if (idx !== -1) {
					t.mistakes[idx].resolved = true;
					t.mistakes[idx].resolvedAt = Date.now();
					t.mistakes[idx].updated = Date.now();
				}
			}
			if (!t.gamification) {
				t.gamification = { xp: 50, level: 1, elo: { P: SEASON_START_ELO, C: SEASON_START_ELO, M: SEASON_START_ELO } };
			} else {
				t.gamification.xp = (t.gamification.xp || 0) + 50;
			}
		});
		celebration.set('Mistake mastered! +50 XP 🏆');
		close();
	}

	$: {
		const nextKey = mistake ? `${mistake.id}_${mistake.date}_${mistake.description}` : '';
		if (mistake && nextKey !== activeMistakeKey) {
			activeMistakeKey = nextKey;
			initGrill();
		} else if (!mistake && activeMistakeKey) {
			activeMistakeKey = '';
		}
	}

	async function initGrill() {
		if (!mistake) return;
		const reqKey = activeMistakeKey;
		loading = true;
		error = '';
		draft = '';
		history = [];
		chatHtml = [];
		
		const academicPrompt = buildAcademicConstraintPrompt($tracker);
		const sysPrompt = `You are an elite, demanding JEE Tutor. The user logged a mistake:
Subject: ${mistake.subject}
Type: ${mistake.errorType}
Description: ${mistake.description}
${academicPrompt}
Your goal is to drill them on this exact mistake to ensure active recall. 
Start by asking ONE tough, conceptual question related to their mistake.
Make sure all questions strictly adhere to the student's grade level and tickmarked chapters above!
When they answer, constructively critique their inaccuracies, correct them, and score their answer out of 10. Then ask one final follow-up question. 
Keep your responses concise and format math cleanly with KaTeX. DO NOT answer the question for them initially.`;

		try {
			const prompt = "I'm ready. Grill me on this mistake.";
			const initialHistory: ChatMessage[] = [{ role: 'user', parts: [{ text: prompt }] }];
			const reply = await askGeminiChat(initialHistory, sysPrompt, false);
			if (reqKey !== activeMistakeKey) return;
			const rendered = await renderMarkdown(reply);
			if (reqKey !== activeMistakeKey) return;
			history = [...initialHistory, { role: 'model', parts: [{ text: reply }] }];
			chatHtml = ['', rendered];
		} catch (e: any) {
			if (reqKey !== activeMistakeKey) return;
			error = e.message;
		} finally {
			if (reqKey === activeMistakeKey) {
				loading = false;
				await tick();
				scrollToBottom();
			}
		}
	}

	async function sendMessage() {
		if (!draft.trim() || loading) return;
		const reqKey = activeMistakeKey;
		
		const msg = draft.trim();
		draft = '';
		loading = true;
		error = '';
		
		history = [...history, { role: 'user', parts: [{ text: msg }] }];
		chatHtml = [...chatHtml, ''];
		
		await tick();
		scrollToBottom();

		const academicPrompt = buildAcademicConstraintPrompt($tracker);
		const sysPrompt = `You are an elite, demanding JEE Tutor. Continue grilling on their mistake. ${academicPrompt}`;
		
		try {
			const reply = await askGeminiChat(history, sysPrompt, false);
			if (reqKey !== activeMistakeKey) return;
			const rendered = await renderMarkdown(reply);
			if (reqKey !== activeMistakeKey) return;
			history = [...history, { role: 'model', parts: [{ text: reply }] }];
			chatHtml = [...chatHtml, rendered];
		} catch (e: any) {
			if (reqKey !== activeMistakeKey) return;
			history = history.slice(0, -1);
			chatHtml = chatHtml.slice(0, -1);
			if (!draft) draft = msg;
			error = e.message;
		} finally {
			if (reqKey === activeMistakeKey) {
				loading = false;
				await tick();
				scrollToBottom();
			}
		}
	}

	function scrollToBottom() {
		if (chatBox) chatBox.scrollTop = chatBox.scrollHeight;
	}

	function close() {
		history = [];
		chatHtml = [];
		error = '';
		draft = '';
		activeMistakeKey = '';
		dispatch('close');
	}
</script>

<svelte:window on:keydown={(e) => { if (e.key === 'Escape' && mistake) close(); }} />

{#if mistake}
<div class="gm-backdrop" role="presentation" on:click={close}>
	<div class="gm-card" role="dialog" tabindex="-1" aria-modal="true" aria-label="Grill Me" on:click|stopPropagation on:keydown|stopPropagation={() => {}}>
		<div class="gm-head">
			<div class="title-wrap">
				<span class="flame"><NavIcon name="flame" size={18} /></span>
				<h3>Grill Me</h3>
			</div>
			<button type="button" class="x-btn" aria-label="Close Grill Me" on:click={close}><NavIcon name="x" size={16} /></button>
		</div>

		<div class="gm-context">
			<b>Mistake Target:</b> {mistake.description}
		</div>

		<div class="gm-chat" class:gemini-glow-box={loading} bind:this={chatBox}>
			{#if error}
				<div class="err-box">{error}</div>
			{/if}

			{#if loading && history.length === 0}
				<div class="gemini-loader-container" style="margin: auto; opacity: 0.8; transform: scale(0.9);">
					<div class="gemini-orb"></div>
					<p class="gemini-shimmer-text" style="font-size: 0.75rem;">AI is analyzing your mistake...</p>
				</div>
			{/if}

			{#each history as msg, i}
				{#if msg.role === 'model' || i > 0} <!-- skip the first "I'm ready" hidden prompt -->
					<div class="msg {msg.role}">
						{#if msg.role === 'model'}
							<span class="avatar"><NavIcon name="sparkles" size={12} /></span>
							<div class="bubble md">{@html chatHtml[i] ?? ''}</div>
						{:else}
							<div class="bubble">{msg.parts[0].text}</div>
						{/if}
					</div>
				{/if}
			{/each}

			{#if loading && history.length > 0}
				<div class="msg model typing">
					<span class="avatar"><NavIcon name="sparkles" size={12} /></span>
					<div class="bubble"><span class="dot-pulse"></span></div>
				</div>
			{/if}
		</div>

		{#if history.length >= 2}
			<div class="gm-action-bar">
				<button type="button" class="gm-act-btn" on:click={saveFlashcard} title="Save to flashcards">
					<NavIcon name="copy" size={13} />
					<span>+ Save Flashcard</span>
				</button>
				<button type="button" class="gm-act-btn" on:click={teachDuck} title="Explain to Feynman Duck">
					<span>🦆 Teach Duck</span>
				</button>
				<button type="button" class="gm-act-btn gm-act-master" on:click={markMastered} title="Mark mistake as mastered and earn 50 XP">
					<span>⭐ Mark Mastered (+50 XP)</span>
				</button>
			</div>
		{/if}

		<div class="gm-input">
			<input 
				type="text" 
				placeholder="Type your answer..." 
				bind:value={draft} 
				on:keydown={(e) => e.key === 'Enter' && sendMessage()}
				disabled={loading}
			/>
			<button type="button" class="send-btn" aria-label="Send message" on:click={sendMessage} disabled={loading || !draft.trim()}>
				<NavIcon name="arrow-right" size={14} />
			</button>
		</div>
	</div>
</div>
{/if}

<style>
	.gm-backdrop { position: fixed; inset: 0; background: rgba(0,0,0,0.60); backdrop-filter: blur(28px) saturate(190%); -webkit-backdrop-filter: blur(28px) saturate(190%); z-index: 9999; display: grid; place-items: center; padding: 1rem; }
	.gm-card {
		width: 100%;
		max-width: 500px;
		background: var(--surface-popup-solid, var(--surface-popup, #121020)) !important;
		backdrop-filter: blur(36px) saturate(210%);
		-webkit-backdrop-filter: blur(36px) saturate(210%);
		border: 1px solid var(--surface-popup-border, color-mix(in srgb, var(--border-subtle) 70%, rgba(255, 255, 255, 0.16)));
		border-radius: 22px;
		display: flex;
		flex-direction: column;
		overflow: hidden;
		box-shadow: 0 24px 64px -8px rgba(0,0,0,0.65), inset 0 1px 0 rgba(255, 255, 255, 0.14);
	}
	
	.gm-head { display: flex; justify-content: space-between; align-items: center; padding: 1.2rem 1.5rem; background: color-mix(in srgb, var(--surface-subtle) 96%, transparent); backdrop-filter: blur(28px); border-bottom: 1px solid var(--border-subtle); }
	.title-wrap { display: flex; align-items: center; gap: .6rem; }
	.flame { color: #e0455a; }
	.gm-head h3 { margin: 0; font-size: 1.2rem; font-weight: 800; color: var(--text-primary); }
	.x-btn { background: transparent; border: none; color: var(--text-secondary); cursor: pointer; padding: .4rem; border-radius: 8px; }
	.x-btn:hover { background: color-mix(in srgb, var(--text-primary) 10%, transparent); color: var(--text-primary); }

	.gm-context { padding: .8rem 1.5rem; background: color-mix(in srgb, var(--accent) 5%, transparent); color: var(--text-secondary); font-size: .8rem; border-bottom: 1px solid var(--border-subtle); }
	.gm-context b { color: var(--accent); font-weight: 800; }

	.gm-chat { flex: 1; min-height: 300px; max-height: 450px; overflow-y: auto; padding: 1.5rem; display: flex; flex-direction: column; gap: 1rem; }
	
	.msg { display: flex; gap: .8rem; align-items: flex-start; }
	.msg.user { flex-direction: row-reverse; }
	
	.avatar { flex: 0 0 24px; width: 24px; height: 24px; border-radius: 50%; background: var(--accent); color: var(--accent-contrast, white); display: grid; place-items: center; }
	
	.bubble { padding: .8rem 1rem; border-radius: 12px; font-size: .9rem; line-height: 1.5; color: var(--text-primary); max-width: 85%; }
	.msg.model .bubble { background: var(--surface-subtle); border-top-left-radius: 4px; }
	.msg.user .bubble { background: color-mix(in srgb, var(--accent) 20%, transparent); color: var(--text-primary); border-top-right-radius: 4px; border: 1px solid color-mix(in srgb, var(--accent) 40%, transparent); }
	
	.bubble.md :global(p) { margin: 0 0 .5rem; }
	.bubble.md :global(p:last-child) { margin: 0; }
	.bubble.md :global(strong) { color: var(--accent); font-weight: 800; }
	
	.err-box { background: color-mix(in srgb, var(--danger) 15%, transparent); color: var(--danger); padding: .8rem; border-radius: 8px; font-size: .85rem; font-weight: 700; text-align: center; }

	.gm-action-bar {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.5rem 1.2rem;
		background: color-mix(in srgb, var(--surface-subtle) 95%, transparent);
		border-top: 1px solid var(--border-subtle);
		overflow-x: auto;
	}
	.gm-act-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.35rem 0.65rem;
		border-radius: 8px;
		font-size: 0.72rem;
		font-weight: 700;
		background: var(--surface-canvas);
		border: 1px solid var(--border-subtle);
		color: var(--text-secondary);
		cursor: pointer;
		white-space: nowrap;
		transition: all 0.15s ease;
	}
	.gm-act-btn:hover {
		background: color-mix(in srgb, var(--accent) 15%, transparent);
		border-color: color-mix(in srgb, var(--accent) 40%, transparent);
		color: var(--text-primary);
		transform: translateY(-1px);
	}
	.gm-act-btn.gm-act-master {
		color: #eab308;
		border-color: color-mix(in srgb, #eab308 30%, transparent);
	}
	.gm-act-btn.gm-act-master:hover {
		background: color-mix(in srgb, #eab308 20%, transparent);
		border-color: #eab308;
		color: #fbbf24;
	}

	.gm-input { padding: 1rem 1.5rem; background: var(--surface-subtle); border-top: 1px solid var(--border-subtle); display: flex; gap: .6rem; }
	.gm-input input { flex: 1; background: var(--surface-canvas); border: 1px solid var(--border-subtle); color: var(--text-primary); padding: .8rem 1rem; border-radius: 12px; font-size: .95rem; }
	.gm-input input:focus { outline: none; border-color: var(--accent); }
	.send-btn { flex: 0 0 44px; width: 44px; height: 44px; border-radius: 12px; background: var(--accent); color: var(--accent-contrast, white); border: none; cursor: pointer; display: grid; place-items: center; }
	.send-btn:disabled { opacity: 0.5; cursor: not-allowed; }

	.dot-pulse { display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: #4285f4; box-shadow: 12px 0 0 0 #ea4335, 24px 0 0 0 #fbbc05; animation: gemini-typing 1.5s infinite; }
	@keyframes gemini-typing { 0% { opacity: 0.3; transform: translateY(0); } 33% { opacity: 1; transform: translateY(-3px); } 66% { opacity: 0.3; transform: translateY(0); } 100% { opacity: 0.3; transform: translateY(0); } }

	@media (max-width: 768px) {
		.gm-backdrop {
			padding: 0;
			align-items: flex-end;
		}
		.gm-card {
			max-width: 100%;
			border-radius: 24px 24px 0 0;
			border-bottom: none;
			max-height: calc(100dvh - 36px);
			padding-bottom: max(env(safe-area-inset-bottom), 16px);
		}
		.gm-head {
			padding: 1rem 1.15rem;
		}
		.gm-context {
			padding: 0.65rem 1.15rem;
		}
		.gm-chat {
			padding: 1rem 1.15rem;
			max-height: calc(100dvh - 220px);
		}
		.gm-input {
			padding: 0.75rem 1.15rem;
		}
	}

	:global(:root[data-theme='light']) .gm-card,
	:global(:root[data-theme='notion']) .gm-card,
	:global(:root[data-theme='duolingo']) .gm-card,
	:global(:root[data-theme='anki']) .gm-card,
	:global(:root[data-theme='master']) .gm-card {
		background: #ffffff !important;
		border: 1px solid var(--border-subtle) !important;
		box-shadow: 0 24px 64px -8px rgba(44, 37, 92, 0.18), inset 0 1px 1px rgba(255, 255, 255, 0.95) !important;
	}
	:global(:root[data-theme='light']) .gm-head,
	:global(:root[data-theme='notion']) .gm-head,
	:global(:root[data-theme='duolingo']) .gm-head,
	:global(:root[data-theme='anki']) .gm-head,
	:global(:root[data-theme='master']) .gm-head,
	:global(:root[data-theme='light']) .gm-action-bar,
	:global(:root[data-theme='notion']) .gm-action-bar,
	:global(:root[data-theme='duolingo']) .gm-action-bar,
	:global(:root[data-theme='anki']) .gm-action-bar,
	:global(:root[data-theme='master']) .gm-action-bar,
	:global(:root[data-theme='light']) .gm-input,
	:global(:root[data-theme='notion']) .gm-input,
	:global(:root[data-theme='duolingo']) .gm-input,
	:global(:root[data-theme='anki']) .gm-input,
	:global(:root[data-theme='master']) .gm-input {
		background: #f7f7fb !important;
	}
	:global(:root[data-theme='light']) .msg.model .bubble,
	:global(:root[data-theme='notion']) .msg.model .bubble,
	:global(:root[data-theme='duolingo']) .msg.model .bubble,
	:global(:root[data-theme='anki']) .msg.model .bubble,
	:global(:root[data-theme='master']) .msg.model .bubble {
		background: #f0eff9 !important;
		color: #24213a !important;
	}
</style>
