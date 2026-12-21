import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import {
	flushPush,
	holdEditingDashboard,
	mergeTrackerStates,
	startSync,
	stopSync
} from '$lib/services/sync';
import { syncStatus } from '$lib/stores/auth';
import { createInitialTrackerState } from '$lib/state/defaults';
import type { TrackerState } from '$lib/types/tracker';
import type { Writable } from 'svelte/store';

const mocks = vi.hoisted(() => ({
	pullState: vi.fn(),
	pushState: vi.fn(),
	saveTrackerState: vi.fn(),
	loadTrackerState: vi.fn(),
	drainOfflineOutbox: vi.fn(),
	enqueueOfflineMutation: vi.fn(),
	getOutboxCount: vi.fn(),
	setOfflineOutboxExecutor: vi.fn(),
	initAuth: vi.fn(),
	teardownAuth: vi.fn(),
	replaceTracker: vi.fn(),
	setCloudSink: vi.fn(),
	triggerToast: vi.fn(),
	trackerStore: null as unknown as Writable<TrackerState>,
	onSignIn: null as null | ((userId: string) => Promise<void>)
}));

vi.mock('$lib/services/cloud', () => ({
	pullState: mocks.pullState,
	pushState: mocks.pushState
}));

vi.mock('$lib/services/supabase', () => ({ supabaseConfigured: true }));

vi.mock('$lib/services/persistence', () => ({
	loadTrackerState: mocks.loadTrackerState,
	saveTrackerState: mocks.saveTrackerState,
	drainOfflineOutbox: mocks.drainOfflineOutbox,
	enqueueOfflineMutation: mocks.enqueueOfflineMutation,
	getOutboxCount: mocks.getOutboxCount,
	setOfflineOutboxExecutor: mocks.setOfflineOutboxExecutor
}));

vi.mock('$lib/stores/auth', async () => {
	const { writable } = await import('svelte/store');
	return {
		authReady: writable(true),
		syncStatus: writable('idle'),
		initAuth: mocks.initAuth,
		teardownAuth: mocks.teardownAuth
	};
});

