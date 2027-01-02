import { get, writable } from 'svelte/store';
import { pullState, pushState } from '$lib/services/cloud';
import { normalizeState } from '$lib/services/hydrate';
import { supabaseConfigured } from '$lib/services/supabase';
import { authReady, initAuth, syncStatus, teardownAuth } from '$lib/stores/auth';
import { replaceTracker, setCloudSink, tracker, triggerToast, customizingHome } from '$lib/stores/tracker';
import { dashboardConflict } from '$lib/dashboard/doc';
import { bentoConflict } from '$lib/stores/bento';
import { createInitialTrackerState, DEFAULT_DECAY_DAYS } from '$lib/state/defaults';
import {
	saveTrackerState,
	drainOfflineOutbox,
	enqueueOfflineMutation,
	getOutboxCount,
	setOfflineOutboxExecutor
} from '$lib/services/persistence';
import { currentWeekStartKey } from '$lib/state/weekly';
import { TOMBSTONE_TTL_MS } from '$lib/state/dates';
import { SEASON_START_ELO } from '$lib/state/gamification';
import { isBloatedWallpaper, stripBloatedWallpaper } from '$lib/utils/storage';
import type {
	TrackerState, TodoItem, HomeworkItem, ReflectionEntry, TaskRoutine, TrackerGoal,
	ChapterRecallData, RevisionItem, StudyBlock, FocusSession, Flashcard, DumpFileMeta,
	StudyDumpState, CustomReminder, MistakeLog, QuestionKey, QuestionReview, AiMentorSession,
	DashboardDoc
} from '$lib/types/tracker';

let activeUserId: string | null = null;
let pushTimer: ReturnType<typeof setTimeout> | undefined;
let started = false;
let authEpoch = 0;
let pushEpoch = 0;

/** Number of mutations waiting in the durable offline outbox. */
export const pendingSyncCount = writable(0);

const NETWORK_FAILURE_RE = /failed to fetch|networkerror|network request failed|fetch failed|load failed|econnrefused|econnreset|etimedout|timed? ?out/i;

function isNetworkFailure(error: unknown): boolean {
	if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
	const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? '');
	return NETWORK_FAILURE_RE.test(message);
}

async function refreshPendingSyncCount(): Promise<number> {
	const count = await getOutboxCount();
	pendingSyncCount.set(count);
	return count;
}

/** Persists a failed remote write and surfaces the non-intrusive offline toast. */
async function queueOfflinePush(userId: string, state: TrackerState): Promise<void> {
	const queued = await enqueueOfflineMutation('pushState', { userId, state });
	await refreshPendingSyncCount();
	syncStatus.set('offline');
	if (queued) triggerToast('Saved offline. Will sync when back online.');
}

/**
 * Dashboard-only conflict handling. While the user is actively editing, a
 * genuinely newer remote dashboard is frozen out of the merge so in-progress
 * blocks are never replaced mid-edit; the caller surfaces it in the studio.
 * All other fields merge as usual.
 */
export function holdEditingDashboard(
	local: TrackerState,
	cloud: TrackerState,
	merged: TrackerState,
	editing: boolean
): { merged: TrackerState; remote: DashboardDoc | null } {
	const localDoc = local.ui?.dashboard;
	const remoteDoc = cloud.ui?.dashboard;
	if (!editing || !localDoc || !remoteDoc) return { merged, remote: null };
	if (!dashboardConflict(remoteDoc.updatedAt ?? 0, localDoc.updatedAt ?? 0, true)) {
		return { merged, remote: null };
	}
	return {
		merged: {
			...merged,
			ui: { ...merged.ui, dashboard: localDoc, widgets: local.ui?.widgets }
		},
		remote: remoteDoc
	};
}

function guardEditingDashboard(local: TrackerState, cloud: TrackerState, merged: TrackerState) {
	const guarded = holdEditingDashboard(local, cloud, merged, get(customizingHome));
	if (guarded.remote) bentoConflict.set({ remote: guarded.remote, detectedAt: Date.now() });
	return guarded;
}

/** Pulls the cloud row, unions it with the local snapshot, then pushes the
 * result. A stale tab therefore can never shrink a newer cloud document.
 */
async function pushMerged(userId: string, local: TrackerState): Promise<TrackerState> {
	let outgoing = local;
	try {
		const cloud = await pullState(userId);
		const latestLocal = get(tracker) || local;
		outgoing = latestLocal;
		if (cloud) {
			const guarded = guardEditingDashboard(latestLocal, cloud, mergeTrackerStates(latestLocal, cloud));
			const merged = guarded.merged;
			outgoing = merged;
			if (hasMeaningfulStateDiff(merged, latestLocal)) {
				// Adopt cloud-only records without scheduling another save (no echo).
				replaceTracker(merged, false);
				await saveTrackerState(merged);
			}
		}
	} catch (e) {
		if (!isNetworkFailure(e)) throw e;
		console.warn('Pre-push merge failed, pushing local snapshot:', e);
	}
	await pushState(userId, stripBloatedWallpaper(outgoing));
	return outgoing;
}

/** Debounced mirror of a local save up to the cloud, only while signed in. */
function schedulePush(state: TrackerState, alreadyMerged = false) {
	if (!activeUserId) return;
	clearTimeout(pushTimer);
	const myPushEpoch = ++pushEpoch;
	const myAuthEpoch = authEpoch;
	pushTimer = setTimeout(async () => {
		pushTimer = undefined;
		const userId = activeUserId;
		if (!userId || myAuthEpoch !== authEpoch) return;
		syncStatus.set('pushing');
		try {
			if (alreadyMerged) {
				await pushState(userId, stripBloatedWallpaper(state));
			} else {
				await pushMerged(userId, state);
			}
			if (myAuthEpoch !== authEpoch) return;
			clearLeaderboardCache();
			if (myPushEpoch === pushEpoch) syncStatus.set('synced');
		} catch (e) {
			if (myAuthEpoch !== authEpoch) return;
			if (isNetworkFailure(e)) {
				await queueOfflinePush(userId, state);
				return;
			}
			console.error("Cloud push failed:", e);
			if (myPushEpoch === pushEpoch) syncStatus.set('error');
		}
	}, 800);
}

/**
 * Merges a single question integer cell bitmask field-by-field.
 * Avoids bitwise ORing mutually exclusive result states (1=Correct, 2=Wrong, 3=Stuck).
 */
export function mergeQuestionCell(locVal: number, remVal: number, localNewer: boolean): number {
	if (!locVal) return remVal || 0;
	if (!remVal) return locVal || 0;
	if (locVal === remVal) return locVal;

	// 1. Attempted bit (bit 0, value 1): Union
	const done = (locVal & 1) | (remVal & 1);

	// 2. Result state (bits 1..2, (val >> 1) & 3):
	// If one is 0 and other is non-zero, take non-zero. If both non-zero and differ, take newer snapshot.
	const locResult = (locVal >> 1) & 3;
	const remResult = (remVal >> 1) & 3;
	let result = 0;
	if (locResult === 0) result = remResult;
	else if (remResult === 0) result = locResult;
	else if (locResult === remResult) result = locResult;
	else result = localNewer ? locResult : remResult;

	// 3. Starred bit (bit 3, value 8):
	// Prefer the newer snapshot when both states differ so un-starring a question is respected
	const locFlag = (locVal >> 3) & 1;
	const remFlag = (remVal >> 3) & 1;
	let flag = 0;
	if (locFlag === remFlag) flag = locFlag;
	else flag = localNewer ? locFlag : remFlag;

	// 4. Confidence state (bits 4..5, (val >> 4) & 3):
	// If one is 0 and other is non-zero, take non-zero; if both non-zero and differ, take newer snapshot.
	const locConf = (locVal >> 4) & 3;
	const remConf = (remVal >> 4) & 3;
	let conf = 0;
	if (locConf === 0) conf = remConf;
	else if (remConf === 0) conf = locConf;
	else if (locConf === remConf) conf = locConf;
	else conf = localNewer ? locConf : remConf;

	return (done & 1) | ((result & 3) << 1) | ((flag & 1) << 3) | ((conf & 3) << 4);
}

