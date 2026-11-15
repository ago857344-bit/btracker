import { SYLLABUS } from '$lib/state/syllabus';
import type { MistakeLog, MockTest } from '$lib/types/tracker';
import { extractPdfTextDocument } from './pdfText';

export type TestEntry = MockTest;

export interface SubjectBalance {
	physicsPct: number;
	chemistryPct: number;
	mathsPct: number;
	/** 100 = perfectly equal P : C : M split, 0 = everything in one subject. */
	parityScore: number;
}

export interface NegativeMarkingImpact {
	lostMarks: number;
	potentialScore: number;
	potentialPercentileEstimate: number;
	/** Marks attributable to mistakes tagged Silly or Formula for this paper. */
	preventableMarks: number;
}

export interface MarksTrend {
	/** Percentage-points gained per test, least-squares fit. */
	slope: number;
	trend: 'improving' | 'stable' | 'declining';
	projectedNextScore: number;
}

const SUBJECT_LABELS: Record<'P' | 'C' | 'M', string> = {
	P: 'Physics',
	C: 'Chemistry',
	M: 'Maths'
};

function subjectScore(test: TestEntry, code: 'P' | 'C' | 'M'): number {
	const entry = test.subjects?.[SUBJECT_LABELS[code]] || test.subjects?.[code];
	return Number(entry?.score) || 0;
}

function totalMarksOf(test: TestEntry): number {
	const total = Number(test.totalMarks) || 0;
	return total > 0 ? total : 300;
}

/** P : C : M score share plus a 0–100 parity score (100 = even tri-section). */
export function calculateSubjectBalance(test: TestEntry): SubjectBalance {
	const scores = [
		Math.max(0, subjectScore(test, 'P')),
		Math.max(0, subjectScore(test, 'C')),
		Math.max(0, subjectScore(test, 'M'))
	];
	const total = scores[0] + scores[1] + scores[2];
	if (total <= 0) {
		return { physicsPct: 0, chemistryPct: 0, mathsPct: 0, parityScore: 0 };
	}

	const shares = scores.map((score) => (score / total) * 100);
	const spread = Math.max(...shares) - Math.min(...shares);

	return {
		physicsPct: Math.round(shares[0]),
		chemistryPct: Math.round(shares[1]),
		mathsPct: Math.round(shares[2]),
		parityScore: Math.max(0, Math.round(100 - spread))
	};
}

/** Negative-marking bleed and the score available if every wrong answer had been right. */
export function calculateNegativeMarkingImpact(
	test: TestEntry,
	mistakes: MistakeLog[] = []
): NegativeMarkingImpact {
	const penaltyPerWrong = test.category === 'CET' ? 0 : 1;
	const incorrect = Math.max(0, Number(test.incorrect) || 0);
	const lostMarks = incorrect * penaltyPerWrong;
	const potentialScore = Math.max(0, Number(test.score) || 0) + lostMarks;

	const testName = String(test.name || '').trim().toLowerCase();
	const preventable = testName
		? mistakes.filter((mistake) =>
			mistake.errorType === 'Silly' || mistake.errorType === 'Formula'
				? String(mistake.testName || '').trim().toLowerCase() === testName
				: false
		).length
		: 0;

	const pct = Math.min(1, potentialScore / totalMarksOf(test));
	const curve = 1 - Math.exp(-2.5);
	const percentile = curve > 0 ? (1 - Math.exp(-2.5 * pct)) / curve : 0;

	return {
		lostMarks,
		potentialScore: Math.round(potentialScore),
		potentialPercentileEstimate: Math.max(0, Math.min(100, Math.round(percentile * 1000) / 10)),
		preventableMarks: Math.min(incorrect, preventable) * penaltyPerWrong
	};
}

