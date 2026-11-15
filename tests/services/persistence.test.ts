import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createInitialTrackerState } from '$lib/state/defaults';
import { TOMBSTONE_TTL_MS } from '$lib/state/dates';
import type { StudySession, TrackerState } from '$lib/types/tracker';

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));

const DB_NAME = 'btracker-next';
const DB_VERSION = 4;
const EMERGENCY_DB = 'btracker_idb_store';
const FALLBACK_KEY = 'btracker_fallback_state';
const RECOVERY_KEY = 'btracker_recovery_snapshot';

type Persistence = typeof import('$lib/services/persistence');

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

function installBrowserGlobals() {
	const storage = memoryStorage();
	Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true, writable: true });
	Object.defineProperty(globalThis, 'window', { value: {}, configurable: true, writable: true });
}

function openDb(name: string, version: number, upgrade: (db: IDBDatabase) => void): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(name, version);
		request.onupgradeneeded = () => upgrade(request.result);
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

async function clearDatabases() {
	try {
		const db = await openDb(DB_NAME, DB_VERSION, (fresh) => {
			if (!fresh.objectStoreNames.contains('documents')) fresh.createObjectStore('documents');
			if (!fresh.objectStoreNames.contains('snapshots')) fresh.createObjectStore('snapshots', { keyPath: 'id' });
			if (!fresh.objectStoreNames.contains('recovery')) fresh.createObjectStore('recovery');
			if (!fresh.objectStoreNames.contains('btracker_offline_outbox')) {
				fresh.createObjectStore('btracker_offline_outbox', { keyPath: 'id', autoIncrement: true });
			}
		});
		const names = [...db.objectStoreNames];
		await new Promise<void>((resolve) => {
			const tx = db.transaction(names, 'readwrite');
			for (const name of names) tx.objectStore(name).clear();
			tx.oncomplete = () => resolve();
			tx.onerror = () => resolve();
		});
		db.close();
	} catch {}

	try {
		const db = await openDb(EMERGENCY_DB, 1, (fresh) => {
			if (!fresh.objectStoreNames.contains('state')) fresh.createObjectStore('state');
		});
		await new Promise<void>((resolve) => {
			const tx = db.transaction('state', 'readwrite');
			tx.objectStore('state').clear();
			tx.oncomplete = () => resolve();
			tx.onerror = () => resolve();
		});
		db.close();
	} catch {}
}

async function freshPersistence(): Promise<Persistence> {
	vi.resetModules();
	return import('$lib/services/persistence');
}

function stateWithName(name: string): TrackerState {
	const state = createInitialTrackerState();
	state.meta.name = name;
	return state;
}

function sessionOn(dayKey: string, minutes: number): StudySession {
	return [new Date(`${dayKey}T12:00:00`).getTime() / 60000, minutes, 'study', null];
}

function failStores(...names: string[]) {
	const original = IDBDatabase.prototype.transaction;
	return vi
		.spyOn(IDBDatabase.prototype, 'transaction')
		.mockImplementation(function (
			this: IDBDatabase,
			storeNames: string | Iterable<string>,
			mode?: IDBTransactionMode,
			options?: IDBTransactionOptions
		) {
			const requested = typeof storeNames === 'string' ? [storeNames] : [...storeNames];
			if (requested.some((name) => names.includes(name))) {
				throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
			}
			return original.call(this, storeNames as string[], mode, options);
		} as never);
}

beforeEach(async () => {
	installBrowserGlobals();
	invokeMock.mockReset();
	delete (globalThis as { window?: { __TAURI_INTERNALS__?: unknown } }).window?.__TAURI_INTERNALS__;
	await clearDatabases();
});

afterEach(() => {
	vi.useRealTimers();
});

describe('primary document store', () => {
	it('round-trips state through IndexedDB', async () => {
		const persistence = await freshPersistence();
		await persistence.saveTrackerState(stateWithName('Primary'));

		const loaded = await persistence.loadTrackerState();
		expect(loaded?.meta.name).toBe('Primary');
	});

	it('falls back to the localStorage mirror when IndexedDB reads fail', async () => {
		const persistence = await freshPersistence();
		localStorage.setItem(FALLBACK_KEY, JSON.stringify(stateWithName('Mirror')));
		failStores('documents');

		const loaded = await persistence.loadTrackerState();
		expect(loaded?.meta.name).toBe('Mirror');
	});

	it('ignores corrupt fallback JSON instead of rejecting', async () => {
		const persistence = await freshPersistence();
		localStorage.setItem(FALLBACK_KEY, '{"meta":');
		failStores('documents');

		await expect(persistence.loadTrackerState()).resolves.toBeNull();
	});
});

