import type { TrackerState } from '$lib/types/tracker';
import { focusMinutesOn, formatMinutes, startOfWeek, todayKey } from '$lib/state/dates';
import { calculateStreakDays } from '$lib/state/streak';

/** Composable sub-blocks available inside a custom feature card. */
export const CUSTOM_CARD_KINDS = ['note', 'checklist', 'counter', 'countdown', 'metric'] as const;
export type CustomCardKind = (typeof CUSTOM_CARD_KINDS)[number];

export const CUSTOM_CARD_MAX_ITEMS = 8;
export const CUSTOM_CARD_CONFIG_KEY = 'customCard';

export const CUSTOM_KIND_META: Record<CustomCardKind, { label: string; icon: string; hint: string }> = {
	note: { label: 'Note', icon: 'edit', hint: 'Freeform text' },
	checklist: { label: 'Checklist', icon: 'check-circle', hint: 'Tick items off' },
	counter: { label: 'Counter', icon: 'plus', hint: 'Step a number up or down' },
	countdown: { label: 'Countdown', icon: 'clock', hint: 'Days until a date' },
	metric: { label: 'Metric', icon: 'stats', hint: 'Live study stat' }
};

export interface CustomChecklistEntry {
	id: string;
	text: string;
	done: boolean;
}

export interface CustomCardItem {
	id: string;
	kind: CustomCardKind;
	label: string;
	/** Note body. */
	note?: string;
	/** Checklist rows. */
	entries?: CustomChecklistEntry[];
	/** Counter value. */
	value?: number;
	step?: number;
	unit?: string;
	/** Countdown target, `YYYY-MM-DD`. */
	targetDate?: string;
	/** Bound live metric. */
	metric?: CustomMetricId;
}

export type CustomMetricId =
	| 'questions-today'
	| 'questions-week'
	| 'focus-today'
	| 'focus-week'
	| 'streak'
	| 'xp';

export const CUSTOM_METRICS: Array<{ id: CustomMetricId; label: string; unit: string }> = [
	{ id: 'questions-today', label: 'Questions today', unit: 'Qs' },
	{ id: 'questions-week', label: 'Questions this week', unit: 'Qs' },
	{ id: 'focus-today', label: 'Focus today', unit: 'min' },
	{ id: 'focus-week', label: 'Focus this week', unit: 'min' },
	{ id: 'streak', label: 'Study streak', unit: 'days' },
	{ id: 'xp', label: 'Season XP', unit: 'XP' }
];

const METRIC_IDS = new Set<string>(CUSTOM_METRICS.map((metric) => metric.id));

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const KINDS = new Set<string>(CUSTOM_CARD_KINDS);
let fallbackCounter = 0;

export function customItemId(): string {
	const cryptoRef = globalThis.crypto as Crypto | undefined;
	if (cryptoRef?.randomUUID) return `item:${cryptoRef.randomUUID()}`;
	fallbackCounter += 1;
	return `item:${Date.now().toString(36)}-${fallbackCounter}`;
}

function pad(n: number) {
	return String(n).padStart(2, '0');
}

