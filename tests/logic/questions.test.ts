import { describe, expect, it } from 'vitest';
import {
	isDone,
	isFlag,
	parseRange,
	resultOf,
	setDone,
	setFlag,
	setResult,
	setStars,
	starsOf,
	toRange
} from '$lib/state/questions';

describe('question bitmask helpers', () => {
	it('round-trips every field across all 8-bit values', () => {
		for (let value = 0; value < 256; value++) {
			expect(resultOf(setResult(value, 0))).toBe(0);
			expect(resultOf(setResult(value, 1))).toBe(1);
			expect(resultOf(setResult(value, 2))).toBe(2);
			expect(resultOf(setResult(value, 3))).toBe(3);

			expect(starsOf(setStars(value, 0))).toBe(0);
			expect(starsOf(setStars(value, 3))).toBe(3);

			expect(isDone(setDone(value, true))).toBe(true);
			expect(isDone(setDone(value, false))).toBe(false);
			expect(isFlag(setFlag(value, true))).toBe(true);
			expect(isFlag(setFlag(value, false))).toBe(false);
		}
	});

	it('writes only the field under change', () => {
		const base = setDone(setResult(setFlag(setStars(0, 2), true), 3), true);
		const next = setResult(base, 1);
		expect(isDone(next)).toBe(true);
		expect(isFlag(next)).toBe(true);
		expect(starsOf(next)).toBe(2);
		expect(resultOf(next)).toBe(1);
	});

	it('masks out-of-range result and star values instead of bleeding into neighbours', () => {
		expect(resultOf(setResult(0, 4))).toBe(0);
		expect(resultOf(setResult(0, 7))).toBe(3);
		expect(starsOf(setStars(0, 4))).toBe(0);
		expect(starsOf(setStars(0, -1))).toBe(3);
	});
});

describe('parseRange', () => {
	it('parses mixed lists and ranges into sorted zero-based indices', () => {
		const { list, error } = parseRange('4, 7, 8-9, 45-60', 60);
		expect(error).toBeNull();
		expect(list).toHaveLength(20);
		expect(list[0]).toBe(3);
		expect(list.at(-1)).toBe(59);
		expect(list).toEqual([...new Set(list)].sort((a, b) => a - b));
	});

	it('normalizes reversed, spaced, duplicate and word ranges', () => {
		expect(parseRange('10 - 5', 20).list).toEqual([4, 5, 6, 7, 8, 9]);
		expect(parseRange('1, 1, 2', 5).list).toEqual([0, 1]);
		expect(parseRange('3 to 5', 10).list).toEqual([2, 3, 4]);
		expect(parseRange('1–3', 10).list).toEqual([0, 1, 2]);
	});

	it('rejects empty, malformed and out-of-bounds input with actionable messages', () => {
		expect(parseRange('', 10)).toEqual({ list: [], error: 'Type a question range, like 20-30.' });
		expect(parseRange('abc', 10).error).toContain('not a range');
		expect(parseRange('0-2', 10).error).toContain('start at 1');
		expect(parseRange('21', 10).error).toContain('This exercise has 10 questions');
	});
});

describe('toRange', () => {
	it('compresses consecutive indices', () => {
		expect(toRange([0, 1, 2, 6])).toBe('1-3,7');
		expect(toRange([3])).toBe('4');
		expect(toRange([])).toBe('');
	});

	it('round-trips any subset back to itself', () => {
		for (let seed = 0; seed < 100; seed++) {
			const size = 1 + (seed % 30);
			const indices = Array.from({ length: size }, (_, i) => (i * 7 + seed) % 60).sort((a, b) => a - b);
			const unique = [...new Set(indices)];
			const parsed = parseRange(toRange(unique), 60);
			expect(parsed.error).toBeNull();
			expect(parsed.list).toEqual(unique);
		}
	});
});
