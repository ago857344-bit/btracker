<script lang="ts">
	import { renderMarkdownSync } from '$lib/services/markdown';
	import {
		tracker,
		hydration,
		logBulkQuestions,
		logMockTestScore,
		addFlashcard,
		celebration,
		addTodoSubsteps,
		transferTodosToPlanner,
		autoBalancePlannerTasks,
		saveAiMentorSession,
		deleteAiMentorSession,
		clearAiMentorSessions,
		openQuickLog,
		openStudySession,
		openFeynmanDuck,
		zenMode
	} from '$lib/stores/tracker';
	import { testDaySheetOpen } from '$lib/stores/testDaySheet';
	import { currentUser } from '$lib/stores/auth';
	import type { AiMentorSession, AiMentorMessage } from '$lib/types/tracker';
	import { aiMentorRequest, aiOrbFlowEvent, type DocumentContext } from '$lib/stores/aiMentor';
	import { page } from '$app/stores';
	import { goto } from '$app/navigation';
	import { globalTimer } from '$lib/stores/timerState';
	import { formatClock, addDaysKey, todayKey } from '$lib/state/dates';
	import { fade, fly, scale } from 'svelte/transition';
	import { cubicOut } from 'svelte/easing';
	import { onMount, onDestroy, tick } from 'svelte';
	import NavIcon from '../NavIcon.svelte'; // Assuming NavIcon exists
	import { buildAcademicConstraintPrompt } from '$lib/services/aiContext';
	import { getAIPlannerBalance } from '$lib/services/ai';
	import { defaultElo, SEASON_START_ELO } from '$lib/state/gamification';
	
	let orbState: 'idle' | 'happy' | 'alert' | 'thinking' | 'active' = 'idle';
	let message = '';
	let showMessage = false;
	let timeout: any;
	
	const DEFAULT_WELCOME_MSG = "I'm your AI Mentor. I have access to your Elo stats, study logs, and mock test data. Ask me anything!";

	// Chat State
	let chatOpen = false;
	let chatInput = '';

	interface ContextualAction {
		label: string;
		icon: 'bolt' | 'tests' | 'revise' | 'list' | 'play' | 'focus';
		handler: () => void;
	}

	$: pathname = $page.url.pathname;

	$: contextualAction = ((): ContextualAction | null => {
		if (pathname === '/tests') {
			return {
				label: 'Add Mock Test',
				icon: 'tests',
				handler: () => testDaySheetOpen.set(true)
			};
		}
		if (pathname === '/revise') {
			return {
				label: 'Recall Session',
				icon: 'revise',
				handler: () => openFeynmanDuck({ subject: 'P', concept: 'Active Recall', chapter: '' })
			};
		}
		if (pathname === '/log') {
			return {
				label: 'Quick Log (L)',
				icon: 'bolt',
				handler: () => openQuickLog()
			};
		}
		if (pathname === '/todo') {
			return {
				label: 'Study Session (S)',
				icon: 'play',
				handler: () => openStudySession()
			};
		}
		return null;
	})();

	$: if (typeof document !== 'undefined') {
		if (chatOpen) {
			document.body.dataset.aiChatOpen = 'true';
		} else {
			delete document.body.dataset.aiChatOpen;
		}
	}
	onDestroy(() => {
		streamAbort?.abort();
		streamAbort = null;
		clearTimeout(flowMergeTimer);
		clearTimeout(flowCleanTimer);
		stopOrbLoop();
		if (typeof document !== 'undefined') {
			delete document.body.dataset.aiChatOpen;
		}
	});
	let chatHistory: { role: 'user' | 'ai', text: string }[] = [
		{ role: 'ai', text: DEFAULT_WELCOME_MSG }
	];
	let isTyping = false;
	let typingStatus = '';
	let chatContainer: HTMLElement;
	let streamAbort: AbortController | null = null;

	// Chat History & Session State (Scoped specifically to the active user)
	let historyOpen = false;
	let currentSessionId: string | null = null;
	let historySearchQuery = '';
	let showClearConfirm = false;

	$: activeUserId = $currentUser?.id || 'guest';
	$: userDisplayName = $currentUser?.name || ($currentUser?.email ? $currentUser.email.split('@')[0] : 'Guest Student');
	$: userEmail = $currentUser?.email || '';

	// Isolate conversations specifically to this active user
	$: userSessions = ($tracker.aiMentorSessions || []).filter((s) => {
		if (activeUserId === 'guest') {
			return !s.userId || s.userId === 'guest';
		}
		return s.userId === activeUserId;
	});

	$: filteredSessions = historySearchQuery.trim()
		? userSessions.filter((s) => {
				const q = historySearchQuery.toLowerCase();
				return (
					(s.title || '').toLowerCase().includes(q) ||
					(Boolean(s.docName) && (s.docName || '').toLowerCase().includes(q)) ||
					(Array.isArray(s.messages) && s.messages.some((m) => m?.text && m.text.toLowerCase().includes(q)))
				);
		  })
		: userSessions;

	let previousUserId: string | null = null;
	$: if (activeUserId !== previousUserId) {
		if (previousUserId !== null) {
			startNewChat();
		}
		previousUserId = activeUserId;
	}

	function ensureCurrentSession(initialUserMsg: string, docName?: string, docSubject?: string): string {
		if (currentSessionId) return currentSessionId;
		const newId = `session_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
		currentSessionId = newId;

		let title = '';
		if (docName) {
			title = docName.replace(/\.[^/.]+$/, '');
		} else {
			const clean = initialUserMsg.replace(/^[\s#*_-]+/, '').split('\n')[0].trim();
			title = clean.length > 36 ? clean.slice(0, 36).trim() + '...' : clean;
			if (!title) title = 'New Conversation';
		}

		const newSession: AiMentorSession = {
			id: newId,
			userId: activeUserId,
			title,
			createdAt: Date.now(),
			updatedAt: Date.now(),
			messages: chatHistory.map((m, idx) => ({
				id: `m_${idx}_${Date.now()}`,
				role: m.role,
				text: m.text,
				timestamp: Date.now()
			})),
			docName,
			subject: docSubject
		};
		saveAiMentorSession(newSession);
		return newId;
	}

	function persistCurrentSession() {
		if (!currentSessionId) return;
		const existing = ($tracker.aiMentorSessions || []).find((s) => s.id === currentSessionId);
		const title = existing?.title || (activeDoc?.fileName ? activeDoc.fileName.replace(/\.[^/.]+$/, '') : 'Conversation');
		const updatedSession: AiMentorSession = {
			id: currentSessionId,
			userId: activeUserId,
			title,
			createdAt: existing?.createdAt || Date.now(),
			updatedAt: Date.now(),
			messages: chatHistory.map((m, idx) => ({
				id: existing?.messages?.[idx]?.id || `m_${idx}_${Date.now()}`,
				role: m.role,
				text: m.text,
				timestamp: existing?.messages?.[idx]?.timestamp || Date.now()
			})),
			docName: activeDoc?.fileName || existing?.docName,
			subject: activeDoc?.subject || existing?.subject
		};
		saveAiMentorSession(updatedSession);
	}

	function startNewChat() {
		streamAbort?.abort();
		streamAbort = null;
		isTyping = false;
		typingStatus = '';
		currentSessionId = null;
		activeDoc = null;
		chatInput = '';
		chatHistory = [{ role: 'ai', text: DEFAULT_WELCOME_MSG }];
		historyOpen = false;
		showClearConfirm = false;
		scrollToBottom();
	}

	function loadSession(session: AiMentorSession) {
		streamAbort?.abort();
		streamAbort = null;
		isTyping = false;
		typingStatus = '';
		currentSessionId = session.id;
		chatHistory = session.messages.map((m) => ({ role: m.role, text: m.text }));
		if (session.docName) {
			activeDoc = {
				fileName: session.docName,
				subject: session.subject || 'P',
				text: '',
				status: 'ready'
			};
		} else {
			activeDoc = null;
		}
		historyOpen = false;
		showClearConfirm = false;
		scrollToBottom();
	}

	function handleDeleteSession(sessionId: string, e?: Event) {
		if (e) e.stopPropagation();
		deleteAiMentorSession(sessionId);
		if (currentSessionId === sessionId) {
			startNewChat();
		}
		celebration.set('Chat removed from history');
	}

	function handleClearAllHistory() {
		clearAiMentorSessions(activeUserId);
		startNewChat();
		showClearConfirm = false;
		celebration.set('All chat history cleared');
	}

	function toggleHistory() {
		historyOpen = !historyOpen;
		showClearConfirm = false;
		historySearchQuery = '';
	}

	function formatSessionTime(timestamp: number): string {
		if (!timestamp) return '';
		const now = Date.now();
		const diffMs = now - timestamp;
		const diffMin = Math.floor(diffMs / 60000);
		const diffHours = Math.floor(diffMin / 60);
		const diffDays = Math.floor(diffHours / 24);

		if (diffMin < 1) return 'Just now';
		if (diffMin < 60) return `${diffMin}m ago`;
		if (diffHours < 24) {
			const d = new Date(timestamp);
			return `Today, ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
		}
		if (diffDays === 1) {
			const d = new Date(timestamp);
			return `Yesterday, ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
		}
		if (diffDays < 7) return `${diffDays}d ago`;
		const d = new Date(timestamp);
		return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
	}

	function getSessionSnippet(session: AiMentorSession): string {
		const lastUser = [...session.messages].reverse().find((m) => m.role === 'user');
		if (lastUser?.text) {
			return lastUser.text.slice(0, 60) + (lastUser.text.length > 60 ? '...' : '');
		}
		const lastMsg = session.messages[session.messages.length - 1];
		if (lastMsg?.text) {
			return lastMsg.text.replace(/<[^>]*>/g, '').replace(/[*_#`$]/g, '').slice(0, 60) + (lastMsg.text.length > 60 ? '...' : '');
		}
		return 'Empty conversation';
	}

	// Active Attached Document State
	let activeDoc: DocumentContext | null = null;
	let lastHandledReqId: string | null = null;
	let lastHandledFlowId: string | null = null;

	// Flow Line & Gyro Spin Transition State
	interface ActiveFlow {
		id: string;
		fromX: number;
		fromY: number;
		toX: number;
		toY: number;
		pathD: string;
		emoji?: string;
	}

	let activeFlow: ActiveFlow | null = null;
	let isSpinning = false;
	let openChatTimer: any = null;
	let flowMergeTimer: any = null;
	let flowCleanTimer: any = null;

	let orbButtonEl: HTMLElement | null = null;
	let rafId: number | null = null;

	let rot1 = 0;
	let rot2 = 0;
	let rot3 = 0;
	let rot4 = 0;

	// Speed state machine: 1.0 is normal speed
	let speedMult = 1.0;
	let animState: 'idle' | 'accelerating' | 'holding' | 'retarding' = 'idle';
	let stateStartTime = 0;
	const BOOST_SPEED = 14.0; // Fast spin: ~2 full revolutions/sec (clearly and unmistakably fast!)
	const ACCEL_DURATION = 350; // 0.35s acceleration ramp into fast spin
	const HOLD_DURATION = 1000; // Hold fast spin for 1 full second
	const RETARD_DURATION = 1000; // 1s strictly uniform (linear) retardation back to normal speed (1.0x)

	function triggerSpeedBurst() {
		animState = 'accelerating';
		stateStartTime = performance.now();
		lastFrameTime = performance.now();
		isSpinning = true;
		if (rafId === null) rafId = requestAnimationFrame(orbLoop);
	}

	let lastFrameTime = 0;

	function stopOrbLoop() {
		if (rafId !== null) cancelAnimationFrame(rafId);
		rafId = null;
	}

	// Only runs while a burst is in flight; idle ring rotation is handled by CSS
	// keyframes on the compositor thread, so an idle orb costs zero JS frames.
	function orbLoop(now: number) {
		const dt = Math.min((now - (lastFrameTime || now)) / 1000, 0.1); // seconds
		lastFrameTime = now;

		if (animState === 'accelerating') {
			const elapsed = now - stateStartTime;
			const p = Math.min(elapsed / ACCEL_DURATION, 1);
			speedMult = 1.0 + (BOOST_SPEED - 1.0) * p;
			if (p >= 1) {
				speedMult = BOOST_SPEED;
				animState = 'holding';
				stateStartTime = now;
			}
		} else if (animState === 'holding') {
			speedMult = BOOST_SPEED;
			const elapsed = now - stateStartTime;
			if (elapsed >= HOLD_DURATION) {
				animState = 'retarding';
				stateStartTime = now;
			}
		} else if (animState === 'retarding') {
			const elapsed = now - stateStartTime;
			const p = Math.min(elapsed / RETARD_DURATION, 1);
			// Strictly uniform (linear) retardation back to normal speed (1.0)
			// dv/dt = constant
			speedMult = BOOST_SPEED - (BOOST_SPEED - 1.0) * p;
			if (p >= 1) {
				speedMult = 1.0;
				animState = 'idle';
				isSpinning = false;
			}
		}

		// Update continuous rotation angles
		// Normal rates: r1 (360/7 = 51.43 deg/s), r2 (-40 deg/s), r3 (30 deg/s), r4 (-20 deg/s)
		rot1 = (rot1 + 51.43 * speedMult * dt) % 360;
		rot2 = (rot2 - 40.0 * speedMult * dt) % 360;
		rot3 = (rot3 + 30.0 * speedMult * dt) % 360;
		rot4 = (rot4 - 20.0 * speedMult * dt) % 360;

		if (orbButtonEl) {
			orbButtonEl.style.setProperty('--r1-rot', `${rot1.toFixed(2)}deg`);
			orbButtonEl.style.setProperty('--r2-rot', `${rot2.toFixed(2)}deg`);
			orbButtonEl.style.setProperty('--r3-rot', `${rot3.toFixed(2)}deg`);
			orbButtonEl.style.setProperty('--r4-rot', `${rot4.toFixed(2)}deg`);
		}

		if (animState === 'idle') {
			rafId = null;
			return;
		}
		rafId = requestAnimationFrame(orbLoop);
	}

	function computeFlowPath(x0: number, y0: number, x1: number, y1: number): string {
		const dx = x1 - x0;
		const dy = y1 - y0;
		// Bow outward to the left to form a sweeping, aerodynamic conduit curve
		const bow = Math.max(Math.abs(dx) * 0.22, 55);
		const cp1x = x0 - bow;
		const cp1y = y0 + dy * 0.35;
		const cp2x = x1 - bow * 0.35;
		const cp2y = y1 - dy * 0.15;
		return `M ${x0.toFixed(1)} ${y0.toFixed(1)} C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${x1.toFixed(1)} ${y1.toFixed(1)}`;
	}

	$: if ($aiOrbFlowEvent && $aiOrbFlowEvent.id !== lastHandledFlowId) {
		const ev = $aiOrbFlowEvent;
		lastHandledFlowId = ev.id;
		activeFlow = {
			id: ev.id,
			fromX: ev.fromX,
			fromY: ev.fromY,
			toX: ev.toX,
			toY: ev.toY,
			pathD: computeFlowPath(ev.fromX, ev.fromY, ev.toX, ev.toY),
			emoji: ev.emoji
		};

		clearTimeout(flowMergeTimer);
		clearTimeout(flowCleanTimer);

		// Line flows across screen for 1000ms.
		// When the line merges with the orb (at ~980-1000ms):
		// Accelerate rotation to fast spin (~14x speed), hold for 1s, then uniformly retard to normal speed.
		flowMergeTimer = setTimeout(() => {
			triggerSpeedBurst();
		}, 980);

		// After full conduit dissipation (1200ms), remove activeFlow SVG element
		flowCleanTimer = setTimeout(() => {
			if (activeFlow?.id === ev.id) {
				activeFlow = null;
				aiOrbFlowEvent.set(null);
			}
		}, 1200);
	}

	$: if ($aiMentorRequest && $aiMentorRequest.id !== lastHandledReqId) {
		const req = $aiMentorRequest;
		lastHandledReqId = req.id;
		clearTimeout(openChatTimer);

		// When energy is flowing into the orb, open the mentor drawer exactly as the front tip hits the orb (1000ms)
		const delayOpen = (activeFlow || $aiOrbFlowEvent) ? 1000 : 0;

		openChatTimer = setTimeout(() => {
			if (req.doc) {
				activeDoc = req.doc;
				chatOpen = true;
				orbState = 'idle';
				showMessage = false;
				chatHistory = [
					...chatHistory,
					{
						role: 'ai',
						text: `Attached **${req.doc.fileName}** (${req.doc.subject}). You can generate flashcards, quiz yourself, extract formulas, or ask anything about this document! 📚`
					}
				];

				if (req.prompt) {
					if (req.autoSend) {
						chatHistory = [...chatHistory, { role: 'user', text: req.prompt }];
						ensureCurrentSession(req.prompt, req.doc?.fileName, req.doc?.subject);
						persistCurrentSession();
						isTyping = true;
						typingStatus = req.typingStatus || 'Reading document...';
						scrollToBottom();

						if (req.textPromise) {
							req.textPromise
								.then((text) => {
									if (activeDoc) {
										activeDoc = { ...activeDoc, text, status: 'ready' };
									}
									typingStatus = 'Analyzing formulas & writing cheatsheet...';
									dispatchGeminiQuery();
								})
								.catch((err) => {
									console.error('Text extraction failed:', err);
									if (activeDoc) {
										activeDoc = { ...activeDoc, status: 'ready' };
									}
									dispatchGeminiQuery();
								});
						} else {
							dispatchGeminiQuery();
						}
					} else {
						chatInput = req.prompt;
						scrollToBottom();
					}
				} else {
					scrollToBottom();
				}
			} else if (req.prompt) {
				chatOpen = true;
				orbState = 'idle';
				if (req.autoSend) {
					chatHistory = [...chatHistory, { role: 'user', text: req.prompt }];
					ensureCurrentSession(req.prompt);
					persistCurrentSession();
					isTyping = true;
					typingStatus = req.typingStatus || 'Thinking...';
					scrollToBottom();
					dispatchGeminiQuery();
				} else {
					chatInput = req.prompt;
					scrollToBottom();
				}
			}
		}, delayOpen);
	}

	function detachDoc() {
		activeDoc = null;
		celebration.set('Document detached from AI Mentor');
	}

	async function sendDocPrompt(promptText: string) {
		chatInput = promptText;
		await sendMessage();
	}
	
	function triggerMessage(text: string, state: typeof orbState = 'idle', duration = 6000) {
		if (chatOpen) return; // Don't show bubbles if chat is open
		message = text;
		orbState = state;
		showMessage = true;
		clearTimeout(timeout);
		timeout = setTimeout(() => {
			showMessage = false;
			orbState = 'idle';
		}, duration);
	}

	let lastElo = defaultElo();
	let eloHydratedBaseline = false;
	
	let initTimer: ReturnType<typeof setTimeout> | undefined;

	onMount(() => {
		if ($tracker.gamification?.elo) {
			lastElo = { ...($tracker.gamification?.elo || lastElo) };
		}
		
		initTimer = setTimeout(() => {
			triggerMessage("I'm here. Let's conquer JEE.", 'idle', 4000);
		}, 1000);

		const handleVisibilityChange = () => {
			if (!document.hidden) {
				lastFrameTime = performance.now();
			}
		};
		document.addEventListener('visibilitychange', handleVisibilityChange);

		return () => {
			document.removeEventListener('visibilitychange', handleVisibilityChange);
			stopOrbLoop();
			if (initTimer) clearTimeout(initTimer);
			if (timeout) clearTimeout(timeout);
			clearTimeout(openChatTimer);
			clearTimeout(flowMergeTimer);
			clearTimeout(flowCleanTimer);
		};
	});
	
	$: {
		if ($hydration === 'ready' && $tracker.gamification?.elo) {
			const currentElo = ($tracker.gamification?.elo || lastElo);
			if (!eloHydratedBaseline) {
				lastElo = { ...currentElo };
				eloHydratedBaseline = true;
			} else {
				for (const sub of ['P', 'C', 'M'] as const) {
					const diff = currentElo[sub] - lastElo[sub];
					if (diff <= -15) {
						triggerMessage(`Ouch, big Elo drop in ${sub}. Should we launch a Crash Course?`, 'alert', 8000);
						lastElo = { ...currentElo };
					} else if (diff >= 15) {
						triggerMessage(`Massive gain in ${sub}! You are crushing it.`, 'happy', 6000);
						lastElo = { ...currentElo };
					}
				}
			}
		}
	}

	function closeChat(e?: Event) {
		if (e) {
			e.stopPropagation();
			e.preventDefault();
		}
		chatOpen = false;
		historyOpen = false;
		showClearConfirm = false;
		orbState = 'idle';
		isSpinning = false;
		activeFlow = null;
		aiOrbFlowEvent.set(null);
		streamAbort?.abort();
		streamAbort = null;
		isTyping = false;
		typingStatus = '';
		clearTimeout(openChatTimer);
		clearTimeout(flowMergeTimer);
		clearTimeout(flowCleanTimer);
		animState = 'idle';
		speedMult = 1.0;
		stopOrbLoop();
	}

	function handleOrbClick(e?: Event) {
		if (e) {
			e.stopPropagation();
			e.preventDefault();
		}
		if (chatOpen) {
			closeChat(e);
		} else {
			showMessage = false;
			chatOpen = true;
			orbState = 'idle';
			triggerSpeedBurst();
		}
	}

	const scrollToBottom = async () => {
		await tick();
		if (chatContainer) chatContainer.scrollTop = chatContainer.scrollHeight;
	};

	async function sendMessage() {
		if (!chatInput.trim() || isTyping) return;
		
		const userMsg = chatInput.trim();
		chatHistory = [...chatHistory, { role: 'user', text: userMsg }];
		chatInput = '';
		ensureCurrentSession(userMsg, activeDoc?.fileName, activeDoc?.subject);
		persistCurrentSession();
		scrollToBottom();
		await dispatchGeminiQuery();
	}

	async function dispatchGeminiQuery() {
		isTyping = true;
		orbState = 'idle';
		scrollToBottom();

		const academicConstraints = buildAcademicConstraintPrompt($tracker);
		let systemInstruction = `You are the BTracker AI Mentor. 
Current Elo (Scale: 300 = Starting/Bronze, 500–800 = Silver, 800–1200 = Gold, 1200+ = Diamond/Elite, 1600+ = Grandmaster): P: ${$tracker.gamification?.elo?.P ?? SEASON_START_ELO}, C: ${$tracker.gamification?.elo?.C ?? SEASON_START_ELO}, M: ${$tracker.gamification?.elo?.M ?? SEASON_START_ELO}.
${academicConstraints}
CRITICAL INSTRUCTIONS:
1. KEEP IT SHORT! Answer in 1-2 brief sentences max unless explicitly asked for a summary, formula list, or flashcards. NO FLUFF.
2. Restrict all concepts, chapter advice, difficulty, and problem discussions strictly to the student's grade level and tickmarked checklist chapters. Never assume or bring up unticked chapters.
3. Format your text using clean Markdown. When writing math formulas or symbols (integrals, fractions, derivatives, vectors, greek symbols), ALWAYS wrap them in LaTeX dollar signs like $ \\int f(x) dx $ or $ \\frac{a}{b} $ or $$ \\int_a^b f(x) dx $$ so KaTeX renders them properly.
4. If the user asks to start a focus timer or stopwatch, append EXACTLY this JSON block at the end of your message: <cmd>{"action": "startTimer", "minutes": 25, "subject": "P", "chapter": 1, "mode": "timer"}</cmd> (subject must be 'P', 'C', or 'M'. Mode can be "timer" or "stopwatch").
5. If the user asks to log questions/exercises (e.g. "I did ex 1"), append: <cmd>{"action": "logQuestions", "subject": "P", "chapter": 1, "count": 20, "name": "Ex 1"}</cmd>.
6. If the user asks to log a mock test (e.g. "scored 180 out of 300"), append: <cmd>{"action": "logMockTest", "score": 180, "total": 300, "subjectScores": {"P": {"c": 15, "w": 5, "s": 60}, "C": {"c": 15, "w": 5, "s": 60}, "M": {"c": 15, "w": 5, "s": 60}}}</cmd>. Estimate subject scores if they don't provide them.
7. If the user asks to integrate or add substeps (e.g. Ex 1, Ex 2) to their parsed syllabus / btest / to-do items, append EXACTLY this JSON block: <cmd>{"action": "addTodoSubsteps", "source": "btest", "substeps": ["Ex 1", "Ex 2"]}</cmd> (substeps can be customized if they asked for specific ones).
8. If the user asks to add/transfer to-do list items to planner and/or auto-plan them, append EXACTLY this JSON block: <cmd>{"action": "transferTodosToPlanner", "autoPlan": true}</cmd>.
9. Whenever the user asks to generate or extract flashcards / active recall cards (from notes, documents, or a topic), append EXACTLY this JSON block at the end of your message:
<cmd>{"action": "addFlashcards", "cards": [{"front": "Front question or conceptual challenge", "back": "Clear concise answer / formula", "subject": "${activeDoc?.subject || 'P'}", "chapter": "${activeDoc ? activeDoc.fileName.replace(/\.[^/.]+$/, '') : 'Study Notes'}"}]}</cmd>`;

		if (activeDoc && activeDoc.text) {
			systemInstruction += `\n\nATTACHED STUDY DOCUMENT:
File: "${activeDoc.fileName}" (Subject: ${activeDoc.subject})
--- DOCUMENT EXCERPT ---
${activeDoc.text.slice(0, 14000)}
--- END DOCUMENT EXCERPT ---
Ensure any generated flashcards test high-yield definitions, core derivations, equations, and tricky exceptions from this document.`;
		}

		const history = chatHistory
			.filter((msg, idx) => !(idx === 0 && msg.role === 'ai') && Boolean(msg.text?.trim()) && !msg.text.startsWith('Attached **'))
			.map((msg) => ({
				role: msg.role === 'ai' ? 'model' : 'user',
				parts: [{ text: msg.text }]
			}));

		streamAbort?.abort();
		const controller = new AbortController();
		streamAbort = controller;

		try {
			const res = await fetch('/api/gemini', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ history, systemInstruction, stream: true }),
				signal: controller.signal
			});
			
			if (!res.ok) {
				const err = await res.json().catch(() => ({ error: 'AI request failed' }));
				chatHistory = [...chatHistory, { role: 'ai', text: `Error: ${err.error || res.statusText}` }];
				isTyping = false;
				scrollToBottom();
				return;
			}

			// Add initial streaming AI bubble
			chatHistory = [...chatHistory, { role: 'ai', text: '' }];
			const aiIndex = chatHistory.length - 1;
			let text = '';

			if (res.body) {
				const reader = res.body.getReader();
				const decoder = new TextDecoder();
				try {
					while (true) {
						const { done, value } = await reader.read();
						if (done) break;
						const chunk = decoder.decode(value, { stream: true });
						if (chunk) {
							text += chunk;
							// Clean command tag fragments while streaming so raw commands don't flash
							chatHistory[aiIndex].text = text.replace(/<cmd>[\s\S]*?<\/cmd>/g, '').replace(/<cmd>[\s\S]*$/g, '');
							// In-place mutation is invisible to Svelte; reassign to flush the stream.
							chatHistory = chatHistory;
							scrollToBottom();
						}
					}
				} finally {
					try { reader.releaseLock(); } catch {}
				}
			} else {
				const data = await res.json();
				text = data.text || '';
			}

			if (text) {
				const normalizeCmdSubject = (rawSub: unknown): 'P' | 'C' | 'M' => {
					const s = String(rawSub ?? '').trim().toLowerCase();
					if (s === 'c' || s.startsWith('chem')) return 'C';
					if (s === 'm' || s.startsWith('math')) return 'M';
					return 'P';
				};

				// Parse and execute commands
				const cmdRegex = /<cmd>([\s\S]*?)<\/cmd>/g;
				let match;
				while ((match = cmdRegex.exec(text)) !== null) {
					try {
						let rawPayload = match[1].trim();
						if (rawPayload.startsWith('```')) {
							rawPayload = rawPayload.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
						}
						const cmd = JSON.parse(rawPayload);
						if (cmd.action === 'startTimer') {
							const mins = Number.isFinite(Number(cmd.minutes)) && Number(cmd.minutes) > 0 ? Number(cmd.minutes) : 25;
							$globalTimer.start(normalizeCmdSubject(cmd.subject), mins * 60, String(cmd.chapter || ''), cmd.mode === 'stopwatch' ? 'stopwatch' : 'timer');
						} else if (cmd.action === 'logQuestions') {
							logBulkQuestions(normalizeCmdSubject(cmd.subject), Number(cmd.chapter) || 1, Number(cmd.count) || 10, cmd.name || 'AI Logged');
						} else if (cmd.action === 'logMockTest') {
							logMockTestScore(cmd.score || 0, cmd.total || 300, cmd.subjectScores || { P: {c:0,w:0,s:0}, C: {c:0,w:0,s:0}, M: {c:0,w:0,s:0} });
						} else if (cmd.action === 'addFlashcards' && Array.isArray(cmd.cards)) {
							let addedCount = 0;
							for (const card of cmd.cards) {
								if (card && card.front && card.back) {
									addFlashcard({
										front: card.front,
										back: card.back,
										subject: card.subject || activeDoc?.subject || 'P',
										chapter: card.chapter || activeDoc?.fileName?.replace(/\.[^/.]+$/, '') || 'Study Notes'
									});
									addedCount++;
								}
							}
							if (addedCount > 0) {
								celebration.set(`⚡ ${addedCount} Flashcards saved to Active Recall deck!`);
							}
						} else if (cmd.action === 'addTodoSubsteps') {
							const substeps = Array.isArray(cmd.substeps) && cmd.substeps.length > 0 ? cmd.substeps : ['Ex 1', 'Ex 2'];
							const source = cmd.source || 'btest';
							const updated = addTodoSubsteps(source, substeps);
							celebration.set(`✨ Added substeps (${substeps.join(', ')}) to ${updated} to-do items!`);
						} else if (cmd.action === 'transferTodosToPlanner') {
							const transferred = transferTodosToPlanner();
							if (cmd.autoPlan) {
								const today = todayKey();
								const elo = $tracker.gamification?.elo || defaultElo();
								const days = [];
								for (let i = 0; i < 7; i++) {
									days.push(addDaysKey(today, i));
								}
								const isClassTask = (t: any) =>
									Boolean(t.isClass === true || t.kind === 'class' || t.locked === true || (t.title && t.title.toLowerCase().startsWith('[class]')));
								const scheduledClasses = ($tracker.h || [])
									.filter((t) => isClassTask(t) && t.due)
									.map((t) => ({ date: t.due || '', subject: (t.s || '') as string, topic: t.title || 'Lecture' }));
								const pendingTasks = ($tracker.h || []).filter(
									(t) => !t.done && !isClassTask(t)
								);
								if (pendingTasks.length === 0) {
									celebration.set(`🎯 Transferred ${transferred} tasks to daily planner!`);
								} else {
									const taskInput = pendingTasks.map((t) => ({
										id: t.id,
										text: (t.title || t.text || '') as string,
										sub: (t.s || t.sub || '') as string,
										ch: t.ch,
										subs: (t.subs || []).map((s) => typeof s === 'string' ? s : (s as any).title)
									}));
									const constraint = buildAcademicConstraintPrompt($tracker);
									getAIPlannerBalance(taskInput, days, elo, constraint, scheduledClasses)
										.then(async (map) => {
											await autoBalancePlannerTasks(map);
											celebration.set(`🎯 Transferred ${transferred} tasks and auto-balanced schedule!`);
										})
										.catch((err) => console.error('Auto plan error:', err));
								}
							} else {
								celebration.set(`🎯 Transferred ${transferred} tasks to daily planner!`);
							}
						}
					} catch (e) {
						console.error("AI Command Error:", e);
					}
				}
				
				// Remove commands from visible text
				chatHistory[aiIndex].text = text.replace(/<cmd>[\s\S]*?<\/cmd>/g, '').trim();
				chatHistory = chatHistory;
			} else {
				chatHistory[aiIndex].text = "I'm sorry, I couldn't process that right now.";
				chatHistory = chatHistory;
			}
		} catch (err) {
			if (!controller.signal.aborted) {
				chatHistory = [...chatHistory, { role: 'ai', text: "Network error. Please try again." }];
			}
		} finally {
			if (streamAbort === controller) streamAbort = null;
			isTyping = false;
			typingStatus = '';
			orbState = 'idle';
			persistCurrentSession();
			scrollToBottom();
		}
	};

	async function runActionShortcut(action: 'pomodoro' | 'stopwatch' | 'logP' | 'logC' | 'logM' | 'weakSpots') {
		if (action === 'pomodoro') {
			$globalTimer.start('P', 25 * 60, '', 'timer');
			chatHistory = [...chatHistory, { role: 'ai', text: "Started 25m Pomodoro focus timer. Stay locked in! 🎯" }];
			ensureCurrentSession('25m Pomodoro Focus');
			persistCurrentSession();
			scrollToBottom();
		} else if (action === 'stopwatch') {
			$globalTimer.start('P', 0, '', 'stopwatch');
			chatHistory = [...chatHistory, { role: 'ai', text: "Started stopwatch study session. Keep solving! ⏱️" }];
			ensureCurrentSession('Stopwatch Study Session');
			persistCurrentSession();
			scrollToBottom();
		} else if (action === 'logP') {
			logBulkQuestions('P', 1, 25, 'AI Mentor Log');
			chatHistory = [...chatHistory, { role: 'ai', text: "Logged 25 Physics questions (+250 XP). Momentum is building! ⚡" }];
			ensureCurrentSession('Log 25 Physics Questions');
			persistCurrentSession();
			scrollToBottom();
		} else if (action === 'logC') {
			logBulkQuestions('C', 1, 25, 'AI Mentor Log');
			chatHistory = [...chatHistory, { role: 'ai', text: "Logged 25 Chemistry questions (+250 XP). Strong practice! 🧪" }];
			ensureCurrentSession('Log 25 Chemistry Questions');
			persistCurrentSession();
			scrollToBottom();
		} else if (action === 'logM') {
			logBulkQuestions('M', 1, 25, 'AI Mentor Log');
			chatHistory = [...chatHistory, { role: 'ai', text: "Logged 25 Maths questions (+250 XP). Sharp accuracy! 📐" }];
			ensureCurrentSession('Log 25 Maths Questions');
			persistCurrentSession();
			scrollToBottom();
		} else if (action === 'weakSpots') {
			chatInput = "What are my weakest areas based on my Elo and question log, and what should I solve next?";
			await sendMessage();
		}
	}

	$: dynamicIslandShowingTime = Boolean(($globalTimer.running || $globalTimer.sessionStarted) && $page.url.pathname !== '/focus');
