import type { MistakeLog, MockTest, UniversalSource } from '$lib/types/tracker';

async function callGroqJson<T>(systemInstruction: string, prompt: string): Promise<T | null> {
	try {
		const res = await fetch('/api/gemini', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				systemInstruction,
				jsonMode: true,
				stream: false,
				history: [{ role: 'user', parts: [{ text: prompt }] }]
			}),
			signal: AbortSignal.timeout(60_000)
		});
		if (!res.ok) return null;
		const data = (await res.json()) as { text?: string };
		if (!data?.text) return null;
		const cleaned = data.text.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/i, '').trim();
		const match = cleaned.match(/\{[\s\S]*\}/);
		return JSON.parse(match ? match[0] : cleaned) as T;
	} catch {
		return null;
	}
}

export type SubjectCode = 'P' | 'C' | 'M';

function normSubject(raw: string | undefined, fallback: SubjectCode = 'P'): SubjectCode {
	const s = (raw || '').trim().toUpperCase();
	if (s.startsWith('P')) return 'P';
	if (s.startsWith('C')) return 'C';
	if (s.startsWith('M')) return 'M';
	return fallback;
}

const SUB_NAME: Record<SubjectCode, string> = { P: 'Physics', C: 'Chemistry', M: 'Maths' };

/* ── 1. AI Error-Pattern Detective ────────────────────────────────────────── */
export interface MistakeDetectiveReport {
	summary: string;
	topErrorType: string;
	weakestSubject: SubjectCode | null;
	patterns: string[];
	nextSteps: string[];
	source: 'ai' | 'local';
}

export function localMistakeDetective(mistakes: MistakeLog[]): MistakeDetectiveReport {
	const active = mistakes.filter((m) => !m.resolved);
	const pool = active.length > 0 ? active : mistakes;
	if (pool.length === 0) {
		return {
			summary: 'No mistake logs yet. Add a few wrongs or silly errors in Review/Tests to unlock pattern detection.',
			topErrorType: 'None',
			weakestSubject: null,
			patterns: [],
			nextSteps: ['Log at least 5 recent mistakes with an error type (Silly, Formula, Conceptual, Time).'],
			source: 'local'
		};
	}

	const byType: Record<string, number> = {};
	const bySub: Record<string, number> = {};
	const byCh: Record<string, number> = {};
	for (const m of pool) {
		byType[m.errorType] = (byType[m.errorType] ?? 0) + 1;
		const s = normSubject(m.subject);
		bySub[s] = (bySub[s] ?? 0) + 1;
		if (m.chapter?.trim()) {
			const k = `${SUB_NAME[s]} · ${m.chapter.trim()}`;
			byCh[k] = (byCh[k] ?? 0) + 1;
		}
	}

	const topTypeEntry = Object.entries(byType).sort((a, b) => b[1] - a[1])[0];
	const topSubEntry = Object.entries(bySub).sort((a, b) => b[1] - a[1])[0];
	const topChEntry = Object.entries(byCh).sort((a, b) => b[1] - a[1])[0];

	const topType = topTypeEntry[0];
	const typePct = Math.round((topTypeEntry[1] / pool.length) * 100);
	const weakSub = (topSubEntry[0] as SubjectCode) || null;
	const patterns = [
		`${topType} errors drive ${typePct}% (${topTypeEntry[1]}/${pool.length}) of your tracked mistakes.`
	];
	if (weakSub) {
		patterns.push(`${SUB_NAME[weakSub]} has the highest mistake load (${topSubEntry[1]} entries).`);
	}
	if (topChEntry) {
		patterns.push(`Hotspot chapter: ${topChEntry[0]} (${topChEntry[1]} mistakes).`);
	}

	const nextSteps =
		topType === 'Silly'
			? [
					'Underline units, signs, and what the question asks before solving.',
					'Leave 5 minutes at the end of every timed set strictly for arithmetic checks.'
				]
			: topType === 'Formula'
				? [
						'Turn your top 5 missed formulas into flashcards and sprint them before sleep.',
						'Write the formula from memory before opening solutions.'
					]
				: topType === 'Time'
					? [
							'Run 25-minute timed micro-sets with a hard 2.5-minute skip rule.',
							'Re-solve skipped questions untimed right after to separate speed vs. concept.'
						]
					: [
							'Re-read core derivations for your hotspot chapter and explain one concept aloud.',
							'Re-attempt 5 resolved-free conceptual mistakes before moving to new sheets.'
						];

	return {
		summary: `Analyzed ${pool.length} ${active.length > 0 ? 'open' : 'total'} mistakes. Primary leak: ${topType} (${typePct}%)${weakSub ? ` in ${SUB_NAME[weakSub]}` : ''}.`,
		topErrorType: topType,
		weakestSubject: weakSub,
		patterns,
		nextSteps,
		source: 'local'
	};
}