describe('quota recovery', () => {
	it('writes the localStorage fallback when the primary store rejects a save', async () => {
		const persistence = await freshPersistence();
		const state = stateWithName('Quota Fallback');
		failStores('documents');

		await expect(persistence.saveTrackerState(state)).resolves.toBeUndefined();

		const raw = localStorage.getItem(FALLBACK_KEY);
		expect(raw).toBeTruthy();
		expect(JSON.parse(raw!).meta.name).toBe('Quota Fallback');
	});

	it('mirrors into the emergency database when localStorage is also full', async () => {
		const persistence = await freshPersistence();
		const state = stateWithName('Emergency Mirror');
		failStores('documents');
		vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
			throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
		});

		await persistence.saveTrackerState(state);

		expect(persistence.consumeStorageNotice()).toContain('local archive');
		const loaded = await persistence.loadTrackerState();
		expect(loaded?.meta.name).toBe('Emergency Mirror');
	});

	it('reports a hard failure when no store accepts the write', async () => {
		const persistence = await freshPersistence();
		failStores('documents', 'state');
		vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
			throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
		});

		await persistence.saveTrackerState(stateWithName('Lost'));

		expect(persistence.consumeStorageNotice()).toContain('could not save locally');
	});
});

describe('Tauri bridge', () => {
	it('uses the native command when Tauri is present', async () => {
		const persistence = await freshPersistence();
		(globalThis as { window: { __TAURI_INTERNALS__?: unknown } }).window.__TAURI_INTERNALS__ = {};
		const native = stateWithName('Native');
		invokeMock.mockResolvedValueOnce(native);

		await expect(persistence.loadTrackerState()).resolves.toBe(native);
		expect(invokeMock).toHaveBeenCalledWith('load_state');
	});

	it('falls back to browser storage when the native command fails', async () => {
		const persistence = await freshPersistence();
		(globalThis as { window: { __TAURI_INTERNALS__?: unknown } }).window.__TAURI_INTERNALS__ = {};
		invokeMock.mockRejectedValue(new Error('command crashed'));

		await persistence.saveTrackerState(stateWithName('After Crash'));
		delete (globalThis as { window: { __TAURI_INTERNALS__?: unknown } }).window.__TAURI_INTERNALS__;

		const loaded = await persistence.loadTrackerState();
		expect(loaded?.meta.name).toBe('After Crash');
	});
});

describe('snapshot vault', () => {
	it('keeps the newest 15 snapshots and never lists full state', async () => {
		const persistence = await freshPersistence();
		let clock = Date.now();
		vi.spyOn(Date, 'now').mockImplementation(() => (clock += 1000));
		for (let index = 0; index < 17; index++) {
			const state = stateWithName(`Snapshot ${index}`);
			state.d['P-1-I'] = [index & 1];
			await persistence.takeSnapshot(state, `snap-${index}`);
		}
		await new Promise((resolve) => setTimeout(resolve, 0));

		const snapshots = await persistence.listSnapshots();
		expect(snapshots).toHaveLength(15);
		expect(snapshots.every((snap) => !('state' in snap))).toBe(true);
		expect(snapshots[0].label).toBe('snap-16');
	});

	it('restores and deletes a snapshot by id', async () => {
		const persistence = await freshPersistence();
		const snap = await persistence.takeSnapshot(stateWithName('Restorable'), 'manual');

		const restored = await persistence.restoreSnapshot(snap.id);
		expect(restored?.meta.name).toBe('Restorable');

		await persistence.deleteSnapshot(snap.id);
		expect(await persistence.listSnapshots()).toHaveLength(0);
	});
});

describe('recovery snapshot', () => {
	it('stores state before a destructive action and clears it afterwards', async () => {
		const persistence = await freshPersistence();
		const state = stateWithName('Pre-Reset');
		state.d['P-1-I'] = [1];

		expect(await persistence.captureRecoverySnapshot(state, 'reset')).toBe(true);
		const meta = await persistence.getRecoverySnapshotMeta();
		expect(meta?.reason).toBe('reset');
		expect(meta?.questionCount).toBe(1);

		const restored = await persistence.loadRecoverySnapshot();
		expect(restored?.meta.name).toBe('Pre-Reset');

		await persistence.clearRecoverySnapshot();
		expect(await persistence.loadRecoverySnapshot()).toBeNull();
		expect(await persistence.getRecoverySnapshotMeta()).toBeNull();
	});

	it('still records discoverable metadata when the database write fails', async () => {
		const persistence = await freshPersistence();
		failStores('recovery');

		expect(await persistence.captureRecoverySnapshot(stateWithName('No DB'), 'import')).toBe(false);
		const meta = await persistence.getRecoverySnapshotMeta();
		expect(meta?.reason).toBe('import');
		expect(meta?.storedIn).toBe('indexedDB');
		expect(localStorage.getItem(RECOVERY_KEY)).toBeTruthy();
	});
});

