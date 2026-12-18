import { describe, expect, it } from 'vitest';
import {
	CUSTOM_CARD_MAX_ITEMS,
	countdownDays,
	customCardItems,
	formatCustomMetric,
	normalizeCustomCardItems,
	withCustomCardItems
} from '$lib/dashboard/customCard';

describe('custom card sanitising', () => {
	it('drops unknown kinds and repairs missing ids', () => {
		const items = normalizeCustomCardItems([
			{ kind: 'note', label: 'Doubts', note: 'Revise thermodynamics' },
			{ kind: 'wormhole', label: 'Nope' },
			null,
			{ kind: 'counter', label: '', value: 4 }
		]);

		expect(items).toHaveLength(2);
		expect(items[0].kind).toBe('note');
		expect(items[0].id).toBeTruthy();
		expect(items[1].label).toBe('Counter');
		expect(items[1].value).toBe(4);
	});

	it('caps the number of components and clamps metric ids', () => {
		const raw = Array.from({ length: CUSTOM_CARD_MAX_ITEMS + 4 }, (_, index) => ({
			kind: 'metric',
			label: `Metric ${index}`,
			metric: index === 0 ? 'not-a-metric' : 'streak'
		}));
		const items = normalizeCustomCardItems(raw);
		expect(items).toHaveLength(CUSTOM_CARD_MAX_ITEMS);
		expect(items[0].metric).toBe('questions-today');
		expect(items[1].metric).toBe('streak');
	});

	it('round-trips through the block config key', () => {
		const items = normalizeCustomCardItems([{ kind: 'checklist', label: 'Mocks', entries: [{ text: 'Doubt list', done: true }] }]);
		const config = withCustomCardItems({ appearance: { title: 'Mocks' } }, items);
		const stored = customCardItems(config);
		expect(stored).toHaveLength(1);
		expect(stored[0].entries?.[0]?.done).toBe(true);
		expect(config.appearance).toEqual({ title: 'Mocks' });
	});

	it('returns an empty list for junk configs', () => {
		expect(customCardItems({ customCard: 'nope' })).toEqual([]);
		expect(customCardItems(undefined)).toEqual([]);
	});
});

describe('countdown helpers', () => {
	it('measures whole days from today', () => {
		const now = new Date(2026, 0, 10, 18, 30);
		expect(countdownDays('2026-01-10', now)).toBe(0);
		expect(countdownDays('2026-01-15', now)).toBe(5);
		expect(countdownDays('2026-01-08', now)).toBe(-2);
		expect(countdownDays('', now)).toBeNull();
		expect(countdownDays('10/01/2026', now)).toBeNull();
	});

	it('formats focus metrics as durations', () => {
		expect(formatCustomMetric('focus-today', 95)).toBe('1h 35m');
		expect(formatCustomMetric('questions-today', 1234)).toBe('1,234');
	});
});