export async function analyzeMistakePatterns(mistakes: MistakeLog[]): Promise<MistakeDetectiveReport> {
	const fallback = localMistakeDetective(mistakes);
	if (mistakes.length === 0) return fallback;

	const sample = mistakes
		.slice(0, 40)
		.map((m) => `[${m.subject}|${m.errorType}|${m.chapter || 'General'}] ${m.description}`)
		.join('\n');

	const res = await callGroqJson<Partial<MistakeDetectiveReport>>(
		'You are an analytical JEE exam coach. Return strict JSON with keys: summary (string), topErrorType (string), weakestSubject ("P"|"C"|"M"|null), patterns (string[] max 3), nextSteps (string[] max 3). Keep every string crisp and actionable.',
		`Analyze these student mistake logs and identify non-obvious error patterns:\n${sample}`
	);

	if (!res || !res.summary || !Array.isArray(res.patterns)) return fallback;
	return {
		summary: String(res.summary),
		topErrorType: String(res.topErrorType || fallback.topErrorType),
		weakestSubject:
			res.weakestSubject === 'P' || res.weakestSubject === 'C' || res.weakestSubject === 'M'
				? res.weakestSubject
				: fallback.weakestSubject,
		patterns: res.patterns.slice(0, 3).map(String),
		nextSteps: Array.isArray(res.nextSteps) && res.nextSteps.length ? res.nextSteps.slice(0, 3).map(String) : fallback.nextSteps,
		source: 'ai'
	};
}

/* ── 2. AI Doubt-to-Flashcard Converter ───────────────────────────────────── */
export interface GeneratedFlashcardDraft {
	front: string;
	back: string;
	subject: SubjectCode;
	chapter: string;
	formulaTag: string;
	source: 'ai' | 'local';
}

export function localDoubtToFlashcard(rawText: string, fallbackSubject: SubjectCode = 'P'): GeneratedFlashcardDraft {
	const clean = rawText.trim().replace(/\s+/g, ' ');
	const lower = clean.toLowerCase();
	let subject: SubjectCode = fallbackSubject;
	if (/organic|inorganic|mole|enthalpy|acid|base|bond|chem|equilibrium|alkene|benzene/.test(lower)) subject = 'C';
	else if (/integral|derivative|matrix|vector|limit|log|trig|probab|conic|maths|equation/.test(lower)) subject = 'M';
	else if (/force|velocity|charge|field|flux|wave|lens|optics|circuit|torque|physics|moment/.test(lower)) subject = 'P';

	const splitIdx = clean.search(/\?|→|=>|:/);
	let front = clean.slice(0, 120);
	let back = clean;
	if (splitIdx > 6 && splitIdx < clean.length - 4) {
		front = clean.slice(0, splitIdx + 1).trim();
		back = clean.slice(splitIdx + 1).trim();
	} else {
		front = `Recall key rule: ${clean.slice(0, 90)}${clean.length > 90 ? '…' : ''}`;
		back = clean;
	}

	return {
		front,
		back,
		subject,
		chapter: 'General',
		formulaTag: `${SUB_NAME[subject]} Note`,
		source: 'local'
	};
}

export async function convertDoubtToFlashcard(
	rawText: string,
	fallbackSubject: SubjectCode = 'P'
): Promise<GeneratedFlashcardDraft> {
	const fallback = localDoubtToFlashcard(rawText, fallbackSubject);
	if (rawText.trim().length < 6) return fallback;

	const res = await callGroqJson<Partial<GeneratedFlashcardDraft>>(
		'Convert a student study doubt or messy note into a crisp spaced-repetition flashcard. Return strict JSON with keys: front (concise question/prompt), back (clear answer + intuition), subject ("P"|"C"|"M"), chapter (short chapter name), formulaTag (2-4 word tag).',
		`Convert this note into a flashcard:\n${rawText.trim()}`
	);
	if (!res?.front || !res?.back) return fallback;
	return {
		front: String(res.front).trim(),
		back: String(res.back).trim(),
		subject: normSubject(res.subject, fallback.subject),
		chapter: String(res.chapter || 'General').trim(),
		formulaTag: String(res.formulaTag || fallback.formulaTag).trim(),
		source: 'ai'
	};
}

