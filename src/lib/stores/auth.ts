import { browser } from '$app/environment';
import { getSupabase, supabaseConfigured } from '$lib/services/supabase';
import type { Session } from '@supabase/supabase-js';
import { derived, get, writable } from 'svelte/store';

export interface AuthUser { id: string; email: string; name: string; avatar: string | null }
export type SyncStatus = 'off' | 'idle' | 'pulling' | 'pushing' | 'synced' | 'offline' | 'error';

export const authConfigured = writable(supabaseConfigured);
export const authReady = writable(false);
/** True once supabase-js has restored (or ruled out) a persisted session. */
export const sessionResolved = writable(!supabaseConfigured);
export const currentUser = writable<AuthUser | null>(null);
export const syncStatus = writable<SyncStatus>('off');
export const hasSkippedLogin = writable(false);

const SKIP_LOGIN_KEY = 'btracker_skip_login';
const LEGACY_SKIP_LOGIN_KEY = 'btracker:skip-login';

type SignInHandler = (userId: string) => Promise<void> | void;

let onSignIn: SignInHandler | null = null;
let onSignOut: (() => void) | null = null;
let unsubscribeAuthState: (() => void) | null = null;
let sessionResolutionStarted = false;
let lastSignInUserId: string | null = null;

/** Map a Supabase session onto the app's user shape (profile lives in user_metadata for Google). */
function userFromSession(session: Session | null): AuthUser | null {
	const user = session?.user;
	if (!user) return null;
	const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
	const email = typeof user.email === 'string' ? user.email : '';
	const name =
		(typeof meta.full_name === 'string' && meta.full_name) ||
		(typeof meta.name === 'string' && meta.name) ||
		email.split('@')[0] ||
		'Student';
	const avatar =
		(typeof meta.avatar_url === 'string' && meta.avatar_url) ||
		(typeof meta.picture === 'string' && meta.picture) ||
		null;
	return { id: user.id, email, name, avatar };
}

/**
 * Synchronously read a persisted Supabase session from localStorage on boot so
 * signed-in browsers (including Safari) route straight to Home with zero flash.
 */
function readStoredSupabaseUser(): AuthUser | null {
	if (!browser || !supabaseConfigured) return null;
	try {
		const candidates: string[] = [];
		const supaUrl = (import.meta.env.PUBLIC_SUPABASE_URL ?? '').trim();
		if (supaUrl) {
			try {
				const ref = new URL(supaUrl).hostname.split('.')[0];
				if (ref) candidates.push(`sb-${ref}-auth-token`);
			} catch {}
		}
		for (let i = 0; i < localStorage.length; i++) {
			const key = localStorage.key(i);
			if (key && /^sb-.*-auth-token$/.test(key) && !candidates.includes(key)) {
				candidates.push(key);
			}
		}
		for (const key of candidates) {
			const raw = localStorage.getItem(key);
			if (!raw) continue;
			const parsed = JSON.parse(raw) as {
				expires_at?: number;
				user?: Session['user'];
				currentSession?: { expires_at?: number; user?: Session['user'] };
			} | null;
			const expiresAt = parsed?.expires_at ?? parsed?.currentSession?.expires_at;
			if (typeof expiresAt === 'number' && expiresAt * 1000 <= Date.now()) continue;
			const rawUser = parsed?.user ?? parsed?.currentSession?.user;
			if (rawUser?.id) {
				return userFromSession({ user: rawUser } as Session);
			}
		}
	} catch {}
	return null;
}

function notifySignIn(userId: string) {
	if (!onSignIn || lastSignInUserId === userId) return;
	lastSignInUserId = userId;
	void onSignIn(userId);
}

