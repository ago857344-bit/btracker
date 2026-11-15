import { allChapters } from '$lib/state/syllabus';

export interface SubjectMeta {
	code: string;
	name: string;
	color: string;
	icon: 'atom' | 'bolt' | 'calculator';
}

export const SUBJECTS: SubjectMeta[] = [
	{ code: 'P', name: 'Physics', color: '#4da3ff', icon: 'atom' },
	{ code: 'C', name: 'Chemistry', color: '#ff8a3d', icon: 'bolt' },
	{ code: 'M', name: 'Maths', color: '#ff5c8a', icon: 'calculator' }
];

export const subjectMeta = (code: string | null | undefined): SubjectMeta | null =>
	SUBJECTS.find((subject) => subject.code === code) ?? null;

export const subjectName = (code: string | null | undefined) => subjectMeta(code)?.name ?? 'No Subject';
export const subjectColor = (code: string | null | undefined) => subjectMeta(code)?.color ?? '#8b87a0';

export const CHAPTERS: Record<string, string[]> = {
	P: allChapters('P').map((c) => c.name),
	C: allChapters('C').map((c) => c.name),
	M: allChapters('M').map((c) => c.name)
};

export const chaptersOf = (code: string | null | undefined) => CHAPTERS[code ?? ''] ?? [];

export const TASK_COLORS = ['#6d5dfc', '#e0455a', '#d99a2b', '#2f9e6e', '#2b8ba6'];

/** Fallback question-bank size per subject when no custom syllabus count exists. */
export const SUBJECT_TARGETS: Record<string, number> = { P: 680, C: 720, M: 650 };

export interface SpacingMethod {
	id: 'steady' | 'fast' | 'smart';
	name: string;
	emoji: string;
	color: string;
	formula: string;
	preview: string;
	blurb: string;
	intervals: number[] | null;
}

export const SPACING_METHODS: SpacingMethod[] = [
	{
		id: 'steady', name: 'Steady Climb', emoji: '🏔️', color: '#d99a2b', formula: 'Interval = n²',
		preview: '1d → 4d → 9d → 16d → 25d...',
		blurb: 'Gentle, sustainable spacing. Ideal for long exam prep (6–12 months). You’ll get 10–15 revisions before your exam naturally.',
		intervals: [1, 4, 9, 16]
	},
	{
		id: 'fast', name: 'Fast Track', emoji: '⚡', color: '#2f9e6e', formula: 'Interval = 2^(n-1)',
		preview: '1d → 2d → 4d → 8d → 16d...',
		blurb: 'Aggressive doubling gaps. Best for shorter prep windows or topics you already partially know.',
		intervals: [1, 2, 4, 8]
	},
	{
		id: 'smart', name: 'Smart Adapt', emoji: '🧠', color: '#8b7bff', formula: 'Adaptive EF × interval',
		preview: 'Adapts to your recall quality each time',
		blurb: 'Science-backed. After each revision you rate your recall (1–5) and the algorithm adjusts the next gap — harder chapters get shorter gaps.',
		intervals: null
	}
];

/** Days until the n-th (1-based) revision for a method; Smart Adapt falls back to SM-2-ish defaults. */
export function intervalFor(method: 'steady' | 'fast' | 'smart', step: number, ef = 2.5): number {
	if (method === 'steady') return step * step;
	if (method === 'fast') return 2 ** (step - 1);
	if (step === 1) return 1;
	if (step === 2) return 6;
	return Math.max(1, Math.round(6 * ef ** (step - 2)));
}

export const dayPartOf = (hour: number) => (hour < 6 ? 'Night' : hour < 12 ? 'Morning' : hour < 17 ? 'Afternoon' : hour < 21 ? 'Evening' : 'Night');