function defaultCountdownDate(offsetDays = 30): string {
	const date = new Date();
	date.setDate(date.getDate() + offsetDays);
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Fresh sub-block with sensible starter content for its kind. */
export function createCustomItem(kind: CustomCardKind): CustomCardItem {
	const id = customItemId();
	switch (kind) {
		case 'note':
			return { id, kind, label: 'Note', note: '' };
		case 'checklist':
			return { id, kind, label: 'Checklist', entries: [{ id: customItemId(), text: 'First step', done: false }] };
		case 'counter':
			return { id, kind, label: 'Counter', value: 0, step: 1, unit: '' };
		case 'countdown':
			return { id, kind, label: 'Countdown', targetDate: defaultCountdownDate() };
		case 'metric':
			return { id, kind, label: 'Questions today', metric: 'questions-today' };
	}
}

function cleanString(value: unknown, max: number, fallback = ''): string {
	return typeof value === 'string' ? value.slice(0, max) : fallback;
}

function cleanNumber(value: unknown, fallback: number): number {
	const n = Number(value);
	return Number.isFinite(n) ? n : fallback;
}

function sanitizeEntries(raw: unknown): CustomChecklistEntry[] {
	if (!Array.isArray(raw)) return [];
	const seen = new Set<string>();
	const entries: CustomChecklistEntry[] = [];
	for (const entry of raw.slice(0, 40)) {
		if (!entry || typeof entry !== 'object') continue;
		const record = entry as Record<string, unknown>;
		let id = cleanString(record.id, 80).trim();
		if (!id || seen.has(id)) id = customItemId();
		seen.add(id);
		entries.push({
			id,
			text: cleanString(record.text, 200),
			done: record.done === true
		});
	}
	return entries;
}

/** Repairs persisted custom-card payloads; unknown items are dropped. */
export function normalizeCustomCardItems(raw: unknown): CustomCardItem[] {
	if (!Array.isArray(raw)) return [];
	const seen = new Set<string>();
	const items: CustomCardItem[] = [];
	for (const entry of raw.slice(0, CUSTOM_CARD_MAX_ITEMS)) {
		if (!entry || typeof entry !== 'object') continue;
		const record = entry as Record<string, unknown>;
		const kind = cleanString(record.kind, 20) as CustomCardKind;
		if (!KINDS.has(kind)) continue;
		let id = cleanString(record.id, 80).trim();
		if (!id || seen.has(id)) id = customItemId();
		seen.add(id);
		const meta = CUSTOM_KIND_META[kind];
		const item: CustomCardItem = {
			id,
			kind,
			label: cleanString(record.label, 60).trim() || meta.label
		};
		if (kind === 'note') item.note = cleanString(record.note, 2000);
		if (kind === 'checklist') item.entries = sanitizeEntries(record.entries);
		if (kind === 'counter') {
			item.value = cleanNumber(record.value, 0);
			item.step = Math.max(0.1, cleanNumber(record.step, 1));
			item.unit = cleanString(record.unit, 12).trim();
		}
		if (kind === 'countdown') {
			const date = cleanString(record.targetDate, 10).trim();
			item.targetDate = DATE_RE.test(date) ? date : '';
		}
		if (kind === 'metric') {
			const metric = cleanString(record.metric, 30).trim();
			item.metric = (METRIC_IDS.has(metric) ? metric : 'questions-today') as CustomMetricId;
		}
		items.push(item);
	}
	return items;
}

/** Reads the sub-blocks stored under `block.config.customCard`. */
export function customCardItems(config: Record<string, unknown> | undefined): CustomCardItem[] {
	const card = config?.[CUSTOM_CARD_CONFIG_KEY];
	if (!card || typeof card !== 'object') return [];
	return normalizeCustomCardItems((card as Record<string, unknown>).items);
}

export function withCustomCardItems(config: Record<string, unknown>, items: CustomCardItem[]): Record<string, unknown> {
	// Normalize on write so persisted values already obey the same caps the reader enforces.
	return { ...config, [CUSTOM_CARD_CONFIG_KEY]: { version: 1, items: normalizeCustomCardItems(items) } };
}

/* ----------------------------- live metrics ----------------------------- */

function solvedOn(state: TrackerState, key: string): number {
	const bucket = state.stat?.[key];
	if (!bucket) return 0;
	return Object.values(bucket).reduce<number>((sum, value) => sum + (Number(value) || 0), 0);
}

function weekToDate(state: TrackerState, pick: (key: string) => number): number {
	const start = startOfWeek();
	const today = new Date();
	let total = 0;
	for (const date = new Date(start); date <= today; date.setDate(date.getDate() + 1)) {
		const key = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
		total += pick(key);
	}
	return total;
}

export function customMetricValue(id: CustomMetricId, state: TrackerState): number {
	switch (id) {
		case 'questions-today':
			return solvedOn(state, todayKey());
		case 'questions-week':
			return weekToDate(state, (key) => solvedOn(state, key));
		case 'focus-today':
			return focusMinutesOn(state.log ?? [], todayKey());
		case 'focus-week':
			return weekToDate(state, (key) => focusMinutesOn(state.log ?? [], key));
		case 'streak':
			return calculateStreakDays(state);
		case 'xp':
			return Math.round(Number(state.gamification?.xp) || 0);
		default:
			return 0;
	}
}

/** 0–1 progress against the matching daily/weekly goal, or null when unpinned. */
export function customMetricProgress(id: CustomMetricId, state: TrackerState): number | null {
	const clamp = (value: number) => Math.max(0, Math.min(1, value));
	switch (id) {
		case 'questions-today': {
			const goal = Number(state.goals?.day?.q) || 0;
			return goal > 0 ? clamp(customMetricValue(id, state) / goal) : null;
		}
		case 'questions-week': {
			const goal = Number(state.goals?.week?.q) || 0;
			return goal > 0 ? clamp(customMetricValue(id, state) / goal) : null;
		}
		case 'focus-today': {
			const goal = Number(state.goals?.day?.h) || 0;
			return goal > 0 ? clamp(customMetricValue(id, state) / (goal * 60)) : null;
		}
		case 'focus-week': {
			const goal = Number(state.goals?.week?.h) || 0;
			return goal > 0 ? clamp(customMetricValue(id, state) / (goal * 60)) : null;
		}
		default:
			return null;
	}
}

export function formatCustomMetric(id: CustomMetricId, value: number): string {
	if (id === 'focus-today' || id === 'focus-week') return formatMinutes(value);
	return Math.round(value).toLocaleString();
}

/** Whole days from today until `targetDate`; null when unset/invalid. */
export function countdownDays(targetDate: string, now = new Date()): number | null {
	if (!DATE_RE.test(targetDate)) return null;
	const [year, month, day] = targetDate.split('-').map(Number);
	const target = new Date(year, month - 1, day);
	const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
	return Math.round((target.getTime() - today.getTime()) / 86400000);
}

export function formatCountdownDate(targetDate: string): string {
	if (!DATE_RE.test(targetDate)) return '';
	const [year, month, day] = targetDate.split('-').map(Number);
	return new Date(year, month - 1, day).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}
