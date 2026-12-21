import { describe, expect, it } from 'vitest';
import {
	localDoubtToFlashcard,
	localMistakeDetective,
	localMockPostMortem,
	localParseVoiceQuickLog
} from '$lib/services/aiUpgrades';
import type { MistakeLog, MockTest } from '$lib/types/tracker';

describe('AI toolkit deterministic fallbacks', () => {
	const mistakes: MistakeLog[] = [
		{ id: '1', date: 1, subject: 'P', chapter: 'Electrostatics', errorType: 'Silly', description: 'Sign error' },
		{ id: '2', date: 2, subject: 'P', chapter: 'Electrostatics', errorType: 'Silly', description: 'Unit miss' },
		{ id: '3', date: 3, subject: 'C', chapter: 'Equilibrium', errorType: 'Formula', description: 'Forgot Kp relation' }
	];

	it('detects top error leak and hotspot chapter', () => {
		const r = localMistakeDetective(mistakes);
		expect(r.topErrorType).toBe('Silly');
		expect(r.weakestSubject).toBe('P');
		expect(r.patterns.some((p) => p.includes('Electrostatics'))).toBe(true);
		expect(r.nextSteps.length).toBeGreaterThan(0);
	});

	it('converts messy doubts into structured flashcards', () => {
		const fc = localDoubtToFlashcard('Why does entropy rise in adiabatic free expansion? Because it is irreversible.', 'C');
		expect(fc.subject).toBe('C');
		expect(fc.front).toContain('?');
		expect(fc.back).toContain('irreversible');
	});

	it('builds adaptive mock post-mortem breakdown summing to lost marks', () => {
		const mock: MockTest = {
			id: 'm1', date: 1, name: 'Mock 1', score: 180, totalMarks: 300,
			correct: 50, incorrect: 10, unattempted: 15,
			subjects: {
				P: { score: 45, correct: 13, incorrect: 5 },
				C: { score: 75, correct: 20, incorrect: 2 },
				M: { score: 60, correct: 17, incorrect: 3 }
			}
		};
		const pm = localMockPostMortem(mock, mistakes);
		expect(pm.prioritySubject).toBe('P');
		const sum = pm.lostMarksEstimate.concept + pm.lostMarksEstimate.silly + pm.lostMarksEstimate.timePressure;
		expect(sum).toBe(120);
		expect(pm.plan7Day.length).toBe(4);
	});

	it('parses natural voice quick-logs cleanly', () => {
		const v = localParseVoiceQuickLog('Solved 25 Electrostatics PYQs, 19 right, 2 silly mistakes');
		expect(v.subject).toBe('P');
		expect(v.sourceTag).toBe('pyq');
		expect(v.att).toBe(25);
		expect(v.solved).toBe(19);
		expect(v.doubt).toBe(2);

		const frac = localParseVoiceQuickLog('18/25 in Electrostatics');
		expect(frac.att).toBe(25);
		expect(frac.solved).toBe(18);
		expect(frac.chapter).toBe('Electrostatics');
	});
});