/**
 * Merges question bitmask dictionaries (d) field-by-field rather than raw bitwise OR.
 */
export function mergeQuestions(
	localD: Record<string, number[]> = {},
	remoteD: Record<string, number[]> = {},
	localNewer: boolean
): Record<string, number[]> {
	const merged: Record<string, number[]> = {};
	const allKeys = new Set([...Object.keys(localD || {}), ...Object.keys(remoteD || {})]);

	for (const key of allKeys) {
		const locArr = localD[key];
		const remArr = remoteD[key];
		if (!locArr) {
			merged[key] = [...(remArr || [])];
		} else if (!remArr) {
			merged[key] = [...locArr];
		} else {
			const maxLen = Math.max(locArr.length, remArr.length);
			const mergedArr = new Array<number>(maxLen).fill(0);
			for (let i = 0; i < maxLen; i++) {
				mergedArr[i] = mergeQuestionCell(locArr[i] || 0, remArr[i] || 0, localNewer);
			}
			merged[key] = mergedArr;
		}
	}
	return merged;
}

/**
 * Unions mistake logs by id, resolving conflicts with smart attribute merging.
 */
export function mergeMistakes(
	locList: MistakeLog[] = [],
	remList: MistakeLog[] = [],
	localNewer: boolean,
	deletedIds?: Set<string>
): MistakeLog[] {
	const map = new Map<string, MistakeLog>();
	const olderList = localNewer ? remList : locList;
	const newerList = localNewer ? locList : remList;

	for (const m of olderList || []) {
		if (deletedIds?.has(m.id)) continue;
		map.set(m.id, { ...m });
	}

	for (const m of newerList || []) {
		if (deletedIds?.has(m.id)) continue;
		const existing = map.get(m.id);
		if (!existing) {
			map.set(m.id, { ...m });
		} else {
			// newerList is iterated second, so `m` is always the higher-priority item.
			const prim = m;
			const sec = existing;

			const primTime = prim.updated || (prim as any).updatedAt || (prim.resolved ? prim.resolvedAt : 0) || prim.date || 0;
			const secTime = sec.updated || (sec as any).updatedAt || (sec.resolved ? sec.resolvedAt : 0) || sec.date || 0;
			const resolved = (primTime !== secTime)
				? (primTime > secTime ? Boolean(prim.resolved) : Boolean(sec.resolved))
				: Boolean(prim.resolved || sec.resolved);

			const reviewCount = Math.max(
				Number((existing as any).reviewCount) || 0,
				Number((m as any).reviewCount) || 0
			);

			const locRevAt = (existing as any).lastReviewedAt ? new Date((existing as any).lastReviewedAt).getTime() : 0;
			const remRevAt = (m as any).lastReviewedAt ? new Date((m as any).lastReviewedAt).getTime() : 0;
			const lastReviewedAt = remRevAt > locRevAt
				? (m as any).lastReviewedAt
				: (existing as any).lastReviewedAt;

			const note = (prim as any).note || (sec as any).note;
			const questionNum = (prim as any).questionNum ?? (sec as any).questionNum;
			const subtopic = (prim as any).subtopic || (sec as any).subtopic;
			const errorType = prim.errorType || sec.errorType;
			const difficulty = (prim as any).difficulty || (sec as any).difficulty;

			map.set(m.id, {
				...sec,
				...prim,
				resolved,
				resolvedAt: resolved ? (prim.resolvedAt || sec.resolvedAt || Date.now()) : undefined,
				chapter: prim.chapter || sec.chapter,
				updated: Math.max(primTime, secTime),
				...(reviewCount > 0 ? { reviewCount } : {}),
				...(lastReviewedAt ? { lastReviewedAt } : {}),
				...(note ? { note } : {}),
				...(questionNum !== undefined ? { questionNum } : {}),
				...(subtopic ? { subtopic } : {}),
				...(errorType ? { errorType } : {}),
				...(difficulty ? { difficulty } : {})
			});
		}
	}

	return Array.from(map.values()).sort((a, b) => (b.date || 0) - (a.date || 0));
}

/**
 * Deep-merges lectureNotes by subject -> chapterId -> lectureId (or flat key),
 * preferring the longer or newer markdown string when both exist.
 */
export function mergeLectureNotes(
	localNotes: any,
	cloudNotes: any,
	localNewer: boolean
): any {
	if (!localNotes && !cloudNotes) return {};
	if (!localNotes) return cloudNotes ? structuredClone(cloudNotes) : {};
	if (!cloudNotes) return localNotes ? structuredClone(localNotes) : {};

	const merged: any = structuredClone(localNewer ? cloudNotes : localNotes);
	const priority: any = localNewer ? localNotes : cloudNotes;

	function deepMerge(target: any, source: any) {
		for (const key of Object.keys(source)) {
			const sVal = source[key];
			const tVal = target[key];

			if (tVal === undefined) {
				target[key] = structuredClone(sVal);
			} else if (typeof sVal === 'object' && sVal !== null && typeof tVal === 'object' && tVal !== null) {
				if ('content' in sVal || 'updatedAt' in sVal || 'content' in tVal || 'updatedAt' in tVal) {
					const sTime = sVal.updatedAt || 0;
					const tTime = tVal.updatedAt || 0;
					if (sTime > tTime) {
						target[key] = { ...tVal, ...sVal };
					} else if (tTime > sTime) {
						target[key] = { ...sVal, ...tVal };
					} else {
						const sLen = typeof sVal.content === 'string' ? sVal.content.length : 0;
						const tLen = typeof tVal.content === 'string' ? tVal.content.length : 0;
						target[key] = sLen >= tLen ? { ...tVal, ...sVal } : { ...sVal, ...tVal };
					}
				} else {
					deepMerge(tVal, sVal);
				}
			} else if (typeof sVal === 'string' && typeof tVal === 'string') {
				target[key] = sVal.length >= tVal.length ? sVal : tVal;
			} else {
				target[key] = sVal !== undefined ? sVal : tVal;
			}
		}
	}

	deepMerge(merged, priority);
	return merged;
}

/**
 * Deep-merges question string maps (n = notes, r = reason tags/reviews)
 * supporting both flat QuestionKey dictionaries and hierarchical subject -> chapter -> questionIdx structures.
 */