vi.mock('$lib/stores/tracker', async () => {
	const { writable } = await import('svelte/store');
	mocks.trackerStore = writable({} as TrackerState);
	return {
		tracker: mocks.trackerStore,
		hydration: writable('ready'),
		customizingHome: writable(false),
		replaceTracker: mocks.replaceTracker,
		setCloudSink: mocks.setCloudSink,
		triggerToast: mocks.triggerToast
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

function makeState(name: string, savedAt: string): TrackerState {
	const state = createInitialTrackerState();
	state.meta.name = name;
	state.savedAt = savedAt;
	return state;
}

async function signIn(userId: string) {
	expect(mocks.onSignIn).toBeTypeOf('function');
	await mocks.onSignIn!(userId);
}

function cloudSink() {
	return mocks.setCloudSink.mock.calls.at(-1)?.[0] as ((state: TrackerState, merged?: boolean) => void) | null;
}

function outboxExecutor() {
	return mocks.setOfflineOutboxExecutor.mock.calls.at(-1)?.[0] as
		| ((action: string, payload: unknown) => Promise<void>)
		| null;
}

beforeEach(() => {
	for (const mock of Object.values(mocks)) {
		if (typeof mock === 'function' && 'mockReset' in mock) mock.mockReset();
	}
	mocks.onSignIn = null;
	mocks.getOutboxCount.mockResolvedValue(0);
	mocks.saveTrackerState.mockResolvedValue(undefined);
	mocks.enqueueOfflineMutation.mockResolvedValue(true);
	mocks.drainOfflineOutbox.mockResolvedValue({ processed: 0, errors: 0 });
	mocks.initAuth.mockImplementation((callback: (userId: string) => Promise<void>) => {
		mocks.onSignIn = callback;
	});
	mocks.trackerStore.set({ ...createInitialTrackerState(), savedAt: '' } as TrackerState);

	Object.defineProperty(globalThis, 'localStorage', {
		value: memoryStorage(),
		configurable: true,
		writable: true
	});
	Object.defineProperty(globalThis, 'window', {
		value: { addEventListener: vi.fn(), removeEventListener: vi.fn() },
		configurable: true,
		writable: true
	});
	syncStatus.set('idle');
});

afterEach(() => {
	stopSync();
	vi.useRealTimers();
});

describe('startSync wiring', () => {
	it('installs the cloud sink, outbox executor and auth callback once', () => {
		startSync();
		startSync();

		expect(mocks.initAuth).toHaveBeenCalledTimes(1);
		expect(cloudSink()).toBeTypeOf('function');
		expect(outboxExecutor()).toBeTypeOf('function');
		expect(mocks.getOutboxCount).toHaveBeenCalled();
	});

	it('tears every listener and sink down on stop', () => {
		startSync();
		stopSync();

		expect(mocks.setCloudSink).toHaveBeenLastCalledWith(null);
		expect(mocks.setOfflineOutboxExecutor).toHaveBeenLastCalledWith(null);
		expect(mocks.teardownAuth).toHaveBeenCalledTimes(1);
		const windowMock = globalThis.window as unknown as { removeEventListener: ReturnType<typeof vi.fn> };
		expect(windowMock.removeEventListener).toHaveBeenCalled();
	});
});

describe('onSignIn', () => {
	it('merges local and cloud records, adopts the result and pushes the union', async () => {
		startSync();
		const local = makeState('Local', '2026-05-20T10:00:00.000Z');
		local.stat = { '2026-05-19': { P: 3 } };
		const cloud = makeState('Cloud', '2026-05-20T11:00:00.000Z');
		cloud.stat = { '2026-05-20': { P: 4 } };
		mocks.trackerStore.set(local);
		mocks.pullState.mockResolvedValue(cloud);
		mocks.pushState.mockResolvedValue(undefined);

		await signIn('user-1');

		const adopted = mocks.replaceTracker.mock.calls.at(-1)?.[0] as TrackerState;
		expect(adopted.meta.name).toBe('Cloud');
		expect(adopted.stat).toEqual({
			'2026-05-19': { P: 3 },
			'2026-05-20': { P: 4 }
		});
		expect(mocks.replaceTracker).toHaveBeenLastCalledWith(expect.any(Object), true);
		expect(mocks.pushState).toHaveBeenCalledWith(
			'user-1',
			expect.objectContaining({
				stat: { '2026-05-19': { P: 3 }, '2026-05-20': { P: 4 } }
			})
		);
		expect(get(syncStatus)).toBe('synced');
	});

	it('never merges the previous account into a newly signed-in account', async () => {
		localStorage.setItem('btracker_last_auth_user_id', 'old-user');
		startSync();
		const local = makeState('Old Account', '2026-05-20T09:00:00.000Z');
		local.stat = { '2026-05-18': { P: 99 } };
		const cloud = makeState('New Account', '2026-05-20T11:00:00.000Z');
		cloud.stat = { '2026-05-20': { P: 4 } };
		mocks.trackerStore.set(local);
		mocks.pullState.mockResolvedValue(cloud);

		await signIn('new-user');

		const adopted = mocks.replaceTracker.mock.calls.at(-1)?.[0] as TrackerState;
		expect(adopted.meta.name).toBe('New Account');
		expect(adopted.stat).toEqual({ '2026-05-20': { P: 4 } });
		expect(mocks.pushState).not.toHaveBeenCalled();
		expect(localStorage.getItem('btracker_last_auth_user_id')).toBe('new-user');
	});

	it('starts an empty tracker for a new account with no cloud data', async () => {
		localStorage.setItem('btracker_last_auth_user_id', 'old-user');
		startSync();
		mocks.trackerStore.set(makeState('Old Account', '2026-05-20T09:00:00.000Z'));
		mocks.pullState.mockResolvedValue(null);

		await signIn('new-user');

		const adopted = mocks.replaceTracker.mock.calls.at(-1)?.[0] as TrackerState;
		expect(adopted.meta.name).not.toBe('Old Account');
		expect(mocks.pushState).not.toHaveBeenCalled();
	});

	it('queues the current state offline when the pull fails on the network', async () => {
		startSync();
		const local = makeState('Offline', '2026-05-20T10:00:00.000Z');
		mocks.trackerStore.set(local);
		mocks.pullState.mockRejectedValue(new TypeError('Failed to fetch'));
		mocks.getOutboxCount.mockResolvedValue(1);

		await signIn('user-1');

		expect(mocks.enqueueOfflineMutation).toHaveBeenCalledWith('pushState', {
			userId: 'user-1',
			state: local
		});
		expect(mocks.triggerToast).toHaveBeenCalledWith('Saved offline. Will sync when back online.');
		expect(get(syncStatus)).toBe('offline');
	});

	it('does not claim an offline save when the queue write fails', async () => {
		startSync();
		mocks.trackerStore.set(makeState('Offline', '2026-05-20T10:00:00.000Z'));
		mocks.pullState.mockRejectedValue(new TypeError('Failed to fetch'));
		mocks.enqueueOfflineMutation.mockResolvedValue(false);

		await signIn('user-1');

		expect(mocks.enqueueOfflineMutation).toHaveBeenCalled();
		expect(mocks.triggerToast).not.toHaveBeenCalledWith('Saved offline. Will sync when back online.');
		expect(get(syncStatus)).toBe('offline');
	});

	it('drains the offline outbox on sign-in so reloads replay queued writes', async () => {
		startSync();
		await signIn('user-1');
		expect(mocks.drainOfflineOutbox).toHaveBeenCalled();
	});
});

describe('cloud sink', () => {
	it('debounces pushes and merges cloud-only records before writing', async () => {
		startSync();
		mocks.trackerStore.set({ ...createInitialTrackerState(), savedAt: '' } as TrackerState);
		await signIn('user-1');
		mocks.replaceTracker.mockClear();
		mocks.saveTrackerState.mockClear();
		mocks.pushState.mockClear();

		const local = makeState('Local', '2026-05-20T10:00:00.000Z');
		local.log = [[29_200_000, 60, 'study', null]];
		const cloud = makeState('Cloud', '2026-05-20T11:00:00.000Z');
		cloud.log = [[29_200_000, 60, 'study', null], [29_200_060, 30, 'study', null]];
		mocks.pullState.mockResolvedValue(cloud);
		mocks.pushState.mockResolvedValue(undefined);

		vi.useFakeTimers();
		cloudSink()!(local);
		cloudSink()!(local);
		await vi.advanceTimersByTimeAsync(800);

		expect(mocks.pushState).toHaveBeenCalledTimes(1);
		expect(mocks.replaceTracker).toHaveBeenCalledWith(expect.any(Object), false);
		expect(mocks.saveTrackerState).toHaveBeenCalledTimes(1);
		const pushed = mocks.pushState.mock.calls[0][1] as TrackerState;
		expect(pushed.log).toHaveLength(2);
		expect(get(syncStatus)).toBe('synced');
	});

	it('queues the mutation when the debounced push fails offline', async () => {
		startSync();
		mocks.trackerStore.set({ ...createInitialTrackerState(), savedAt: '' } as TrackerState);
		await signIn('user-1');
		const local = makeState('Offline Push', '2026-05-20T10:00:00.000Z');
		mocks.pullState.mockResolvedValue(null);
		mocks.pushState.mockRejectedValue(new TypeError('Failed to fetch'));

		vi.useFakeTimers();
		cloudSink()!(local);
		await vi.advanceTimersByTimeAsync(800);

		expect(mocks.enqueueOfflineMutation).toHaveBeenCalledWith('pushState', {
			userId: 'user-1',
			state: local
		});
		expect(get(syncStatus)).toBe('offline');
	});
});

describe('offline executor', () => {
	it('refuses mutations queued by a different account', async () => {
		startSync();
		await signIn('user-1');

		await expect(outboxExecutor()!('pushState', { userId: 'user-2' })).rejects.toThrow(
			'different signed-in user'
		);
		expect(mocks.pushState).not.toHaveBeenCalled();
	});

	it('replays a same-user mutation through the merge path', async () => {
		startSync();
		mocks.trackerStore.set(makeState('Replay', '2026-05-20T10:00:00.000Z'));
		mocks.pullState.mockResolvedValue(null);
		await signIn('user-1');
		mocks.pushState.mockClear();

		await outboxExecutor()!('pushState', { userId: 'user-1' });

		expect(mocks.pushState).toHaveBeenCalledWith('user-1', expect.objectContaining({ meta: expect.objectContaining({ name: 'Replay' }) }));
	});
});

describe('flushPush', () => {
	it('queues offline when an immediate flush cannot reach the cloud', async () => {
		startSync();
		const local = makeState('Flush', '2026-05-20T10:00:00.000Z');
		mocks.trackerStore.set(local);
		await signIn('user-1');
		mocks.pullState.mockResolvedValue(null);
		mocks.pushState.mockRejectedValue(new TypeError('Failed to fetch'));

		await flushPush();

		expect(mocks.enqueueOfflineMutation).toHaveBeenCalledWith('pushState', {
			userId: 'user-1',
			state: local
		});
		expect(get(syncStatus)).toBe('offline');
	});
});

describe('holdEditingDashboard', () => {
	function states(localUpdatedAt: number, cloudUpdatedAt: number) {
		const local = makeState('Local', '2026-05-20T10:00:00.000Z');
		const cloud = makeState('Cloud', '2026-05-20T11:00:00.000Z');
		local.ui.dashboard!.updatedAt = localUpdatedAt;
		cloud.ui.dashboard!.updatedAt = cloudUpdatedAt;
		const merged: TrackerState = {
			...local,
			meta: { ...cloud.meta },
			ui: { ...local.ui, dashboard: cloud.ui.dashboard }
		};
		return { local, cloud, merged };
	}

	it('keeps the local dashboard and exposes the remote copy while editing', () => {
		const { local, cloud, merged } = states(100, 200);
		const guarded = holdEditingDashboard(local, cloud, merged, true);

		expect(guarded.merged.ui.dashboard).toBe(local.ui.dashboard);
		expect(guarded.remote).toBe(cloud.ui.dashboard);
		expect(guarded.merged.meta.name).toBe('Cloud');
	});

	it('lets the newer remote dashboard through when the user is not editing', () => {
		const { local, cloud, merged } = states(100, 200);
		const guarded = holdEditingDashboard(local, cloud, merged, false);

		expect(guarded.merged).toBe(merged);
		expect(guarded.remote).toBeNull();
	});

	it('ignores a remote dashboard that is not newer than the local one', () => {
		const { local, cloud, merged } = states(300, 200);
		const guarded = holdEditingDashboard(local, cloud, merged, true);

		expect(guarded.merged).toBe(merged);
		expect(guarded.remote).toBeNull();
	});
});

describe('streakFreezes merge regression', () => {
	it('preserves the latest lastRevisionFreezeDay across devices', () => {
		const local = makeState('Local', '2026-12-21T10:00:00.000Z');
		const cloud = makeState('Cloud', '2026-12-21T11:00:00.000Z');
		local.streakFreezes = { available: 3, usedDates: [], lastRevisionFreezeDay: '2026-12-21' };
		cloud.streakFreezes = { available: 2, usedDates: [], lastRevisionFreezeDay: '2026-12-20' };

		const merged = mergeTrackerStates(local, cloud);
		expect(merged.streakFreezes?.lastRevisionFreezeDay).toBe('2026-12-21');
	});
});
