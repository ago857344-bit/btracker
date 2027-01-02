import { derived, get, writable } from 'svelte/store';
import { createInitialTrackerState, getWidgetsForStudyFlow, getDefaultNavForMode } from '$lib/state/defaults';
import { createDashboardDoc, isDashboardCustomized } from '$lib/dashboard/doc';
import {
	saveTrackerState,
	loadTrackerState,
	consumeStorageNotice,
	captureRecoverySnapshot as persistRecoverySnapshot,
	loadRecoverySnapshot as persistLoadRecoverySnapshot,
	getRecoverySnapshotMeta,
	clearRecoverySnapshot,
	type RecoverySnapshotMeta
} from '$lib/services/persistence';
import { addDaysKey, focusMinutesOn, dayKeyOf, lastNDays, sessionDayKey, startOfWeek, todayKey } from '$lib/state/dates';
import { SUBJECTS, dayPartOf, intervalFor, subjectColor, subjectName } from '$lib/state/subjects';
import { cellKey, questionCount, questionKey, SYLLABUS, syllabusChapter } from '$lib/state/syllabus';
import { isDone, isFlag, resultOf, setDone, setFlag, setResult, setStars, starsOf, subjectStats } from '$lib/state/questions';
import { isStreakDayMet, calculateStreakDays } from '$lib/state/streak';
import { applyEloResult, ascend, canAscend, SEASON_START_ELO } from '$lib/state/gamification';
import { updateDecayAfterRevision } from '$lib/state/decay';
import { applySessionBoost, isRolloverBlocked } from '$lib/stores/timer-bridge';
import { DEFAULT_BT_NAME } from '$lib/state/coaching';
import type {
	GoalTarget, HomeworkItem, PlannerSubtask, StudySession, TimerState, TrackerGoal, TrackerState, WidgetLayout,
	ConfidenceRating, CoachingTimetable, TimetablePeriod, StudyFlowMode, CoachingType, UniversalSource,
	Flashcard, AiMentorSession, AiMentorMessage
} from '$lib/types/tracker';

export const tracker = writable<TrackerState>(createInitialTrackerState());
export const hydration = writable<'idle' | 'loading' | 'ready' | 'error'>('idle');
export const saveStatus = writable<'saved' | 'saving' | 'error'>('saved');
export const targetsModalOpen = writable(false);

let pendingSave: ReturnType<typeof setTimeout> | undefined;
// Optional hook so the sync layer can mirror saves to the cloud without tracker importing it.
let cloudSink: ((state: TrackerState) => void) | null = null;
export function setCloudSink(fn: ((state: TrackerState) => void) | null) { cloudSink = fn; }
export function replaceTracker(next: TrackerState, persist = true) {
	if (next.flashcards) {
		for (const fc of next.flashcards) {
			const raw = String(fc.subject || '').trim().toLowerCase();
			fc.subject = (raw === 'c' || raw === 'chem' || raw === 'chemistry') ? 'C' : (raw === 'm' || raw === 'math' || raw === 'maths' || raw === 'mathematics') ? 'M' : 'P';
		}
	}
	tracker.set(structuredClone(next));
	if (persist) scheduleSave();
}
export function updateTracker(mutator: (draft: TrackerState) => void) {
	tracker.update((current) => {
		const draft: TrackerState = {
			...current,
			h: current.h ? [...current.h] : [],
			hd: current.hd ? [...current.hd] : [],
			todos: current.todos ? [...current.todos] : [],
			log: current.log ? [...current.log] : [],
			sess: current.sess ? [...current.sess] : [],
			mocks: current.mocks ? [...current.mocks] : [],
			mistakes: current.mistakes ? [...current.mistakes] : [],
			flashcards: current.flashcards ? [...current.flashcards] : [],
			gt: current.gt ? [...current.gt] : [],
			lib: current.lib ? [...current.lib] : [],
			customReminders: current.customReminders ? [...current.customReminders] : [],
			starredFormulas: current.starredFormulas ? [...current.starredFormulas] : [],
			customFormulas: current.customFormulas ? [...current.customFormulas] : [],
			dl: current.dl ? [...current.dl] : [],
			deletedIds: current.deletedIds ? { ...current.deletedIds } : undefined,
			deletedTodos: current.deletedTodos ? { ...current.deletedTodos } : undefined,
			lectureNotes: current.lectureNotes ? { ...current.lectureNotes } : undefined,
			chapterGrids: current.chapterGrids ? { ...current.chapterGrids } : {},
			d: current.d ? { ...current.d } : {},
			n: current.n ? { ...current.n } : {},
			r: current.r ? { ...current.r } : {},
			stat: current.stat ? { ...current.stat } : {},
			ui: current.ui ? { ...current.ui } : ({} as any),
			meta: current.meta ? { ...current.meta } : ({} as any),
			goals: current.goals ? {
				...current.goals,
				day: { ...current.goals.day },
				week: { ...current.goals.week },
				month: { ...current.goals.month }
			} : ({} as any),
			rev: current.rev ? {
				...current.rev,
				items: current.rev.items ? { ...current.rev.items } : {},
				chapters: current.rev.chapters ? { ...current.rev.chapters } : {},
				studyBlocks: current.rev.studyBlocks ? [...current.rev.studyBlocks] : [],
				focusSessions: current.rev.focusSessions ? [...current.rev.focusSessions] : [],
				dailyHeatmap: current.rev.dailyHeatmap ? { ...current.rev.dailyHeatmap } : {}
			} : ({} as any),
			x: current.x ? {
				...current.x,
				exs: current.x.exs ? { ...current.x.exs } : {},
				cnt: current.x.cnt ? { ...current.x.cnt } : {}
			} : ({} as any)
		};
		mutator(draft);
		// Every mutation is stamped so sync and cross-tab merges can pick a winner.
		draft.meta.updatedAt = Date.now();
		draft.savedAt = new Date().toISOString();
		return draft;
	});
	scheduleSave();
}
export function scheduleSave() {
	clearTimeout(pendingSave); saveStatus.set('saving');
	pendingSave = setTimeout(async () => {
		await flushSave();
	}, 450);
}

/** Immediately persists the current tracker state to disk/storage and cloud sink without debounce. */
export async function flushSave(): Promise<void> {
	clearTimeout(pendingSave);
	pendingSave = undefined;
	saveStatus.set('saving');
	const current = get(tracker);
	// Streak is derived, so keep the monotonic best in sync whenever we persist.
	const bestStreak = Math.max(current.meta?.bestStreak ?? 0, calculateStreakDays(current));
	let snapshot = current;
	if (bestStreak !== (current.meta?.bestStreak ?? 0)) {
		snapshot = { ...current, meta: { ...current.meta, bestStreak } };
		tracker.set(snapshot);
	}
	try {
		await saveTrackerState(snapshot);
		if (!pendingSave) saveStatus.set('saved');
		signalLocalWrite(snapshot.meta?.updatedAt ?? Date.now());
		const notice = consumeStorageNotice();
		if (notice) triggerToast(notice);
		cloudSink?.(snapshot);
	} catch (e) {
		console.error("Local Save Error:", e);
		saveStatus.set('error');
	}
}

/**
 * Auto-balances planner tasks by applying a task-to-day mapping,
 * honoring coaching class immunity, and immediately persisting to storage.
 */
export async function autoBalancePlannerTasks(dayMap: Record<string, string>): Promise<number> {
	let count = 0;
	const now = Date.now();
	updateTracker((s) => {
		for (const task of s.h || []) {
			const isClass = Boolean(
				task.isClass === true ||
				task.kind === 'class' ||
				task.locked === true ||
				(task.title && task.title.toLowerCase().startsWith('[class]'))
			);
			if (dayMap[task.id] && !isClass) {
				task.due = dayMap[task.id];
				task.updated = now;
				count++;
			}
		}
	});
	await flushSave();
	return count;
}

/**
 * Cross-tab signal. The full state lives in IndexedDB, so we only broadcast a
 * tiny version marker over localStorage — writing the whole document here would
 * burn the quota this module is trying to protect.
 */
const CROSS_TAB_SIGNAL_KEY = 'btracker_state_signal_v1';

function signalLocalWrite(updatedAt: number) {
	if (typeof window === 'undefined') return;
	try {
		localStorage.setItem(CROSS_TAB_SIGNAL_KEY, JSON.stringify({ updatedAt, at: Date.now() }));
	} catch {}
}

async function adoptCrossTabState(incomingUpdatedAt: number) {
	if (incomingUpdatedAt <= (get(tracker).meta?.updatedAt ?? 0)) return;
	const incoming = await loadTrackerState();
	if (!incoming) return;
	const current = get(tracker);
	if ((incoming.meta?.updatedAt ?? 0) <= (current.meta?.updatedAt ?? 0)) return;
	// Imported lazily: sync.ts imports this module, so a static edge would be circular.
	const { mergeTrackerStates } = await import('$lib/services/sync');
	const merged = mergeTrackerStates(current, incoming);
	// Direct set, never updateTracker: persisting through the mutation path would
	// emit another signal and bounce the merge back and forth between tabs.
	tracker.set(merged);
	await saveTrackerState(merged);
}

if (typeof window !== 'undefined') {
	const onStorage = (event: StorageEvent) => {
		if (event.key !== CROSS_TAB_SIGNAL_KEY || !event.newValue) return;
		let incomingUpdatedAt = 0;
		try {
			incomingUpdatedAt = Number(JSON.parse(event.newValue)?.updatedAt) || 0;
		} catch {
			return;
		}
		void adoptCrossTabState(incomingUpdatedAt);
	};
	window.addEventListener('storage', onStorage);

	const onUnload = () => {
		if (pendingSave) {
			clearTimeout(pendingSave);
			pendingSave = undefined;
			const state = get(tracker);
			void saveTrackerState(state);
			cloudSink?.(state);
		}
	};
	window.addEventListener('beforeunload', onUnload);
	window.addEventListener('pagehide', onUnload);
}

/* ------------------------------------------------------------------ *
 * CSV exports (RFC 4180)
 * ------------------------------------------------------------------ */

