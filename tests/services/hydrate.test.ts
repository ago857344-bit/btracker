import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { hydrateTracker, normalizeState } from '$lib/services/hydrate';
import { hydration } from '$lib/stores/tracker';
import { createInitialTrackerState, DEFAULT_WIDGETS, getWidgetsForStudyFlow } from '$lib/state/defaults';
import { createDashboardDoc } from '$lib/dashboard/doc';
import { getLevelData } from '$lib/state/gamification';
import { dayKeyOf, TOMBSTONE_TTL_MS } from '$lib/state/dates';
import type { TrackerState } from '$lib/types/tracker';

const mocks = vi.hoisted(() => ({
	replaceTracker: vi.fn(),
	loadTrackerState: vi.fn()
}));

vi.mock('$lib/services/persistence', () => ({
	loadTrackerState: mocks.loadTrackerState
}));

vi.mock('$lib/stores/tracker', async () => {
	const { writable } = await import('svelte/store');
	return {
		tracker: writable({}),
		hydration: writable('idle'),
		replaceTracker: mocks.replaceTracker
	};
});

function memoryStorage(): Storage {
	const map = new Map<string, string>();
	return {
		get length() {
			return map.size;
		},
		clear: () => map.clear(),
		getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
		key: (index: number) => [...map.keys()][index] ?? null,
		removeItem: (key: string) => void map.delete(key),
		setItem: (key: string, value: string) => void map.set(key, String(value))
	} as Storage;
}

function legacySave(overrides: Partial<TrackerState> = {}): Partial<TrackerState> {
	return {
		savedAt: '2026-05-20T10:00:00.000Z',
		...overrides
	};
}

beforeEach(() => {
	mocks.replaceTracker.mockReset();
	mocks.loadTrackerState.mockReset();
	Object.defineProperty(globalThis, 'localStorage', {
		value: memoryStorage(),
		configurable: true,
		writable: true
	});
	Object.defineProperty(globalThis, 'window', {
		value: {},
		configurable: true,
		writable: true
	});
	hydration.set('idle');
});

afterEach(() => {
	mocks.replaceTracker.mockReset();
});

describe('legacy gamification', () => {
	it('rebuilds xp and elo from recorded study when v3 elo is absent', () => {
		const saved = legacySave({
			log: [[29_200_000, 60, 'study', null]],
			rev: { items: { 'P-1-I': { last: 1, userAdded: true } } } as never,
			stat: { '2026-05-18': { P: 10 } },
			d: { 'P-1-I': [1, 1, 1] }
		});

		const state = normalizeState(saved);

		expect(state.gamification?.xp).toBe(750);
		expect(state.gamification?.v3_elo).toBe(true);
		expect(state.gamification?.level).toBe(getLevelData(750).level);
		expect(state.gamification?.elo.P).toBeCloseTo(300.9, 5);
		expect(state.gamification?.peak?.subject.P).toBe(301);
	});

	it('leaves an existing v3 gamification profile intact', () => {
		const saved = legacySave({
			gamification: {
				xp: 5000,
				level: 7,
				elo: { P: 900, C: 910, M: 920 },
				v3_elo: true,
				peak: { tierElo: 1234, subject: { P: 100 } }
			}
		});

		const state = normalizeState(saved);

		expect(state.gamification?.xp).toBe(5000);
		expect(state.gamification?.level).toBe(7);
		expect(state.gamification?.elo).toEqual({ P: 900, C: 910, M: 920 });
		expect(state.gamification?.peak?.subject.P).toBeGreaterThanOrEqual(100);
	});
});