export function mergeQuestionStringMaps<T = any>(
	localMap: Record<string, any> | undefined,
	remoteMap: Record<string, any> | undefined,
	localNewer: boolean
): Record<string, any> {
	if (!localMap && !remoteMap) return {};
	if (!localMap) return remoteMap ? structuredClone(remoteMap) : {};
	if (!remoteMap) return localMap ? structuredClone(localMap) : {};

	const baseObj = localNewer ? remoteMap : localMap;
	const prioObj = localNewer ? localMap : remoteMap;
	const merged: Record<string, any> = structuredClone(baseObj);
	const priority: Record<string, any> = prioObj;

	function mergeDeep(target: any, source: any) {
		for (const key of Object.keys(source)) {
			const sVal = source[key];
			const tVal = target[key];

			if (tVal === undefined) {
				target[key] = structuredClone(sVal);
			} else if (typeof sVal === 'string' && typeof tVal === 'string') {
				if (!tVal.trim()) {
					target[key] = sVal;
				} else if (!sVal.trim()) {
					target[key] = tVal;
				} else {
					target[key] = sVal;
				}
			} else if (typeof sVal === 'object' && sVal !== null && typeof tVal === 'object' && tVal !== null) {
				if ('t' in sVal || 't' in tVal) {
					const tags = Array.from(new Set([...(sVal.t || []), ...(tVal.t || [])]));
					const d = (sVal.d && tVal.d)
						? (sVal.d >= tVal.d ? sVal.d : tVal.d)
						: (sVal.d || tVal.d);
					target[key] = { d, t: tags };
				} else {
					mergeDeep(tVal, sVal);
				}
			} else {
				target[key] = sVal;
			}
		}
	}

	mergeDeep(merged, priority);
	return merged;
}

/**
 * Compares serialized state payloads excluding volatile top-level savedAt.
 */
export function hasMeaningfulStateDiff(a: TrackerState | null | undefined, b: TrackerState | null | undefined): boolean {
	if (!a && !b) return false;
	if (!a || !b) return true;
	if (a === b) return false;

	try {
		const { savedAt: _aSavedAt, ...cleanA } = a;
		const { savedAt: _bSavedAt, ...cleanB } = b;
		return JSON.stringify(cleanA) !== JSON.stringify(cleanB);
	} catch {
		return true;
	}
}

/**
 * CRDT-style deep union merge between local state and cloud state.
 * Never drops custom exercises or solved questions from either side.
 */
