import { describe, expect, it } from 'vitest';
import {
	hasMeaningfulStateDiff,
	mergeLectureNotes,
	mergeMistakes,
	mergeQuestionCell,
	mergeQuestionStringMaps,
	mergeQuestions,
	mergeTrackerStates
} from '$lib/services/sync';
import { createInitialTrackerState } from '$lib/state/defaults';
import { TOMBSTONE_TTL_MS } from '$lib/state/dates';
import type { MistakeLog, StudySession, TrackerState } from '$lib/types/tracker';

function baseState(savedAt = '2026-05-20T10:00:00.000Z'): TrackerState {
	const state = createInitialTrackerState();
	state.savedAt = savedAt;
	return state;
}

function mistake(id: string, overrides: Partial<MistakeLog> = {}): MistakeLog {
	return {
		id,
		subject: 'P',
		chapter: 'Kinematics',
		questionNum: '12',
		errorType: 'calc',
		date: 1_700_000_000_000,
		resolved: false,
		...overrides
	} as MistakeLog;
}

describe('mergeQuestionCell', () => {
	it('never invents the Stuck result from Correct and Wrong', () => {
		const correct = 1 | (1 << 1);
		const wrong = 1 | (2 << 1);
		for (const localNewer of [true, false]) {
			const merged = mergeQuestionCell(correct, wrong, localNewer);
			const result = (merged >> 1) & 3;
			expect(result).not.toBe(3);
			expect(result).toBe(localNewer ? 1 : 2);
			expect(merged & 1).toBe(1);
		}
	});

	it('is total, bounded and attempted-preserving over the whole 8-bit space', () => {
		for (let local = 0; local < 256; local++) {
			for (let remote = 0; remote < 256; remote++) {
				const merged = mergeQuestionCell(local, remote, false);
				expect(Number.isInteger(merged)).toBe(true);
				expect(merged).toBeGreaterThanOrEqual(0);
				expect(merged).toBeLessThanOrEqual(255);
				expect(merged & 1).toBe((local & 1) | (remote & 1));
				expect(merged).toBe(mergeQuestionCell(remote, local, true));
			}
		}
	});

	it('preserves zero sides and identical values', () => {
		expect(mergeQuestionCell(0, 42, true)).toBe(42);
		expect(mergeQuestionCell(42, 0, false)).toBe(42);
		expect(mergeQuestionCell(42, 42, false)).toBe(42);
	});
});

describe('mergeQuestions', () => {
	it('unions keys and pads the shorter array', () => {
		const merged = mergeQuestions(
			{ 'P-1-I': [1, 3] },
			{ 'P-1-I': [0, 0, 5], 'P-2-I': [7] },
			true
		);
		expect(Object.keys(merged).sort()).toEqual(['P-1-I', 'P-2-I']);
		expect(merged['P-1-I']).toHaveLength(3);
		expect(merged['P-1-I'][0]).toBe(1);
		expect(merged['P-1-I'][2]).toBe(5);
		expect(merged['P-2-I']).toEqual([7]);
	});
});

describe('mergeMistakes', () => {
	it('unions by id, drops tombstones and resolves flags by latest update', () => {
		const local = [mistake('a', { updated: 200, resolved: false }), mistake('b')];
		const cloud = [mistake('a', { updated: 100, resolved: true }), mistake('c'), mistake('dead')];
		const merged = mergeMistakes(local, cloud, true, new Set(['dead']));
		expect(merged.map((entry) => entry.id).sort()).toEqual(['a', 'b', 'c']);
		expect(merged.find((entry) => entry.id === 'a')?.resolved).toBe(false);
	});

	it('keeps the newest resolved state when timestamps differ', () => {
		const local = [mistake('a', { updated: 100, resolved: false })];
		const cloud = [mistake('a', { updated: 300, resolved: true, resolvedAt: 300 })];
		const merged = mergeMistakes(local, cloud, true);
		expect(merged[0].resolved).toBe(true);
	});
});