describe('question reconciliation', () => {
	it('credits solved bitmasks that were missing from the daily stat bucket', () => {
		const saved = legacySave({
			d: { 'P-1-I': [1, 1, 1, 1] },
			stat: { '2026-05-20': { P: 1 } }
		});

		const state = normalizeState(saved);

		expect(state.stat[dayKeyOf(new Date(saved.savedAt!))]?.P).toBe(4);
	});

	it('recreates custom exercises referenced by question keys', () => {
		const saved = legacySave({ d: { M12PYQ: [1, 1] } });

		const state = normalizeState(saved);

		expect(state.x.exs.M12).toContainEqual({ code: 'PYQ', name: 'Custom Exercise' });
		expect(state.x.cnt.M12PYQ).toBe(2);
	});

	it('does not invent exercises for built-in codes', () => {
		const saved = legacySave({ d: { 'P-1-I': [1], 'P-1-2': [1] } });

		const state = normalizeState(saved);
		expect(state.x.exs.P1).toBeUndefined();
	});
});

describe('custom sidebar pages', () => {
	it('keeps valid hidden pages and drops locked or unknown hrefs on hydrate', () => {
		const saved = legacySave({
			ui: {
				studyFlowMode: 'custom',
				dashboardLayout: 'custom',
				hiddenNav: ['/dump', '/tests', '/', '/settings', '/nope', '/dump']
			} as never
		});

		const state = normalizeState(saved);

		expect(state.ui.hiddenNav).toEqual(['/dump', '/tests']);
		expect(state.ui.studyFlowMode).toBe('custom');
		expect(state.ui.dashboardLayout).toBe('custom');
	});

	it('removes hiddenNav entirely when nothing valid remains', () => {
		const saved = legacySave({
			ui: { hiddenNav: ['/', '/settings', '/bogus'] } as never
		});

		const state = normalizeState(saved);

		expect(state.ui.hiddenNav).toBeUndefined();
	});
});

describe('legacy localStorage migration', () => {
	it('imports and clears every legacy key exactly once', () => {
		localStorage.setItem('btracker_starred_formulas', JSON.stringify(['F=ma']));
		localStorage.setItem('btracker_test_day_notes', 'Bring geometry box');
		localStorage.setItem('btracker_exam_morning_notes', 'Morning notes');
		localStorage.setItem('btracker_custom_reminders', JSON.stringify([{ id: 'r1', text: 'Revise' }]));

		const state = normalizeState(legacySave());

		expect(state.starredFormulas).toEqual(['F=ma']);
		expect(state.examNotes).toBe('Bring geometry box');
		expect(state.customReminders).toEqual([{ id: 'r1', text: 'Revise' }]);
		expect(localStorage.getItem('btracker_starred_formulas')).toBeNull();
		expect(localStorage.getItem('btracker_test_day_notes')).toBeNull();
		expect(localStorage.getItem('btracker_exam_morning_notes')).toBeNull();
		expect(localStorage.getItem('btracker_custom_reminders')).toBeNull();
	});

	it('prefers saved values over legacy localStorage entries', () => {
		localStorage.setItem('btracker_starred_formulas', JSON.stringify(['legacy']));
		localStorage.setItem('btracker_test_day_notes', 'legacy note');

		const state = normalizeState(
			legacySave({ starredFormulas: ['saved'], examNotes: 'saved note' })
		);

		expect(state.starredFormulas).toEqual(['saved']);
		expect(state.examNotes).toBe('saved note');
		expect(localStorage.getItem('btracker_starred_formulas')).toBe('["legacy"]');
	});
});

describe('tombstones', () => {
	it('filters recently deleted records but revives expired tombstones', () => {
		const fresh = Date.now();
		const expired = fresh - TOMBSTONE_TTL_MS - 1_000;
		const saved = legacySave({
			todos: [
				{ id: 'a', text: 'keep', done: false, created: 1 },
				{ id: 'b', text: 'deleted', done: false, created: 1 },
				{ id: 'c', text: 'expired', done: false, created: 1 }
			] as never,
			deletedTodos: { b: fresh, c: expired },
			mistakes: [
				{ id: 'm1', subject: 'P' },
				{ id: 'm2', subject: 'P' },
				{ id: 'm3', subject: 'P' }
			] as never,
			deletedIds: { m2: fresh, m3: expired }
		});

		const state = normalizeState(saved);
		const ids = state.todos.map((todo) => todo.id);

		expect(ids).toContain('a');
		expect(ids).not.toContain('b');
		expect(ids).toContain('c');
		expect(state.deletedTodos).toEqual({ b: fresh });
		expect(state.deletedIds).toEqual({ m2: fresh });
		expect(state.mistakes.map((entry) => entry.id)).toEqual(['m1', 'm3']);
	});
});