</script>

<svelte:window on:keydown={(e) => {
	if (e.key === 'Escape' && chatOpen) {
		closeChat();
	}
}} />

{#if activeFlow}
	<svg class="orb-flow-svg">
		<defs>
			<linearGradient id="orbFlowGradient" gradientUnits="userSpaceOnUse" x1={activeFlow.fromX} y1={activeFlow.fromY} x2={activeFlow.toX} y2={activeFlow.toY}>
				<stop offset="0%" stop-color="var(--accent, #6d5dfc)" stop-opacity="0.25" />
				<stop offset="60%" stop-color="var(--accent, #6d5dfc)" stop-opacity="0.95" />
				<stop offset="100%" stop-color="#ffffff" stop-opacity="1" />
			</linearGradient>
			<filter id="orbFlowGlow" x="-20%" y="-20%" width="140%" height="140%">
				<feGaussianBlur stdDeviation="3" result="glow" />
				<feMerge>
					<feMergeNode in="glow" />
					<feMergeNode in="SourceGraphic" />
				</feMerge>
			</filter>
		</defs>

		<!-- Flowing energy line from button into orb (uniform linear velocity) -->
		<path
			class="orb-flow-path"
			pathLength="1000"
			d={activeFlow.pathD}
			fill="none"
			stroke="url(#orbFlowGradient)"
			stroke-width="3"
			stroke-linecap="round"
			filter="url(#orbFlowGlow)"
		/>

		<!-- Flowing energy photon head (synchronized at exact same uniform velocity) -->
		<circle
			class="orb-flow-particle"
			r="4"
			fill="#ffffff"
			filter="url(#orbFlowGlow)"
		>
			<animateMotion
				path={activeFlow.pathD}
				dur="1.0s"
				calcMode="paced"
				fill="freeze"
				repeatCount="1"
			/>
			<animate
				attributeName="opacity"
				values="0;1;1;0"
				keyTimes="0;0.05;0.95;1"
				dur="1.0s"
				fill="freeze"
			/>
		</circle>
	</svg>
{/if}

<div class="mentor-wrapper" class:open={chatOpen}>
	{#if chatOpen}
		<!-- svelte-ignore a11y_click_events_have_key_events -->
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="chat-backdrop"
			role="button"
			tabindex="-1"
			aria-label="Close chat"
			on:click|stopPropagation|preventDefault={closeChat}
		></div>
		<!-- svelte-ignore a11y_click_events_have_key_events -->
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="chat-panel"
			on:click|stopPropagation
			in:fly={{ y: 16, duration: 240, easing: cubicOut }}
			out:fade={{ duration: 160 }}
		>
			<div class="chat-header">
				<div class="header-title">
					<div class="mini-orb"></div>
					<h3>AI Mentor</h3>
				</div>
				<div class="header-actions">
					<button
						type="button"
						class="header-action-btn"
						title="Start fresh conversation"
						aria-label="New Chat"
						on:click={startNewChat}
					>
						<NavIcon name="plus" size={12} />
						<span class="btn-text">New</span>
					</button>
					<button
						type="button"
						class="header-action-btn history-btn"
						class:active={historyOpen}
						title={historyOpen ? 'Back to chat' : 'View chat history'}
						aria-label="Chat History"
						on:click={toggleHistory}
					>
						<NavIcon name="history" size={13} />
						<span class="btn-text">History</span>
						{#if userSessions.length > 0}
							<span class="history-badge">{userSessions.length}</span>
						{/if}
					</button>
					<button
						type="button"
						class="close-btn"
						aria-label="Close AI Mentor"
						on:click|stopPropagation|preventDefault={closeChat}
					>×</button>
				</div>
			</div>

			{#if historyOpen}
				<div class="history-panel" in:fly={{ x: 16, duration: 180 }} out:fade={{ duration: 120 }}>
					<div class="history-header">
						<button type="button" class="history-back-btn" on:click={() => (historyOpen = false)} title="Back to conversation">
							<NavIcon name="chevron-left" size={14} />
							<span>Back to Chat</span>
						</button>
						<button type="button" class="history-new-btn" on:click={startNewChat} title="New conversation">
							<NavIcon name="plus" size={12} />
							<span>+ New Chat</span>
						</button>
					</div>

					<div class="history-user-card">
						<div class="user-avatar-circle">
							<NavIcon name="friends" size={13} />
						</div>
						<div class="user-meta">
							<div class="user-name-row">
								<span class="user-name">{userDisplayName}</span>
								{#if activeUserId !== 'guest'}
									<span class="user-status-pill sync">Synced</span>
								{:else}
									<span class="user-status-pill guest">Guest / Local</span>
								{/if}
							</div>
							<span class="user-subtext">
								{activeUserId !== 'guest' ? (userEmail || 'Cloud Synced JEE Account') : 'Conversations saved on this device'}
							</span>
						</div>
					</div>

					<div class="history-search-row">
						<NavIcon name="search" size={13} />
						<input
							type="text"
							placeholder="Search past conversations..."
							bind:value={historySearchQuery}
						/>
						{#if historySearchQuery}
							<button type="button" class="search-clear-btn" on:click={() => (historySearchQuery = '')} aria-label="Clear search">
								<NavIcon name="x" size={11} />
							</button>
						{/if}
					</div>

					<div class="history-list">
						{#if filteredSessions.length > 0}
							{#each filteredSessions as session (session.id)}
								<!-- svelte-ignore a11y_click_events_have_key_events -->
								<!-- svelte-ignore a11y_no_static_element_interactions -->
								<div
									class="history-item-card"
									class:active={session.id === currentSessionId}
									on:click={() => loadSession(session)}
								>
									<div class="item-main">
										<div class="item-title-row">
											<span class="item-title" title={session.title}>{session.title}</span>
											<span class="item-time">{formatSessionTime(session.updatedAt || session.createdAt)}</span>
										</div>
										<p class="item-snippet">{getSessionSnippet(session)}</p>
										{#if session.docName}
											<div class="item-doc-tag">
												<NavIcon name="book" size={11} />
												<span>{session.docName}</span>
											</div>
										{/if}
									</div>
									<div class="item-actions">
										{#if session.id === currentSessionId}
											<span class="active-dot-pill" title="Current open chat">Active</span>
										{/if}
										<button
											type="button"
											class="item-delete-btn"
											title="Delete conversation"
											on:click|stopPropagation={(e) => handleDeleteSession(session.id, e)}
										>
											<NavIcon name="trash" size={12} />
										</button>
									</div>
								</div>
							{/each}
						{:else}
							<div class="history-empty">
								<div class="empty-icon-wrap">
									<NavIcon name="history" size={26} />
								</div>
								<h4>{historySearchQuery ? 'No matching chats' : 'No chat history yet'}</h4>
								<p>
									{historySearchQuery
										? 'Try searching for other keywords, chapters, or questions.'
										: 'Your discussions, formula explanations, and doubt resolutions with your AI Mentor will appear here.'}
								</p>
								{#if !historySearchQuery}
									<button type="button" class="empty-start-btn" on:click={startNewChat}>
										<NavIcon name="sparkles" size={13} /> Ask AI Mentor
									</button>
								{/if}
							</div>
						{/if}
					</div>

					{#if userSessions.length > 0}
						<div class="history-footer">
							{#if showClearConfirm}
								<div class="clear-confirm-bar">
									<span>Clear all chats for this user?</span>
									<div class="confirm-actions">
										<button type="button" class="confirm-yes-btn" on:click={handleClearAllHistory}>
											Yes, Clear
										</button>
										<button type="button" class="confirm-no-btn" on:click={() => (showClearConfirm = false)}>
											Cancel
										</button>
									</div>
								</div>
							{:else}
								<span class="footer-count">{userSessions.length} conversation{userSessions.length === 1 ? '' : 's'}</span>
								<button type="button" class="footer-clear-btn" on:click={() => (showClearConfirm = true)}>
									<NavIcon name="trash" size={11} /> Clear All
								</button>
							{/if}
						</div>
					{/if}
				</div>
			{:else}
				{#if currentSessionId}
					{@const activeSession = ($tracker.aiMentorSessions || []).find((s) => s.id === currentSessionId)}
					{#if activeSession}
						<div class="active-session-bar">
							<span class="active-session-label">Chat: <strong>{activeSession.title}</strong></span>
							<button type="button" class="session-new-shortcut" on:click={startNewChat} title="Start fresh conversation">
								+ New
							</button>
						</div>
					{/if}
				{/if}

				{#if activeDoc}
					<div class="active-doc-badge" class:extracting={activeDoc.status === 'extracting'}>
						<div class="doc-info">
							<NavIcon name="book" size={13} />
							<span class="doc-sec">{activeDoc.subject}</span>
							<span class="doc-name" title={activeDoc.fileName}>{activeDoc.fileName}</span>
							{#if activeDoc.status === 'extracting'}
								<span class="doc-extract-pill">
									Reading...
								</span>
							{/if}
						</div>
						<button type="button" class="doc-detach-btn" on:click={detachDoc} title="Detach document">
							<NavIcon name="x" size={12} />
						</button>
					</div>
				{/if}
				
				<div class="chat-body" bind:this={chatContainer}>
					{#each chatHistory as msg}
						<div class="chat-bubble {msg.role}">
							{#if msg.role === 'ai'}
								{@html renderMarkdownSync(msg.text)}
							{:else}
								{msg.text}
							{/if}
						</div>
					{/each}
					{#if isTyping}
						<div class="chat-bubble ai typing">
							<div class="typing-dots">
								<span class="dot"></span><span class="dot"></span><span class="dot"></span>
							</div>
							{#if typingStatus}
								<span class="typing-status-text">{typingStatus}</span>
							{/if}
						</div>
					{/if}
				</div>

				<div class="shortcuts-row" aria-label="Quick Actions">
					{#if activeDoc}
						<button type="button" class="action-pill flashcard-pill" on:click={() => sendDocPrompt('Generate 5 high-yield Active Recall flashcards based on the attached document. Include questions testing core definitions, formulas, and common traps. For each flashcard, format using the addFlashcards command.')}>
							<NavIcon name="sparkles" size={12} /> ⚡ 5 Flashcards
						</button>
						<button type="button" class="action-pill quiz-pill" on:click={() => sendDocPrompt('Give me a quick 3-question conceptual quiz based on this document with multiple choice options (A, B, C, D). Don\'t give answers yet — let me solve them first!')}>
							<NavIcon name="target" size={12} /> 🎯 Quiz Me (3 Qs)
						</button>
						<button type="button" class="action-pill formula-pill" on:click={() => sendDocPrompt('Extract all the key formulas, definitions, and high-yield exam traps from this document into a concise cheatsheet.')}>
							<NavIcon name="bookmark" size={12} /> 🔖 Key Formulas
						</button>
						<button type="button" class="action-pill" on:click={() => sendDocPrompt('Summarize the core takeaways and main concepts of this document in 3-4 bullet points.')}>
							<NavIcon name="bulb" size={12} /> 💡 Summarize
						</button>
					{:else}
						<button type="button" class="action-pill" on:click={() => runActionShortcut('pomodoro')}>
							<NavIcon name="clock" size={12} /> 25m Pomodoro
						</button>
						<button type="button" class="action-pill" on:click={() => runActionShortcut('stopwatch')}>
							<NavIcon name="pulse" size={12} /> Stopwatch
						</button>
						<button type="button" class="action-pill p" on:click={() => runActionShortcut('logP')}>
							<NavIcon name="plus" size={12} /> 25 Physics Qs
						</button>
						<button type="button" class="action-pill c" on:click={() => runActionShortcut('logC')}>
							<NavIcon name="plus" size={12} /> 25 Chem Qs
						</button>
						<button type="button" class="action-pill m" on:click={() => runActionShortcut('logM')}>
							<NavIcon name="plus" size={12} /> 25 Math Qs
						</button>
						<button type="button" class="action-pill" on:click={() => runActionShortcut('weakSpots')}>
							<NavIcon name="target" size={12} /> Weak Spots
						</button>
					{/if}
				</div>

				<div class="chat-input-area">
					<input 
						type="text" 
						placeholder={activeDoc ? `Ask doubt or prompt for ${activeDoc.fileName}...` : "Ask a doubt or request analysis..."} 
						bind:value={chatInput}
						on:keydown={(e) => e.key === 'Enter' && sendMessage()}
					/>
					<button class="send-btn" disabled={!chatInput.trim() || isTyping} on:click={sendMessage}>
						<NavIcon name="arrow-right" size={14} />
					</button>
				</div>
			{/if}
		</div>
	{:else if showMessage}
		<div class="mentor-bubble" transition:fly={{ y: 10, duration: 300 }}>
			{@html renderMarkdownSync(message)}
		</div>
	{/if}

	{#if $globalTimer.running && $page.url.pathname !== '/focus' && !dynamicIslandShowingTime && !chatOpen}
		<div
			class="mini-timer"
			role="button"
			tabindex="0"
			aria-label="Open Focus Screen"
			transition:fly={{ y: 30, duration: 400, opacity: 0 }}
			class:break={$globalTimer.phase === 'break'}
			on:click={() => goto('/focus')}
			on:keydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goto('/focus'); } }}
		>
			<div class="mini-time">{formatClock($globalTimer.tab === 'stopwatch' ? $globalTimer.elapsed : $globalTimer.remaining)}</div>
			<div class="mini-phase">{$globalTimer.tab === 'stopwatch' ? 'SW' : $globalTimer.phase === 'break' ? 'BREAK' : 'FOCUS'}</div>
			<button class="mini-pause" aria-label="Pause" on:click|stopPropagation={$globalTimer.toggle}>
				<NavIcon name="pause" size={14} />
			</button>
		</div>
	{/if}

	<!-- Trigger Row: Contextual Chip + Standalone AI Orb -->
	<div class="dock-row">
		{#if contextualAction && !chatOpen}
			<button
				type="button"
				class="contextual-chip glass"
				on:click={contextualAction.handler}
				title={contextualAction.label}
				transition:fade={{ duration: 150 }}
			>
				<NavIcon name={contextualAction.icon} size={14} />
				<span class="chip-text">{contextualAction.label}</span>
			</button>
		{/if}

		<!-- Standalone AI Orb Button -->
		<button
			type="button"
			bind:this={orbButtonEl}
			class="orb {orbState}"
			class:spinning={isSpinning}
			class:active={chatOpen}
			aria-label="AI Mentor Assistant"
			title={chatOpen ? 'Close AI Mentor' : 'AI Mentor Assistant'}
			aria-expanded={chatOpen}
			on:click|stopPropagation={handleOrbClick}
		>
			<div class="core"></div>
			<div class="ring r1"></div>
			<div class="ring r2"></div>
			<div class="ring r3"></div>
			<div class="ring r4"></div>
		</button>
	</div>
</div>

<style>
	.mentor-wrapper { 
		position: fixed; 
		bottom: 24px; 
		right: 24px; 
		z-index: 995; 
		display: flex; 
		flex-direction: column; 
		align-items: flex-end; 
		gap: 12px; 
		pointer-events: none; 
		transition: bottom 0.3s cubic-bezier(0.16, 1, 0.3, 1), transform 0.25s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.2s ease;
	}

	.mentor-wrapper.open {
		z-index: 100005 !important;
	}

	:global(.app-shell.zen-mode) .mentor-wrapper {
		display: none !important;
	}

	:global(body[data-sheet-open='true']) .chat-panel,
	:global(body[data-sheet-open='true']) .mentor-bubble {
		display: none !important;
	}
	
	.chat-backdrop {
		display: none;
	}

	/* Trigger Dock Row & Contextual Pill */
	.dock-row {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		pointer-events: auto;
		position: relative;
	}

	.contextual-chip {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 40px;
		padding: 0 14px;
		border-radius: 999px;
		font-size: 0.82rem;
		font-weight: 650;
		color: var(--text-primary);
		background: var(--surface-popup, rgba(18, 16, 32, 0.88));
		border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.14));
		box-shadow: 0 8px 24px -4px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.12);
		backdrop-filter: blur(24px) saturate(180%);
		-webkit-backdrop-filter: blur(24px) saturate(180%);
		cursor: pointer;
		pointer-events: auto;
		transition: transform 0.2s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.2s ease, border-color 0.2s ease, background 0.2s ease;
		white-space: nowrap;
	}
	.contextual-chip:hover {
		transform: translateY(-2px);
		border-color: var(--accent);
		box-shadow: 0 12px 28px -4px color-mix(in srgb, var(--accent) 30%, transparent);
	}
	.contextual-chip:active {
		transform: translateY(0) scale(0.97);
	}

	:root[data-theme='light'] .contextual-chip,
	:root[data-theme='notion'] .contextual-chip,
	:root[data-theme='duolingo'] .contextual-chip,
	:root[data-theme='anki'] .contextual-chip,
	:root[data-theme='master'] .contextual-chip {
		background: rgba(255, 255, 255, 0.92);
		border: 1px solid color-mix(in srgb, var(--border-subtle) 85%, rgba(0, 0, 0, 0.08));
		box-shadow: 0 10px 24px -6px rgba(44, 37, 92, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.95);
	}

	@media (max-width: 768px) {
		.chat-backdrop {
			display: block;
			position: fixed;
			inset: 0;
			background: rgba(0, 0, 0, 0.60);
			backdrop-filter: blur(28px) saturate(190%);
			-webkit-backdrop-filter: blur(28px) saturate(190%);
			z-index: 100004 !important;
			pointer-events: auto;
		}

		.mentor-wrapper {
			/* Push cleanly above the mobile bottom nav */
			bottom: calc(82px + max(env(safe-area-inset-bottom), 12px));
			right: 16px;
			z-index: 100005 !important;
		}

		.orb {
			width: 40px;
			height: 40px;
		}

		.chat-panel {
			position: fixed !important;
			left: 50% !important;
			transform: translateX(-50%) !important;
			transform-origin: bottom center !important;
			bottom: calc(max(env(safe-area-inset-bottom), 16px) + 82px) !important;
			width: min(calc(100vw - 24px), 420px) !important;
			max-height: min(520px, calc(100dvh - max(env(safe-area-inset-top), 24px) - 160px)) !important;
			height: 500px !important;
			border-radius: 20px !important;
			box-shadow: 0 24px 64px -8px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.14) !important;
			z-index: 100005 !important;
			background: var(--surface-popup, rgba(18, 16, 32, 0.98)) !important;
			backdrop-filter: blur(36px) saturate(210%) !important;
			-webkit-backdrop-filter: blur(36px) saturate(210%) !important;
		}

		.mentor-bubble {
			display: none;
		}
	}

	@media (max-width: 640px) {
		.chat-backdrop {
			z-index: 100009 !important;
		}

		.chat-panel {
			position: fixed !important;
			top: 0 !important;
			left: 0 !important;
			right: 0 !important;
			bottom: 0 !important;
			width: 100vw !important;
			max-width: 100vw !important;
			height: 100dvh !important;
			max-height: 100dvh !important;
			border-radius: 0 !important;
			border: none !important;
			transform: none !important;
			z-index: 100010 !important;
		}

		.chat-header {
			padding-top: calc(env(safe-area-inset-top) + 10px) !important;
			padding-left: max(env(safe-area-inset-left), 14px) !important;
			padding-right: max(env(safe-area-inset-right), 14px) !important;
		}

		.chat-body {
			padding: 14px max(env(safe-area-inset-right), 14px) 8px max(env(safe-area-inset-left), 14px);
		}

		.chat-input-area {
			padding: 10px max(env(safe-area-inset-right), 12px) max(env(safe-area-inset-bottom), 12px) max(env(safe-area-inset-left), 12px) !important;
		}

		.mentor-bubble {
			max-width: calc(100vw - 32px);
		}
	}

	@media (max-width: 420px) {
		.contextual-chip :global(.chip-text) {
			display: none;
		}
		.contextual-chip {
			padding: 0 10px;
		}
	}
	
	/* CHAT PANEL */
	.chat-panel { 
		width: 380px; 
		height: 520px;
		z-index: 100005;
		background: var(--surface-popup, rgba(18, 16, 32, 0.96)); 
		backdrop-filter: blur(36px) saturate(210%); 
		-webkit-backdrop-filter: blur(36px) saturate(210%); 
		border: 1px solid var(--surface-popup-border, color-mix(in srgb, var(--border-subtle) 70%, rgba(255, 255, 255, 0.16))); 
		border-radius: 20px; 
		box-shadow: 0 24px 64px -8px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255, 255, 255, 0.14); 
		pointer-events: auto; 
		display: flex; 
		flex-direction: column;
		overflow: hidden;
		transform-origin: bottom right;
	}
	:root[data-clear-glass="true"] .chat-panel { background: var(--surface-popup, rgba(18, 16, 32, 0.96)) !important; border: 1px solid var(--surface-popup-border, var(--border-subtle)) !important; }

	:global(:root[data-theme='light']) .chat-panel,
	:global(:root[data-theme='notion']) .chat-panel,
	:global(:root[data-theme='duolingo']) .chat-panel,
	:global(:root[data-theme='anki']) .chat-panel,
	:global(:root[data-theme='master']) .chat-panel {
		background: var(--surface-popup, rgba(255, 255, 255, 0.98)) !important;
		border: 1px solid color-mix(in srgb, var(--border-subtle) 80%, rgba(0, 0, 0, 0.08)) !important;
		box-shadow: 0 24px 64px -8px rgba(44, 37, 92, 0.18), inset 0 1px 1px rgba(255, 255, 255, 0.95) !important;
	}

	:global(:root[data-theme='light']) .chat-header,
	:global(:root[data-theme='notion']) .chat-header,
	:global(:root[data-theme='duolingo']) .chat-header,
	:global(:root[data-theme='anki']) .chat-header,
	:global(:root[data-theme='master']) .chat-header,
	:global(:root[data-theme='light']) .history-header,
	:global(:root[data-theme='notion']) .history-header,
	:global(:root[data-theme='duolingo']) .history-header,
	:global(:root[data-theme='anki']) .history-header,
	:global(:root[data-theme='master']) .history-header,
	:global(:root[data-theme='light']) .history-footer,
	:global(:root[data-theme='notion']) .history-footer,
	:global(:root[data-theme='duolingo']) .history-footer,
	:global(:root[data-theme='anki']) .history-footer,
	:global(:root[data-theme='master']) .history-footer,
	:global(:root[data-theme='light']) .history-panel,
	:global(:root[data-theme='notion']) .history-panel,
	:global(:root[data-theme='duolingo']) .history-panel,
	:global(:root[data-theme='anki']) .history-panel,
	:global(:root[data-theme='master']) .history-panel,
	:global(:root[data-theme='light']) .chat-input-area,
	:global(:root[data-theme='notion']) .chat-input-area,
	:global(:root[data-theme='duolingo']) .chat-input-area,
	:global(:root[data-theme='anki']) .chat-input-area,
	:global(:root[data-theme='master']) .chat-input-area {
		background: #ffffff !important;
		border-color: color-mix(in srgb, var(--border-subtle) 80%, rgba(0, 0, 0, 0.08)) !important;
	}

	:global(:root[data-theme='light']) .mentor-bubble,
	:global(:root[data-theme='notion']) .mentor-bubble,
	:global(:root[data-theme='duolingo']) .mentor-bubble,
	:global(:root[data-theme='anki']) .mentor-bubble,
	:global(:root[data-theme='master']) .mentor-bubble {
		background: var(--surface-popup, rgba(255, 255, 255, 0.98)) !important;
		border: 1px solid color-mix(in srgb, var(--border-subtle) 80%, rgba(0, 0, 0, 0.08)) !important;
		box-shadow: 0 8px 24px rgba(44, 37, 92, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.95) !important;
		color: var(--text-primary) !important;
	}

	.chat-header { display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; border-bottom: 1px solid var(--border-subtle); background: var(--surface-popup-solid, var(--surface-subtle, rgba(18, 16, 32, 0.98))); }
	.header-title { display: flex; align-items: center; gap: 8px; }
	.header-title h3 { margin: 0; font-size: 0.92rem; font-weight: 700; color: var(--text-primary); }
	.header-actions { display: flex; align-items: center; gap: 6px; }
	.header-action-btn {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		background: color-mix(in srgb, var(--text-primary) 6%, transparent);
		border: 1px solid var(--border-subtle);
		color: var(--text-secondary);
		font-size: 0.72rem;
		font-weight: 600;
		padding: 3px 8px;
		border-radius: 6px;
		cursor: pointer;
		transition: all 0.15s ease;
	}
	.header-action-btn:hover {
		color: var(--text-primary);
		background: color-mix(in srgb, var(--text-primary) 12%, transparent);
		border-color: color-mix(in srgb, var(--accent) 40%, var(--border-subtle));
	}
	.header-action-btn.active {
		background: color-mix(in srgb, var(--accent) 18%, transparent);
		border-color: var(--accent);
		color: var(--accent);
	}
	.header-action-btn .btn-text {
		display: inline;
	}
	@media (max-width: 400px) {
		.header-action-btn .btn-text { display: none; }
	}
	.history-badge {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		background: var(--accent);
		color: var(--accent-contrast, #fff);
		font-size: 0.6rem;
		font-weight: 800;
		min-width: 14px;
		height: 14px;
		padding: 0 3px;
		border-radius: 99px;
		line-height: 1;
		margin-left: 1px;
	}
	.close-btn { background: transparent; border: none; color: var(--text-secondary); font-size: 1.4rem; line-height: 1; cursor: pointer; padding: 2px 6px; border-radius: 6px; transition: all 0.15s ease; display: grid; place-items: center; }
	.close-btn:hover { color: var(--text-primary); background: color-mix(in srgb, var(--text-primary) 12%, transparent); }

	.active-session-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 5px 14px;
		background: color-mix(in srgb, var(--accent) 8%, var(--surface-subtle, rgba(0, 0, 0, 0.2)));
		border-bottom: 1px solid color-mix(in srgb, var(--accent) 18%, var(--border-subtle));
		font-size: 0.72rem;
	}
	.active-session-label {
		color: var(--text-secondary);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		max-width: 250px;
	}
	.active-session-label strong {
		color: var(--text-primary);
	}
	.session-new-shortcut {
		background: transparent;
		border: none;
		color: var(--accent);
		font-size: 0.7rem;
		font-weight: 700;
		cursor: pointer;
		padding: 2px 4px;
		border-radius: 4px;
		white-space: nowrap;
		transition: all 0.15s;
	}
	.session-new-shortcut:hover {
		background: color-mix(in srgb, var(--accent) 15%, transparent);
		text-decoration: underline;
	}

	/* HISTORY PANEL */
	.history-panel {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
		overflow: hidden;
		background: var(--surface-popup-solid, var(--surface-popup, rgba(18, 16, 32, 0.98)));
	}
	.history-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 8px 14px;
		border-bottom: 1px solid var(--border-subtle);
		background: color-mix(in srgb, var(--text-primary) 3%, transparent);
	}
	.history-back-btn,
	.history-new-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		background: transparent;
		border: none;
		color: var(--text-secondary);
		font-size: 0.74rem;
		font-weight: 600;
		cursor: pointer;
		padding: 4px 8px;
		border-radius: 6px;
		transition: all 0.15s ease;
	}
	.history-back-btn:hover {
		color: var(--text-primary);
		background: color-mix(in srgb, var(--text-primary) 10%, transparent);
	}
	.history-new-btn {
		color: var(--accent);
		background: color-mix(in srgb, var(--accent) 10%, transparent);
	}
	.history-new-btn:hover {
		background: color-mix(in srgb, var(--accent) 20%, transparent);
	}
	.history-user-card {
		display: flex;
		align-items: center;
		gap: 10px;
		margin: 8px 14px 6px;
		padding: 8px 12px;
		border-radius: 10px;
		background: color-mix(in srgb, var(--accent) 8%, var(--surface-subtle, rgba(255, 255, 255, 0.03)));
		border: 1px solid color-mix(in srgb, var(--accent) 22%, var(--border-subtle));
	}
	.user-avatar-circle {
		width: 28px;
		height: 28px;
		border-radius: 50%;
		background: color-mix(in srgb, var(--accent) 22%, transparent);
		color: var(--accent);
		display: grid;
		place-items: center;
		flex-shrink: 0;
	}
	.user-meta {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 1px;
	}
	.user-name-row {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.user-name {
		font-size: 0.78rem;
		font-weight: 700;
		color: var(--text-primary);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.user-status-pill {
		font-size: 0.6rem;
		font-weight: 700;
		padding: 1px 5px;
		border-radius: 4px;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.user-status-pill.sync {
		background: color-mix(in srgb, var(--success, #10b981) 18%, transparent);
		color: var(--success, #10b981);
	}
	.user-status-pill.guest {
		background: color-mix(in srgb, var(--warning, #f59e0b) 18%, transparent);
		color: var(--warning, #f59e0b);
	}
	.user-subtext {
		font-size: 0.68rem;
		color: var(--text-secondary);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.history-search-row {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 6px 14px 8px;
		padding: 6px 10px;
		background: color-mix(in srgb, var(--text-primary) 5%, transparent);
		border: 1px solid var(--border-subtle);
		border-radius: 8px;
		color: var(--text-secondary);
	}
	.history-search-row input {
		flex: 1;
		background: transparent;
		border: none;
		outline: none;
		font-size: 0.75rem;
		color: var(--text-primary);
	}
	.history-search-row input::placeholder {
		color: var(--text-secondary);
		opacity: 0.7;
	}
	.search-clear-btn {
		background: transparent;
		border: none;
		color: var(--text-secondary);
		cursor: pointer;
		padding: 2px;
		display: grid;
		place-items: center;
		border-radius: 4px;
	}
	.search-clear-btn:hover {
		color: var(--text-primary);
	}
	.history-list {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 4px 14px 10px;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.history-item-card {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 8px;
		padding: 9px 11px;
		border-radius: 10px;
		background: color-mix(in srgb, var(--text-primary) 3%, transparent);
		border: 1px solid var(--border-subtle);
		cursor: pointer;
		transition: all 0.15s ease;
	}
	.history-item-card:hover {
		background: color-mix(in srgb, var(--accent) 8%, transparent);
		border-color: color-mix(in srgb, var(--accent) 35%, var(--border-subtle));
		transform: translateY(-1px);
	}
	.history-item-card.active {
		background: color-mix(in srgb, var(--accent) 12%, transparent);
		border-color: var(--accent);
		box-shadow: 0 0 0 1px var(--accent);
	}
	.item-main {
		flex: 1;
		min-width: 0;
	}
	.item-title-row {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 6px;
	}
	.item-title {
		font-size: 0.78rem;
		font-weight: 700;
		color: var(--text-primary);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		max-width: 200px;
	}
	.item-time {
		font-size: 0.64rem;
		color: var(--text-secondary);
		white-space: nowrap;
		flex-shrink: 0;
	}
	.item-snippet {
		margin: 3px 0 0;
		font-size: 0.7rem;
		color: var(--text-secondary);
		line-height: 1.35;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.item-doc-tag {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		margin-top: 4px;
		font-size: 0.64rem;
		color: var(--accent);
		background: color-mix(in srgb, var(--accent) 12%, transparent);
		padding: 1px 6px;
		border-radius: 4px;
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.item-actions {
		display: flex;
		align-items: center;
		gap: 4px;
		flex-shrink: 0;
		padding-top: 2px;
	}
	.active-dot-pill {
		font-size: 0.6rem;
		font-weight: 800;
		color: var(--accent);
		background: color-mix(in srgb, var(--accent) 16%, transparent);
		padding: 1px 5px;
		border-radius: 4px;
	}
	.item-delete-btn {
		background: transparent;
		border: none;
		color: var(--text-secondary);
		cursor: pointer;
		padding: 4px;
		border-radius: 4px;
		display: grid;
		place-items: center;
		opacity: 0.5;
		transition: all 0.15s;
	}
	.history-item-card:hover .item-delete-btn {
		opacity: 0.9;
	}
	.item-delete-btn:hover {
		opacity: 1 !important;
		color: var(--danger, #ef4444);
		background: color-mix(in srgb, var(--danger, #ef4444) 15%, transparent);
	}
	.history-empty {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		text-align: center;
		padding: 30px 20px;
	}
	.empty-icon-wrap {
		width: 44px;
		height: 44px;
		border-radius: 50%;
		background: color-mix(in srgb, var(--text-primary) 6%, transparent);
		color: var(--text-secondary);
		display: grid;
		place-items: center;
		margin-bottom: 10px;
	}
	.history-empty h4 {
		margin: 0 0 4px;
		font-size: 0.85rem;
		font-weight: 700;
		color: var(--text-primary);
	}
	.history-empty p {
		margin: 0 0 14px;
		font-size: 0.72rem;
		color: var(--text-secondary);
		line-height: 1.45;
		max-width: 250px;
	}
	.empty-start-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		background: var(--accent);
		color: var(--accent-contrast, #fff);
		border: none;
		padding: 6px 12px;
		border-radius: 7px;
		font-size: 0.72rem;
		font-weight: 700;
		cursor: pointer;
		transition: transform 0.15s ease, opacity 0.15s ease;
	}
	.empty-start-btn:hover {
		opacity: 0.92;
		transform: translateY(-1px);
	}
	.history-footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 8px 14px;
		border-top: 1px solid var(--border-subtle);
		background: color-mix(in srgb, var(--text-primary) 3%, transparent);
	}
	.footer-count {
		font-size: 0.68rem;
		color: var(--text-secondary);
	}
	.footer-clear-btn {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		background: transparent;
		border: none;
		color: var(--text-secondary);
		font-size: 0.68rem;
		cursor: pointer;
		padding: 3px 6px;
		border-radius: 4px;
		transition: all 0.15s;
	}
	.footer-clear-btn:hover {
		color: var(--danger, #ef4444);
		background: color-mix(in srgb, var(--danger, #ef4444) 10%, transparent);
	}
	.clear-confirm-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		width: 100%;
		font-size: 0.68rem;
		color: var(--text-primary);
	}
	.confirm-actions {
		display: flex;
		gap: 6px;
	}
	.confirm-yes-btn {
		background: var(--danger, #ef4444);
		color: #fff;
		border: none;
		font-size: 0.65rem;
		font-weight: 700;
		padding: 2px 7px;
		border-radius: 4px;
		cursor: pointer;
	}
	.confirm-no-btn {
		background: color-mix(in srgb, var(--text-primary) 10%, transparent);
		color: var(--text-primary);
		border: none;
		font-size: 0.65rem;
		font-weight: 600;
		padding: 2px 7px;
		border-radius: 4px;
		cursor: pointer;
	}

	.active-doc-badge {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 6px 14px;
		background: color-mix(in srgb, var(--accent) 12%, var(--surface-subtle));
		border-bottom: 1px solid color-mix(in srgb, var(--accent) 25%, var(--border-subtle));
		font-size: 0.72rem;
		transition: background 0.2s ease, border-color 0.2s ease;
	}
	.active-doc-badge.extracting {
		background: color-mix(in srgb, var(--warning, #f59e0b) 14%, var(--surface-subtle));
		border-bottom-color: color-mix(in srgb, var(--warning, #f59e0b) 35%, var(--border-subtle));
	}
	.doc-extract-pill {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-size: 0.65rem;
		font-weight: 700;
		color: var(--warning, #f59e0b);
		background: color-mix(in srgb, var(--warning, #f59e0b) 16%, transparent);
		padding: 1px 6px;
		border-radius: 4px;
		margin-left: 4px;
	}
	.spin {
		display: inline-flex;
		animation: spin 1s linear infinite;
	}
	.doc-info {
		display: flex;
		align-items: center;
		gap: 6px;
		overflow: hidden;
		color: var(--text-primary);
	}
	.doc-sec {
		font-weight: 800;
		padding: 1px 6px;
		border-radius: 4px;
		background: color-mix(in srgb, var(--accent) 25%, transparent);
		color: var(--accent);
		font-size: 0.68rem;
		text-transform: uppercase;
	}
	.doc-name {
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		max-width: 230px;
	}
	.doc-detach-btn {
		background: transparent;
		border: none;
		color: var(--text-secondary);
		display: grid;
		place-items: center;
		padding: 2px;
		border-radius: 4px;
		cursor: pointer;
		transition: all 0.15s;
	}
	.doc-detach-btn:hover {
		background: color-mix(in srgb, var(--danger) 15%, transparent);
		color: var(--danger);
	}

	.mini-orb { width: 10px; height: 10px; border-radius: 50%; background: var(--accent); box-shadow: 0 0 8px var(--accent); }

	.chat-body { flex: 1; padding: 16px; overflow-y: auto; display: flex; flex-direction: column; gap: 12px; scroll-behavior: smooth; }
	.chat-bubble { padding: 10px 14px; border-radius: 14px; font-size: 0.85rem; line-height: 1.5; max-width: 85%; word-wrap: break-word; }
	.chat-bubble.ai { background: color-mix(in srgb, var(--text-primary) 8%, var(--surface-popup-solid, #121020)) !important; color: var(--text-primary); border-bottom-left-radius: 4px; align-self: flex-start; }
	.chat-bubble.user { background: var(--accent); color: var(--accent-contrast, #fff); border-bottom-right-radius: 4px; align-self: flex-end; }
	.chat-bubble :global(.katex-display) { overflow-x: auto; overflow-y: hidden; margin: 0.5rem 0; padding: 0.2rem 0; max-width: 100%; }
	.chat-bubble :global(.katex) { font-size: 1.05em; }
	.mentor-bubble :global(.katex-display) { overflow-x: auto; overflow-y: hidden; margin: 0.4rem 0; padding: 0.1rem 0; max-width: 100%; }
	.mentor-bubble :global(.katex) { font-size: 1.05em; }
	
	.chat-bubble.typing { display: flex; align-items: center; gap: 6px; padding: 10px 14px; }
	.typing-dots { display: inline-flex; align-items: center; gap: 4px; }
	.typing-status-text {
		font-size: 0.74rem;
		font-weight: 600;
		color: var(--text-secondary);
		margin-left: 4px;
	}
	.dot { width: 6px; height: 6px; border-radius: 50%; background: var(--text-secondary); animation: bounce 1.4s infinite ease-in-out both; }
	.dot:nth-child(1) { animation-delay: -0.32s; }

	/* Flowing energy line from button into orb */
	.orb-flow-svg {
		position: fixed;
		inset: 0;
		width: 100%;
		height: 100%;
		pointer-events: none;
		z-index: 100010;
		overflow: visible;
	}

	.orb-flow-path {
		animation: flow-beam-stream 1.2s linear forwards;
	}

	@keyframes flow-beam-stream {
		0% {
			stroke-dasharray: 200 1000;
			stroke-dashoffset: 200;
			opacity: 0;
		}
		3% {
			stroke-dasharray: 200 1000;
			stroke-dashoffset: 164;
			opacity: 1;
		}
		97% {
			stroke-dasharray: 200 1000;
			stroke-dashoffset: -964;
			opacity: 1;
		}
		100% {
			stroke-dasharray: 200 1000;
			stroke-dashoffset: -1000;
			opacity: 0;
		}
	}

	/* Fast Gyroscope visual enhancements when energy flows in or mentor activates */
	.orb.spinning {
		transform: scale(1.08);
	}

	.orb.spinning .core {
		box-shadow: 0 0 22px 5px var(--accent), inset 0 0 8px #ffffff;
		background: var(--accent);
	}

	.orb.spinning .r1 {
		border-top-color: var(--accent-contrast, #ffffff) !important;
		border-bottom-color: var(--accent) !important;
		box-shadow: 0 0 14px var(--accent);
		opacity: 1;
	}

	.orb.spinning .r2 {
		border-left-color: var(--accent-contrast, #ffffff) !important;
		box-shadow: 0 0 12px var(--accent);
		opacity: 0.95;
	}

	.orb.spinning .r3 {
		opacity: 0.9;
	}

	.orb.spinning .r4 {
		opacity: 0.85;
	}
	.shortcuts-row {
		display: flex;
		gap: 6px;
		padding: 8px 12px;
		overflow-x: auto;
		white-space: nowrap;
		scrollbar-width: none;
		border-top: 1px solid color-mix(in srgb, var(--border-subtle), transparent 40%);
		background: var(--surface-popup-solid, var(--surface-subtle, rgba(18, 16, 32, 0.95)));
	}
	.shortcuts-row::-webkit-scrollbar { display: none; }
	.action-pill {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		height: 26px;
		padding: 0 8px;
		border: 1px solid var(--border-subtle);
		border-radius: 99px;
		background: var(--surface-subtle);
		color: var(--text-secondary);
		font-size: 0.7rem;
		font-weight: 750;
		cursor: pointer;
		flex-shrink: 0;
		transition: all 0.15s ease;
		user-select: none;
	}
	.action-pill:hover {
		border-color: var(--accent);
		color: var(--text-primary);
		background: color-mix(in srgb, var(--accent) 15%, transparent);
	}
	.action-pill.p:hover { border-color: #00e5ff; color: #00e5ff; }
	.action-pill.c:hover { border-color: #a3e635; color: #a3e635; }
	.action-pill.m:hover { border-color: #ffd700; color: #ffd700; }
	.action-pill.flashcard-pill { border-color: color-mix(in srgb, #f59e0b 50%, var(--border-subtle)); color: #fbbf24; }
	.action-pill.flashcard-pill:hover { background: color-mix(in srgb, #f59e0b 20%, transparent); border-color: #fbbf24; }
	.action-pill.quiz-pill { border-color: color-mix(in srgb, #38bdf8 50%, var(--border-subtle)); color: #38bdf8; }
	.action-pill.quiz-pill:hover { background: color-mix(in srgb, #38bdf8 20%, transparent); border-color: #38bdf8; }
	.action-pill.formula-pill { border-color: color-mix(in srgb, #a855f7 50%, var(--border-subtle)); color: #c084fc; }
	.action-pill.formula-pill:hover { background: color-mix(in srgb, #a855f7 20%, transparent); border-color: #c084fc; }

	.chat-input-area { padding: 12px; display: flex; gap: 8px; border-top: 1px solid var(--border-subtle); background: var(--surface-popup-solid, var(--surface-subtle, rgba(18, 16, 32, 0.98))); }
	.chat-input-area input { flex: 1; background: var(--surface-subtle); border: 1px solid var(--border-subtle); border-radius: 99px; padding: 8px 16px; color: var(--text-primary); font-size: 0.85rem; outline: none; transition: border-color 0.2s; }
	.chat-input-area input:focus { border-color: var(--accent); }
	.send-btn { background: var(--accent); color: var(--accent-contrast, #fff); border: none; width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; cursor: pointer; transition: opacity 0.2s, transform 0.2s; }
	.send-btn:disabled { opacity: 0.5; cursor: not-allowed; }
	.send-btn:not(:disabled):active { scale: 0.9; }

	/* BUBBLE & ORB */
	.mentor-bubble { background: var(--surface-popup, var(--surface-panel-ai, var(--surface-panel, rgba(18, 16, 32, 0.96)))); backdrop-filter: var(--glass-filter, blur(20px) saturate(180%)); -webkit-backdrop-filter: var(--glass-filter, blur(20px) saturate(180%)); border: 1px solid var(--surface-popup-border, var(--border-subtle)); padding: 0.75rem 1rem; border-radius: 12px; border-bottom-right-radius: 2px; color: var(--text-primary); font-size: 0.85rem; font-weight: 600; max-width: 360px; box-shadow: 0 8px 24px rgba(0,0,0,0.25); pointer-events: auto; line-height: 1.5; }
	:root[data-clear-glass="true"] .mentor-bubble { background: var(--surface-popup, rgba(18, 16, 32, 0.96)) !important; border: 1px solid var(--border-subtle) !important; }

.orb { position: relative; width: 44px; height: 44px; border: 0; background: transparent; cursor: pointer; pointer-events: auto; padding: 0; outline: none; border-radius: 50%; transition: transform 0.6s cubic-bezier(0.2, 0.8, 0.25, 1); display: grid; place-items: center; filter: drop-shadow(0 2px 10px color-mix(in srgb, var(--accent) 40%, transparent)); }
	
	.orb:hover { scale: 1.25; }
	.orb:not(.thinking):hover .core { box-shadow: 0 0 30px var(--accent), inset 0 0 15px var(--accent) !important; background: var(--accent) !important; }
	.orb:not(.thinking):hover .ring { opacity: 1 !important; filter: drop-shadow(0 0 6px var(--accent)); }
	
	.orb .core { position: absolute; width: 14px; height: 14px; border-radius: 50%; background: color-mix(in srgb, var(--accent) 50%, transparent); border: 1px solid var(--accent); box-shadow: 0 0 16px var(--accent), inset 0 0 8px var(--accent); transition: all 0.6s ease; z-index: 3; }
	
	.orb .ring { 
		position: absolute; 
		inset: -2px; 
		border-radius: 50%; 
		border: 1px solid transparent; 
		opacity: 0.75; 
		z-index: 2; 
		transition: opacity 0.6s ease-out, border-color 0.6s ease, box-shadow 0.6s ease; 
		mix-blend-mode: screen; 
	}

	:global(:root[data-theme='light']) .orb .ring,
	:global(:root[data-theme='notion']) .orb .ring,
	:global(:root[data-theme='duolingo']) .orb .ring,
	:global(:root[data-theme='anki']) .orb .ring,
	:global(:root[data-theme='master']) .orb .ring {
		mix-blend-mode: normal;
	}
	
	.orb .r1 { transform: rotate(var(--r1-rot, 0deg)); animation: morph1 5s ease-in-out infinite, idle-spin-r1 7s linear infinite; border: 2px solid transparent; border-top-color: var(--accent); border-bottom-color: var(--accent); box-shadow: 0 0 8px var(--accent), inset 0 0 8px var(--accent); }
	.orb .r2 { transform: rotate(var(--r2-rot, 0deg)) scale(0.9); animation: morph2 6s ease-in-out infinite, idle-spin-r2 9s linear infinite; border: 2px solid transparent; border-left-color: var(--accent); box-shadow: 0 0 6px var(--accent); }
	.orb .r3 { transform: rotate(var(--r3-rot, 0deg)) scale(1.15); animation: morph1 7s ease-in-out infinite reverse, idle-spin-r3 12s linear infinite; border: 1px dashed var(--accent); opacity: 0.6; box-shadow: inset 0 0 6px var(--accent); }
	.orb .r4 { transform: rotate(var(--r4-rot, 0deg)) scale(0.75); animation: idle-spin-r4 18s linear infinite; border: 1px dotted var(--accent); opacity: 0.6; }

	/* During a burst the JS loop owns rotation via --rN-rot, so drop the idle
	   keyframe animation (and keep the morph animation untouched). */
	.orb.spinning .r1 { animation: morph1 5s ease-in-out infinite; }
	.orb.spinning .r2 { animation: morph2 6s ease-in-out infinite; }
	.orb.spinning .r3 { animation: morph1 7s ease-in-out infinite reverse; }
	.orb.spinning .r4 { animation: none; }

	/* Idle ring rotation lives entirely on the compositor thread. */
	@keyframes idle-spin-r1 {
		from { transform: rotate(0deg); }
		to { transform: rotate(360deg); }
	}
	@keyframes idle-spin-r2 {
		from { transform: rotate(0deg) scale(0.9); }
		to { transform: rotate(-360deg) scale(0.9); }
	}
	@keyframes idle-spin-r3 {
		from { transform: rotate(0deg) scale(1.15); }
		to { transform: rotate(360deg) scale(1.15); }
	}
	@keyframes idle-spin-r4 {
		from { transform: rotate(0deg) scale(0.75); }
		to { transform: rotate(-360deg) scale(0.75); }
	}
	
	.orb.idle .core { box-shadow: 0 0 14px var(--accent), inset 0 0 6px var(--accent); }
	
	.orb.alert .core { background: color-mix(in srgb, var(--danger) 50%, transparent); border-color: var(--danger); box-shadow: 0 0 20px var(--danger), inset 0 0 10px var(--danger); }
	.orb.alert .ring { border-color: var(--danger); box-shadow: 0 0 6px var(--danger), inset 0 0 6px var(--danger); }
	
	.orb.happy .core { background: color-mix(in srgb, var(--success) 50%, transparent); border-color: var(--success); box-shadow: 0 0 20px var(--success), inset 0 0 10px var(--success); }
	.orb.happy .ring { border-color: var(--success); box-shadow: 0 0 6px var(--success), inset 0 0 6px var(--success); }
	
	.orb.thinking { scale: 0.85; }
	.orb.thinking .ring { opacity: 1; border-color: var(--accent); border-width: 2px; border-style: solid; box-shadow: 0 0 10px var(--accent); }
	.orb.thinking .core { background: var(--accent); box-shadow: 0 0 10px var(--accent); }
	
	.orb.active .core { background: var(--accent); box-shadow: 0 0 18px var(--accent), inset 0 0 6px rgba(255, 255, 255, 0.4); }
	.orb.active .ring { border-color: var(--accent); opacity: 0.8; }
	
	
	@keyframes morph1 {
		0% { border-radius: 42% 58% 70% 30% / 45% 45% 55% 55%; }
		33% { border-radius: 72% 28% 48% 52% / 28% 71% 29% 72%; }
		66% { border-radius: 26% 74% 33% 67% / 68% 34% 66% 32%; }
		100% { border-radius: 42% 58% 70% 30% / 45% 45% 55% 55%; }
	}
	@keyframes morph2 {
		0% { border-radius: 64% 36% 27% 73% / 55% 58% 42% 45%; }
		33% { border-radius: 35% 65% 58% 42% / 37% 33% 67% 63%; }
		66% { border-radius: 58% 42% 75% 25% / 66% 41% 59% 34%; }
		100% { border-radius: 64% 36% 27% 73% / 55% 58% 42% 45%; }
	}
	@keyframes spin { 100% { transform: rotate(360deg); } }
	@keyframes spin-reverse { 100% { transform: rotate(-360deg); } }
	@keyframes pulse-core { 0%, 100% { transform: scale(1); opacity: 0.8; } 50% { transform: scale(1.1); opacity: 1; } }
	@keyframes pulse-core-fast { 0%, 100% { transform: scale(1); opacity: 0.8; } 50% { transform: scale(1.25); opacity: 1; } }
	@keyframes bounce { 0%, 80%, 100% { transform: scale(0); } 40% { transform: scale(1); } }

	/* UNIQUE ELO DESIGNS */
	
	/* Initiate: Sharp, Cyberpunk Square */
	:global(:root[data-theme='initiate']) .orb .core { border-radius: 2px; }
	:global(:root[data-theme='initiate']) .orb .ring { border-radius: 2px; border-style: dotted; border-width: 2px; }
	
	/* Master: Thick, Smooth Water Rings */
	:global(:root[data-theme='master']) .orb .ring { border-width: 3px; border-style: double; box-shadow: inset 0 0 10px rgba(0, 114, 198, 0.3); }
	
	/* Catalyst: Toxic Squircle */
	:global(:root[data-theme='catalyst']) .orb .core { border-radius: 30%; box-shadow: 0 0 20px #a3e635, inset 0 0 10px #fff; }
	:global(:root[data-theme='catalyst']) .orb .ring { border-radius: 30%; border-style: dashed; }
	
	/* God Mode: Sacred Geometry (Diamond/Octagon) */
	:global(:root[data-theme='god-mode']) .orb .core { border-radius: 0%; transform: rotate(45deg) scale(0.8); background: linear-gradient(135deg, #ffd700, #b8860b); box-shadow: 0 0 25px #ffd700; }
	:global(:root[data-theme='god-mode']) .orb.idle .core { animation: pulse-core-diamond 4s ease-in-out infinite; }
	:global(:root[data-theme='god-mode']) .orb.active .core { animation: pulse-core-fast-diamond 0.6s ease-in-out infinite; box-shadow: 0 0 35px #ffd700; }
	:global(:root[data-theme='god-mode']) .orb.thinking .core { animation: pulse-core-diamond 8s ease-in-out infinite; box-shadow: 0 0 10px #ffd700; }
	:global(:root[data-theme='god-mode']) .orb .ring { border-radius: 0%; border-width: 1px; border-color: #ffd700; }
	
	@keyframes pulse-core-diamond { 0%, 100% { transform: rotate(45deg) scale(0.8); opacity: 0.8; } 50% { transform: rotate(45deg) scale(0.9); opacity: 1; } }
	@keyframes pulse-core-fast-diamond { 0%, 100% { transform: rotate(45deg) scale(0.8); opacity: 0.8; } 50% { transform: rotate(45deg) scale(1.05); opacity: 1; } }

	
	.mini-timer { 
		display: flex; 
		align-items: center; 
		position: relative;
		gap: 8px; 
		padding: 6px 14px; 
		margin-bottom: 8px;
		margin-right: 6px;
		background: var(--surface-panel-ai, var(--surface-panel)); 
		backdrop-filter: var(--glass-filter, blur(24px)); 
		-webkit-backdrop-filter: var(--glass-filter, blur(24px)); 
		border: 1px solid var(--accent); 
		border-radius: 99px; /* full rounded pill */
		box-shadow: 0 8px 24px rgba(0,0,0,0.25);
		color: var(--text-primary);
		cursor: pointer;
		pointer-events: auto;
		transform-origin: bottom right;
		transition: all 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
		z-index: 2;
	}
	
	/* Comic book tail pointing to the orb */
	.mini-timer::after {
		content: '';
		position: absolute;
		bottom: -6px;
		right: 16px;
		width: 10px;
		height: 10px;
		background: var(--surface-panel-ai, var(--surface-panel));
		border-bottom: 1px solid var(--accent);
		border-right: 1px solid var(--accent);
		transform: rotate(45deg);
		border-bottom-right-radius: 2px;
		transition: all 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
		z-index: -1;
	}

	:root[data-clear-glass="true"] .mini-timer,
	:root[data-clear-glass="true"] .mini-timer::after { 
		background: var(--surface-canvas) !important; 
	}
	
	:root[data-clear-glass="true"] .mini-timer {
		border: 1px solid var(--accent) !important; 
		backdrop-filter: none !important; 
		-webkit-backdrop-filter: none !important;
	}

	.mini-timer.break { border-color: var(--success); }
	.mini-timer.break::after { border-color: var(--success); }
	
	.mini-timer:hover {
		padding: 8px 18px;
		gap: 14px;
		transform: scale(1.08) translateY(-4px);
		box-shadow: 0 16px 32px color-mix(in srgb, var(--accent) 20%, transparent);
		border-radius: 24px; /* rounds out on hover */
	}
	
	.mini-timer:hover::after {
		bottom: -5px; /* adjust tail position slightly on hover */
		right: 20px;
	}
	
	.mini-timer.break:hover {
		box-shadow: 0 16px 32px color-mix(in srgb, var(--success) 20%, transparent);
	}

	.mini-time { font-family: monospace; font-size: 1.05rem; font-weight: 700; letter-spacing: 1px; color: var(--accent); transition: font-size 0.3s; }
	.mini-timer.break .mini-time { color: var(--success); }
	
	.mini-timer:hover .mini-time { font-size: 1.15rem; }
	
	.mini-phase { font-size: 0.65rem; font-weight: 800; letter-spacing: 0.1em; opacity: 0.8; }
	
	.mini-pause { 
		width: 0; 
		height: 0; 
		opacity: 0;
		padding: 0;
		overflow: hidden;
		border-radius: 50%; 
		border: none; 
		background: color-mix(in srgb, var(--text-primary) 15%, transparent); 
		color: var(--text-primary); 
		display: grid; 
		place-items: center; 
		cursor: pointer; 
		transition: all 0.3s cubic-bezier(0.34, 1.56, 0.64, 1); 
	}
	
	.mini-timer:hover .mini-pause {
		width: 30px;
		height: 30px;
		opacity: 1;
	}
	
	.mini-pause:hover { background: color-mix(in srgb, var(--text-primary) 25%, transparent); transform: scale(1.15); }

	.chat-bubble :global(p), .mentor-bubble :global(p) { margin: 0 0 0.5rem 0; }
	.chat-bubble :global(p:last-child), .mentor-bubble :global(p:last-child) { margin-bottom: 0; }
	.chat-bubble :global(strong), .mentor-bubble :global(strong) { color: var(--accent); font-weight: 700; }
	.chat-bubble :global(ul), .mentor-bubble :global(ul) { margin: 0.5rem 0 0.5rem 1.2rem; padding: 0; }
	.chat-bubble :global(li), .mentor-bubble :global(li) { margin-bottom: 0.2rem; }
</style>