export function mergeTrackerStates(local: TrackerState, cloud: TrackerState): TrackerState {
	const base = normalizeState(local);
	const remote = normalizeState(cloud);

	const cloudTime = remote.savedAt && !isNaN(new Date(remote.savedAt).getTime()) ? new Date(remote.savedAt).getTime() : 0;
	const localTime = base.savedAt && !isNaN(new Date(base.savedAt).getTime()) ? new Date(base.savedAt).getTime() : 0;
	const cloudIsNewer = cloudTime >= localTime;
	const localNewer = !cloudIsNewer;
	const newerTime = Math.max(cloudTime, localTime);
	const prefSource = cloudIsNewer ? remote : base;

	// Tombstones for soft deletion
	const mergedDeletedIds: Record<string, number> = {
		...(base.deletedIds || {}),
		...(remote.deletedIds || {})
	};
	const ninetyDaysAgo = Date.now() - TOMBSTONE_TTL_MS;
	for (const id of Object.keys(mergedDeletedIds)) {
		const ts = mergedDeletedIds[id];
		if (!Number.isFinite(ts) || ts < ninetyDaysAgo) {
			delete mergedDeletedIds[id];
		}
	}
	const deletedIdSet = new Set(Object.keys(mergedDeletedIds));

	// 1. Question bitmasks: Field-by-field merge avoiding raw OR corruption
	const mergedD = mergeQuestions(base.d, remote.d, localNewer);

	// 1b. Question notes (n) & reason tags (r)
	const mergedN = mergeQuestionStringMaps(base.n, remote.n, localNewer);
	const mergedR = mergeQuestionStringMaps(base.r, remote.r, localNewer);

	// 1c. Mistake Book & Lecture Notes
	const mergedMistakes = mergeMistakes(base.mistakes, remote.mistakes, localNewer, deletedIdSet);
	const mergedLectureNotes = mergeLectureNotes(base.lectureNotes, remote.lectureNotes, localNewer);

	// 2. Custom exercises: Union by code, max count for counts
	const mergedExs: Record<string, { code: string; name: string }[]> = { ...(base.x?.exs || {}) };
	for (const [chKey, remList] of Object.entries(remote.x?.exs || {})) {
		if (!mergedExs[chKey]) {
			mergedExs[chKey] = [...remList];
		} else {
			const codes = new Set(mergedExs[chKey].map((e) => e.code));
			for (const ex of remList) {
				if (!codes.has(ex.code)) {
					mergedExs[chKey].push(ex);
					codes.add(ex.code);
				}
			}
		}
	}

	const mergedCnt: Record<string, number> = { ...(base.x?.cnt || {}) };
	for (const [cKey, count] of Object.entries(remote.x?.cnt || {})) {
		mergedCnt[cKey] = Math.max(mergedCnt[cKey] || 0, count || 0);
	}

	// 3. Stats: the newer snapshot is authoritative per day. Taking Math.max per
	// subject resurrected stale counts after an un-solve or manual correction; days
	// known only to the older snapshot still carry over so offline records survive.
	const newerStat = cloudIsNewer ? remote.stat : base.stat;
	const olderStat = cloudIsNewer ? base.stat : remote.stat;
	const mergedStat: Record<string, Partial<Record<string, number>>> = { ...(olderStat || {}) };
	for (const [day, subjects] of Object.entries(newerStat || {})) {
		if (!subjects) continue;
		mergedStat[day] = { ...subjects };
	}

	// 4. Log: Union sessions (dedup by start minute, duration and subject)
	const mergedLog = [...(base.log || [])];
	const sessionKey = (s: (typeof mergedLog)[number]) => `${s[0]}-${s[1]}-${s[7] ?? ''}`;
	const seenSessions = new Set(mergedLog.map(sessionKey));
	for (const sess of remote.log || []) {
		const k = sessionKey(sess);
		if (!seenSessions.has(k)) {
			mergedLog.push(sess);
			seenSessions.add(k);
		}
	}

	// 4b. Subject practice sessions: union by id so a newer device never drops
	// universal log entries (or manual BT sessions) from an older one.
	const mergedSess = (base.sess || []).filter((entry) => !deletedIdSet.has(entry.id));
	const seenPractice = new Set(mergedSess.map((entry) => entry.id));
	for (const entry of remote.sess || []) {
		if (!seenPractice.has(entry.id) && !deletedIdSet.has(entry.id)) {
			mergedSess.push(entry);
			seenPractice.add(entry.id);
		}
	}
	mergedSess.sort((a, b) => b.at - a.at);

	// 5. Todos: Union by id with subtask merging and distributed tombstone deletion
	const mergedDeletedTodos: Record<string, number> = {
		...(base.deletedTodos || {}),
		...(remote.deletedTodos || {})
	};
	for (const id of Object.keys(mergedDeletedTodos)) {
		const ts = mergedDeletedTodos[id];
		if (!Number.isFinite(ts) || ts < ninetyDaysAgo) {
			delete mergedDeletedTodos[id];
		}
	}

	const locTodoMap = new Map((base.todos || []).map((t) => [t.id, t]));
	const remTodoMap = new Map((remote.todos || []).map((t) => [t.id, t]));

	const mergedTodos: TodoItem[] = [];
	const seenTodoIds = new Set<string>();

	// Start with authoritative state (cloud if newer, local if newer)
	const primaryTodos = cloudIsNewer ? (remote.todos || []) : (base.todos || []);
	const secondaryMap = cloudIsNewer ? locTodoMap : remTodoMap;

	const isTombstoned = (item: TodoItem) => {
		return Boolean(mergedDeletedTodos[item.id]);
	};

	for (const prim of primaryTodos) {
		if (isTombstoned(prim)) continue;
		seenTodoIds.add(prim.id);
		const sec = secondaryMap.get(prim.id);
		if (!sec) {
			mergedTodos.push({ ...prim });
		} else {
			// Item exists in both: merge completion status by latest update timestamp and union subtasks
			const primTime = prim.updated || prim.created || 0;
			const secTime = sec.updated || sec.created || 0;
			const isDone = primTime !== secTime
				? (primTime > secTime ? prim.done : sec.done)
				: Boolean(prim.done || sec.done);

			// Merge subtasks
			const subMap = new Map((prim.subtasks || []).map((s) => [s.id, { ...s }]));
			for (const secSub of sec.subtasks || []) {
				const existing = subMap.get(secSub.id);
				if (!existing) {
					subMap.set(secSub.id, { ...secSub });
				} else {
					existing.done = Boolean(existing.done || secSub.done);
				}
			}
			const mergedSubtasks = Array.from(subMap.values());
			const allSubsDone = mergedSubtasks.length > 0 && mergedSubtasks.every((s) => s.done);

			mergedTodos.push({
				...prim,
				done: isDone || allSubsDone,
				subtasks: mergedSubtasks.length > 0 ? mergedSubtasks : prim.subtasks,
				roiTag: prim.roiTag || sec.roiTag,
				updated: Math.max(primTime, secTime)
			});
		}
	}

	// For items existing ONLY in secondary state: keep them unless tombstoned in
	// deletedTodos so offline-created items survive unrelated updates on other devices.
	for (const [id, sec] of secondaryMap.entries()) {
		if (seenTodoIds.has(id)) continue;
		if (isTombstoned(sec)) continue;
		mergedTodos.push({ ...sec });
		seenTodoIds.add(id);
	}

	// 5b. Planner tasks (h = pending, hd = done)
	const allLocalHd = new Map((base.hd || []).map((i) => [i.id, i]));
	const allRemoteHd = new Map((remote.hd || []).map((i) => [i.id, i]));
	const mergedHdMap = new Map<string, HomeworkItem>();

	for (const [id, item] of allRemoteHd.entries()) {
		if (!deletedIdSet.has(id)) mergedHdMap.set(id, { ...item, done: true });
	}
	for (const [id, item] of allLocalHd.entries()) {
		if (deletedIdSet.has(id)) continue;
		const existing = mergedHdMap.get(id);
		if (!existing) {
			mergedHdMap.set(id, { ...item, done: true });
		} else {
			const existingTime = existing.updated || existing.fin || 0;
			const localTime = item.updated || item.fin || 0;
			if (localTime > existingTime) {
				mergedHdMap.set(id, { ...existing, ...item, done: true });
			} else {
				mergedHdMap.set(id, { ...item, ...existing, done: true });
			}
		}
	}

	const primH = cloudIsNewer ? (remote.h || []) : (base.h || []);
	const secH = cloudIsNewer ? (base.h || []) : (remote.h || []);

	const mergedH: HomeworkItem[] = [];
	const seenHIds = new Set<string>();
	const secHMap = new Map(secH.map((i) => [i.id, i]));

	for (const item of primH) {
		if (deletedIdSet.has(item.id)) continue;
		const existingHd = mergedHdMap.get(item.id);
		if (existingHd) {
			const itemTime = item.updated || 0;
			const hdTime = existingHd.fin || existingHd.updated || 0;
			if (itemTime < hdTime) {
				// The task was completed more recently -> keep in hd, do not put in pending h
				continue;
			} else {
				// The task was reopened/updated after completion -> keep in active h
				mergedHdMap.delete(item.id);
			}
		}

		seenHIds.add(item.id);
		const sec = secHMap.get(item.id);
		if (sec) {
			const itemTime = item.updated || item.fin || 0;
			const secTime = sec.updated || sec.fin || 0;
			if (secTime > itemTime) {
				mergedH.push({ ...item, ...sec });
			} else {
				mergedH.push({ ...sec, ...item });
			}
		} else {
			mergedH.push({ ...item });
		}
	}

	for (const item of secH) {
		if (deletedIdSet.has(item.id) || seenHIds.has(item.id) || mergedHdMap.has(item.id)) continue;
		mergedH.push({ ...item });
		seenHIds.add(item.id);
	}

	// 6. Mocks: Union by id with tombstone check and timestamp conflict resolution
	const mergedMocks = (base.mocks || []).filter(m => !deletedIdSet.has(m.id)).map(m => ({ ...m }));
	const mockMap = new Map(mergedMocks.map((m) => [m.id, m]));
	for (const m of remote.mocks || []) {
		if (deletedIdSet.has(m.id)) continue;
		const existing = mockMap.get(m.id);
		if (!existing) {
			const cloned = { ...m };
			mergedMocks.push(cloned);
			mockMap.set(m.id, cloned);
		} else {
			const existingTime = existing.updated || existing.date || 0;
			const remoteTime = m.updated || m.date || 0;
			if (remoteTime > existingTime) {
				Object.assign(existing, m);
			}
		}
	}

	// 7. Gamification: Max values, deep merge prestige, peak, week
	const baseG = base.gamification;
	const remG = remote.gamification;

	// Prestige merge: taking higher count, merging history by `at`, taking newer seasonElo
	let mergedPrestige = undefined;
	if (baseG?.prestige || remG?.prestige) {
		const bp = baseG?.prestige;
		const rp = remG?.prestige;
		const higherCount = Math.max(bp?.count || 0, rp?.count || 0);

		const seasonElo = (rp?.count || 0) > (bp?.count || 0)
			? { ...(rp?.seasonElo || {}) }
			: (bp?.count || 0) > (rp?.count || 0)
			? { ...(bp?.seasonElo || {}) }
			: cloudIsNewer
			? { ...(rp?.seasonElo || bp?.seasonElo || {}) }
			: { ...(bp?.seasonElo || rp?.seasonElo || {}) };

		const historyMap = new Map<number, { at: number; avgElo: number }>();
		for (const h of bp?.history || []) historyMap.set(h.at, h);
		for (const h of rp?.history || []) historyMap.set(h.at, h);
		const mergedHistory = Array.from(historyMap.values()).sort((a, b) => a.at - b.at);

		mergedPrestige = {
			count: higherCount,
			seasonElo,
			history: mergedHistory
		};
	}

	// Peak merge: taking Math.max of tierElo and per-subject peaks
	let mergedPeak = undefined;
	if (baseG?.peak || remG?.peak) {
		const bPeak = baseG?.peak;
		const rPeak = remG?.peak;
		const tierElo = Math.max(bPeak?.tierElo || 0, rPeak?.tierElo || 0);
		const subject: Record<string, number> = {};
		const allSubs = new Set([...Object.keys(bPeak?.subject || {}), ...Object.keys(rPeak?.subject || {})]);
		for (const sub of allSubs) {
			subject[sub] = Math.max(bPeak?.subject?.[sub] || 0, rPeak?.subject?.[sub] || 0);
		}
		mergedPeak = { tierElo, subject };
	}

	// Week merge: preferring snapshot matching currentWeekStartKey()
	const curWeekKey = currentWeekStartKey();
	let mergedWeek = prefSource.gamification?.week;
	if (remG?.week?.start === curWeekKey && baseG?.week?.start !== curWeekKey) {
		mergedWeek = remG.week;
	} else if (baseG?.week?.start === curWeekKey && remG?.week?.start !== curWeekKey) {
		mergedWeek = baseG.week;
	} else if (remG?.week && baseG?.week) {
		mergedWeek = cloudIsNewer ? remG.week : baseG.week;
	} else {
		mergedWeek = remG?.week || baseG?.week || null;
	}

	const prefElo = prefSource.gamification?.elo;
	const fallbackElo = (prefSource === remote ? baseG : remG)?.elo;
	const pickElo = (code: 'P' | 'C' | 'M') => {
		const pVal = prefElo?.[code];
		if (typeof pVal === 'number' && Number.isFinite(pVal)) return pVal;
		const fVal = fallbackElo?.[code];
		if (typeof fVal === 'number' && Number.isFinite(fVal)) return fVal;
		return SEASON_START_ELO;
	};
	const mergedGamification = {
		xp: Math.max(Number(baseG?.xp) || 0, Number(remG?.xp) || 0),
		level: Math.max(Number(baseG?.level) || 1, Number(remG?.level) || 1),
		elo: {
			P: pickElo('P'),
			C: pickElo('C'),
			M: pickElo('M')
		},
		v3_elo: true,
		prestige: mergedPrestige,
		peak: mergedPeak,
		week: mergedWeek
	};

	// 8. Chapter checklist grids: Union columns, data marks, and started flags
	const allGridSubs = new Set([
		...Object.keys(base.chapterGrids || {}),
		...Object.keys(remote.chapterGrids || {})
	]);
	const mergedGrids: Record<string, any> = {};
	for (const sub of allGridSubs) {
		const baseG = base.chapterGrids?.[sub];
		const remG = remote.chapterGrids?.[sub];
		if (!baseG && !remG) continue;
		if (!baseG) {
			mergedGrids[sub] = structuredClone(remG);
			continue;
		}
		if (!remG) {
			mergedGrids[sub] = structuredClone(baseG);
			continue;
		}
		const cols = [...(prefSource.chapterGrids?.[sub]?.cols || baseG.cols || [])];
		const otherCols = prefSource === remote ? (baseG.cols || []) : (remG.cols || []);
		for (const c of otherCols) {
			if (!cols.includes(c)) cols.push(c);
		}
		const allRowKeys = new Set([...Object.keys(baseG.data || {}), ...Object.keys(remG.data || {})]);
		const data: Record<string, string[]> = {};
		for (const rk of allRowKeys) {
			const bRow = baseG.data?.[rk] || [];
			const rRow = remG.data?.[rk] || [];
			const maxLen = Math.max(cols.length, bRow.length, rRow.length);
			const rowArr: string[] = [];
			for (let i = 0; i < maxLen; i++) {
				rowArr[i] = (bRow[i] === '✓' || rRow[i] === '✓') ? '✓' : '';
			}
			data[rk] = rowArr;
		}
		const started: Record<string, boolean> = {
			...(baseG.started || {}),
			...(remG.started || {})
		};
		mergedGrids[sub] = { cols, data, started };
	}

	// 9. Planner reflections: Union by day key, preferring newer savedAt timestamp
	const mergedRefl: Record<string, ReflectionEntry> = { ...(base.refl || {}) };
	for (const [day, remEntry] of Object.entries(remote.refl || {})) {
		const locEntry = mergedRefl[day];
		if (!locEntry) {
			mergedRefl[day] = remEntry;
		} else {
			const locTime = locEntry.savedAt ? new Date(locEntry.savedAt).getTime() : 0;
			const remTime = remEntry.savedAt ? new Date(remEntry.savedAt).getTime() : 0;
			if (remTime > locTime) {
				mergedRefl[day] = remEntry;
			}
		}
	}

	// 10. Planner routines library: Union by id with tombstone check
	const mergedLib = (base.lib || []).filter((r) => !deletedIdSet.has(r.id));
	const libIds = new Set(mergedLib.map((r) => r.id));
	for (const r of remote.lib || []) {
		if (!libIds.has(r.id) && !deletedIdSet.has(r.id)) {
			mergedLib.push(r);
			libIds.add(r.id);
		}
	}

	// 11. Goals tracker: Union by id with tombstone check
	const mergedGt = (base.gt || []).filter((g) => !deletedIdSet.has(g.id));
	const gtIds = new Set(mergedGt.map((g) => g.id));
	for (const g of remote.gt || []) {
		if (!gtIds.has(g.id) && !deletedIdSet.has(g.id)) {
			mergedGt.push(g);
			gtIds.add(g.id);
		}
	}

	// 12. Coaching Timetable: Prefer newer updatedAt timestamp, filter tombstoned periods
	const baseTtTime = base.timetable?.updatedAt || 0;
	const remTtTime = remote.timetable?.updatedAt || 0;
	const candidateTimetable = baseTtTime !== remTtTime
		? (baseTtTime > remTtTime ? (base.timetable || remote.timetable) : (remote.timetable || base.timetable))
		: (remote.timetable?.periods?.length || 0) > (base.timetable?.periods?.length || 0)
		? (remote.timetable || base.timetable)
		: (base.timetable || remote.timetable);

	const mergedTimetable = candidateTimetable ? {
		...candidateTimetable,
		periods: (candidateTimetable.periods || []).filter((p) => !deletedIdSet.has(p.id))
	} : undefined;

	// 13. Spaced revision & Active Recall (rev):
	// 13a. Chapters: union by chapterKey with tombstone check, deeply merging subtopics, modalities, and slots
	const mergedChapters: Record<string, ChapterRecallData> = {};
	for (const [key, ch] of Object.entries(base.rev?.chapters || {})) {
		if (!deletedIdSet.has(key)) mergedChapters[key] = structuredClone(ch);
	}
	for (const [key, remCh] of Object.entries(remote.rev?.chapters || {})) {
		if (deletedIdSet.has(key)) continue;
		const locCh = mergedChapters[key];
		if (!locCh) {
			mergedChapters[key] = structuredClone(remCh);
		} else {
			const locTime = locCh.decay?.lastRevisionAt || 0;
			const remTime = remCh.decay?.lastRevisionAt || 0;

			// Deep merge subtopics by id
			const mergedSubtopics: Record<string, any> = {
				...(locCh.subtopics || {})
			};
			for (const [subId, remSub] of Object.entries(remCh.subtopics || {})) {
				const locSub = mergedSubtopics[subId];
				if (!locSub) {
					mergedSubtopics[subId] = structuredClone(remSub);
				} else {
					const locSubTime = locSub.lastRevisedAt || 0;
					const remSubTime = remSub.lastRevisedAt || 0;
					mergedSubtopics[subId] = remSubTime > locSubTime
						? { ...locSub, ...remSub, decay: { ...remSub.decay } }
						: { ...remSub, ...locSub, decay: { ...locSub.decay } };
				}
			}

			// Union modalities and scheduledSlots
			const mergedModalities = Array.from(new Set([...(locCh.modalities || []), ...(remCh.modalities || [])])) as any[];
			const slotMap = new Map((locCh.scheduledSlots || []).map((s) => [s.id, s]));
			for (const s of remCh.scheduledSlots || []) slotMap.set(s.id, s);
			const mergedSlots = Array.from(slotMap.values());

			const newerDecay = remTime > locTime ? remCh.decay : locCh.decay;
			const nextRevDate = remTime > locTime
				? (remCh.nextRevisionDate || locCh.nextRevisionDate)
				: (locCh.nextRevisionDate || remCh.nextRevisionDate);

			mergedChapters[key] = {
				chapterKey: key,
				weightage: (remTime > locTime ? remCh.weightage : locCh.weightage) || locCh.weightage || 2,
				decay: { ...newerDecay },
				subtopics: mergedSubtopics,
				modalities: mergedModalities,
				scheduledSlots: mergedSlots,
				nextRevisionDate: nextRevDate,
				method: (remTime > locTime ? (remCh.method || locCh.method) : (locCh.method || remCh.method)) || 'steady',
				userAdded: Boolean(locCh.userAdded || remCh.userAdded),
				crashCourseMd: remTime > locTime
					? (remCh.crashCourseMd || locCh.crashCourseMd)
					: (locCh.crashCourseMd || remCh.crashCourseMd)
			};
		}
	}

	// 13b. Items: union by item key with tombstone check, preferring newer last revision timestamp
	const mergedRevItems: Record<string, RevisionItem> = {};
	for (const [key, item] of Object.entries(base.rev?.items || {})) {
		if (!deletedIdSet.has(key)) mergedRevItems[key] = structuredClone(item);
	}
	for (const [key, remItem] of Object.entries(remote.rev?.items || {})) {
		if (deletedIdSet.has(key)) continue;
		const locItem = mergedRevItems[key];
		if (!locItem) {
			mergedRevItems[key] = structuredClone(remItem);
		} else {
			const locTime = locItem.last || 0;
			const remTime = remItem.last || 0;
			if (remTime > locTime) {
				mergedRevItems[key] = {
					...locItem,
					...remItem,
					remindDate: remItem.remindDate || locItem.remindDate,
					userAdded: Boolean(locItem.userAdded || remItem.userAdded)
				};
			} else {
				mergedRevItems[key] = {
					...remItem,
					...locItem,
					remindDate: locItem.remindDate || remItem.remindDate,
					userAdded: Boolean(locItem.userAdded || remItem.userAdded)
				};
			}
		}
	}

	// 13c. Daily Heatmap: union by date, taking max values
	const allHeatmapDays = new Set([
		...Object.keys(base.rev?.dailyHeatmap || {}),
		...Object.keys(remote.rev?.dailyHeatmap || {})
	]);
	const mergedHeatmap: Record<string, { revisedCount: number; totalTimeMinutes: number }> = {};
	for (const day of allHeatmapDays) {
		const bDay = base.rev?.dailyHeatmap?.[day];
		const rDay = remote.rev?.dailyHeatmap?.[day];
		mergedHeatmap[day] = {
			revisedCount: Math.max(bDay?.revisedCount || 0, rDay?.revisedCount || 0),
			totalTimeMinutes: Math.max(bDay?.totalTimeMinutes || 0, rDay?.totalTimeMinutes || 0)
		};
	}

	// 13d. Study blocks: union by id with tombstone check
	const mergedBlocks = (base.rev?.studyBlocks || []).filter((b) => !deletedIdSet.has(b.id));
	const blockIds = new Set(mergedBlocks.map((b) => b.id));
	for (const b of remote.rev?.studyBlocks || []) {
		if (!deletedIdSet.has(b.id) && !blockIds.has(b.id)) {
			mergedBlocks.push(b);
			blockIds.add(b.id);
		}
	}

	// 13e. Focus sessions: union by id with tombstone check
	const mergedFocusSessions = (base.rev?.focusSessions || []).filter((s) => !deletedIdSet.has(s.id));
	const sessionIds = new Set(mergedFocusSessions.map((s) => s.id));
	for (const s of remote.rev?.focusSessions || []) {
		if (!deletedIdSet.has(s.id) && !sessionIds.has(s.id)) {
			mergedFocusSessions.push(s);
			sessionIds.add(s.id);
		}
	}

	// 14. Flashcards: union by id with tombstone check, preferring card with greater repetition/newer nextReviewAt
	const mergedFlashcards: Flashcard[] = (base.flashcards || []).filter((f) => !deletedIdSet.has(f.id)).map((f) => ({ ...f }));
	const fcMap = new Map(mergedFlashcards.map((f) => [f.id, f]));
	for (const card of remote.flashcards || []) {
		if (deletedIdSet.has(card.id)) continue;
		const existing = fcMap.get(card.id);
		if (!existing) {
			const cloned = { ...card };
			mergedFlashcards.push(cloned);
			fcMap.set(card.id, cloned);
		} else {
			const existingRev = existing.nextReviewAt || 0;
			const remoteRev = card.nextReviewAt || 0;
			if (remoteRev > existingRev || (card.repetition || 0) > (existing.repetition || 0)) {
				Object.assign(existing, card);
			}
		}
	}

	// 15. Study Dump: union files by id, taking newer lastSyncAt, filtering tombstones
	const mergedDumpFiles: DumpFileMeta[] = (base.studyDump?.files || []).filter((f) => !deletedIdSet.has(f.id));
	const dumpFileIds = new Set(mergedDumpFiles.map((f) => f.id));
	for (const f of remote.studyDump?.files || []) {
		if (deletedIdSet.has(f.id)) continue;
		if (!dumpFileIds.has(f.id)) {
			mergedDumpFiles.push(f);
			dumpFileIds.add(f.id);
		}
	}
	const mergedStudyDump: StudyDumpState = {
		files: mergedDumpFiles,
		lastSyncAt: Math.max(base.studyDump?.lastSyncAt || 0, remote.studyDump?.lastSyncAt || 0),
		sectionZipSizes: { ...(remote.studyDump?.sectionZipSizes || {}), ...(base.studyDump?.sectionZipSizes || {}) }
	};

	const merged: TrackerState = {
		...prefSource,
		d: mergedD,
		n: mergedN,
		r: mergedR,
		meta: {
			...prefSource.meta,
			updatedAt: Math.max(base.meta?.updatedAt ?? 0, remote.meta?.updatedAt ?? 0),
			// Monotonic counters: a device that never saw the better streak must
			// not be allowed to lower it.
			bestStreak: Math.max(base.meta?.bestStreak ?? 0, remote.meta?.bestStreak ?? 0),
			lastActiveDay: [base.meta?.lastActiveDay, remote.meta?.lastActiveDay]
				.filter((day): day is string => Boolean(day))
				.sort()
				.pop() ?? prefSource.meta?.lastActiveDay
		},
		mistakes: mergedMistakes,
		lectureNotes: mergedLectureNotes,
		x: {
			...prefSource.x,
			exs: mergedExs,
			cnt: mergedCnt
		},
		stat: mergedStat,
		log: mergedLog,
		sess: mergedSess,
		todos: mergedTodos,
		deletedTodos: mergedDeletedTodos,
		deletedIds: Object.keys(mergedDeletedIds).length > 0 ? mergedDeletedIds : undefined,
		chapterGrids: Object.keys(mergedGrids).length > 0 ? mergedGrids : prefSource.chapterGrids || {},
		onboarded: Boolean(base.onboarded || remote.onboarded),
		h: mergedH,
		hd: Array.from(mergedHdMap.values()),
		refl: mergedRefl,
		lib: mergedLib,
		gt: mergedGt,
		timetable: mergedTimetable,
		studyDump: mergedStudyDump,
		rev: {
			decayDays: prefSource.rev?.decayDays ?? DEFAULT_DECAY_DAYS,
			items: mergedRevItems,
			chapters: mergedChapters,
			dailyHeatmap: mergedHeatmap,
			studyBlocks: mergedBlocks,
			focusSessions: mergedFocusSessions
		},
		flashcards: mergedFlashcards,
		mocks: mergedMocks,
		gamification: mergedGamification,
		streakFreezes: (() => {
			const baseAvail = base.streakFreezes?.available ?? 2;
			const remoteAvail = remote.streakFreezes?.available ?? 2;
			const baseUsed = base.streakFreezes?.usedDates ?? [];
			const remoteUsed = remote.streakFreezes?.usedDates ?? [];

			const mergedUsedDates = Array.from(new Set([...baseUsed, ...remoteUsed])).sort();
			// Total earned freezes across devices = available + used
			const baseTotal = baseAvail + baseUsed.length;
			const remoteTotal = remoteAvail + remoteUsed.length;
			const totalEarned = Math.max(baseTotal, remoteTotal, 2);
			const available = Math.max(0, Math.min(4, totalEarned - mergedUsedDates.length));

			const lastClaim = Math.max(
				base.streakFreezes?.lastFreezeClaimStreak ?? 0,
				remote.streakFreezes?.lastFreezeClaimStreak ?? 0
			);
			const revDays = [
				base.streakFreezes?.lastRevisionFreezeDay,
				remote.streakFreezes?.lastRevisionFreezeDay
			].filter((d): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d));
			const lastRevisionFreezeDay = revDays.length ? revDays.sort()[revDays.length - 1] : undefined;

			return {
				available,
				usedDates: mergedUsedDates,
				...(lastClaim > 0 ? { lastFreezeClaimStreak: lastClaim } : {}),
				...(lastRevisionFreezeDay ? { lastRevisionFreezeDay } : {})
			};
		})(),
		starredFormulas: Array.from(new Set([...(base.starredFormulas || []), ...(remote.starredFormulas || [])])),
		customFormulas: (() => {
			// The newer snapshot wins per formula; item timestamps do not exist yet, and
			// unconditional remote overrides silently reverted local edits.
			const newerList = cloudIsNewer ? (remote.customFormulas || []) : (base.customFormulas || []);
			const olderList = cloudIsNewer ? (base.customFormulas || []) : (remote.customFormulas || []);
			const map = new Map<string, (typeof newerList)[number]>();
			for (const f of newerList) if (!deletedIdSet.has(f.id)) map.set(f.id, f);
			for (const f of olderList) if (!deletedIdSet.has(f.id) && !map.has(f.id)) map.set(f.id, f);
			return Array.from(map.values());
		})(),
		examNotes: (() => {
			if (base.examNotes && remote.examNotes) {
				return cloudIsNewer ? remote.examNotes : base.examNotes;
			}
			return base.examNotes || remote.examNotes || '';
		})(),
		customReminders: (() => {
			const locMap = new Map((base.customReminders || []).filter((r) => !deletedIdSet.has(r.id)).map((r) => [r.id, r]));
			const remMap = new Map((remote.customReminders || []).filter((r) => !deletedIdSet.has(r.id)).map((r) => [r.id, r]));
			const allIds = new Set([...locMap.keys(), ...remMap.keys()]);
			const res: CustomReminder[] = [];
			for (const id of allIds) {
				if (deletedIdSet.has(id)) continue;
				const loc = locMap.get(id);
				const rem = remMap.get(id);
				if (loc && rem) {
					res.push((rem.updatedAt || 0) >= (loc.updatedAt || 0) ? rem : loc);
				} else if (loc) {
					res.push(loc);
				} else if (rem) {
					res.push(rem);
				}
			}
			return res;
		})(),
		aiMentorSessions: (() => {
			const locMap = new Map((base.aiMentorSessions || []).filter((s) => !deletedIdSet.has(s.id)).map((s) => [s.id, s]));
			const remMap = new Map((remote.aiMentorSessions || []).filter((s) => !deletedIdSet.has(s.id)).map((s) => [s.id, s]));
			const allIds = new Set([...locMap.keys(), ...remMap.keys()]);
			const res: AiMentorSession[] = [];
			for (const id of allIds) {
				if (deletedIdSet.has(id)) continue;
				const loc = locMap.get(id);
				const rem = remMap.get(id);
				if (loc && rem) {
					const locTime = loc.updatedAt || loc.createdAt || 0;
					const remTime = rem.updatedAt || rem.createdAt || 0;
					if (remTime > locTime || (remTime === locTime && (rem.messages?.length || 0) > (loc.messages?.length || 0))) {
						res.push(rem);
					} else {
						res.push(loc);
					}
				} else if (loc) {
					res.push(loc);
				} else if (rem) {
					res.push(rem);
				}
			}
			res.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
			return res.slice(0, 50);
		})(),
		ui: (() => {
			const baseDashTs = base.ui?.dashboard?.updatedAt ?? 0;
			const remDashTs = remote.ui?.dashboard?.updatedAt ?? 0;
			const dashSource =
				baseDashTs > 0 || remDashTs > 0
					? (remDashTs >= baseDashTs ? remote : base)
					: prefSource;

			const baseWsTs = base.ui?.workspaceUpdatedAt ?? 0;
			const remWsTs = remote.ui?.workspaceUpdatedAt ?? 0;
			const wsSource =
				baseWsTs > 0 || remWsTs > 0
					? (remWsTs >= baseWsTs ? remote : base)
					: prefSource;

			const nextUi: TrackerState['ui'] = {
				...prefSource.ui,
				dashboard: dashSource.ui?.dashboard,
				widgets: dashSource.ui?.widgets ?? prefSource.ui.widgets,
				dashboardLayout: wsSource.ui?.dashboardLayout,
				studyFlowMode: wsSource.ui?.studyFlowMode,
				sectionLayouts: wsSource.ui?.sectionLayouts,
				hiddenNav: wsSource.ui?.hiddenNav,
				navOrder: wsSource.ui?.navOrder,
				pinnedNav: wsSource.ui?.pinnedNav,
				premadeCustomizations: wsSource.ui?.premadeCustomizations,
				cursorHalo: wsSource.ui?.cursorHalo,
				workspaceUpdatedAt: wsSource.ui?.workspaceUpdatedAt,
				wallpaper: (() => {
					const wp = prefSource.ui?.wallpaper ?? null;
					return isBloatedWallpaper(wp) ? null : wp;
				})(),
				wallpaperHistory: Array.from(
					new Set([...(base.ui?.wallpaperHistory || []), ...(remote.ui?.wallpaperHistory || [])])
				).filter((h) => !isBloatedWallpaper(h))
			};
			if (!nextUi.sectionLayouts) delete nextUi.sectionLayouts;
			if (!nextUi.hiddenNav) delete nextUi.hiddenNav;
			if (!nextUi.navOrder) delete nextUi.navOrder;
			if (!nextUi.pinnedNav) delete nextUi.pinnedNav;
			if (!nextUi.premadeCustomizations) delete nextUi.premadeCustomizations;
			if (nextUi.cursorHalo === undefined) delete nextUi.cursorHalo;
			if (nextUi.workspaceUpdatedAt === undefined) delete nextUi.workspaceUpdatedAt;
			return nextUi;
		})(),
		savedAt: new Date().toISOString()
	};

	return normalizeState(merged);
}