function csvField(value: unknown): string {
	let text = value == null ? '' : String(value);
	// Neutralise spreadsheet formula injection from user-authored names.
	if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
	return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function csvDocument(rows: unknown[][]): string {
	return rows.map((row) => row.map(csvField).join(',')).join('\r\n') + '\r\n';
}

interface QuestionCsvMeta {
	subject: string;
	chapter: string;
	exercise: string;
}

function buildQuestionCsvLookup(state: TrackerState): Map<string, QuestionCsvMeta> {
	const lookup = new Map<string, QuestionCsvMeta>();
	for (const subject of SYLLABUS) {
		for (const module of subject.modules) {
			for (const chapter of module.chapters) {
				const base = {
					subject: subject.name,
					chapter: `${chapter.no}. ${chapter.name}`
				};
				for (const exercise of chapter.exs) {
					lookup.set(cellKey(subject.code, chapter.no, exercise.code), {
						...base,
						exercise: exercise.name
					});
				}
				for (const custom of state.x?.exs?.[`${subject.code}${chapter.no}`] || []) {
					lookup.set(cellKey(subject.code, chapter.no, custom.code), {
						...base,
						exercise: custom.name
					});
				}
			}
		}
	}
	return lookup;
}

/** All solved, answered or starred questions as RFC 4180 CSV. */
export function exportQuestionsToCsv(): string {
	const state = get(tracker);
	const lookup = buildQuestionCsvLookup(state);
	const rows: unknown[][] = [
		['Date', 'Subject', 'Chapter', 'Exercise', 'Question Number', 'Result', 'Time Spent (min)']
	];

	for (const [key, cells] of Object.entries(state.d || {})) {
		if (!Array.isArray(cells)) continue;
		const meta = lookup.get(key);
		if (!meta) continue;
		cells.forEach((cell, index) => {
			const done = isDone(cell);
			const result = resultOf(cell);
			const flagged = isFlag(cell);
			if (!done && !result && !flagged) return;

			const questionKeyValue = `${key}.${index}`;
			const label = result === 1 ? 'Correct'
				: result === 2 ? 'Wrong'
				: result === 3 ? 'Stuck'
				: flagged ? 'Starred'
				: 'Solved';

			rows.push([
				state.r?.[questionKeyValue]?.d || '',
				meta.subject,
				meta.chapter,
				meta.exercise,
				index + 1,
				label,
				// Per-question timers are not stored; leave the column blank rather than invent values.
				''
			]);
		});
	}

	return csvDocument(rows);
}

/** All logged mock tests as RFC 4180 CSV. */
export function exportTestsToCsv(): string {
	const state = get(tracker);
	const rows: unknown[][] = [
		['Date', 'Test Name', 'Syllabus', 'Total Marks', 'Physics', 'Chemistry', 'Maths', 'Percentile']
	];

	const ordered = [...(state.mocks || [])].sort((a, b) => (a.date || 0) - (b.date || 0));
	for (const test of ordered) {
		const subjectScore = (code: 'P' | 'C' | 'M', label: string) =>
			Number(test.subjects?.[label]?.score ?? test.subjects?.[code]?.score) || 0;
		const total = Number(test.totalMarks) || 300;
		const pct = Math.max(0, Math.min(1, (Number(test.score) || 0) / total));
		const percentile = (1 - Math.exp(-2.5 * pct)) / (1 - Math.exp(-2.5));

		rows.push([
			test.date ? dayKeyOf(new Date(test.date)) : '',
			test.name,
			test.category || 'Btest',
			total,
			subjectScore('P', 'Physics'),
			subjectScore('C', 'Chemistry'),
			subjectScore('M', 'Maths'),
			Math.round(percentile * 1000) / 10
		]);
	}

	return csvDocument(rows);
}

export const activeHomework = derived(tracker, ($tracker) => ($tracker?.h || []).filter((item) => !item.done));export const dueRevision = derived(tracker, ($tracker) => {
	const today = todayKey();
	return Object.entries($tracker?.rev?.items || {}).filter(([, item]) => item.remindDate && item.remindDate <= today && !item.remindDone);
});
export const dashboardWidgets = derived(tracker, ($tracker) => ($tracker?.ui?.widgets || []).filter((widget) => widget.enabled).sort((a, b) => a.order - b.order));
export function updateWidget(id: WidgetLayout['id'], patch: Partial<WidgetLayout>) {
	updateTracker((state) => { const widget = state.ui.widgets.find((candidate) => candidate.id === id); if (widget) Object.assign(widget, patch); });
}

/** Move a visible widget up (-1) or down (+1) within the enabled ordering. */
export function reorderWidget(id: WidgetLayout['id'], direction: -1 | 1) {
	updateTracker((state) => {
		const visible = state.ui.widgets.filter((w) => w.enabled).sort((a, b) => a.order - b.order);
		const index = visible.findIndex((w) => w.id === id);
		const swapWith = visible[index + direction];
		if (index < 0 || !swapWith) return;
		const current = visible[index];
		const tmp = current.order; current.order = swapWith.order; swapWith.order = tmp;
	});
}

/** Cycle a widget's grid span 1 → 2 → 3 → 1. */
export function cycleWidgetSpan(id: WidgetLayout['id']) {
	updateTracker((state) => {
		const widget = state.ui.widgets.find((w) => w.id === id);
		if (!widget) return;
		widget.span = widget.span === 1 ? 2 : widget.span === 2 ? 3 : 1;
	});
}

/* ------------------------------------------------------------------ *
 * Phase 3 selectors — Home dashboard + Focus summaries.
 * ------------------------------------------------------------------ */

const sumSolved = (bucket: Partial<Record<string, number>> | undefined) =>
	Object.values(bucket ?? {}).reduce<number>((total, value) => total + (Number(value) || 0), 0);

/** Solved-question counts keyed by subject for the current day. */
export const todayStat = derived(tracker, ($tracker) => $tracker?.stat?.[todayKey()] ?? {});
export const todaySolved = derived(todayStat, sumSolved);
export const todayFocusMinutes = derived(tracker, ($tracker) => focusMinutesOn($tracker?.log || [], todayKey()));

/** Today's progress against the daily goal target. */
export const dailyProgress = derived([tracker, todaySolved, todayFocusMinutes], ([$tracker, solved, minutes]) => {
	const goal = $tracker?.goals?.day ?? { q: 30, h: 6 };
	return {
		solved, minutes,
		questionGoal: goal.q, hourGoal: goal.h,
		questionPct: goal.q > 0 ? Math.min(1, solved / goal.q) : 0,
		hourPct: goal.h > 0 ? Math.min(1, minutes / (goal.h * 60)) : 0
	};
});

/** Per-day solved totals for the trailing seven days, oldest first. */
export const weeklyStanding = derived(tracker, ($tracker) => {
	const days = lastNDays(7);
	const solved = days.map((key) => sumSolved($tracker?.stat?.[key]));
	const minutes = days.map((key) => focusMinutesOn($tracker?.log || [], key));
	const totalSolved = solved.reduce((a, b) => a + b, 0);
	const goal = $tracker?.goals?.week ?? { q: 200, h: 40 };
	// Week-to-date uses the Monday-based week so the target reads correctly mid-week.
	const weekStart = startOfWeek();
	let weekToDate = 0;
	for (let d = new Date(weekStart); d <= new Date(); d.setDate(d.getDate() + 1)) {
		weekToDate += sumSolved($tracker?.stat?.[dayKeyOf(d)]);
	}
	return {
		days, solved, minutes, totalSolved, weekToDate,
		peak: Math.max(1, ...solved),
		goal: goal.q,
		pct: goal.q > 0 ? Math.min(1, weekToDate / goal.q) : 0
	};
});

/** Homework that is due today or overdue, soonest first. */
export const dueHomework = derived(tracker, ($tracker) => {
	const today = todayKey();
	return ($tracker?.h || [])
		.filter((item) => !item.done && item.due && item.due <= today)
		.sort((a, b) => (a.due! < b.due! ? -1 : a.due! > b.due! ? 1 : 0));
});

export interface Recommendation { tone: 'revise' | 'homework' | 'push' | 'steady'; title: string; body: string; href: string; cta: string }

/** Lightweight heuristic that mirrors BTracker's "Smart Recommendation" nudge. */
export const recommendation = derived([tracker, dueRevision, dueHomework, dailyProgress], ([$tracker, revisions, due, progress]) => {
	if (!$tracker.norec && revisions.length > 0) {
		return { tone: 'revise', title: 'Revision is due', body: `${revisions.length} topic${revisions.length > 1 ? 's are' : ' is'} waiting on spaced repetition. A quick pass now keeps it fresh.`, href: '/revise', cta: 'Open Revise' } satisfies Recommendation;
	}
	if (due.length > 0) {
		return { tone: 'homework', title: 'Deadlines closing in', body: `${due.length} homework item${due.length > 1 ? 's are' : ' is'} due today or overdue. Knock out the top one to stay clear.`, href: '/plan', cta: 'Go to Plan' } satisfies Recommendation;
	}
	const hour = new Date().getHours();
	if (progress.solved < progress.questionGoal && hour >= 16) {
		const remaining = progress.questionGoal - progress.solved;
		return { tone: 'push', title: 'Finish today’s target', body: `You’re ${remaining} question${remaining === 1 ? '' : 's'} short of your daily goal. One focused block should close the gap.`, href: '/focus', cta: 'Start focusing' } satisfies Recommendation;
	}
	return { tone: 'steady', title: 'You’re on track', body: 'Daily targets are within reach. Keep the streak alive with a short study block.', href: '/focus', cta: 'Start a session' } satisfies Recommendation;
});

/* ------------------------------------------------------------------ *
 * Phase 3 actions.
 * ------------------------------------------------------------------ */

export function toggleHomework(id: string) {
	updateTracker((state) => {
		const index = state.h.findIndex((item) => item.id === id);
		if (index < 0) return;
		const [item] = state.h.splice(index, 1);
		item.done = !item.done;
		item.fin = item.done ? Date.now() : undefined;
		if (item.done) state.hd.push(item); else state.h.push(item);
	});
}

export function setDailyGoal(patch: Partial<GoalTarget>) {
	updateTracker((state) => { Object.assign(state.goals.day, patch); });
}

export function setAccent(color: string) {
	updateTracker((state) => { state.ui.accent = color; });
}


/**
 * Splits a session that runs past midnight so each calendar day keeps its true
 * minutes (heatmap, streak and daily totals all read the session start).
 * The tuple has no end field, so the second slice is re-anchored at 00:00.
 */
export function splitSessionAtMidnight(session: StudySession): StudySession[] {
	const [startMin, duration] = session;
	if (!Number.isFinite(startMin) || duration <= 0) return [session];
	const start = new Date(startMin * 60000);
	const end = new Date(start.getTime() + duration * 60000);
	if (dayKeyOf(start) === dayKeyOf(end)) return [session];

	const nextMidnight = new Date(start);
	nextMidnight.setHours(24, 0, 0, 0);
	const firstMinutes = Math.round((nextMidnight.getTime() - start.getTime()) / 60000);
	const secondMinutes = duration - firstMinutes;
	const midnightMin = Math.floor(nextMidnight.getTime() / 60000);
	const tail = session.slice(2);

	if (firstMinutes < 1) return [[midnightMin, duration, ...tail] as StudySession];
	if (secondMinutes < 1) return [[startMin, firstMinutes, ...tail] as StudySession];
	return [
		[startMin, firstMinutes, ...tail] as StudySession,
		[midnightMin, secondMinutes, ...tail] as StudySession
	];
}

/** Append a completed focus session to the study log. */
export function logStudySession(session: StudySession) {
	const safeMins = Number.isFinite(session[1]) ? Math.max(0, Math.round(session[1])) : 0;
	const normalized: StudySession = [session[0], safeMins, ...session.slice(2)] as StudySession;
	const parts = splitSessionAtMidnight(normalized);
	const isStopwatch = String(normalized[2] ?? '').startsWith('Stopwatch · ');
	const swKey = (s: StudySession) => `${s[0]}|${s[1]}|${s[2] ?? ''}|${s[7] ?? ''}|${s[8] ?? ''}`;
	let added = false;
	updateTracker((state) => {
		if (!state.log) state.log = [];
		const partsToAdd = isStopwatch
			? parts.filter((part) => {
					const k = swKey(part);
					return !state.log.some(
						(existing) =>
							String(existing?.[2] ?? '').startsWith('Stopwatch · ') && swKey(existing) === k
					);
				})
			: parts;
		if (!partsToAdd.length) return;
		added = true;
		for (const part of partsToAdd) state.log.push(part);
		if (!state.gamification) state.gamification = { xp: 0, level: 1, elo: { P: SEASON_START_ELO, C: SEASON_START_ELO, M: SEASON_START_ELO } };
		state.gamification.xp = (Number.isFinite(state.gamification.xp) ? state.gamification.xp : 0) + safeMins * 10;
		// Level calculation will be derived dynamically, or we can update it here.
	});
	if (!added) return;
	const sub = normalized[7];
	const ch = normalized[8];
	const validSubs = new Set(['P', 'C', 'M']);
	if (sub && validSubs.has(sub) && ch && ch.trim() && safeMins > 0) {
		applySessionBoost(sub, ch.trim(), safeMins);
	}
}

export function removeStudySession(target: StudySession): StudySession | null {
	let removed: StudySession | null = null;
	updateTracker((state) => {
		if (!Array.isArray(state.log)) return;
		const idx = state.log.findIndex(
			(s) =>
				s[0] === target[0] &&
				s[1] === target[1] &&
				s[2] === target[2] &&
				(s[7] ?? '') === (target[7] ?? '') &&
				(s[8] ?? '') === (target[8] ?? '')
		);
		if (idx === -1) return;
		removed = state.log.splice(idx, 1)[0];
		const mins = Number(removed[1]);
		if (state.gamification && Number.isFinite(mins) && mins > 0) {
			state.gamification.xp = Math.max(0, (state.gamification.xp || 0) - Math.round(mins) * 10);
		}
	});
	return removed;
}

/** Trigger Ascension (Prestige) for students who reached God Tier (1600+ Elo). */
export function triggerAscend(): boolean {
	let success = false;
	updateTracker((state) => {
		if (!state.gamification) state.gamification = { xp: 0, level: 1, elo: { P: SEASON_START_ELO, C: SEASON_START_ELO, M: SEASON_START_ELO } };
		success = ascend(state.gamification);
	});
	return success;
}

/** Convenience wrapper that builds a StudySession tuple from timer results. */
export function recordFocus(opts: { startedEpochMinutes: number; durationMinutes: number; activity: string; deadlineId: string | null; speedrun?: number; target?: number; completed?: number; subject?: string | null; chapter?: string | null }) {
	const dur = Number.isFinite(opts.durationMinutes) ? Math.max(1, Math.round(opts.durationMinutes)) : 1;
	const startMin = Number.isFinite(opts.startedEpochMinutes) ? opts.startedEpochMinutes : Math.floor(Date.now() / 60000) - dur;
	logStudySession([startMin, dur, opts.activity, opts.deadlineId, opts.speedrun, opts.target, opts.completed, opts.subject ?? undefined, opts.chapter ?? undefined]);
}

export const sessionsToday = derived(tracker, ($tracker) => ($tracker?.log || []).filter((session) => sessionDayKey(session) === todayKey()));

/* ------------------------------------------------------------------ *
 * Midnight rollover
 * ------------------------------------------------------------------ */

const ROLLOVER_INTERVAL_MS = 60_000;
let rolloverInterval: ReturnType<typeof setInterval> | null = null;

/** A running — or partially elapsed — focus session must never be disturbed by a day change. */
function focusSessionBlocksRollover(): boolean {
	return isRolloverBlocked();
}

function applyDayRollover(today: string) {
	let carried = 0;
	const previousDue = new Map<string, string>();

	updateTracker((s) => {
		if (s.meta.lastActiveDay === today) return;
		// First run just records the day — there is no prior day to roll over.
		if (!s.meta.lastActiveDay) {
			s.meta.lastActiveDay = today;
			return;
		}
		const now = Date.now();
		for (const task of s.h) {
			// Carry every overdue task, not just yesterday's: a multi-day gap would
			// otherwise strand work from the days the app was closed.
			if (!task.due || task.due >= today) continue;
			if (task.done || task.locked || task.isClass || task.kind === 'class') continue;
			if (task.title && task.title.toLowerCase().startsWith('[class]')) continue;
			previousDue.set(task.id, task.due);
			task.due = today;
			task.updated = now;
			carried++;
		}
		s.meta.lastActiveDay = today;
	});

	if (carried === 0) return;
	triggerToast({
		text: `${carried} unfinished task${carried === 1 ? '' : 's'} carried over to today`,
		actionLabel: 'Undo',
		onAction: () => {
			updateTracker((s) => {
				for (const task of s.h) {
					const due = previousDue.get(task.id);
					if (!due) continue;
					task.due = due;
					task.updated = Date.now();
				}
			});
			triggerToast('Carry-over undone');
		}
	});
}

/**
 * Runs the daily archiving exactly once per day. While a focus session is
 * active the rollover is skipped, so the in-progress task is never yanked out
 * of the planner; the 60s watcher retries as soon as the timer stops.
 */
export async function checkDayRollover(): Promise<'none' | 'deferred' | 'rolled'> {
	if (typeof window === 'undefined') return 'none';
	// Writing before the persisted state is loaded would overwrite it with defaults.
	if (get(hydration) !== 'ready') return 'none';
	const today = todayKey();
	if (get(tracker).meta?.lastActiveDay === today) return 'none';
	if (focusSessionBlocksRollover()) return 'deferred';
	applyDayRollover(today);
	return 'rolled';
}

/** Starts the midnight watcher. Safe to call once from the root layout. */
export function startDayRolloverWatch(): () => void {
	if (typeof window === 'undefined') return () => {};
	if (rolloverInterval) clearInterval(rolloverInterval);
	const tick = () => { void checkDayRollover(); };
	rolloverInterval = setInterval(tick, ROLLOVER_INTERVAL_MS);
	const onFocus = () => tick();
	const onVisibility = () => { if (document.visibilityState === 'visible') tick(); };
	window.addEventListener('focus', onFocus);
	document.addEventListener('visibilitychange', onVisibility);
	void checkDayRollover();
	return () => {
		if (rolloverInterval) clearInterval(rolloverInterval);
		rolloverInterval = null;
		window.removeEventListener('focus', onFocus);
		document.removeEventListener('visibilitychange', onVisibility);
	};
}

/* ------------------------------------------------------------------ *
 * Recovery snapshots — reversible destructive actions
 * ------------------------------------------------------------------ */

/** Saves the live state before an import/reset so the action can be undone. */
export function captureRecoverySnapshot(reason: string): Promise<boolean> {
	return persistRecoverySnapshot(get(tracker), reason);
}

export async function restoreRecoverySnapshot(): Promise<boolean> {
	const snapshot = await persistLoadRecoverySnapshot();
	if (!snapshot) return false;
	// Keep the current state recoverable too, in case the snapshot is the wrong one.
	await persistRecoverySnapshot(get(tracker), 'Before recovery restore');
	replaceTracker(snapshot);
	return true;
}

export { getRecoverySnapshotMeta, clearRecoverySnapshot };
export type { RecoverySnapshotMeta };

/* ------------------------------------------------------------------ *
 * BTracker feature set — profile, planner, goals, reflection, sessions,
 * spaced revision and the analytics selectors that feed them.
 * ------------------------------------------------------------------ */

const uid = () => Math.random().toString(36).slice(2, 10);
const makeId = (prefix = 'id') =>
	typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
		? crypto.randomUUID()
		: `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

/** Transient UI signals (not persisted). */
export type ToastPayload = string | {
	text: string;
	actionLabel?: string;
	onAction?: () => void;
};
export const celebration = writable<ToastPayload | null>(null);

export function triggerToast(payload: ToastPayload) {
	celebration.set(payload);
}

export const commandPaletteOpen = writable(false);
export const plannerPrompt = writable<string | null>(null);
export const customizingHome = writable(false);
export const formulaVaultOpen = writable(false);
export interface FormulaVaultFilter {
	search?: string;
	chapter?: string;
	subject?: 'ALL' | 'P' | 'C' | 'M';
}
export const formulaVaultFilter = writable<FormulaVaultFilter>({});

export function openFormulaVault(params?: FormulaVaultFilter) {
	if (params) {
		formulaVaultFilter.set(params);
	}
	formulaVaultOpen.set(true);
}

export interface FeynmanDuckParams {
	subject?: 'P' | 'C' | 'M' | string;
	chapter?: string;
	concept?: string;
}
export const feynmanDuckOpen = writable(false);
export const feynmanDuckTopic = writable<FeynmanDuckParams | null>(null);

export function openFeynmanDuck(params?: FeynmanDuckParams) {
	if (params) {
		feynmanDuckTopic.set(params);
	}
	feynmanDuckOpen.set(true);
}

export function closeFeynmanDuck() {
	feynmanDuckOpen.set(false);
}

export const wrappedStoryOpen = writable(false);
export function openWrappedStory() {
	wrappedStoryOpen.set(true);
}
export function closeWrappedStory() {
	wrappedStoryOpen.set(false);
}

export const aiToolkitOpen = writable(false);
export function openAiToolkit() {
	aiToolkitOpen.set(true);
}
export function closeAiToolkit() {
	aiToolkitOpen.set(false);
}

export const formulaDrillOpen = writable(false);
export const formulaDrillSubject = writable<'all' | 'P' | 'C' | 'M'>('all');
export function openFormulaDrill(subject: 'all' | 'P' | 'C' | 'M' = 'all') {
	formulaDrillSubject.set(subject);
	formulaDrillOpen.set(true);
}

import { testDaySheetOpen, openTestDaySheet, closeTestDaySheet, setTestDaySheetTrackerUpdater } from '$lib/stores/testDaySheet';
setTestDaySheetTrackerUpdater(updateTracker);
export { testDaySheetOpen, openTestDaySheet, closeTestDaySheet };

export const quickLogOpen = writable(false);
export function openQuickLog() { quickLogOpen.set(true); }
export function closeQuickLog() { quickLogOpen.set(false); }

export const studySessionOpen = writable(false);
export function openStudySession() { studySessionOpen.set(true); }
export function closeStudySession() { studySessionOpen.set(false); }

export const zenMode = writable(false);
export function toggleZenMode() { zenMode.update((v) => !v); }

export const shortcutsModalOpen = writable<boolean>(false);
export function openShortcutsModal() { shortcutsModalOpen.set(true); }
export function closeShortcutsModal() { shortcutsModalOpen.set(false); }

export function addFlashcard(card: { front: string; back: string; subject: string; chapter: string }) {
	updateTracker((s) => {
		if (!s.flashcards) s.flashcards = [];
		const rawSub = (card.subject || '').trim().toLowerCase();
		let normSub: 'P' | 'C' | 'M' = 'P';
		if (rawSub === 'p' || rawSub === 'phy' || rawSub === 'physics') {
			normSub = 'P';
		} else if (rawSub === 'c' || rawSub === 'chem' || rawSub === 'chemistry') {
			normSub = 'C';
		} else if (rawSub === 'm' || rawSub === 'math' || rawSub === 'maths' || rawSub === 'mathematics') {
			normSub = 'M';
		}
		s.flashcards.push({
			id: crypto.randomUUID ? crypto.randomUUID() : `fc_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
			front: card.front,
			back: card.back,
			subject: normSub,
			chapter: card.chapter || 'General',
			interval: 1,
			repetition: 0,
			efactor: 2.5,
			nextReviewAt: Date.now()
		});
	});
}