/* ── 3. Adaptive Mock Post-Mortem ─────────────────────────────────────────── */
export interface MockPostMortemReport {
	headline: string;
	lostMarksEstimate: { concept: number; silly: number; timePressure: number };
	prioritySubject: SubjectCode;
	plan7Day: string[];
	source: 'ai' | 'local';
}

export function localMockPostMortem(mock: MockTest, mistakes: MistakeLog[]): MockPostMortemReport {
	const lostTotal = Math.max(0, (mock.totalMarks || 300) - (mock.score || 0));
	const related = mistakes.filter((m) => m.testName && m.testName.toLowerCase() === mock.name.toLowerCase());
	const pool = related.length > 0 ? related : mistakes.slice(0, 20);

	const weights = { concept: 0.45, silly: 0.3, time: 0.25 };
	if (pool.length > 0) {
		const c = pool.filter((m) => m.errorType === 'Conceptual' || m.errorType === 'Formula').length;
		const s = pool.filter((m) => m.errorType === 'Silly').length;
		const t = pool.filter((m) => m.errorType === 'Time').length;
		const sum = Math.max(1, c + s + t);
		weights.concept = c / sum;
		weights.silly = s / sum;
		weights.time = t / sum;
	}

	const entries = (['P', 'C', 'M'] as SubjectCode[]).map((sub) => {
		const entry = mock.subjects?.[sub] || mock.subjects?.[SUB_NAME[sub]];
		return {
			sub,
			score: entry?.score ?? 0,
			wrong: entry?.incorrect ?? 0
		};
	});
	const worst = entries.sort((a, b) => a.score - b.score || b.wrong - a.wrong)[0];

	return {
		headline: `${mock.name}: ${mock.score}/${mock.totalMarks} (${mock.correct}✓ ${mock.incorrect}✗ ${mock.unattempted}–). Biggest lever: ${SUB_NAME[worst.sub]}.`,
		lostMarksEstimate: {
			concept: Math.round(lostTotal * weights.concept),
			silly: Math.round(lostTotal * weights.silly),
			timePressure: Math.max(0, lostTotal - Math.round(lostTotal * weights.concept) - Math.round(lostTotal * weights.silly))
		},
		prioritySubject: worst.sub,
		plan7Day: [
			`Days 1–2: Re-solve every ${SUB_NAME[worst.sub]} wrong/unattempted question untimed and tag its root cause.`,
			'Days 3–4: Drill 30 targeted PYQs on your weakest 2 chapters and turn missed formulas into flashcards.',
			'Days 5–6: Take two 45-minute timed sectionals enforcing a strict skip-at-2.5-min rule.',
			'Day 7: Review your mistake notebook only — rest well before the next full mock.'
		],
		source: 'local'
	};
}

export async function generateMockPostMortem(
	mock: MockTest,
	mistakes: MistakeLog[]
): Promise<MockPostMortemReport> {
	const fallback = localMockPostMortem(mock, mistakes);
	const res = await callGroqJson<Partial<MockPostMortemReport>>(
		'You are a JEE mock test strategist. Return strict JSON with keys: headline (string), lostMarksEstimate ({ concept: number, silly: number, timePressure: number }), prioritySubject ("P"|"C"|"M"), plan7Day (string[] of 4 concise items).',
		`Mock test: ${mock.name}, Score ${mock.score}/${mock.totalMarks}, Correct ${mock.correct}, Incorrect ${mock.incorrect}, Unattempted ${mock.unattempted}, Subjects: ${JSON.stringify(mock.subjects)}. Open mistake counts: ${mistakes.filter((m) => !m.resolved).length}.`
	);
	if (!res?.headline || !Array.isArray(res.plan7Day)) return fallback;
	return {
		headline: String(res.headline),
		lostMarksEstimate: {
			concept: Math.max(0, Math.round(Number(res.lostMarksEstimate?.concept ?? fallback.lostMarksEstimate.concept))),
			silly: Math.max(0, Math.round(Number(res.lostMarksEstimate?.silly ?? fallback.lostMarksEstimate.silly))),
			timePressure: Math.max(0, Math.round(Number(res.lostMarksEstimate?.timePressure ?? fallback.lostMarksEstimate.timePressure)))
		},
		prioritySubject: normSubject(res.prioritySubject, fallback.prioritySubject),
		plan7Day: res.plan7Day.slice(0, 4).map(String),
		source: 'ai'
	};
}