/** Least-squares trend over the last eight papers, projected one paper forward. */
export function calculateMarksOverTimeTrend(tests: TestEntry[]): MarksTrend {
	const ordered = [...tests]
		.filter((test) => Number(test.date))
		.sort((a, b) => Number(a.date) - Number(b.date))
		.slice(-8);

	if (ordered.length < 2) {
		const last = ordered[ordered.length - 1];
		return { slope: 0, trend: 'stable', projectedNextScore: last ? Math.round(Number(last.score) || 0) : 0 };
	}

	const points = ordered.map((test) => ({
		pct: (Math.max(0, Number(test.score) || 0) / totalMarksOf(test)) * 100,
		marks: Number(test.score) || 0,
		total: totalMarksOf(test)
	}));

	const n = points.length;
	const meanX = (n - 1) / 2;
	const meanY = points.reduce((sum, point) => sum + point.pct, 0) / n;
	let numerator = 0;
	let denominator = 0;
	for (let i = 0; i < n; i++) {
		numerator += (i - meanX) * (points[i].pct - meanY);
		denominator += (i - meanX) ** 2;
	}
	const slope = denominator > 0 ? numerator / denominator : 0;

	const last = points[n - 1];
	const projectedPct = Math.max(0, Math.min(100, last.pct + slope));
	const trend: MarksTrend['trend'] = slope > 1 ? 'improving' : slope < -1 ? 'declining' : 'stable';

	return {
		slope: Math.round(slope * 100) / 100,
		trend,
		projectedNextScore: Math.round((projectedPct / 100) * last.total)
	};
}

export interface ChapterRef {
	code: string; subName: string; moduleName: string; no: number; name: string;
}
export interface ChapterMatch extends ChapterRef {
	score: number; line: string;
}

const STOPWORDS = new Set(['of', 'and', 'the', 'a', 'an', 'in', 'on', 'for', 'to', 'its', 'part', 'chapter', 'no', 'unit']);

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
const tokens = (s: string) => norm(s).split(' ').filter((w) => w && !STOPWORDS.has(w));

/** Flat list of every syllabus chapter across Physics / Chemistry / Maths. */
export function allSyllabusChapters(): ChapterRef[] {
	const out: ChapterRef[] = [];
	for (const subject of SYLLABUS) {
		for (const module of subject.modules) {
			for (const chapter of module.chapters) {
				out.push({ code: subject.code, subName: subject.name, moduleName: module.name, no: chapter.no, name: chapter.name });
			}
		}
	}
	return out;
}

function scoreLine(chapterTokens: string[], chapterNorm: string, line: string): number {
	const lineNorm = norm(line);
	if (!lineNorm) return 0;
	if (lineNorm === chapterNorm) return 1;
	if (lineNorm.includes(chapterNorm) && chapterNorm.length >= 6) return 0.96;
	const lineTokens = new Set(tokens(line));
	if (!lineTokens.size || !chapterTokens.length) return 0;
	let hit = 0;
	for (const token of chapterTokens) if (lineTokens.has(token)) hit += 1;
	return hit / chapterTokens.length;
}

/**
 * Matches syllabus chapters against raw PDF text. Each chapter is scored against
 * every candidate line; the best line above the threshold wins. Returns matches
 * ordered by syllabus appearance, de-duplicated per chapter.
 */
export function matchChapters(text: string, threshold = 0.72): ChapterMatch[] {
	const lines = text
		.split(/\r?\n/)
		.map((l) => l.trim())
		.filter((l) => l.length >= 3 && l.length <= 140);
	if (!lines.length) return [];

	const matches: ChapterMatch[] = [];
	for (const chapter of allSyllabusChapters()) {
		const chapterNorm = norm(chapter.name);
		const chapterTokens = tokens(chapter.name);
		let best: ChapterMatch | null = null;
		for (const line of lines) {
			const score = scoreLine(chapterTokens, chapterNorm, line);
			if (score >= threshold && (!best || score > best.score)) {
				best = { ...chapter, score, line };
			}
			if (best && best.score === 1) break;
		}
		if (best) matches.push(best);
	}
	return matches;
}

/** Downscales an image via canvas so the request body stays well under Vercel's ~4.5MB limit. */
async function downscaleImage(file: File, maxDim = 1600, quality = 0.85): Promise<Blob> {
	const bitmap = await createImageBitmap(file);
	const canvas = document.createElement('canvas');
	try {
		const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
		canvas.width = Math.max(1, Math.round(bitmap.width * scale));
		canvas.height = Math.max(1, Math.round(bitmap.height * scale));
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('Could not get 2D canvas context');
		ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
		return await new Promise((resolve, reject) => {
			canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Image resize failed'))), 'image/jpeg', quality);
		});
	} finally {
		bitmap.close();
		canvas.width = 0;
		canvas.height = 0;
	}
}