export function updateFlashcard(id: string, patch: Partial<Flashcard>) {
	updateTracker((s) => {
		if (!s.flashcards) return;
		const idx = s.flashcards.findIndex((c) => c.id === id);
		if (idx !== -1) {
			s.flashcards[idx] = { ...s.flashcards[idx], ...patch };
		}
	});
}

export function markDeleted(s: TrackerState, id: string): void {
	s.deletedIds ??= {};
	s.deletedIds[id] = Date.now();
}

export function deleteFlashcard(id: string) {
	updateTracker((s) => {
		markDeleted(s, id);
		if (!s.flashcards) return;
		s.flashcards = s.flashcards.filter((c) => c.id !== id);
	});
}

export function saveAiMentorSession(session: AiMentorSession) {
	updateTracker((s) => {
		if (!s.aiMentorSessions) s.aiMentorSessions = [];
		const idx = s.aiMentorSessions.findIndex((item) => item.id === session.id);
		if (idx !== -1) {
			s.aiMentorSessions[idx] = { ...session, updatedAt: Date.now() };
		} else {
			s.aiMentorSessions.unshift({ ...session, updatedAt: Date.now() });
		}
		if (s.aiMentorSessions.length > 50) {
			s.aiMentorSessions = s.aiMentorSessions.slice(0, 50);
		}
	});
}

export function deleteAiMentorSession(id: string) {
	updateTracker((s) => {
		markDeleted(s, id);
		if (!s.aiMentorSessions) return;
		s.aiMentorSessions = s.aiMentorSessions.filter((item) => item.id !== id);
	});
}

export function clearAiMentorSessions(userId?: string) {
	updateTracker((s) => {
		if (!s.aiMentorSessions) return;
		if (userId) {
			for (const session of s.aiMentorSessions) {
				if (session.userId === userId || (!session.userId && userId === 'guest')) {
					markDeleted(s, session.id);
				}
			}
			s.aiMentorSessions = s.aiMentorSessions.filter((session) => {
				if (userId === 'guest') return Boolean(session.userId && session.userId !== 'guest');
				return session.userId !== userId;
			});
		} else {
			for (const session of s.aiMentorSessions) {
				markDeleted(s, session.id);
			}
			s.aiMentorSessions = [];
		}
	});
}

export function setProfileName(name: string) { updateTracker((s) => { s.meta.name = name; }); }
export function updateCoachingProfile(type: CoachingType, name: string) {
	updateTracker((s) => {
		s.coaching_type = type;
		s.coaching_name = type === 'BT' ? DEFAULT_BT_NAME : (name.trim() || 'Other');
	});
}
export function setExamDate(date: string | null) { updateTracker((s) => { s.meta.exam = date; }); }
export function setWeeklyGoalHours(hours: number) { updateTracker((s) => { s.meta.weekGoalH = Math.max(1, Math.round(hours)); }); }
export function setStreakGoalHours(hours: number) { updateTracker((s) => { s.meta.streakGoalH = Math.max(1, Math.round(hours)); }); }

/* Planner tasks ------------------------------------------------------ */

export interface PlannerDraft {
	title: string; col: number; s: string; st: string; en: string;
	rec: 'once' | 'daily' | 'weekly'; hrs: number; test: boolean;
}

export function addPlannerTask(day: string, draft: PlannerDraft) {
	updateTracker((s) => {
		const now = Date.now();
		const days: string[] = [day];
		if (draft.rec === 'daily') {
			for (let i = 1; i < 7; i++) {
				days.push(addDaysKey(day, i));
			}
		} else if (draft.rec === 'weekly') {
			for (let i = 1; i <= 4; i++) {
				days.push(addDaysKey(day, i * 7));
			}
		}

		for (const d of days) {
			s.h.push({
				id: uid(),
				kind: 'task',
				title: draft.title,
				due: d,
				done: false,
				subs: [],
				s: draft.s || undefined,
				col: draft.col,
				st: draft.st,
				en: draft.en,
				rec: draft.rec,
				hrs: draft.hrs,
				test: draft.test || undefined,
				updated: now
			});
		}
	});
}

export function patchTask(id: string, patch: Partial<HomeworkItem>) {
	updateTracker((s) => {
		const task = s.h.find((item) => item.id === id) ?? s.hd.find((item) => item.id === id);
		if (task) {
			Object.assign(task, patch, { updated: Date.now() });
		}
	});
}

export function deleteTask(id: string) {
	updateTracker((s) => {
		markDeleted(s, id);
		const task = (s.h || []).find((item) => item.id === id) ?? (s.hd || []).find((item) => item.id === id);
		if (task?.todoId && s.todos) {
			const linked = s.todos.find((t) => t.id === task.todoId);
			if (linked) {
				linked.updated = Date.now();
			}
		}
		s.h = (s.h || []).filter((item) => item.id !== id);
		s.hd = (s.hd || []).filter((item) => item.id !== id);
	});
}

