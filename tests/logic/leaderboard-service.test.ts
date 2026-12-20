import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const storage = new Map<string, string>();
const localStorageStub = {
	getItem: (k: string) => storage.get(k) ?? null,
	setItem: (k: string, v: string) => {
		storage.set(k, v);
	},
	removeItem: (k: string) => {
		storage.delete(k);
	},
	clear: () => {
		storage.clear();
	},
	key: (i: number) => Array.from(storage.keys())[i] ?? null,
	get length() {
		return storage.size;
	}
};

const rpcMock = vi.fn();
const getSessionMock = vi.fn(async () => ({ data: { session: { user: { id: 'user-1' } } }, error: null }));

vi.stubGlobal('localStorage', localStorageStub);
vi.stubGlobal('sessionStorage', localStorageStub);
vi.mock('$app/environment', () => ({ browser: true }));
vi.mock('$lib/services/supabase', () => ({
	supabaseConfigured: true,
	getSupabase: () => ({
		rpc: rpcMock,
		auth: {
			getSession: getSessionMock,
			onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } })
		}
	})
}));

describe('leaderboard service guards', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		storage.clear();
		getSessionMock.mockResolvedValue({ data: { session: { user: { id: 'user-1' } } }, error: null });
	});

	afterEach(async () => {
		const mod = await import('$lib/services/leaderboard');
		mod.resetLeaderboardOnSignOut();
	});

	it('rejects punctuation-only display names before calling RPC', async () => {
		const mod = await import('$lib/services/leaderboard');
		const res = await mod.updateLeaderboardProfile({ displayName: '!!!@@@' });
		expect(res.ok).toBe(false);
		expect(res.error).toMatch(/2–28/);
		expect(rpcMock).not.toHaveBeenCalled();
	});

	it('propagates { ok: false } returned from set_leaderboard_profile RPC', async () => {
		rpcMock.mockResolvedValueOnce({
			data: { ok: false, error: 'Display name invalid.' },
			error: null
		});
		const mod = await import('$lib/services/leaderboard');
		const res = await mod.updateLeaderboardProfile({ displayName: 'ValidName' });
		expect(res.ok).toBe(false);
		expect(res.error).toBe('Display name invalid.');
	});

	it('closes orphaned server session when Stop fires before start_focus_session resolves', async () => {
		let resolveStart!: (val: { data: { session_id: string }; error: null }) => void;
		let markStarted!: () => void;
		const startedPromise = new Promise<void>((r) => {
			markStarted = r;
		});
		rpcMock.mockImplementation((name: string) => {
			if (name === 'start_focus_session') {
				markStarted();
				return new Promise((resolve) => {
					resolveStart = resolve;
				});
			}
			return Promise.resolve({ data: { ok: true, verified_mins: 0, cap_hit: false }, error: null });
		});

		const mod = await import('$lib/services/leaderboard');
		const startPromise = mod.beginVerifiedFocusSession('P', 'pomodoro');
		await startedPromise;
		await mod.endVerifiedFocusSession();
		resolveStart({ data: { session_id: 'orphan-123' }, error: null });
		await startPromise;
		await Promise.resolve();

		expect(rpcMock).toHaveBeenCalledWith('end_focus_session', { p_session_id: 'orphan-123' });
		expect(localStorageStub.getItem('btracker_active_verified_session_v1')).toBeNull();
	});

	it('clears persisted session on sign-out', async () => {
		rpcMock.mockResolvedValueOnce({
			data: { session_id: 'sess-1', today_verified_mins: 20, cap_remaining_mins: 580 },
			error: null
		});
		const mod = await import('$lib/services/leaderboard');
		await mod.beginVerifiedFocusSession('C', 'stopwatch');
		expect(localStorageStub.getItem('btracker_active_verified_session_v1')).toContain('sess-1');

		mod.resetLeaderboardOnSignOut();
		expect(localStorageStub.getItem('btracker_active_verified_session_v1')).toBeNull();
		expect(mod.getVerifiedSessionCapStatus()).toBeNull();
	});
});