async function onSignIn(userId: string) {
	const myAuthEpoch = ++authEpoch;
	let lastUserId: string | null = null;
	if (typeof window !== 'undefined') {
		try {
			lastUserId = localStorage.getItem('btracker_last_auth_user_id');
		} catch {}
	}
	const isSwitchingUser = Boolean(lastUserId && lastUserId !== userId);
	activeUserId = userId;
	syncStatus.set('pulling');
	try {
		const cloud = await pullState(userId);
		if (myAuthEpoch !== authEpoch || activeUserId !== userId) return;
		const local = get(tracker);

		if (isSwitchingUser) {
			// A different user logged in on this client! DO NOT merge previous user's local state into new user's cloud account.
			const nextState = cloud ? normalizeState(cloud) : createInitialTrackerState();
			replaceTracker(nextState, true);
			if (typeof window !== 'undefined') {
				try {
					localStorage.setItem('btracker_last_auth_user_id', userId);
				} catch {}
			}
			syncStatus.set('synced');
			return;
		}

		if (typeof window !== 'undefined') {
			try {
				localStorage.setItem('btracker_last_auth_user_id', userId);
			} catch {}
		}

		if (cloud) {
			const guarded = guardEditingDashboard(local, cloud, mergeTrackerStates(local, cloud));
			replaceTracker(guarded.merged, true);
			if (!guarded.remote && hasMeaningfulStateDiff(cloud, guarded.merged)) {
				await pushState(userId, stripBloatedWallpaper(guarded.merged));
			}
			if (myAuthEpoch === authEpoch) syncStatus.set('synced');
		} else {
			if (local.savedAt) await pushState(userId, stripBloatedWallpaper(local));
			if (myAuthEpoch === authEpoch) syncStatus.set('synced');
		}
	} catch (e) {
		if (myAuthEpoch !== authEpoch || activeUserId !== userId) return;
		if (isNetworkFailure(e)) {
			// Never queue the previous user's local state under the new user's account.
			if (!isSwitchingUser) {
				await queueOfflinePush(userId, get(tracker));
			} else {
				syncStatus.set('offline');
			}
			return;
		}
		console.error("Cloud pull failed:", e);
		syncStatus.set('error');
		return;
	}

	// The `online` event never fires after a reload, so replay any durable queued
	// writes on startup or they would stay pending forever.
	if (myAuthEpoch === authEpoch && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
		try {
			await drainOfflineOutbox();
			await refreshPendingSyncCount();
		} catch (e) {
			console.warn('Offline outbox drain failed:', e);
		}
	}
}