/** Flips a planner task's done state; returns the new state so callers can celebrate. */
export function toggleTask(id: string): boolean {
	let done = false;
	updateTracker((s) => {
		const list = s.h.some((item) => item.id === id) ? s.h : s.hd;
		const task = list.find((item) => item.id === id);
		if (!task) return;
		// Timetable coaching classes are scheduled fixtures and can NEVER be ticked or toggled
		if (
			task.isClass === true ||
			task.kind === 'class' ||
			task.locked === true ||
			(task.title && task.title.toLowerCase().startsWith('[class]'))
		) {
			return;
		}
		task.done = !task.done;
		task.fin = task.done ? Date.now() : undefined;
		task.updated = Date.now();
		done = Boolean(task.done);

		// Synchronize subtasks
		if (task.subs && task.subs.length > 0) {
			for (let i = 0; i < task.subs.length; i++) {
				const item = task.subs[i];
				if (typeof item === 'object' && item !== null) {
					item.done = task.done;
				} else if (typeof item === 'string') {
					task.subs[i] = { id: uid(), title: item, done: task.done };
				}
			}
		}

		// Synchronize linked Todo item
		if (task.todoId) {
			const linkedTodo = s.todos?.find((t) => t.id === task.todoId);
			if (linkedTodo) {
				linkedTodo.done = task.done;
				linkedTodo.updated = Date.now();
				if (linkedTodo.subtasks && linkedTodo.subtasks.length > 0) {
					for (const st of linkedTodo.subtasks) st.done = task.done;
				}
			}
		}

		if (task.done) {
			s.h = s.h.filter((i) => i.id !== id);
			s.hd = s.hd.filter((i) => i.id !== id);
			s.hd.push(task);
		} else {
			s.hd = s.hd.filter((i) => i.id !== id);
			s.h = s.h.filter((i) => i.id !== id);
			s.h.push(task);
		}
	});
	return done;
}

export function moveTaskToDay(id: string, day: string) { patchTask(id, { due: day }); }

/** Reorders two tasks of the same day inside the flat homework array. */
export function reorderDayTasks(dragId: string, overId: string) {
	updateTracker((s) => {
		const from = s.h.findIndex((item) => item.id === dragId);
		const to = s.h.findIndex((item) => item.id === overId);
		if (from < 0 || to < 0) return;
		const [moved] = s.h.splice(from, 1);
		moved.updated = Date.now();
		s.h.splice(to, 0, moved);
	});
}

export function addSubtask(id: string, textOrSub: string | PlannerSubtask) {
	updateTracker((s) => {
		const task = s.h.find((item) => item.id === id) ?? s.hd.find((item) => item.id === id);
		if (!task) return;
		const subs = Array.isArray(task.subs) ? task.subs : [];
		const newSub: PlannerSubtask = typeof textOrSub === 'string'
			? { id: uid(), title: textOrSub.trim(), done: false }
			: textOrSub;
		subs.push(newSub);
		task.subs = subs;
		task.updated = Date.now();
	});
}

export function togglePlannerSubtask(taskId: string, subIndex: number) {
	updateTracker((s) => {
		const list = s.h.some((item) => item.id === taskId) ? s.h : s.hd;
		const task = list.find((item) => item.id === taskId);
		if (!task || !task.subs || !task.subs[subIndex]) return;

		let sub = task.subs[subIndex];
		if (typeof sub === 'string') {
			sub = { id: uid(), title: sub, done: false };
			task.subs[subIndex] = sub;
		}

		sub.done = !sub.done;
		task.updated = Date.now();

		// Auto-complete parent task when all subtasks are done
		const allDone = task.subs.length > 0 && task.subs.every((item) => {
			if (typeof item === 'string') return false;
			return item.done;
		});

		if (allDone && !task.done) {
			task.done = true;
			task.fin = Date.now();
			s.h = s.h.filter((i) => i.id !== taskId);
			s.hd = s.hd.filter((i) => i.id !== taskId);
			s.hd.push(task);
			if (task.todoId) {
				const linkedTodo = s.todos?.find((t) => t.id === task.todoId);
				if (linkedTodo) {
					linkedTodo.done = true;
					linkedTodo.updated = Date.now();
				}
			}
		} else if (!allDone && task.done) {
			task.done = false;
			task.fin = undefined;
			s.hd = s.hd.filter((i) => i.id !== taskId);
			s.h = s.h.filter((i) => i.id !== taskId);
			s.h.push(task);
			if (task.todoId) {
				const linkedTodo = s.todos?.find((t) => t.id === task.todoId);
				if (linkedTodo) {
					linkedTodo.done = false;
					linkedTodo.updated = Date.now();
				}
			}
		}
	});
}

export function removeSubtask(id: string, index: number) {
	updateTracker((s) => {
		const task = s.h.find((item) => item.id === id) ?? s.hd.find((item) => item.id === id);
		if (!task || !Array.isArray(task.subs)) return;
		task.subs.splice(index, 1);
		task.updated = Date.now();
	});
}

/* To Do list --------------------------------------------------------- */

export interface TodoDraft { title: string; sub?: string; ch?: number; source?: 'manual' | 'btest' | 'brain-dump' }

export const openTodos = derived(tracker, ($t) => ($t?.todos || []).filter((item) => !item.done));

export function addTodo(draft: TodoDraft) {
	const title = draft.title.trim();
	if (!title) return;
	updateTracker((s) => {
		const id = uid();
		if (s.deletedTodos) delete s.deletedTodos[id];
		s.todos.push({ id, title, done: false, created: Date.now(), updated: Date.now(), sub: draft.sub, ch: draft.ch, source: draft.source ?? 'manual' });
	});
}

/** Adds several To Do items in one save; skips titles already present (open or done). */
export function addTodos(drafts: TodoDraft[]): number {
	const clean = drafts.map((d) => ({ ...d, title: d.title.trim() })).filter((d) => d.title);
	if (!clean.length) return 0;
	let added = 0;
	updateTracker((s) => {
		const seen = new Set(s.todos.map((t) => t.title.toLowerCase()));
		for (const d of clean) {
			const key = d.title.toLowerCase();
			if (seen.has(key)) continue;
			seen.add(key);
			const id = uid();
			if (s.deletedTodos) delete s.deletedTodos[id];
			s.todos.push({ id, title: d.title, done: false, created: Date.now(), updated: Date.now(), sub: d.sub, ch: d.ch, source: d.source ?? 'btest' });
			added += 1;
		}
	});
	return added;
}

export function toggleTodo(id: string) {
	updateTracker((s) => {
		const item = s.todos.find((t) => t.id === id);
		if (item) {
			item.done = !item.done;
			item.updated = Date.now();
			if (item.subtasks && item.subtasks.length > 0) {
				for (const st of item.subtasks) {
					st.done = item.done;
				}
			}

			// Synchronize linked Planner task if any
			const linkedTask = s.h.find((t) => t.todoId === id) ?? s.hd.find((t) => t.todoId === id);
			if (linkedTask && linkedTask.done !== item.done) {
				linkedTask.done = item.done;
				linkedTask.fin = item.done ? Date.now() : undefined;
				linkedTask.updated = Date.now();
				if (linkedTask.subs && linkedTask.subs.length > 0) {
					for (let i = 0; i < linkedTask.subs.length; i++) {
						const sub = linkedTask.subs[i];
						if (typeof sub === 'object' && sub !== null) {
							sub.done = item.done;
						} else if (typeof sub === 'string') {
							linkedTask.subs[i] = { id: uid(), title: sub, done: item.done };
						}
					}
				}
				if (item.done) {
					s.h = s.h.filter((i) => i.id !== linkedTask.id);
					s.hd = s.hd.filter((i) => i.id !== linkedTask.id);
					s.hd.push(linkedTask);
				} else {
					s.hd = s.hd.filter((i) => i.id !== linkedTask.id);
					s.h = s.h.filter((i) => i.id !== linkedTask.id);
					s.h.push(linkedTask);
				}
			}
		}
	});
}

export function deleteTodo(id: string) {
	updateTracker((s) => {
		s.deletedTodos ??= {};
		s.deletedTodos[id] = Date.now();
		markDeleted(s, id);
		s.todos = (s.todos || []).filter((t) => t.id !== id);
		for (const t of s.h || []) {
			if (t.todoId === id) {
				delete t.todoId;
				t.updated = Date.now();
			}
		}
		for (const t of s.hd || []) {
			if (t.todoId === id) {
				delete t.todoId;
				t.updated = Date.now();
			}
		}
	});
}

/** Reorders the To Do list by moving dragId onto overId's position. */
export function reorderTodo(dragId: string, overId: string) {
	updateTracker((s) => {
		const from = s.todos.findIndex((t) => t.id === dragId);
		const to = s.todos.findIndex((t) => t.id === overId);
		if (from < 0 || to < 0 || from === to) return;
		const [moved] = s.todos.splice(from, 1);
		s.todos.splice(to, 0, moved);
	});
}


export function addTodoSubtask(todoId: string, title: string) {
	title = title.trim();
	if (!title) return;
	updateTracker((s) => {
		const item = s.todos.find((t) => t.id === todoId);
		if (!item) return;
		item.subtasks ??= [];
		item.subtasks.push({ id: uid(), title, done: false });
		item.done = false; // automatically uncheck parent if a new subtask is added
		item.updated = Date.now();
	});
}

export function toggleTodoSubtask(todoId: string, subtaskId: string) {
	let parentCompleted = false;
	updateTracker((s) => {
		const todo = s.todos.find(t => t.id === todoId);
		if (todo && todo.subtasks) {
			const sub = todo.subtasks.find(st => st.id === subtaskId);
			if (sub) {
				sub.done = !sub.done;
			}
			// Auto-complete parent if all subtasks are done
			if (todo.subtasks.length > 0 && todo.subtasks.every(st => st.done)) {
				todo.done = true;
				parentCompleted = true;
			} else {
				todo.done = false;
			}
			todo.updated = Date.now();

			const linkedTask = s.h.find((t) => t.todoId === todoId) ?? s.hd.find((t) => t.todoId === todoId);
			if (linkedTask) {
				linkedTask.subs = todo.subtasks.map((st) => ({ id: st.id, title: st.title, done: Boolean(st.done) }));
				linkedTask.updated = Date.now();
				if (linkedTask.done !== todo.done) {
					linkedTask.done = todo.done;
					linkedTask.fin = todo.done ? Date.now() : undefined;
					if (todo.done) {
						s.h = s.h.filter((i) => i.id !== linkedTask.id);
						s.hd = s.hd.filter((i) => i.id !== linkedTask.id);
						s.hd.push(linkedTask);
					} else {
						s.hd = s.hd.filter((i) => i.id !== linkedTask.id);
						s.h = s.h.filter((i) => i.id !== linkedTask.id);
						s.h.push(linkedTask);
					}
				}
			}
		}
	});
	return parentCompleted;
}

export function deleteTodoSubtask(todoId: string, subtaskId: string) {
	updateTracker((s) => {
		const todo = s.todos.find(t => t.id === todoId);
		if (todo && todo.subtasks) {
			todo.subtasks = todo.subtasks.filter(st => st.id !== subtaskId);
			todo.updated = Date.now();
		}
	});
}

/**
 * Bulk adds standard substeps (e.g. ['Ex 1', 'Ex 2']) to todos matching a source filter ('btest', 'all', etc.)
 */
export function addTodoSubsteps(filterSource: string = 'btest', substeps: string[] = ['Ex 1', 'Ex 2']): number {
	const cleanSubsteps = substeps.map((s) => s.trim()).filter(Boolean);
	if (!cleanSubsteps.length) return 0;
	let updatedCount = 0;
	updateTracker((s) => {
		const hasExplicitBtest = s.todos.some((t) => t.source === 'btest' || t.source === 'syllabus' || (t.title && t.title.toLowerCase().includes('btest')));
		for (const todo of s.todos) {
			const matchesSource =
				!filterSource ||
				filterSource === 'all' ||
				todo.source === filterSource ||
				(filterSource === 'btest' && (
					todo.source === 'btest' ||
					todo.source === 'syllabus' ||
					todo.source === 'pdf' ||
					(todo.title && todo.title.toLowerCase().includes('btest')) ||
					// Resilient fallback: if no explicit btest source exists, match any syllabus chapter todo or open todo
					(!hasExplicitBtest && (Boolean(todo.ch) || Boolean(todo.sub)))
				));

			if (matchesSource) {
				todo.subtasks ??= [];
				const existing = new Set(todo.subtasks.map((st) => st.title.trim().toLowerCase()));
				let addedToThisTodo = false;
				for (const title of cleanSubsteps) {
					if (!existing.has(title.toLowerCase())) {
						todo.subtasks.push({ id: uid(), title, done: false });
						existing.add(title.toLowerCase());
						addedToThisTodo = true;
					}
				}
				if (addedToThisTodo) {
					todo.done = false;
					todo.updated = Date.now();
					updatedCount++;
				}
			}
		}
	});
	return updatedCount;
}