describe('mergeQuestionStringMaps', () => {
	it('unions reason tags and keeps the newer review date', () => {
		const local = { 'P-1-I-4': { d: '2026-05-20', t: ['calc'] } };
		const cloud = { 'P-1-I-4': { d: '2026-05-19', t: ['concept'] } };
		const merged = mergeQuestionStringMaps(local, cloud, true);
		expect(merged['P-1-I-4'].d).toBe('2026-05-20');
		expect([...merged['P-1-I-4'].t].sort()).toEqual(['calc', 'concept']);
	});

	it('never overwrites a non-empty note with an empty one', () => {
		const merged = mergeQuestionStringMaps({ k: 'real note' }, { k: '   ' }, true);
		expect(merged.k).toBe('real note');
	});
});

describe('mergeLectureNotes', () => {
	it('prefers the longer content when timestamps tie', () => {
		const local = { P: { ch1: { content: 'short', updatedAt: 10 } } };
		const cloud = { P: { ch1: { content: 'much longer content', updatedAt: 10 } } };
		const merged = mergeLectureNotes(local, cloud, true);
		expect(merged.P.ch1.content).toBe('much longer content');
	});

	it('prefers the newer timestamp even if shorter', () => {
		const local = { P: { ch1: { content: 'new', updatedAt: 20 } } };
		const cloud = { P: { ch1: { content: 'old but long', updatedAt: 10 } } };
		const merged = mergeLectureNotes(local, cloud, true);
		expect(merged.P.ch1.content).toBe('new');
	});
});

describe('mergeTrackerStates', () => {
	it('merges divergent question results without corrupting them', () => {
		const local = baseState('2026-05-20T10:00:00.000Z');
		local.d['P-1-I'] = [1 | (1 << 1)];
		const cloud = baseState('2026-05-20T11:00:00.000Z');
		cloud.d['P-1-I'] = [1 | (2 << 1)];

		const merged = mergeTrackerStates(local, cloud);
		expect((merged.d['P-1-I'][0] >> 1) & 3).toBe(2);
		expect(merged.d['P-1-I'][0] & 1).toBe(1);
	});

	it('unions study logs and deduplicates identical sessions', () => {
		const local = baseState('2026-05-20T10:00:00.000Z');
		const cloud = baseState('2026-05-20T11:00:00.000Z');
		const session: StudySession = [29_200_000, 60, 'study', null];
		local.log = [session];
		cloud.log = [session, [29_200_060, 30, 'study', null]];

		const merged = mergeTrackerStates(local, cloud);
		expect(merged.log).toHaveLength(2);
	});

	it('filters tombstoned records and expires old tombstones', () => {
		const local = baseState('2026-05-20T10:00:00.000Z');
		local.mocks = [
			{
				id: 'm1',
				date: 1_700_000_000_000,
				name: 'Test',
				score: 100,
				totalMarks: 300,
				correct: 10,
				incorrect: 5,
				unattempted: 5,
				subjects: {}
			}
		];
		local.deletedIds = { m1: Date.now() };
		const cloud = baseState('2026-05-20T11:00:00.000Z');
		cloud.mocks = [...local.mocks];

		const merged = mergeTrackerStates(local, cloud);
		expect(merged.mocks).toHaveLength(0);

		local.deletedIds = { m1: Date.now() - TOMBSTONE_TTL_MS - 1 };
		const revived = mergeTrackerStates(local, cloud);
		expect(revived.mocks).toHaveLength(1);
		expect(revived.deletedIds?.m1).toBeUndefined();
	});

	it('is idempotent when both sides are identical', () => {
		const state = baseState();
		state.log = [[29_200_000, 60, 'study', null]];
		state.d['P-1-I'] = [3, 5, 9];
		const once = mergeTrackerStates(state, state);
		const twice = mergeTrackerStates(once, once);
		expect(twice.log).toEqual(once.log);
		expect(twice.d).toEqual(once.d);
	});

	it('lets the newer stat snapshot lower a day instead of resurrecting the old count', () => {
		const local = baseState('2026-05-20T10:00:00.000Z');
		local.stat = { '2026-05-19': { P: 3 }, '2026-05-18': { C: 2 } };
		const cloud = baseState('2026-05-20T11:00:00.000Z');
		cloud.stat = { '2026-05-19': { P: 1 } };

		const merged = mergeTrackerStates(local, cloud);

		expect(merged.stat!['2026-05-19']).toEqual({ P: 1 });
		// A day the newer snapshot never saw still carries over.
		expect(merged.stat!['2026-05-18']).toEqual({ C: 2 });
	});

	it('keeps the newer local custom formula instead of overwriting it with cloud', () => {
		const local = baseState('2026-05-20T11:00:00.000Z');
		local.customFormulas = [
			{ id: 'f1', subject: 'P', chapterName: 'Kinematics', title: 'Edited', latex: 'x^2', tags: [] }
		];
		const cloud = baseState('2026-05-20T10:00:00.000Z');
		cloud.customFormulas = [
			{ id: 'f1', subject: 'P', chapterName: 'Kinematics', title: 'Stale', latex: 'x', tags: [] },
			{ id: 'f2', subject: 'C', chapterName: 'Mole', title: 'Cloud only', latex: 'n', tags: [] }
		];

		const merged = mergeTrackerStates(local, cloud);

		expect(merged.customFormulas!.find((f) => f.id === 'f1')?.title).toBe('Edited');
		expect(merged.customFormulas!.find((f) => f.id === 'f2')?.title).toBe('Cloud only');
	});
});

