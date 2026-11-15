import { derived, readable } from 'svelte/store';
import { buildUnlockCtx, resolveLoadout } from '$lib/state/cosmetics';
import { tracker, streakDays } from '$lib/stores/tracker';
import { createInitialTrackerState } from '$lib/state/defaults';

const safeTracker = tracker ?? readable(createInitialTrackerState());
const safeStreak = streakDays ?? readable(0);

export const unlockCtx = derived([safeTracker, safeStreak], ([$tracker, $streak]) => buildUnlockCtx($tracker, $streak));
export const loadout = derived([safeTracker, unlockCtx], ([$tracker, $ctx]) => resolveLoadout($tracker, $ctx));