/**
 * Transfers active/open To Do items to the daily planner ($tracker.h) on targetDayKey
 */
export function transferTodosToPlanner(targetDayKey?: string): number {
	const day = targetDayKey || todayKey();
	let transferred = 0;
	updateTracker((s) => {
		s.h ??= [];
		const openTodos = s.todos.filter((t) => !t.done);
		const existingTitles = new Set([
			...(s.h || []),
			...(s.hd || [])
		].map((task) => (task.title || '').trim().toLowerCase()).filter(Boolean));

		for (const todo of openTodos) {
			if (!existingTitles.has(todo.title.trim().toLowerCase())) {
				s.h.push({
					id: uid(),
					title: todo.title,
					due: day,
					done: false,
					s: todo.sub as any,
					ch: todo.ch,
					hrs: 1,
					subs: (todo.subtasks || []).map((st) => ({ id: st.id || uid(), title: st.title, done: Boolean(st.done) })),
					todoId: todo.id,
					updated: Date.now()
				});
				existingTitles.add(todo.title.trim().toLowerCase());
				transferred++;
			}
		}
	});
	return transferred;
}

export function clearDoneTodos() {
	updateTracker((s) => {
		s.deletedTodos ??= {};
		const now = Date.now();
		const clearedIds = new Set<string>();
		for (const t of s.todos || []) {
			if (t.done) {
				s.deletedTodos[t.id] = now;
				markDeleted(s, t.id);
				clearedIds.add(t.id);
			}
		}
		if (clearedIds.size > 0) {
			for (const task of [...(s.h || []), ...(s.hd || [])]) {
				if (task.todoId && clearedIds.has(task.todoId)) {
					delete task.todoId;
					task.updated = now;
				}
			}
		}
		s.todos = (s.todos || []).filter((t) => !t.done);
	});
}

/* chapter checklist -------------------------------------------------- */
export const CHECKLIST_DEFAULT_COLS = ['Read Theory', 'Solved PYQs', 'Short Notes'];

const checklistGrid = (s: TrackerState, sub: string) => {
	s.chapterGrids ??= {};
	s.chapterGrids[sub] ??= { cols: [...CHECKLIST_DEFAULT_COLS], data: {}, started: {} };
	s.chapterGrids[sub].started ??= {};
	return s.chapterGrids[sub];
};

export function toggleChecklistCell(sub: string, chNo: number, colIdx: number) {
	updateTracker((s) => {
		const grid = checklistGrid(s, sub);
		const row = (grid.data[chNo] ??= []);
		row[colIdx] = row[colIdx] === '✓' ? '' : '✓';
		if (row[colIdx] === '✓') {
			grid.started ??= {};
			grid.started[chNo] = true;
		}
	});
}

export function toggleChapterStarted(sub: string, chNo: number) {
	updateTracker((s) => {
		const grid = checklistGrid(s, sub);
		grid.started ??= {};
		grid.started[chNo] = !grid.started[chNo];
	});
}

export function addChecklistColumn(sub: string, name: string) {
	const label = name.trim();
	if (!label) return;
	updateTracker((s) => { checklistGrid(s, sub).cols.push(label); });
}

export function removeChecklistColumn(sub: string, colIdx: number) {
	updateTracker((s) => {
		const grid = checklistGrid(s, sub);
		grid.cols.splice(colIdx, 1);
		for (const row of Object.values(grid.data || {})) {
			if (Array.isArray(row)) row.splice(colIdx, 1);
		}
	});
}

export function saveRoutine(name: string, day: string) {
	updateTracker((s) => {
		const all = [...(s.h || []), ...(s.hd || [])];
		const tasks = all.filter((item) => item.due === day).map((item) => ({ t: item.title ?? '', col: item.col ?? 0, s: item.s ?? '', hrs: item.hrs ?? 0 }));
		if (!tasks.length) return;
		s.lib.push({ id: uid(), n: name, tasks });
	});
}

export function applyRoutine(id: string, day: string) {
	updateTracker((s) => {
		const routine = s.lib.find((entry) => entry.id === id);
		if (!routine) return;
		const now = Date.now();
		for (const task of routine.tasks) {
			s.h.push({ id: uid(), kind: 'task', title: task.t, due: day, done: false, subs: [], col: task.col, s: task.s || undefined, hrs: task.hrs, updated: now });
		}
	});
}

export function deleteRoutine(id: string) {
	updateTracker((s) => {
		markDeleted(s, id);
		s.lib = (s.lib || []).filter((entry) => entry.id !== id);
	});
}

/* Goals tracker ------------------------------------------------------ */

export function addGoal(goal: Omit<TrackerGoal, 'id' | 'created'>) {
	updateTracker((s) => { s.gt.unshift({ ...goal, id: uid(), created: Date.now() }); });
}
export function patchGoal(id: string, patch: Partial<TrackerGoal>) {
	updateTracker((s) => { const goal = s.gt.find((entry) => entry.id === id); if (goal) Object.assign(goal, patch); });
}
export function deleteGoal(id: string) {
	updateTracker((s) => {
		markDeleted(s, id);
		s.gt = s.gt.filter((entry) => entry.id !== id);
	});
}
export function toggleMilestone(goalId: string, milestoneId: string) {
	updateTracker((s) => {
		const goal = s.gt.find((entry) => entry.id === goalId);
		const milestone = goal?.milestones.find((entry) => entry.id === milestoneId);
		if (milestone) milestone.done = !milestone.done;
	});
}

export const goalProgress = (goal: TrackerGoal): number => {
	if (goal.type === 'pyq') return goal.target > 0 ? Math.min(1, goal.solved / goal.target) : 0;
	if (!goal.milestones.length) return 0;
	return goal.milestones.filter((m) => m.done).length / goal.milestones.length;
};
export const goalStatus = (goal: TrackerGoal, today = todayKey()): 'completed' | 'overdue' | 'in-progress' => {
	if (goalProgress(goal) >= 1) return 'completed';
	return goal.deadline && goal.deadline < today ? 'overdue' : 'in-progress';
};

/* Reflection journal -------------------------------------------------- */

export function setReflection(day: string, tab: 'post' | 'mistakes', text: string) {
	updateTracker((s) => {
		const entry = s.refl[day] ?? (s.refl[day] = { post: '', mistakes: '', savedAt: null });
		entry[tab] = text;
		entry.savedAt = new Date().toISOString();
	});
}

/* Subject hub sessions + manual logs ---------------------------------- */

export function addSubjectSession(input: { sub: string; ch: string; att: number; cor: number }) {
	updateTracker((s) => {
		const day = todayKey();
		s.sess.unshift({ id: uid(), day, sub: input.sub, ch: input.ch, att: input.att, cor: input.cor, at: Date.now() });
		const bucket = s.stat[day] ?? (s.stat[day] = {});
		bucket[input.sub] = (Number(bucket[input.sub]) || 0) + input.cor;
	});
}

export interface UniversalSessionInput {
	sub: string;
	ch: string;
	source: UniversalSource;
	sourceName?: string;
	label?: string;
	att: number;
	solved: number;
	doubt?: number;
}

export function logUniversalSession(input: UniversalSessionInput): string {
	const id = uid();
	updateTracker((s) => {
		const day = todayKey();
		const att = Math.max(0, Math.round(Number(input.att) || 0));
		const solved = Math.min(att, Math.max(0, Math.round(Number(input.solved) || 0)));
		const doubt = Math.min(att, Math.max(0, Math.round(Number(input.doubt) || 0)));
		s.sess.unshift({
			id, day, sub: input.sub, ch: input.ch.trim() || 'General', att, cor: solved, at: Date.now(),
			kind: 'universal', source: input.source,
			sourceName: input.sourceName?.trim() || undefined,
			label: input.label?.trim() || undefined,
			doubt
		});
		const bucket = s.stat[day] ?? (s.stat[day] = {});
		bucket[input.sub] = (Number(bucket[input.sub]) || 0) + solved;
		if (!s.gamification) s.gamification = { xp: 0, level: 1, elo: { P: SEASON_START_ELO, C: SEASON_START_ELO, M: SEASON_START_ELO } };
		if (att > 0) {
			s.gamification.xp += 10 * solved;
			applyEloResult(s.gamification, input.sub, (solved / att) * 100, 100, Math.min(1, Math.max(1, att) * 0.01));
		}
	});
	return id;
}

export function deleteUniversalSession(id: string) {
	updateTracker((s) => {
		markDeleted(s, id);
		const entry = s.sess.find((candidate) => candidate.id === id && candidate.kind === 'universal');
		if (!entry) return;
		s.sess = s.sess.filter((candidate) => candidate.id !== id);
		// Keep the day/subject heatmap honest when an accidental log is removed.
		const bucket = s.stat[entry.day] ?? (s.stat[entry.day] = {});
		const next = Math.max(0, (Number(bucket[entry.sub]) || 0) - (Number(entry.cor) || 0));
		if (next > 0) bucket[entry.sub] = next;
		else delete bucket[entry.sub];
		if (!Object.keys(bucket).length) delete s.stat[entry.day];
		if (s.gamification) s.gamification.xp = Math.max(0, s.gamification.xp - 10 * (Number(entry.cor) || 0));
	});
}
export const deleteSession = deleteUniversalSession;

export function logManualMinutes(minutes: number, subject: string | null, chapter?: string | null) {
	if (!Number.isFinite(minutes) || minutes <= 0) return;
	const dur = Math.max(1, Math.round(minutes));
	const start = Math.floor(Date.now() / 60000) - dur;
	logStudySession([start, dur, 'Manual', null, undefined, undefined, undefined, subject ?? undefined, chapter ?? undefined]);
}

/* Spaced revision ----------------------------------------------------- */

export function addRevisionPlan(input: { sub: string; ch: string; method: 'steady' | 'fast' | 'smart' }) {
	updateTracker((s) => {
		const key = `${input.sub}:${input.ch}`;
		if (s.deletedIds) delete s.deletedIds[key];
		s.rev.items[key] = {
			weight: 1, last: null, method: input.method, step: 1, sub: input.sub, ch: input.ch,
			ef: 2.5, remindDate: todayKey(), remindDone: false, userAdded: true
		};
	});
}

export function completeRevision(key: string, rating?: number) {
	updateTracker((s) => {
		const item = s.rev.items[key];
		if (!item) return;
		const method = item.method ?? 'steady';
		let step = (item.step ?? 1) + 1;
		let ef = item.ef ?? 2.5;
		let accuracy = 70; // default for non-smart
		if (method === 'smart' && rating) {
			ef = Math.min(2.8, Math.max(1.3, ef + (0.1 - (5 - rating) * (0.08 + 0.02 * rating))));
			if (rating < 3) step = 1;
			if (rating === 1) accuracy = 40;
			else if (rating === 3) accuracy = 70;
			else if (rating === 4) accuracy = 85;
			else if (rating === 5) accuracy = 100;
		}
		item.last = Date.now();
		item.step = step;
		item.ef = ef;
		item.remindDone = false;
		const nextDate = addDaysKey(todayKey(), intervalFor(method, step, ef));
		item.remindDate = nextDate;
		
		// Synchronize corresponding rev.chapters item if it exists
		const sub = item.sub || key.split(/[-:]/)[0];
		const ch = item.ch || key.split(/[-:]/).slice(1).join('-');
		const hyphenKey = `${sub}-${ch}`;
		const chapter = s.rev.chapters[hyphenKey] || s.rev.chapters[key];
		if (chapter) {
			const confidenceMap: Record<number, ConfidenceRating> = { 1: 'again', 3: 'hard', 4: 'good', 5: 'easy' };
			const conf: ConfidenceRating = (rating && confidenceMap[rating]) ? confidenceMap[rating] : 'good';
			chapter.decay = updateDecayAfterRevision(chapter.decay, conf);
			chapter.nextRevisionDate = nextDate;
		}

		// Gamification Update
		if (!s.gamification) s.gamification = { xp: 0, level: 1, elo: { P: SEASON_START_ELO, C: SEASON_START_ELO, M: SEASON_START_ELO } };
		s.gamification.xp += 50; // Flat XP for quick inline revisions
		
		const subCode = item.sub || key.split(':')[0] || 'P';
		applyEloResult(s.gamification, subCode, accuracy, 100);
	});
}

export function deleteRevision(key: string) {
	updateTracker((s) => {
		markDeleted(s, key);
		delete s.rev.items[key];
	});
}

/** Postpone a due revision by one day without advancing its spacing step. */
export function snoozeRevision(key: string) {
	updateTracker((s) => {
		const item = s.rev.items[key];
		if (item) item.remindDate = addDaysKey(todayKey(), 1);
	});
}