let lastPullTime = 0;
/** Pulls latest cloud state and merges seamlessly without causing echo saves */
export async function pullAndSync() {
	const userId = activeUserId;
	if (!userId) return;
	const myAuthEpoch = authEpoch;
	const now = Date.now();
	if (now - lastPullTime < 3500) return;
	lastPullTime = now;

	try {
		const cloud = await pullState(userId);
		if (!cloud || myAuthEpoch !== authEpoch || activeUserId !== userId) return;
		const local = get(tracker);
		const guarded = guardEditingDashboard(local, cloud, mergeTrackerStates(local, cloud));
		const applied = guarded.merged;

		const localChanged = hasMeaningfulStateDiff(local, applied);
		const cloudChanged = hasMeaningfulStateDiff(cloud, applied);

		if (localChanged) {
			replaceTracker(applied, false);
			await saveTrackerState(applied);
		}

		if (guarded.remote) {
			// The frozen local dashboard must not overwrite the pending remote copy;
			// the studio banner resolves the conflict.
			syncStatus.set('synced');
		} else if (cloudChanged) {
			// The merged payload already contains the cloud copy — skip a second pull.
			schedulePush(applied, true);
		} else {
			syncStatus.set('synced');
		}
	} catch (e) {
		if (isNetworkFailure(e)) {
			syncStatus.set('offline');
			return;
		}
		console.error("Auto pull & sync failed:", e);
	}
}