/* ── 4. Voice Quick-Log Parser ────────────────────────────────────────────── */
export interface VoiceLogDraft {
	subject: SubjectCode;
	chapter: string;
	sourceTag: UniversalSource;
	att: number;
	solved: number;
	doubt: number;
	summary: string;
	sourceKind: 'ai' | 'local';
}

export function localParseVoiceQuickLog(transcript: string): VoiceLogDraft {
	const raw = transcript.trim();
	const lower = raw.toLowerCase();

	let subject: SubjectCode = 'P';
	if (/chem|organic|inorganic|mole|electrochem|thermo.*chem|equilibrium/.test(lower)) subject = 'C';
	else if (/math|calculus|algebra|integral|vector|matrix|conic|trig|probab/.test(lower)) subject = 'M';

	let sourceTag: UniversalSource = 'dpp';
	if (/\bpyq/.test(lower)) sourceTag = 'pyq';
	else if (/\bdpp/.test(lower)) sourceTag = 'dpp';
	else if (/coaching|sheet|module|class/.test(lower)) sourceTag = 'coaching';
	else if (/mock|test/.test(lower)) sourceTag = 'test';
	else if (/book|hcv|irodov|cengage|ms chouhan|black book/.test(lower)) sourceTag = 'book';

	const fracMatch = lower.match(/(\d+)\s*\/\s*(\d+)/);
	const attMatch = fracMatch
		? [fracMatch[0], fracMatch[2]]
		: lower.match(/(?:solved|did|attempted|logged)\s+(\d+)/) ?? lower.match(/(\d+)\s+(?:qs?|questions?|pyqs?|problems?)/);
	const rightMatch = fracMatch
		? [fracMatch[0], fracMatch[1]]
		: lower.match(/(\d+)\s+(?:right|correct|solved right)/);
	const doubtMatch = lower.match(/(\d+)\s+(?:doubts?|silly|wrong|mistakes?)/);

	const att = attMatch ? Math.max(0, parseInt(attMatch[1], 10)) : rightMatch ? parseInt(rightMatch[1], 10) : 0;
	const rawSolved = rightMatch ? parseInt(rightMatch[1], 10) : att;
	const solved = att > 0 ? Math.min(att, Math.max(0, rawSolved)) : Math.max(0, rawSolved);
	const doubt = doubtMatch ? Math.min(Math.max(att, solved), parseInt(doubtMatch[1], 10)) : 0;

	const chMatch = raw.match(/(?:in|on|of)\s+([A-Za-z][A-Za-z0-9 &'-]{2,32}?)(?:\s+(?:pyqs?|dpps?|questions?|qs?|sheet|from|got|,|\.)|$)/i);
	const chapter = chMatch ? chMatch[1].trim() : 'Practice Set';

	return {
		subject,
		chapter,
		sourceTag,
		att: Math.max(att, solved),
		solved,
		doubt,
		summary: `${SUB_NAME[subject]} · ${chapter} — ${solved}/${Math.max(att, solved)} solved${doubt ? `, ${doubt} doubts` : ''}`,
		sourceKind: 'local'
	};
}

export async function parseVoiceQuickLog(transcript: string): Promise<VoiceLogDraft> {
	const fallback = localParseVoiceQuickLog(transcript);
	if (transcript.trim().length < 4) return fallback;

	const res = await callGroqJson<Partial<VoiceLogDraft>>(
		'Parse a student voice log into structured question practice data. Return strict JSON: subject ("P"|"C"|"M"), chapter (string), sourceTag ("coaching"|"dpp"|"pyq"|"book"|"test"), att (int), solved (int <= att), doubt (int <= att), summary (string).',
		`Parse this study log: "${transcript.trim()}"`
	);
	if (!res || typeof res.att !== 'number' || typeof res.solved !== 'number') return fallback;
	const att = Math.max(0, Math.round(res.att));
	const solved = Math.min(att, Math.max(0, Math.round(res.solved)));
	const doubt = Math.min(att, Math.max(0, Math.round(Number(res.doubt ?? 0))));
	const subject = normSubject(res.subject, fallback.subject);
	const chapter = String(res.chapter || fallback.chapter).trim();
	const sourceTag = (['coaching', 'dpp', 'pyq', 'book', 'test'].includes(String(res.sourceTag))
		? res.sourceTag
		: fallback.sourceTag) as UniversalSource;
	return {
		subject,
		chapter,
		sourceTag,
		att,
		solved,
		doubt,
		summary: String(res.summary || `${SUB_NAME[subject]} · ${chapter} — ${solved}/${att} solved`),
		sourceKind: 'ai'
	};
}