describe('pruneForStorage', () => {
	it('drops only aged or superseded records', async () => {
		const persistence = await freshPersistence();
		const state = createInitialTrackerState();
		state.log = [sessionOn('2024-01-01', 60), sessionOn('2026-05-20', 60)];
		state.stat = { '2024-01-01': { P: 5 }, '2026-05-20': { P: 7 } };
		state.rev.dailyHeatmap = {
			'2024-01-01': { revisedCount: 2, totalTimeMinutes: 5 },
			'2026-05-20': { revisedCount: 3, totalTimeMinutes: 8 }
		};
		state.deletedIds = { old: Date.now() - TOMBSTONE_TTL_MS - 1, fresh: Date.now() };
		state.deletedTodos = { old: Date.now() - TOMBSTONE_TTL_MS - 1 };
		state.customReminders = [
			{ id: 'dismissed-old', dismissed: true, updatedAt: Date.now() - 40 * 86_400_000 },
			{ id: 'dismissed-fresh', dismissed: true, updatedAt: Date.now() },
			{ id: 'active-old', dismissed: false, updatedAt: Date.now() - 40 * 86_400_000 }
		] as never;

		const { state: pruned, pruned: didPrune } = persistence.pruneForStorage(state);

		expect(didPrune).toBe(true);
		expect(pruned.log).toHaveLength(1);
		expect(pruned.stat).toEqual({ '2026-05-20': { P: 7 } });
		expect(pruned.rev.dailyHeatmap).toEqual({
			'2026-05-20': { revisedCount: 3, totalTimeMinutes: 8 }
		});
		expect(pruned.deletedIds).toEqual({ fresh: state.deletedIds.fresh });
		expect(pruned.deletedTodos).toEqual({});
		expect(pruned.customReminders?.map((reminder) => reminder.id)).toEqual([
			'dismissed-fresh',
			'active-old'
		]);
	});

	it('leaves a current state untouched', async () => {
		const persistence = await freshPersistence();
		const state = createInitialTrackerState();
		state.log = [sessionOn('2026-05-20', 60)];
		state.stat = { '2026-05-20': { P: 7 } };

		const { pruned } = persistence.pruneForStorage(state);
		expect(pruned).toBe(false);
	});
});

describe('offline outbox', () => {
	it('replays queued mutations in FIFO order and removes them', async () => {
		const persistence = await freshPersistence();
		const seen: string[] = [];
		persistence.setOfflineOutboxExecutor(async (action) => {
			seen.push(action);
		});

		await persistence.enqueueOfflineMutation('first', { n: 1 });
		await persistence.enqueueOfflineMutation('second', { n: 2 });
		await persistence.enqueueOfflineMutation('third', { n: 3 });
		expect(await persistence.getOutboxCount()).toBe(3);

		await expect(persistence.drainOfflineOutbox()).resolves.toEqual({ processed: 3, errors: 0 });
		expect(seen).toEqual(['first', 'second', 'third']);
		expect(await persistence.getOutboxCount()).toBe(0);
	});

	it('keeps every entry, in order, when the network is still down', async () => {
		const persistence = await freshPersistence();
		persistence.setOfflineOutboxExecutor(async () => {
			throw new TypeError('Failed to fetch');
		});
		await persistence.enqueueOfflineMutation('first', {});
		await persistence.enqueueOfflineMutation('second', {});

		const result = await persistence.drainOfflineOutbox();

		expect(result).toEqual({ processed: 0, errors: 1 });
		expect(await persistence.getOutboxCount()).toBe(2);
	}, 10_000);

	it('drops a permanently failing mutation so the queue cannot wedge', async () => {
		const persistence = await freshPersistence();
		const seen: string[] = [];
		persistence.setOfflineOutboxExecutor(async (action) => {
			seen.push(action);
			if (action === 'bad') throw new Error('invalid row');
		});
		await persistence.enqueueOfflineMutation('bad', {});
		await persistence.enqueueOfflineMutation('good', {});

		const result = await persistence.drainOfflineOutbox();

		expect(result).toEqual({ processed: 1, errors: 1 });
		expect(seen).toEqual(['bad', 'bad', 'bad', 'good']);
		expect(await persistence.getOutboxCount()).toBe(0);
	}, 10_000);
});