function resolvePersistedSession() {
	if (!browser || sessionResolutionStarted) return;
	const sb = getSupabase();
	if (!sb) {
		sessionResolved.set(true);
		return;
	}
	sessionResolutionStarted = true;

	// Restore a persisted session with a generous 4s safety timeout; if getSession()
	// resolves after the timeout on a slow connection, still apply the restored user.
	let timedOut = false;
	const timeoutId = setTimeout(() => {
		timedOut = true;
		sessionResolved.set(true);
	}, 4000);

	void sb.auth
		.getSession()
		.then(({ data, error }) => {
			clearTimeout(timeoutId);
			const user = userFromSession(data?.session);
			if (user) {
				hasSkippedLogin.set(false);
				currentUser.set(user);
				notifySignIn(user.id);
			} else if (!error && !data?.session && get(currentUser) !== null) {
				// Supabase explicitly confirmed the stored session is gone/revoked.
				lastSignInUserId = null;
				currentUser.set(null);
				onSignOut?.();
			}
		})
		.catch(() => {
			clearTimeout(timeoutId);
		})
		.finally(() => {
			if (!timedOut) sessionResolved.set(true);
		});

	if (!unsubscribeAuthState) {
		const { data } = sb.auth.onAuthStateChange((event, session) => {
			if (event === 'SIGNED_OUT') {
				hasSkippedLogin.set(false);
				lastSignInUserId = null;
				currentUser.set(null);
				onSignOut?.();
				return;
			}
			if (!session) return;
			const user = userFromSession(session);
			if (!user) return;
			hasSkippedLogin.set(false);
			const isNewUser = get(currentUser)?.id !== user.id;
			currentUser.set(user);
			// Only notify the sync layer for genuine sign-ins, not background token refreshes.
			if (isNewUser && event !== 'TOKEN_REFRESHED') notifySignIn(user.id);
		});
		unsubscribeAuthState = () => data.subscription.unsubscribe();
	}
}

if (browser) {
	authConfigured.set(supabaseConfigured);
	syncStatus.set(supabaseConfigured ? 'idle' : 'off');
	authReady.set(true);

	const storedUser = readStoredSupabaseUser();
	if (storedUser) {
		currentUser.set(storedUser);
		hasSkippedLogin.set(false);
		sessionResolved.set(true);
	} else {
		// Guests should survive a reload without re-skipping, but only for this tab session.
		try {
			hasSkippedLogin.set(
				(sessionStorage.getItem(SKIP_LOGIN_KEY) ?? sessionStorage.getItem(LEGACY_SKIP_LOGIN_KEY)) === '1'
			);
		} catch {}
	}
	hasSkippedLogin.subscribe((skipped) => {
		try {
			if (skipped) sessionStorage.setItem(SKIP_LOGIN_KEY, '1');
			else sessionStorage.removeItem(SKIP_LOGIN_KEY);
		} catch {}
	});

	if (supabaseConfigured) {
		resolvePersistedSession();
	} else {
		sessionResolved.set(true);
	}
}

export const initials = derived(currentUser, ($user) =>
	$user ? $user.name.split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase() : ''
);

export function initAuth(signIn: SignInHandler, signOut: () => void) {
	if (!browser) return;
	const sb = getSupabase();
	if (!sb) return;
	onSignIn = signIn;
	onSignOut = signOut;
	resolvePersistedSession();
	const existing = get(currentUser);
	if (existing) notifySignIn(existing.id);
}

export function teardownAuth() {
	onSignIn = null;
	onSignOut = null;
	lastSignInUserId = null;
	sessionResolutionStarted = false;
	unsubscribeAuthState?.();
	unsubscribeAuthState = null;
}

export async function signInWithGoogle() {
	const sb = getSupabase();
	if (!sb) throw new Error('Google sign-in is not configured');
	const { error } = await sb.auth.signInWithOAuth({
		provider: 'google',
		options: { redirectTo: `${window.location.origin}/auth/callback` }
	});
	if (error) throw new Error(error.message);
}

/** Runs on /auth/callback: exchanges the PKCE code for a Supabase session. */
export async function handleAuthCallback(code: string): Promise<void> {
	if (!browser) return;
	const sb = getSupabase();
	if (!sb) throw new Error('Sign-in is not configured');
	const { data, error } = await sb.auth.exchangeCodeForSession(code);
	if (error) throw new Error(error.message);
	hasSkippedLogin.set(false);
	const user = userFromSession(data.session);
	currentUser.set(user);
	sessionResolved.set(true);
}

export async function signOut() {
	if (!browser) return;
	const sb = getSupabase();
	if (sb) await sb.auth.signOut();
	hasSkippedLogin.set(false);
	lastSignInUserId = null;
	currentUser.set(null);
	onSignOut?.();
}