export const revisedToday = derived(tracker, ($t) => Object.values($t?.rev?.items || {}).filter((item) => item.last && dayKeyOf(new Date(item.last)) === todayKey()).length);

/* Feed selectors ------------------------------------------------------ */

export const upNextTasks = derived(tracker, ($t) => {
	const today = todayKey();
	return ($t?.h || [])
		.filter(
			(item) =>
				!item.done &&
				item.due &&
				item.due <= today &&
				!(
					item.isClass === true ||
					item.kind === 'class' ||
					item.locked === true ||
					(item.title && item.title.toLowerCase().startsWith('[class]'))
				)
		)
		.slice(0, 6);
});

export interface ActivityEntry {
	id: string; kind: 'questions' | 'focus'; title: string; sub: string | null;
	meta: string; right: string; badge?: string; at: number; color: string;
}

function resolveActivityTitle(sub: string | null | undefined, ch: string | undefined): string {
	if (!ch) return 'Study Session';
	const num = parseInt(ch, 10);
	if (!isNaN(num) && sub) {
		const found = syllabusChapter(sub, num);
		if (found?.name) return `${num}. ${found.name}`;
	}
	return ch;
}

export const recentActivity = derived(tracker, ($t): ActivityEntry[] => {
	const fromSessions: ActivityEntry[] = ($t?.sess || []).map((entry) => ({
		id: entry.id, kind: 'questions', title: resolveActivityTitle(entry.sub, entry.ch), sub: entry.sub,
		meta: `${entry.att} QS`, right: `${entry.att ? Math.round((entry.cor / entry.att) * 100) : 0}%`,
		at: entry.at, color: subjectColor(entry.sub)
	}));
	const fromLog: ActivityEntry[] = ($t?.log || [])
		.filter((session) => Array.isArray(session) && Number.isFinite(session[0]))
		.map((session, index) => ({
			id: `log-${index}`, kind: 'focus', title: session[7] ? `${subjectName(session[7])} Focus` : 'Focus Session', sub: session[7] ?? null,
			meta: `${Number(session[1]) || 0}M`, right: `${Number(session[1]) || 0}M`, badge: session[2] === 'Manual' ? 'MANUAL' : undefined,
			at: session[0] * 60000, color: session[7] ? subjectColor(session[7]) : '#6d5dfc'
		}));
	return [...fromSessions, ...fromLog].sort((a, b) => b.at - a.at).slice(0, 60);
});

export const subjectSolvedTotals = derived(tracker, ($t) => {
	const out: Record<string, number> = { P: 0, C: 0, M: 0 };
	if ($t.coaching_type === 'GENERIC') {
		// Universal entries carry cumulative solved counts in the practice ledger,
		// unlike BT bitmasks which need the max-of-buckets fallback below.
		for (const entry of $t.sess ?? []) {
			if (entry.sub in out) out[entry.sub] += Math.max(0, Number(entry.cor) || 0);
		}
		return out;
	}
	if ($t.d) {
		for (const [key, arr] of Object.entries($t.d)) {
			const sc = key.charAt(0);
			if (sc in out && Array.isArray(arr)) {
				let solved = 0;
				for (const cell of arr) {
					if ((cell & 1) === 1) solved++;
				}
				out[sc] += solved;
			}
		}
	}
	for (const code of ['P', 'C', 'M']) {
		try {
			const st = subjectStats($t, code);
			if (st && st.done > out[code]) out[code] = st.done;
		} catch (e) {}
	}
	for (const bucket of Object.values($t.stat || {})) {
		for (const [code, value] of Object.entries(bucket || {})) {
			if (code in out) out[code] = Math.max(out[code], Number(value) || 0);
		}
	}
	return out;
});

export const weeklyFocusMinutes = derived(tracker, ($t) => lastNDays(7).reduce((sum, key) => sum + focusMinutesOn($t?.log || [], key), 0));

export { isStreakDayMet, calculateStreakDays };

export const streakDays = derived(tracker, ($t) => calculateStreakDays($t));

export function autoCheckStreakFreeze() {
	updateTracker((state) => {
		if (!state.streakFreezes) state.streakFreezes = { available: 2, usedDates: [] };
		const yesterday = addDaysKey(todayKey(), -1);
		const dayBeforeYesterday = addDaysKey(todayKey(), -2);

		const yesterdayStudied = isStreakDayMet(state, yesterday);
		const yesterdayFrozen = state.streakFreezes.usedDates.includes(yesterday);

		if (yesterdayStudied || yesterdayFrozen) return;

		// If yesterday was missed:
		// Only an isolated single missed day gets a streak freeze!
		const dayBeforeStudied = isStreakDayMet(state, dayBeforeYesterday);

		if (dayBeforeStudied) {
			// Single missed day: apply freeze if available
			if (state.streakFreezes.available <= 0) return;
			state.streakFreezes.usedDates.push(yesterday);
			state.streakFreezes.available = Math.max(0, state.streakFreezes.available - 1);
			celebration.set('🛡️ Streak Freeze applied! Your streak was saved for yesterday.');
		}
		// If NOT dayBeforeStudied (2+ missed days): streak is lost, no freeze applied.
	});
}

export function useStreakFreeze(targetDateKey?: string) {
	updateTracker((state) => {
		if (!state.streakFreezes) state.streakFreezes = { available: 2, usedDates: [] };
		const target = targetDateKey || addDaysKey(todayKey(), -1);
		if (state.streakFreezes.usedDates.includes(target)) return;

		if (isStreakDayMet(state, target)) return;

		// Day before target MUST have met the daily goal (single day skip rule)
		const dayBefore = addDaysKey(target, -1);
		if (!isStreakDayMet(state, dayBefore)) return;

		if (state.streakFreezes.available <= 0) return;
		state.streakFreezes.usedDates.push(target);
		state.streakFreezes.available = Math.max(0, state.streakFreezes.available - 1);
	});
}

export function earnStreakFreeze(): boolean {
	let claimed = false;
	updateTracker((state) => {
		if (!state.streakFreezes) state.streakFreezes = { available: 2, usedDates: [] };
		if (!state.gamification) state.gamification = { xp: 0, level: 1, elo: { P: SEASON_START_ELO, C: SEASON_START_ELO, M: SEASON_START_ELO } };
		if (state.streakFreezes.available < 4 && (state.gamification.xp ?? 0) >= 500) {
			state.gamification.xp -= 500;
			state.streakFreezes.available += 1;
			claimed = true;
		}
	});
	return claimed;
}

export const peakProductivity = derived(tracker, ($t) => {
	const buckets: Record<string, number> = { Morning: 0, Afternoon: 0, Evening: 0, Night: 0 };
	let total = 0;
	for (const session of $t?.log || []) {
		if (!session || !Number.isFinite(session[0])) continue;
		const mins = Number(session[1]) || 0;
		if (mins <= 0) continue;
		const part = dayPartOf(new Date(session[0] * 60000).getHours());
		buckets[part] += mins;
		total += mins;
	}
	const [label, minutes] = Object.entries(buckets).sort((a, b) => b[1] - a[1])[0];
	return { label, minutes, pct: total ? Math.round((minutes / total) * 100) : 0, has: total > 0 };
});

export const subjectHealth = derived(tracker, ($t) => SUBJECTS.map((meta) => {
	let last: number | null = null;
	for (const session of $t?.log || []) {
		if (session && Number.isFinite(session[0]) && session[7] === meta.code) {
			last = Math.max(last ?? 0, session[0] * 60000);
		}
	}
	for (const entry of $t?.sess || []) {
		if (entry?.sub === meta.code && Number.isFinite(entry.at)) {
			last = Math.max(last ?? 0, entry.at);
		}
	}
	let badge = 'NEVER';
	if (last) {
		const hours = (Date.now() - last) / 3600000;
		badge = hours < 1 ? 'JUST NOW' : hours < 24 ? `${Math.round(hours)}H AGO` : `${Math.round(hours / 24)}D AGO`;
	}
	return { ...meta, last, badge };
}).sort((a, b) => (a.last ?? 0) - (b.last ?? 0)));

/* Activity map + study analysis --------------------------------------- */

export type MapGranularity = 'daily' | 'weekly' | 'monthly' | 'yearly';
export interface ActivityCell { key: string; label: string; minutes: number; today: boolean }
export interface ActivityWindow { cells: ActivityCell[]; total: number; caption: string; canNext: boolean; cols: number }

const minutesByDay = (log: StudySession[]) => {
	const out: Record<string, number> = {};
	for (const session of log) {
		const key = sessionDayKey(session);
		if (!key) continue;
		out[key] = (out[key] ?? 0) + (Number(session[1]) || 0);
	}
	return out;
};

export function activityWindow(state: TrackerState, gran: MapGranularity, offset: number): ActivityWindow {
	const log = state.log;
	const today = todayKey();
	if (gran === 'daily') {
		const base = addDaysKey(today, offset);
		const cells: ActivityCell[] = Array.from({ length: 24 }, (_, hour) => {
			let minutes = 0;
			for (const session of log) {
				if (sessionDayKey(session) !== base) continue;
				if (new Date(session[0] * 60000).getHours() === hour) minutes += Number(session[1]) || 0;
			}
			return { key: `${base}-${hour}`, label: `${hour}`, minutes, today: base === today };
		});
		return { cells, total: focusMinutesOn(log, base), caption: base === today ? 'Today' : base, canNext: offset < 0, cols: 12 };
	}
	if (gran === 'weekly') {
		const start = startOfWeek();
		start.setDate(start.getDate() + offset * 7);
		const byDay = minutesByDay(log);
		const cells: ActivityCell[] = Array.from({ length: 7 }, (_, index) => {
			const d = new Date(start);
			d.setDate(start.getDate() + index);
			const key = dayKeyOf(d);
			return { key, label: ['S', 'M', 'T', 'W', 'T', 'F', 'S'][d.getDay()], minutes: byDay[key] ?? 0, today: key === today };
		});
		const end = new Date(start); end.setDate(start.getDate() + 6);
		const fmt = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toUpperCase();
		return { cells, total: cells.reduce((sum, cell) => sum + cell.minutes, 0), caption: `${fmt(start)} – ${fmt(end)}`, canNext: offset < 0, cols: 7 };
	}
	if (gran === 'monthly') {
		const now = new Date();
		const base = new Date(now.getFullYear(), now.getMonth() + offset, 1);
		const days = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
		const byDay = minutesByDay(log);
		const cells: ActivityCell[] = Array.from({ length: days }, (_, index) => {
			const key = dayKeyOf(new Date(base.getFullYear(), base.getMonth(), index + 1));
			return { key, label: `${index + 1}`, minutes: byDay[key] ?? 0, today: key === today };
		});
		return { cells, total: cells.reduce((sum, cell) => sum + cell.minutes, 0), caption: base.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }), canNext: offset < 0, cols: 7 };
	}
	const now = new Date();
	const year = now.getFullYear() + offset;
	const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
	const days = leap ? 366 : 365;
	const byDay = minutesByDay(log);
	const cells: ActivityCell[] = Array.from({ length: days }, (_, index) => {
		const key = dayKeyOf(new Date(year, 0, index + 1));
		return { key, label: '', minutes: byDay[key] ?? 0, today: key === today };
	});
	return { cells, total: cells.reduce((sum, cell) => sum + cell.minutes, 0), caption: `${year}`, canNext: offset < 0, cols: 53 };
}

export interface AnalysisBucket { label: string; minutes: number; parts: { code: string; minutes: number }[] }
export interface AnalysisSummary {
	hours: number; sessions: number; avg: number;
	bySubject: { code: string; name: string; color: string; minutes: number; pct: number }[];
	bars: AnalysisBucket[];
}

export function analysisSummary(state: TrackerState, gran: MapGranularity, offset: number): AnalysisSummary {
	const window = activityWindow(state, gran === 'daily' ? 'weekly' : gran, offset);
	const keys = new Set(window.cells.map((cell) => cell.key));
	const sessions = state.log.filter((session) => keys.has(sessionDayKey(session)));
	const perSubject: Record<string, number> = {};
	for (const session of sessions) {
		const code = session[7] ?? 'X';
		perSubject[code] = (perSubject[code] ?? 0) + (Number(session[1]) || 0);
	}
	const total = sessions.reduce((sum, session) => sum + (Number(session[1]) || 0), 0);
	const bySubject = SUBJECTS.map((meta) => ({
		code: meta.code, name: meta.name, color: meta.color,
		minutes: perSubject[meta.code] ?? 0, pct: total ? Math.round(((perSubject[meta.code] ?? 0) / total) * 100) : 0
	}));
	const bars: AnalysisBucket[] = window.cells.map((cell) => {
		const parts: { code: string; minutes: number }[] = [];
		if (gran === 'weekly' || gran === 'daily') {
			for (const session of state.log) {
				if (sessionDayKey(session) !== cell.key) continue;
				const mins = Number(session[1]) || 0;
				const code = session[7] ?? 'X';
				const found = parts.find((part) => part.code === code);
				if (found) found.minutes += mins; else parts.push({ code, minutes: mins });
			}
		}
		return { label: cell.label, minutes: cell.minutes, parts };
	});
	return { hours: total, sessions: sessions.length, avg: sessions.length ? Math.round(total / sessions.length) : 0, bySubject, bars };
}