describe('legacy field normalization', () => {
	it('rewrites cosmetic wallpaper paths and clears disabled wallpapers', () => {
		const state = normalizeState(
			legacySave({
				ui: {
					wallpaper: '/videos/god mode.mp4',
					cosmetics: { wallpaper: 'none' }
				} as never
			})
		);

		expect(state.ui.wallpaper).toBe('/videos/god-mode.mp4');
		expect(state.ui.cosmetics?.wallpaper).toBeUndefined();
	});

	it('normalizes the coaching name typo and generic coaching', () => {
		expect(normalizeState(legacySave({ coaching_name: 'Baktiwal Tutorials' })).coaching_name).toBe(
			'Bakliwal Tutorials'
		);
		expect(normalizeState(legacySave({ coaching_type: 'GENERIC', coaching_name: '  ' })).coaching_name).toBe(
			'Other'
		);
	});

	it('maps expanded mistake subjects back to canonical names', () => {
		const state = normalizeState(
			legacySave({
				mistakes: [
					{ id: 'm1', subject: 'phy' },
					{ id: 'm2', subject: 'chem' },
					{ id: 'm3', subject: 'maths' },
					{ id: 'm4', subject: 'Biology' }
				] as never
			})
		);

		expect(state.mistakes.map((entry) => entry.subject)).toEqual([
			'Physics',
			'Chemistry',
			'Maths',
			'Biology'
		]);
	});

	it('resets unknown dashboard layouts and restores missing default widgets', () => {
		const saved = legacySave({ ui: { dashboardLayout: 'bogus', widgets: [] } as never });

		const state = normalizeState(saved);
		const widgets = state.ui.widgets;

		expect(state.ui.dashboardLayout).toBe('default');
		expect(widgets).toHaveLength(DEFAULT_WIDGETS.length);
		expect(widgets.map((widget) => widget.order)).toEqual(widgets.map((_, index) => index));
		expect((state.ui as unknown as { v4_heatmap_layout?: boolean }).v4_heatmap_layout).toBe(true);
	});
});

describe('normalizeState idempotence', () => {
	it('returns an equivalent state when normalized twice', () => {
		const saved = legacySave({
			d: { 'P-1-I': [1, 1], M12PYQ: [1] },
			log: [[29_200_000, 30, 'study', null]],
			starredFormulas: ['F=ma'],
			onboarded: true
		});

		const once = normalizeState(saved);
		const twice = normalizeState(once);

		expect(twice).toEqual(once);
	});

	it('infers onboarding from saved evidence', () => {
		expect(normalizeState(legacySave()).onboarded).toBe(true);
		expect(normalizeState({}).onboarded).toBe(false);
	});
});