function handleVisibilityChange() {
	if (typeof document === 'undefined') return;
	if (document.visibilityState === 'hidden') {
		void flushPush();
	} else if (document.visibilityState === 'visible') {
		void pullAndSync();
	}
}

function handleFocus() {
	if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
		void pullAndSync();
	}
}

import { clearLeaderboardCache, resetLeaderboardOnSignOut } from '$lib/services/leaderboard';

function onSignOut() {
	authEpoch += 1;
	pushEpoch += 1;
	activeUserId = null;
	clearTimeout(pushTimer);
	pushTimer = undefined;
	syncStatus.set('idle');
	resetLeaderboardOnSignOut();
}

/** Immediately flushes any pending cloud push without waiting for the debounce timer. */
export async function flushPush(): Promise<void> {
	const userId = activeUserId;
	if (!userId) return;
	clearTimeout(pushTimer);
	pushTimer = undefined;
	const myPushEpoch = ++pushEpoch;
	const myAuthEpoch = authEpoch;
	const state = get(tracker);
	try {
		await pushMerged(userId, state);
		if (myAuthEpoch !== authEpoch) return;
		clearLeaderboardCache();
		if (myPushEpoch === pushEpoch) syncStatus.set('synced');
	} catch (e) {
		if (myAuthEpoch !== authEpoch) return;
		if (isNetworkFailure(e)) {
			await queueOfflinePush(userId, state);
			return;
		}
		console.error("Flush push to cloud failed:", e);
		if (myPushEpoch === pushEpoch) syncStatus.set('error');
	}
}