/** Hour-of-day minutes for the 24h distribution strip. */
export function hourDistribution(state: TrackerState, key: string): number[] {
	const out = Array.from({ length: 24 }, () => 0);
	if (!key) return out;
	for (const session of state.log) {
		if (sessionDayKey(session) !== key) continue;
		const hour = new Date(session[0] * 60000).getHours();
		if (hour >= 0 && hour < 24) out[hour] += Number(session[1]) || 0;
	}
	return out;
}

/* Intelligence (Stats) selectors --------------------------------------- */

export interface MomentumStatus { id: string; word: string; color: string; sentence: string }
export const MOMENTUM_GUIDE: MomentumStatus[] = [
	{ id: 'relentless', word: 'RELENTLESS', color: '#d99a2b', sentence: '7+ day streak. Peak consistency.' },
	{ id: 'accelerating', word: 'ACCELERATING', color: '#2f9e6e', sentence: '3+ day streak. Momentum building.' },
	{ id: 'outpacing', word: 'OUTPACING', color: '#3ddc84', sentence: 'More hours this week than last.' },
	{ id: 'atrisk', word: 'AT RISK', color: '#e0455a', sentence: 'Streak alive, but no study today yet.' },
	{ id: 'recharged', word: 'RECHARGED', color: '#8b7bff', sentence: 'Back after a break. Time to reload.' },
	{ id: 'building', word: 'BUILDING', color: '#8b87a0', sentence: 'Just starting. Keep going.' }
];

export const momentum = derived([tracker, streakDays], ([$t, streak]): MomentumStatus & { guide: MomentumStatus[] } => {
	const week = (startOffset: number) => {
		const start = startOfWeek();
		start.setDate(start.getDate() + startOffset);
		let sum = 0;
		for (let i = 0; i < 7; i++) { const d = new Date(start); d.setDate(start.getDate() + i); if (d > new Date()) break; sum += focusMinutesOn($t.log, dayKeyOf(d)); }
		return sum;
	};
	const thisWeek = week(0);
	const lastWeek = week(-7);
	const studiedToday = focusMinutesOn($t.log, todayKey()) > 0;
	let status = MOMENTUM_GUIDE[5];
	if (streak >= 7) status = MOMENTUM_GUIDE[0];
	else if (streak >= 3) status = MOMENTUM_GUIDE[1];
	else if (thisWeek > lastWeek && thisWeek > 0) status = MOMENTUM_GUIDE[2];
	else if (streak > 0 && !studiedToday) status = MOMENTUM_GUIDE[3];
	else if (studiedToday && streak <= 1) status = MOMENTUM_GUIDE[4];
	const sentences: Record<string, string> = {
		relentless: 'A week-plus streak. Your discipline is compounding.',
		accelerating: 'Three or more days in a row. Momentum is building.',
		outpacing: "You've studied more hours this week than last week. Your discipline is accelerating.",
		atrisk: 'Your streak is alive but today is empty. One block saves it.',
		recharged: 'Back after a break. Reload with an easy win today.',
		building: 'Every system starts at zero. Log sessions to build momentum.'
	};
	return { ...status, sentence: sentences[status.id], guide: MOMENTUM_GUIDE };
});