describe('hasMeaningfulStateDiff', () => {
	it('ignores the volatile savedAt field', () => {
		const a = baseState('2026-05-20T10:00:00.000Z');
		const b = structuredClone(a);
		b.savedAt = '2026-05-20T11:00:00.000Z';
		expect(hasMeaningfulStateDiff(a, b)).toBe(false);

		b.meta.name = 'Changed';
		expect(hasMeaningfulStateDiff(a, b)).toBe(true);
		expect(hasMeaningfulStateDiff(null, null)).toBe(false);
		expect(hasMeaningfulStateDiff(a, null)).toBe(true);
	});
});

describe('sync merge regression guards', () => {
	it('lets newer cloud items win in mergeMistakes and mergeQuestionStringMaps when localNewer is false', () => {
		const localMistake = [mistake('m1', { updated: 100, note: 'old local' } as any)];
		const cloudMistake = [mistake('m1', { updated: 200, note: 'new cloud' } as any)];
		expect((mergeMistakes(localMistake, cloudMistake, false)[0] as any).note).toBe('new cloud');

		const notes = mergeQuestionStringMaps({ k: 'old local' }, { k: 'new cloud' }, false);
		expect(notes.k).toBe('new cloud');
	});

	it('preserves offline-created secondary todos when not tombstoned', () => {
		const local = baseState('2026-05-20T10:00:00.000Z');
		local.todos = [{ id: 't-offline', text: 'Offline todo', done: false, created: 100 } as any];
		const cloud = baseState('2026-05-20T12:00:00.000Z');
		cloud.todos = [{ id: 't-cloud', text: 'Cloud todo', done: false, created: 200 } as any];

		const merged = mergeTrackerStates(local, cloud);
		expect(merged.todos?.map((t) => t.id).sort()).toEqual(['t-cloud', 't-offline']);
	});

	it('drops non-finite tombstone timestamps during merge', () => {
		const local = baseState('2026-05-20T10:00:00.000Z');
		local.deletedIds = { bad: Number.NaN, valid: Date.now() };
		const cloud = baseState('2026-05-20T10:00:00.000Z');

		const merged = mergeTrackerStates(local, cloud);
		expect(merged.deletedIds?.bad).toBeUndefined();
		expect(merged.deletedIds?.valid).toBeDefined();
	});

	it('keeps a newer shorter AI mentor session over an older longer one', () => {
		const local = baseState('2026-05-20T10:00:00.000Z');
		local.aiMentorSessions = [
			{ id: 's1', title: 'Chat', updatedAt: 500, createdAt: 100, messages: [{ role: 'user', text: 'new' }] } as any
		];
		const cloud = baseState('2026-05-20T10:00:00.000Z');
		cloud.aiMentorSessions = [
			{
				id: 's1',
				title: 'Chat',
				updatedAt: 200,
				createdAt: 100,
				messages: [{ role: 'user', text: 'a' }, { role: 'model', text: 'b' }, { role: 'user', text: 'c' }]
			} as any
		];

		const merged = mergeTrackerStates(local, cloud);
		expect(merged.aiMentorSessions?.[0].updatedAt).toBe(500);
		expect(merged.aiMentorSessions?.[0].messages).toHaveLength(1);
	});
});