async function handleOnline() {
	if (!activeUserId) return;
	try {
		await drainOfflineOutbox();
		await refreshPendingSyncCount();
	} catch (e) {
		console.warn('Offline outbox drain failed:', e);
	}
	if (pushTimer) {
		await flushPush();
	} else {
		void pullAndSync();
	}
}

function handleBeforeUnload() {
	if (pushTimer) {
		void flushPush();
	}
}

/** Wire auth + cloud mirroring. Safe to call once from the root layout. */
export function startSync() {
	if (started) return;
	authReady.set(true);
	// Identity comes from Google OAuth; cloud sync additionally needs Supabase.
	if (!supabaseConfigured) {
		syncStatus.set('off');
		return;
	}
	started = true;
	setCloudSink(schedulePush);
	setOfflineOutboxExecutor(async (_action, payload) => {
		const targetUser = typeof payload?.userId === 'string' ? payload.userId : activeUserId;
		if (!activeUserId || targetUser !== activeUserId) {
			throw new Error('Queued mutation belongs to a different signed-in user');
		}
		// Replay the latest local snapshot through the merge path so a queued
		// write can never overwrite newer records that landed in the cloud.
		await pushMerged(activeUserId, get(tracker));
	});
	void refreshPendingSyncCount();
	initAuth(onSignIn, onSignOut);
	if (typeof document !== 'undefined') {
		document.addEventListener('visibilitychange', handleVisibilityChange);
	}
	if (typeof window !== 'undefined') {
		window.addEventListener('focus', handleFocus);
		window.addEventListener('online', handleOnline);
		window.addEventListener('beforeunload', handleBeforeUnload);
		window.addEventListener('pagehide', handleBeforeUnload);
	}
}

export function stopSync() {
	if (!started) return;
	started = false;
	setCloudSink(null);
	setOfflineOutboxExecutor(null);
	clearTimeout(pushTimer);
	activeUserId = null;
	if (typeof document !== 'undefined') {
		document.removeEventListener('visibilitychange', handleVisibilityChange);
	}
	if (typeof window !== 'undefined') {
		window.removeEventListener('focus', handleFocus);
		window.removeEventListener('online', handleOnline);
		window.removeEventListener('beforeunload', handleBeforeUnload);
		window.removeEventListener('pagehide', handleBeforeUnload);
	}
	teardownAuth();
}

// Aliases for sync initialization and teardown
export const initCloudSync = startSync;
export const teardownCloudSync = stopSync;
