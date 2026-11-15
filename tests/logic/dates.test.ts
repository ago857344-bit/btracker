import { describe, expect, it } from 'vitest';
import {
	addDaysKey,
	dayKeyOf,
	focusMinutesOn,
	formatClock,
	formatMinutes,
	greetingFor,
	lastNDays,
	parseKey,
	relativeDue,
	sessionDayKey,
	startOfWeek,
	weekdayShort
} from '$lib/state/dates';

describe('day keys', () => {
	it('zero-pads local calendar days', () => {
		expect(dayKeyOf(new Date(2024, 0, 5))).toBe('2024-01-05');
		expect(dayKeyOf(new Date(2024, 11, 31))).toBe('2024-12-31');
	});

	it('walks backwards across leap days', () => {
		expect(lastNDays(3, new Date(2024, 2, 1))).toEqual(['2024-02-28', '2024-02-29', '2024-03-01']);
	});

	it('adds days across month, year and DST boundaries', () => {
		expect(addDaysKey('2024-02-28', 1)).toBe('2024-02-29');
		expect(addDaysKey('2023-02-28', 1)).toBe('2023-03-01');
		expect(addDaysKey('2024-12-31', 1)).toBe('2025-01-01');
		expect(addDaysKey('2024-03-09', 1)).toBe('2024-03-10');
		expect(addDaysKey('2024-03-10', 1)).toBe('2024-03-11');
		expect(addDaysKey('2024-11-03', 1)).toBe('2024-11-04');
	});

	it('treats Monday as the start of the week', () => {
		expect(dayKeyOf(startOfWeek(new Date(2024, 2, 4)))).toBe('2024-03-04');
		expect(dayKeyOf(startOfWeek(new Date(2024, 2, 10)))).toBe('2024-03-04');
		expect(dayKeyOf(startOfWeek(new Date(2024, 2, 3)))).toBe('2024-02-26');
	});
});

describe('study sessions', () => {
	it('supports epoch-minute session timestamps and rejects malformed rows', () => {
		const at = new Date(2024, 4, 20, 9, 30).getTime() / 60000;
		expect(sessionDayKey([at, 30, 'x'] as never)).toBe('2024-05-20');
		expect(sessionDayKey([Number.NaN, 30, 'x'] as never)).toBe('');
		expect(sessionDayKey(null as never)).toBe('');
	});

	it('sums only the requested day and tolerates missing logs', () => {
		const a = new Date(2024, 4, 20, 9).getTime() / 60000;
		const b = new Date(2024, 4, 21, 9).getTime() / 60000;
		const log = [
			[a, 30, 'x'],
			[a, 15, 'y'],
			[b, 90, 'z']
		] as never;
		expect(focusMinutesOn(log, '2024-05-20')).toBe(45);
		expect(focusMinutesOn(log, '2024-05-22')).toBe(0);
		expect(focusMinutesOn(null as never, '2024-05-20')).toBe(0);
	});
});

describe('formatting helpers', () => {
	it('formats minutes and clocks with sane clamps', () => {
		expect(formatMinutes(0)).toBe('0m');
		expect(formatMinutes(59.6)).toBe('1h');
		expect(formatMinutes(125)).toBe('2h 5m');
		expect(formatMinutes(-30)).toBe('0m');
		expect(formatClock(65)).toBe('01:05');
		expect(formatClock(-5)).toBe('00:00');
	});

	it('labels relative due dates', () => {
		expect(relativeDue('2024-05-20', '2024-05-20')).toBe('Due today');
		expect(relativeDue('2024-05-21', '2024-05-20')).toBe('Due tomorrow');
		expect(relativeDue('2024-05-19', '2024-05-20')).toBe('1 day overdue');
		expect(relativeDue('2024-05-10', '2024-05-20')).toBe('10 days overdue');
		expect(relativeDue('', '2024-05-20')).toBe('');
	});

	it('parses keys at local noon so DST cannot shift the weekday', () => {
		expect(weekdayShort('2024-03-10')).toBe('Sun');
		expect(parseKey('2024-03-10').getHours()).toBe(12);
		expect(greetingFor(8)).toBe('Good Morning');
		expect(greetingFor(13)).toBe('Good Afternoon');
		expect(greetingFor(21)).toBe('Good Evening');
	});
});