describe('bento studio migration', () => {
	it('migrates legacy widgets into ui.dashboard and mirrors back to ui.widgets', () => {
		const widgets = structuredClone(DEFAULT_WIDGETS);
		const state = normalizeState(legacySave({ ui: { widgets, studyFlowMode: 'all-features' } as never }));

		const dashboard = state.ui.dashboard!;
		const blocks = dashboard.tabs[0].sections[0].blocks;

		expect(dashboard.version).toBe(1);
		expect(blocks).toHaveLength(DEFAULT_WIDGETS.length);
		expect(blocks.map((block) => block.instanceId)).toContain('native:daily-progress');
		expect(state.ui.widgets).toHaveLength(DEFAULT_WIDGETS.length);
		expect(dashboard.customized).toBe(false);
	});

	it('marks a legacy layout that no longer matches the preset as customized', () => {
		const widgets = structuredClone(getWidgetsForStudyFlow('all-features'));
		widgets[0].span = widgets[0].span === 1 ? 2 : 1;

		const state = normalizeState(legacySave({ ui: { widgets, studyFlowMode: 'all-features' } as never }));

		expect(state.ui.dashboard?.customized).toBe(true);
	});

	it('preserves an existing dashboard document and appends missing widgets disabled', () => {
		const saved = createInitialTrackerState();
		const doc = createDashboardDoc([{ id: 'quote', enabled: true, order: 0, span: 1 }]);
		saved.ui.dashboard = { ...doc, updatedAt: 777, customized: true };
		delete (saved.ui as { widgets?: unknown }).widgets;

		const state = normalizeState(saved);
		const blocks = state.ui.dashboard!.tabs[0].sections[0].blocks;

		expect(state.ui.dashboard?.updatedAt).toBe(777);
		expect(state.ui.dashboard?.customized).toBe(true);
		expect(blocks.find((block) => block.type === 'quote')?.enabled).toBe(true);
		expect(blocks.filter((block) => block.type !== 'quote').every((block) => block.enabled === false)).toBe(true);
	});

	it('drops tombstoned dashboard blocks during normalization', () => {
		const saved = createInitialTrackerState();
		const doc = createDashboardDoc(DEFAULT_WIDGETS);
		saved.ui.dashboard = doc;
		saved.deletedIds = { 'native:quote': Date.now() };

		const state = normalizeState(saved);
		const types = state.ui.dashboard!.tabs[0].sections[0].blocks.map((block) => block.type);

		expect(types).not.toContain('quote');
		expect(state.ui.widgets.some((widget) => widget.id === 'quote')).toBe(false);
	});

	it('drops non-finite tombstone timestamps during normalization', () => {
		const saved = createInitialTrackerState();
		const now = Date.now();
		saved.deletedIds = { nan: Number.NaN, inf: Number.POSITIVE_INFINITY, ok: now };
		saved.deletedTodos = { nanTodo: Number.NaN, okTodo: now };

		const state = normalizeState(saved);

		expect(state.deletedIds?.nan).toBeUndefined();
		expect(state.deletedIds?.inf).toBeUndefined();
		expect(state.deletedIds?.ok).toBe(now);
		expect(state.deletedTodos?.nanTodo).toBeUndefined();
		expect(state.deletedTodos?.okTodo).toBe(now);
	});
});

describe('hydrateTracker', () => {
	it('adopts a persisted state and marks hydration ready', async () => {
		const saved = createInitialTrackerState();
		saved.meta.name = 'Hydrated';
		mocks.loadTrackerState.mockResolvedValue(saved);

		await hydrateTracker();

		expect(mocks.replaceTracker).toHaveBeenCalledTimes(1);
		const adopted = mocks.replaceTracker.mock.calls[0][0] as TrackerState;
		expect(adopted.meta.name).toBe('Hydrated');
		expect(mocks.replaceTracker.mock.calls[0][1]).toBe(true);
		expect(get(hydration)).toBe('ready');
	});

	it('marks hydration failed instead of throwing', async () => {
		mocks.loadTrackerState.mockRejectedValue(new Error('db unavailable'));

		await expect(hydrateTracker()).resolves.toBeUndefined();

		expect(mocks.replaceTracker).not.toHaveBeenCalled();
		expect(get(hydration)).toBe('error');
	});

	it('stays ready when there is nothing saved yet', async () => {
		mocks.loadTrackerState.mockResolvedValue(null);

		await hydrateTracker();

		expect(mocks.replaceTracker).not.toHaveBeenCalled();
		expect(get(hydration)).toBe('ready');
	});
});