/** Extracts text from a JPEG or PNG syllabus image using vision API (OpenAI or Gemini). */
export async function extractImageText(file: File): Promise<string> {
	// Phone photos are 3-8MB; base64 adds ~33%. Resize to keep the request under Vercel's body limit.
	const small = file.size > 1_000_000 ? await downscaleImage(file) : file;
	const base64 = await new Promise<string>((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve((reader.result as string).split(',')[1]);
		reader.onerror = reject;
		reader.readAsDataURL(small);
	});

	const res = await fetch('/api/gemini', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			history: [{
				role: 'user',
				parts: [
					{
						inlineData: {
							mimeType: small.type || 'image/jpeg',
							data: base64
						}
					},
					{
						text: 'This is a syllabus image. Please extract all the text from it, preserving chapter names and topic names as accurately as possible. Output only the raw extracted text with no commentary.'
					}
				]
			}]
		})
	});

	if (!res.ok) {
		const errData = await res.json().catch(() => ({}));
		throw new Error(errData.error || `Image extraction failed. Add GROQ_API_KEY, OPENROUTER_API_KEY, OPENAI_API_KEY, or GEMINI_API_KEY to your environment variables.`);
	}
	const data = await res.json();
	if (data.error) throw new Error(data.error);
	if (!data.text || data.text.trim().length < 10) {
		throw new Error('Could not extract readable text from the image. Try a clearer image or use a PDF instead.');
	}
	return data.text;
}

/** Extracts the plain text of a PDF file (client-side, via pdfjs-dist). Rejects scanned PDFs. */
export async function extractPdfText(file: File): Promise<string> {
	return extractPdfTextDocument(file, { minChars: 50, timeoutMs: 12000 });
}

/**
 * Matches syllabus chapters using an AI call (Groq/Gemini).
 */
export async function matchChaptersAI(text: string): Promise<ChapterMatch[]> {
	if (!text || text.trim() === '') return [];
	
	const allChapters = allSyllabusChapters();
	// Pass the syllabus and the extracted text to the AI
	const prompt = `
You are an expert syllabus parser for a JEE student tracking app.
The user has uploaded a PDF syllabus, and its raw extracted text is provided below.
Your job is to carefully read the text and identify EVERY SINGLE chapter mentioned from the official JEE syllabus list.

Available Official Syllabus Chapters (Format: CODE | Number | Name):
${allChapters.map(c => `${c.code} | ${c.no} | ${c.name}`).join('\n')}

Raw PDF Text:
${text.substring(0, 100000)}

You must return a valid JSON object with a single key "matches" which contains an array of objects.
Each object in the array must have exactly these keys:
- code: The subject code (e.g. 'P')
- no: The chapter number

Example JSON output:
{
  "matches": [
    { "code": "P", "no": 1 },
    { "code": "C", "no": 5 }
  ]
}
`;

	const res = await fetch('/api/gemini', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			history: [{ role: 'user', parts: [{ text: prompt }] }],
			jsonMode: true
		})
	});
	
	if (!res.ok) {
		console.warn("AI match failed, falling back to legacy keyword match...");
		return matchChapters(text); // fallback
	}
	
	const data = await res.json();
	if (data.error || !data.text) {
		return matchChapters(text);
	}
	
	try {
		// Clean up any markdown json formatting if present
		const jsonMatch = data.text.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
		const cleanText = jsonMatch ? jsonMatch[0] : data.text.replace(/^\s*```json/m, '').replace(/```\s*$/m, '').trim();
		const parsed = JSON.parse(cleanText);
		const matchesArray = Array.isArray(parsed) ? parsed : (parsed.matches || parsed.chapters);
		
		if (Array.isArray(matchesArray)) {
			// Build a lookup map of all valid chapters
			const validMap = new Map<string, ChapterRef>();
			for (const ch of allChapters) {
				validMap.set(`${ch.code}-${ch.no}`, ch);
			}

			const unique = new Map<string, ChapterMatch>();
			for (const m of matchesArray) {
				const key = `${m.code}-${m.no}`;
				if (validMap.has(key) && !unique.has(key)) {
					unique.set(key, { ...validMap.get(key)!, score: 1, line: "AI Matched" });
				}
			}
			return Array.from(unique.values());
		}
	} catch (e) {
		console.error("AI JSON parse error", e);
	}
	
	return matchChapters(text);
}
