import { describe, expect, it } from 'vitest';
import { parseNaturalCommand } from '$lib/utils/commandActions';

describe('natural-language Command Palette parser', () => {
	it('parses focus timer commands with optional subject and hours', () => {
		expect(parseNaturalCommand('start 45m maths')).toEqual({
			kind: 'focus',
			minutes: 45,
			subject: 'M',
			label: 'Start 45m Maths focus timer'
		});
		const h = parseNaturalCommand('focus 1h physics');
		expect(h?.kind === 'focus' && h.minutes).toBe(60);
		const plain = parseNaturalCommand('start 25m');
		expect(plain?.kind === 'focus' && plain.subject).toBeNull();
	});

	it('parses quick-log commands with source detection', () => {
		expect(parseNaturalCommand('log 20 chem pyq')).toEqual({
			kind: 'log',
			count: 20,
			subject: 'C',
			source: 'pyq',
			label: 'Quick-log 20 Chemistry PYQ Qs'
		});
	});

	it('parses formula drill, revise, and quick-open commands', () => {
		expect(parseNaturalCommand('formula drill physics')?.kind).toBe('formula-drill');
		expect(parseNaturalCommand('revise maths')?.kind).toBe('revise');
		expect(parseNaturalCommand('open mocks')?.kind).toBe('route');
		expect(parseNaturalCommand('leaderboard')?.kind).toBe('route');
		expect(parseNaturalCommand('hi')).toBeNull();
	});
});