export const intelligence = derived(tracker, ($t) => {
	const log = $t?.log || [];
	const sess = $t?.sess || [];
	const byDay = minutesByDay(log);
	const days = Object.keys(byDay);
	const lifetime = log.reduce((sum, session) => sum + (Number.isFinite(session?.[1]) ? Math.max(0, Number(session[1])) : 0), 0);
	const now = new Date();
	const monthDays = days.filter((key) => key.startsWith(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`)).length;
	const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
	let bestKey = ''; let bestMinutes = 0;
	for (const [key, minutes] of Object.entries(byDay)) if (minutes > bestMinutes) { bestMinutes = minutes; bestKey = key; }
	let minStartMin = Infinity;
	for (const s of log) {
		if (s && Number.isFinite(s[0]) && s[0] < minStartMin) minStartMin = s[0];
	}
	const span = days.length && Number.isFinite(minStartMin)
		? Math.max(1, Math.round((Date.now() / 60000 - minStartMin) / 1440))
		: 0;
	let maxStreak = 0;
	if (days.length) {
		const sorted = [...days].sort();
		let run = 1;
		maxStreak = 1;
		for (let i = 1; i < sorted.length; i++) {
			if (addDaysKey(sorted[i - 1], 1) === sorted[i]) {
				run += 1;
			} else if (addDaysKey(sorted[i - 1], 2) === sorted[i]) {
				// Single isolated missed day bridged by Streak Freeze
				run += 2;
			} else {
				// 2 or more missed days -> streak lost!
				run = 1;
			}
			maxStreak = Math.max(maxStreak, run);
		}
	}
	const chapters = new Set(sess.map((entry) => `${entry.sub}:${entry.ch}`));
	const hours = lifetime / 60;
	const rank = hours >= 150 ? 'ELITE' : hours >= 50 ? 'ADVANCED' : hours >= 10 ? 'INTERMEDIATE' : 'NOVICE';
	return {
		monthDays, daysInMonth, avgDaily: span ? Math.round(lifetime / span) : lifetime, bestKey, bestMinutes,
		lifetimeHours: Math.round(hours * 10) / 10, sessions: log.length, chaptersHit: chapters.size, maxStreak, rank
	};
});

/* Stopwatch reports (session-only) ------------------------------------- */

export interface StopwatchReport {
	sub: string; kind: 'questions' | 'theory' | 'revision'; at: number; seconds: number;
	done: number; correct: number; mistakes: number;
}
export const stopwatchReports = writable<StopwatchReport[]>([]);

/* Question log --------------------------------------------------------- */

export interface QuestionLoc { sc: string; ch: number; ex: string }
export type QuestionAction =
	| 'done' | 'undone' | 'correct' | 'wrong' | 'cant' | 'flag' | 'unflag' | 'clear'
	| 's0' | 's1' | 's2' | 's3';

/** Per-day solved counters, skipped while "catching up" mode is on. */
function bumpSolved(state: TrackerState, sc: string, delta: number) {
	if (state.norec) return;
	if (!state.stat) state.stat = {};
	const day = todayKey();
	const bucket = state.stat[day] ?? (state.stat[day] = {});
	bucket[sc] = Math.max(0, (Number(bucket[sc]) || 0) + delta);
	if (!bucket[sc]) delete bucket[sc];
	if (!Object.keys(bucket).length) delete state.stat[day];

	if (!state.gamification) state.gamification = { xp: 0, level: 1, elo: { P: SEASON_START_ELO, C: SEASON_START_ELO, M: SEASON_START_ELO } };
	
	if (delta > 0) {
		state.gamification.xp += 10 * delta;
		for (let i = 0; i < delta; i++) {
			// Very slow, grinding Elo. ~0.3 Elo per question.
			applyEloResult(state.gamification, sc, 90, 100, 0.01); 
		}
	} else if (delta < 0) {
		state.gamification.xp = Math.max(0, state.gamification.xp + (10 * delta));
		// We don't reduce Elo for unchecking, too complex. Just XP is fine.
	}
}

function cellsFor(state: TrackerState, loc: QuestionLoc): number[] {
	const key = cellKey(loc.sc, loc.ch, loc.ex);
	const n = questionCount(state, loc.sc, loc.ch, loc.ex);
	const existing = state.d[key];
	if (!existing || existing.length !== n) {
		const next = new Array<number>(n).fill(0);
		for (let i = 0; i < Math.min(existing?.length ?? 0, n); i++) next[i] = existing![i];
		state.d[key] = next;
	}
	return state.d[key];
}

function applyAction(state: TrackerState, loc: QuestionLoc, i: number, action: QuestionAction) {
	const cells = cellsFor(state, loc);
	const qk = questionKey(loc.sc, loc.ch, loc.ex, i);
	const before = cells[i] || 0;
	const wasDone = isDone(before);
	const wasWrong = resultOf(before) === 2;
	
	let v = before;
	if (action === 'done') v = setDone(v, true);
	else if (action === 'undone') { v = setResult(setDone(v, false), 0); delete state.r[qk]; }
	else if (action === 'correct') { 
		v = setResult(setDone(v, true), 1); 
		delete state.r[qk]; 
		if (wasWrong && state.gamification) {
			// Refund Elo if they correct a mistake
			applyEloResult(state.gamification, loc.sc, 100, 100, 0.6);
		}
	}
	else if (action === 'wrong') {
		v = setResult(setDone(v, true), 2);
		if (!state.r[qk]) state.r[qk] = { d: todayKey(), t: ['oth'] };
		if (!wasWrong && state.gamification) {
			// Harsh penalty for getting it wrong
			applyEloResult(state.gamification, loc.sc, 0, 100, 0.6);
		}
	}
	else if (action === 'cant') { 
		v = setResult(setDone(v, false), 3); 
		delete state.r[qk]; 
	}
	else if (action === 'flag') v = setFlag(v, true);
	else if (action === 'unflag') v = setFlag(v, false);
	else if (action === 'clear') { v = 0; delete state.n[qk]; delete state.r[qk]; }
	else if (action[0] === 's') v = setStars(v, Number(action[1]));
	
	cells[i] = v;
	if (!wasDone && isDone(v)) bumpSolved(state, loc.sc, 1);
	if (wasDone && !isDone(v)) bumpSolved(state, loc.sc, -1);
}


export function addCustomExercise(sc: string, chNo: number, name: string, count: number) {
	name = name.trim();
	if (!name) return;
	updateTracker((s) => {
		if (!s.x) s.x = { exs: {}, cnt: {} } as any;
		if (!s.x.exs) s.x.exs = {};
		if (!s.x.cnt) s.x.cnt = {};
		const key = `${sc}${chNo}`;
		if (!s.x.exs[key]) s.x.exs[key] = [];
		const code = `C${Date.now().toString(36).slice(-4)}`; // Ensure uniqueness
		s.x.exs[key].push({ code, name });
		const ck = cellKey(sc, chNo, code);
		const safeCount = Math.max(1, Math.round(count));
		s.x.cnt[ck] = safeCount;
		if (!s.d) s.d = {};
		if (!s.d[ck]) s.d[ck] = new Array<number>(safeCount).fill(0);
	});
}

/** 1-click restoration for the Saturday Centre of Mass custom exercise and 200 questions */
export function restoreSaturdayCOMExercise() {
	updateTracker((s) => {
		const sc = 'P';
		const chNo = 8;
		const key = `${sc}${chNo}`;
		if (!s.x) s.x = { exs: {}, cnt: {} } as any;
		if (!s.x.exs) s.x.exs = {};
		if (!s.x.cnt) s.x.cnt = {};
		if (!s.x.exs[key]) s.x.exs[key] = [];

		let existing = s.x.exs[key].find(
			(e) => e.name.toLowerCase().includes('com') || e.name.toLowerCase().includes('custom') || e.code.startsWith('C')
		);
		let code = existing ? existing.code : `C${Date.now().toString(36).slice(-4)}`;

		if (!existing) {
			s.x.exs[key].push({ code, name: 'COM Custom Practice' });
		}

		const ck = cellKey(sc, chNo, code);
		s.x.cnt[ck] = 200;

		if (!s.d) s.d = {};
		if (!s.d[ck] || s.d[ck].length < 200) {
			s.d[ck] = new Array<number>(200).fill(0);
		}
		for (let i = 0; i < 200; i++) {
			s.d[ck][i] = setResult(setDone(0, true), 1);
		}
	});
}

export function setQuestionCount(loc: QuestionLoc, count: number) {
	updateTracker((s) => { s.x.cnt[cellKey(loc.sc, loc.ch, loc.ex)] = Math.min(2000, Math.max(0, Math.round(count))); });
}

export function toggleQuestionDone(loc: QuestionLoc, i: number) {
	updateTracker((s) => {
		const cells = cellsFor(s, loc);
		const qk = questionKey(loc.sc, loc.ch, loc.ex, i);
		const was = isDone(cells[i] || 0);
		let v = setDone(cells[i] || 0, !was);
		if (was) { v = setResult(v, 0); delete s.r[qk]; }
		cells[i] = v;
		bumpSolved(s, loc.sc, was ? -1 : 1);
	});
}

/** r = 0 clears the result; 3 ("could not solve") unticks Solved, matching the original. */
export function setQuestionResult(loc: QuestionLoc, i: number, r: 0 | 1 | 2 | 3) {
	updateTracker((s) => {
		const cells = cellsFor(s, loc);
		const qk = questionKey(loc.sc, loc.ch, loc.ex, i);
		const before = cells[i] || 0;
		const was = isDone(before);
		const current = resultOf(before);
		let v: number;
		if (current === r) {
			v = setResult(before, 0);
			if (current === 2) delete s.r[qk];
		} else {
			v = setResult(setDone(before, r !== 3), r);
			if (r === 2) s.r[qk] = s.r[qk] ?? { d: todayKey(), t: [] };
			else delete s.r[qk];
		}
		cells[i] = v;
		if (!was && isDone(v)) bumpSolved(s, loc.sc, 1);
		if (was && !isDone(v)) bumpSolved(s, loc.sc, -1);
	});
}

export function toggleQuestionFlag(loc: QuestionLoc, i: number) {
	updateTracker((s) => { const cells = cellsFor(s, loc); cells[i] = setFlag(cells[i] || 0, !isFlag(cells[i] || 0)); });
}

export function setQuestionStars(loc: QuestionLoc, i: number, stars: number) {
	updateTracker((s) => {
		const cells = cellsFor(s, loc);
		const current = starsOf(cells[i] || 0);
		cells[i] = setStars(cells[i] || 0, current === stars ? 0 : stars);
	});
}

/** Rapid batch logger for effortlessly logging a block of questions (e.g. 15 questions from paper/DPP). */
export function batchLogQuestions(
	loc: QuestionLoc,
	count: number,
	options?: { stuckCount?: number; correctCount?: number; notes?: string }
): { countLogged: number; xpEarned: number } {
	let logged = 0;
	let xp = 0;
	if (count <= 0) return { countLogged: 0, xpEarned: 0 };

	updateTracker((s) => {
		const key = cellKey(loc.sc, loc.ch, loc.ex);
		let n = questionCount(s, loc.sc, loc.ch, loc.ex);
		if (n === 0 || n < count) {
			n = Math.max(n, count, 30);
			if (!s.x.cnt) s.x.cnt = {};
			s.x.cnt[key] = n;
		}

		const cells = cellsFor(s, loc);
		let remainingToLog = count;
		let remainingStuck = Math.min(count, Math.max(0, options?.stuckCount || 0));

		// First pass: find unticked questions and tick them
		for (let i = 0; i < cells.length && remainingToLog > 0; i++) {
			const current = cells[i] || 0;
			if (!isDone(current)) {
				let v = setDone(current, true);
				if (remainingStuck > 0) {
					v = setResult(v, 3); // stuck / could not solve
					v = setFlag(v, true);
					remainingStuck--;
				} else {
					v = setResult(v, 1); // correct
				}
				cells[i] = v;
				bumpSolved(s, loc.sc, 1);
				logged++;
				remainingToLog--;
			}
		}

		// If all existing cells were already done, expand exercise count and log remaining
		if (remainingToLog > 0) {
			const oldLen = cells.length;
			const newLen = oldLen + remainingToLog;
			if (!s.x.cnt) s.x.cnt = {};
			s.x.cnt[key] = newLen;
			const newCells = cellsFor(s, loc);
			for (let i = oldLen; i < newLen; i++) {
				let v = setDone(0, true);
				if (remainingStuck > 0) {
					v = setResult(v, 3);
					v = setFlag(v, true);
					remainingStuck--;
				} else {
					v = setResult(v, 1);
				}
				newCells[i] = v;
				bumpSolved(s, loc.sc, 1);
				logged++;
			}
		}

		xp = logged * 10;
	});

	if (logged > 0) {
		triggerToast(`Questions Logged! ⚡ (+${xp} XP)`);
	}

	return { countLogged: logged, xpEarned: xp };
}

export function setQuestionNote(loc: QuestionLoc, i: number, text: string) {
	updateTracker((s) => {
		s.n ??= {};
		const qk = questionKey(loc.sc, loc.ch, loc.ex, i);
		if (text.trim()) s.n[qk] = text; else delete s.n[qk];
	});
}

export function setQuestionReasons(loc: QuestionLoc, i: number, tags: string[]) {
	updateTracker((s) => {
		s.r ??= {};
		const qk = questionKey(loc.sc, loc.ch, loc.ex, i);
		const rec = s.r[qk] ?? (s.r[qk] = { d: todayKey(), t: [] });
		rec.t = tags;
	});
}

export function addWrongTag(name: string): string {
	const id = `u${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
	updateTracker((s) => {
		if (!s.x) s.x = { exs: {}, cnt: {}, tags: [] } as any;
		s.x.tags ??= [];
		s.x.tags.push({ id, n: name });
	});
	return id;
}

/** Bulk edit over an explicit index list (range apply, selection bar, mark-all). */
export function applyQuestionAction(loc: QuestionLoc, indices: number[], action: QuestionAction) {
	updateTracker((s) => { for (const i of indices) applyAction(s, loc, i, action); });
}

export function bulkExercise(loc: QuestionLoc, action: 'done' | 'correct' | 'clear') {
	updateTracker((s) => {
		const n = questionCount(s, loc.sc, loc.ch, loc.ex);
		const indices = Array.from({ length: n }, (_, i) => i);
		for (const i of indices) applyAction(s, loc, i, action === 'done' ? 'done' : action === 'correct' ? 'correct' : 'clear');
	});
}


export function logBulkQuestions(sc: string, ch: number, count: number, name = 'AI Logged') {
	const safeCount = Math.min(2000, Math.max(0, Math.round(Number(count) || 0)));
	if (safeCount <= 0) return;

	updateTracker((state) => {
		const ckey = `${sc}${ch}`;
		if (!state.x) state.x = { exs: {}, cnt: {} } as any;
		if (!state.x.exs) state.x.exs = {};
		if (!state.x.cnt) state.x.cnt = {};
		if (!state.x.exs[ckey]) state.x.exs[ckey] = [];
		const code = `AI${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 4)}`;
		state.x.exs[ckey].push({ code, name });
		state.x.cnt[cellKey(sc, ch, code)] = safeCount;
		
		const k = cellKey(sc, ch, code);
		state.d[k] = Array(safeCount).fill(0);
		for (let i = 0; i < safeCount; i++) {
			state.d[k][i] = setResult(setDone(0, true), 1);
		}
		
		const delta = safeCount;
		const day = todayKey();
		const bucket = state.stat[day] ?? (state.stat[day] = {});
		bucket[sc] = Math.max(0, (Number(bucket[sc]) || 0) + delta);

		if (!state.sess) state.sess = [];
		state.sess.push({
			id: makeId('sess'),
			day,
			sub: sc,
			ch: String(ch),
			att: safeCount,
			cor: safeCount,
			at: Date.now()
		});
		
		if (!state.gamification) state.gamification = { xp: 0, level: 1, elo: { P: SEASON_START_ELO, C: SEASON_START_ELO, M: SEASON_START_ELO } };
		state.gamification.xp += 10 * delta;
		for (let i = 0; i < delta; i++) {
			applyEloResult(state.gamification, sc, 90, 100, 0.01); 
		}
	});
}

export function logMockTestScore(score: number, total: number, subjectScores: Record<string, {c: number, w: number, s: number}>) {
	updateTracker((t) => {
		if (!t.mocks) t.mocks = [];
		const safeScore = Number(score) || 0;
		const safeTotal = Math.max(1, Number(total) || 300);
		const test = {
			id: makeId('test'),
			date: Date.now(),
			updated: Date.now(),
			name: 'AI Logged Mock Test',
			score: safeScore,
			totalMarks: safeTotal,
			correct: 0, incorrect: 0, unattempted: 0,
			subjects: {} as any
		};
		for (const code of Object.keys(subjectScores || {})) {
			const sInfo = subjectScores[code];
			if (!sInfo) continue;
			test.subjects[code] = {
				score: Number(sInfo.s) || 0,
				correct: Math.max(0, Number(sInfo.c) || 0),
				incorrect: Math.max(0, Number(sInfo.w) || 0)
			};
		}
		t.mocks.push(test);
		
		if (!t.gamification) t.gamification = { xp: 0, level: 1, elo: { P: SEASON_START_ELO, C: SEASON_START_ELO, M: SEASON_START_ELO } };
		const accuracy = safeTotal > 0 ? Math.max(0, Math.min(100, (safeScore / safeTotal) * 100)) : 0;
		for (const code of ['P', 'C', 'M']) {
			if (test.subjects[code]) {
				applyEloResult(t.gamification, code, accuracy, 100);
			}
		}
	});
}

/* Coaching Timetable -------------------------------------------------- */

export function setCoachingTimetable(timetable: CoachingTimetable) {
	updateTracker((s) => {
		s.timetable = { ...timetable, updatedAt: timetable.updatedAt || Date.now() };
	});
}

export function addTimetablePeriod(period: Omit<TimetablePeriod, 'id'>) {
	updateTracker((s) => {
		if (!s.timetable) s.timetable = { batchName: '', periods: [] };
		if (!s.timetable.periods) s.timetable.periods = [];
		s.timetable.periods.push({
			...period,
			id: uid()
		});
		s.timetable.updatedAt = Date.now();
	});
}

export function updateTimetablePeriod(id: string, updates: Partial<TimetablePeriod>) {
	updateTracker((s) => {
		if (!s.timetable?.periods) return;
		const p = s.timetable.periods.find((item) => item.id === id);
		if (p) {
			Object.assign(p, updates);
			s.timetable.updatedAt = Date.now();
		}
	});
}

export function deleteTimetablePeriod(id: string) {
	updateTracker((s) => {
		markDeleted(s, id);
		if (!s.timetable?.periods) return;
		s.timetable.periods = s.timetable.periods.filter((item) => item.id !== id);
		s.timetable.updatedAt = Date.now();
	});
}

export function deleteCustomReminder(id: string) {
	updateTracker((s) => {
		markDeleted(s, id);
		s.customReminders = (s.customReminders || []).filter((item) => item.id !== id);
	});
}

export function clearCoachingTimetable() {
	updateTracker((s) => {
		for (const p of s.timetable?.periods || []) {
			markDeleted(s, p.id);
		}
		s.timetable = { batchName: '', periods: [], updatedAt: Date.now() };
	});
}

export function addPeriodToPlanner(period: TimetablePeriod, targetDayKey: string) {
	updateTracker((s) => {
		const existing = [...(s.h || []), ...(s.hd || [])].some(
			(t) => (t.due === targetDayKey || (t as any).date === targetDayKey) &&
				((t as any).periodId === period.id || (t.st === period.startTime && (t.title?.includes(period.topic) || t.title?.includes(period.subject))))
		);
		if (existing) return;
		s.h.push({
			id: uid(),
			kind: 'class',
			isClass: true,
			locked: true,
			periodId: period.id,
			title: `[Class] ${period.topic || period.subject}`,
			due: targetDayKey,
			date: targetDayKey,
			done: false,
			s: (['P', 'C', 'M'].includes(period.subject) ? period.subject : undefined) as any,
			st: period.startTime,
			en: period.endTime,
			subs: [],
			updated: Date.now()
		} as any);
	});
}

/**
 * Sets the active study flow experience mode and applies its curated widget preset.
 * A customized Bento Studio dashboard is preserved unless `applyPreset: true` is
 * passed explicitly (the UI offers this as "Apply preset as a new tab").
 */
export function applyStudyFlowMode(mode: StudyFlowMode, options: { applyPreset?: boolean } = {}) {
	updateTracker((s) => {
		s.ui.studyFlowMode = mode;
		s.ui.pinnedNav = undefined; // Syncs navigation to the new mode
		s.ui.workspaceUpdatedAt = Date.now();
		if (mode === 'custom') return;
		// Leaving a custom workspace restores the full preset sidebar.
		delete s.ui.hiddenNav;
		if (options.applyPreset === false || isDashboardCustomized(s.ui.dashboard)) return;
		s.ui.widgets = getWidgetsForStudyFlow(mode);
		s.ui.dashboard = { ...createDashboardDoc(s.ui.widgets), updatedAt: Date.now() };
	});
}

/** Toggles pinning of a specific route in the sidebar navigation */
export function togglePinnedNavTool(href: string) {
	if (href === '/') return; // Home is always pinned
	updateTracker((s) => {
		const currentPinned = s.ui.pinnedNav
			? [...s.ui.pinnedNav]
			: getDefaultNavForMode(s.ui.studyFlowMode);
		if (currentPinned.includes(href)) {
			s.ui.pinnedNav = currentPinned.filter((h) => h !== href);
		} else {
			s.ui.pinnedNav = [...currentPinned, href];
		}
		s.ui.workspaceUpdatedAt = Date.now();
	});
}

/** Resets pinned tools back to the active Study Flow mode defaults */
export function resetPinnedNavToDefault() {
	updateTracker((s) => {
		s.ui.pinnedNav = undefined;
		s.ui.workspaceUpdatedAt = Date.now();
	});
}
