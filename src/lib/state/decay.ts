import type { DecayMetrics, ConfidenceRating, ChapterPriority, FsrsGrade } from '$lib/types/tracker';
import { addDaysKey, dayKeyOf } from './dates';

/**
 * Constants for memory decay calculations
 */
export const DECAY_CONSTANTS = {
	/** Maximum possible memory score (100%) */
	MAX_SCORE: 100,
	/** Minimum threshold before chapter is considered critical */
	CRITICAL_THRESHOLD: 30,
	/** Threshold for "fading" health status */
	FADING_THRESHOLD: 60,
	/** Default half-life in days for new chapters */
	DEFAULT_HALF_LIFE: 7,
	/** Half-life multiplier based on confidence rating */
	HALF_LIFE_MULTIPLIERS: {
		again: 0.5, // Cut half-life in half (needs quick review)
		hard: 0.8, // Slightly reduce half-life
		good: 1.2, // Increase half-life (memory is strengthening)
		easy: 2.0 // Double half-life (well-mastered)
	},
	/** Initial r0 score based on confidence rating */
	INITIAL_SCORE_MULTIPLIERS: {
		again: 60,
		hard: 75,
		good: 85,
		easy: 95
	}
} as const;

/* ------------------------------------------------------------------ *
 * FSRS-4.5 — Free Spaced Repetition Scheduler
 * Retrievability: R(t, S) = (1 + factor · t / S)^(-decay)
 * Stability grows on success and collapses on an Again rating.
 * ------------------------------------------------------------------ */

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Default FSRS-4.5 parameters (w0 … w16). */
export const FSRS_WEIGHTS: readonly number[] = [
	0.4072, 1.1829, 3.1262, 15.4722, 7.2102,
	0.5316, 1.0651, 0.0234, 1.616, 0.1544,
	1.0824, 1.9813, 0.0953, 0.2975, 2.2042,
	0.2407, 2.9466
];

export const FSRS_PARAMS = {
	factor: 19 / 81,
	decay: -0.5,
	targetRetention: 0.85,
	minStability: 0.1,
	maxStability: 36500,
	minDifficulty: 1,
	maxDifficulty: 10
} as const;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function gradeFromConfidence(confidence: ConfidenceRating): FsrsGrade {
	return confidence === 'again' ? 1 : confidence === 'hard' ? 2 : confidence === 'easy' ? 4 : 3;
}

export function confidenceFromGrade(grade: FsrsGrade): ConfidenceRating {
	return grade === 1 ? 'again' : grade === 2 ? 'hard' : grade === 4 ? 'easy' : 'good';
}

/** R(t, S) — probability of recall after t days with stability S. */
export function calculateFsrsRetrievability(elapsedDays: number, stability: number): number {
	if (!Number.isFinite(stability) || stability <= 0) return 0;
	const time = Math.max(0, elapsedDays);
	const res = Math.pow(1 + FSRS_PARAMS.factor * (time / stability), FSRS_PARAMS.decay);
	return Number.isFinite(res) ? clamp(res, 0, 1) : 0;
}

/** First-exposure stability S0 for a 1–4 grade. */
export function initialStabilityForGrade(grade: FsrsGrade): number {
	return FSRS_WEIGHTS[grade - 1] ?? FSRS_WEIGHTS[2];
}

/** First-exposure difficulty D0 for a 1–4 grade. */
export function initialDifficultyForGrade(grade: FsrsGrade): number {
	return clamp(
		FSRS_WEIGHTS[4] - Math.exp(FSRS_WEIGHTS[5] * (grade - 1)) + 1,
		FSRS_PARAMS.minDifficulty,
		FSRS_PARAMS.maxDifficulty
	);
}

/** S' after a successful recall (Hard / Good / Easy). */
export function nextStabilityOnSuccess(
	stability: number,
	difficulty: number,
	retrievability: number,
	_grade: FsrsGrade = 3
): number {
	const s = Math.max(FSRS_PARAMS.minStability, stability);
	const growth =
		Math.exp(FSRS_WEIGHTS[8]) *
		(11 - difficulty) *
		Math.pow(s, -FSRS_WEIGHTS[9]) *
		(Math.exp((1 - retrievability) * FSRS_WEIGHTS[10]) - 1);
	return clamp(s * (1 + growth), FSRS_PARAMS.minStability, FSRS_PARAMS.maxStability);
}

/** S' after a lapse (Again). */
export function nextStabilityOnFailure(
	stability: number,
	difficulty: number,
	retrievability: number
): number {
	const s = Math.max(FSRS_PARAMS.minStability, stability);
	const d = clamp(difficulty, FSRS_PARAMS.minDifficulty, FSRS_PARAMS.maxDifficulty);
	const next =
		FSRS_WEIGHTS[11] *
		Math.pow(d, -FSRS_WEIGHTS[12]) *
		(Math.pow(s + 1, FSRS_WEIGHTS[13]) - 1) *
		Math.exp((1 - retrievability) * FSRS_WEIGHTS[14]);
	return clamp(next, FSRS_PARAMS.minStability, FSRS_PARAMS.maxStability);
}

/** D' — difficulty drifts down for Easy grades and up for Again. */
export function nextDifficulty(difficulty: number, grade: FsrsGrade): number {
	const d = clamp(difficulty, FSRS_PARAMS.minDifficulty, FSRS_PARAMS.maxDifficulty);
	return clamp(d - FSRS_WEIGHTS[6] * (grade - 3), FSRS_PARAMS.minDifficulty, FSRS_PARAMS.maxDifficulty);
}

/** Converts the legacy exponential half-life into an equivalent FSRS stability. */
export function stabilityFromHalfLife(halfLife: number): number {
	const hl = Math.max(0.1, halfLife || DECAY_CONSTANTS.DEFAULT_HALF_LIFE);
	const ratio = (Math.pow(2, 1 / Math.abs(FSRS_PARAMS.decay)) - 1) / FSRS_PARAMS.factor;
	return Math.max(FSRS_PARAMS.minStability, hl / ratio);
}

/** Converts FSRS stability back into the half-life used by the 0–100 score UI. */
export function halfLifeFromStability(stability: number): number {
	const s = Math.max(FSRS_PARAMS.minStability, stability);
	const ratio = (Math.pow(2, 1 / Math.abs(FSRS_PARAMS.decay)) - 1) / FSRS_PARAMS.factor;
	return s * ratio;
}

/** Days until retrievability decays to the target threshold (default 85%). */
export function intervalDaysForRetention(
	stability: number,
	targetRetention: number = FSRS_PARAMS.targetRetention
): number {
	const s = Math.max(FSRS_PARAMS.minStability, stability);
	const target = clamp(targetRetention, 0.1, 0.99);
	const days = (s / FSRS_PARAMS.factor) * (Math.pow(target, 1 / FSRS_PARAMS.decay) - 1);
	if (!Number.isFinite(days)) return 1;
	return clamp(Math.round(days), 1, 3650);
}

/**
 * Calculate current decayed memory score using exponential decay formula:
 * r(t) = r0 * 2^(-t/τ)
 *
 * @param decay - Decay metrics containing r0, halfLife, and lastRevisionAt
 * @returns Current decayed score (0-100)
 */
export function calculateCurrentScore(decay: DecayMetrics): number {
	if (!decay?.lastRevisionAt) return 0;

	const now = Date.now();
	const timeSinceRevision = now - decay.lastRevisionAt;
	const daysSinceRevision = Math.max(0, timeSinceRevision / (1000 * 60 * 60 * 24));
	const halfLife = Math.max(0.1, decay.halfLife || DECAY_CONSTANTS.DEFAULT_HALF_LIFE);
	const r0 = Math.max(0, Math.min(DECAY_CONSTANTS.MAX_SCORE, decay.r0 ?? DECAY_CONSTANTS.MAX_SCORE));

	// Apply exponential decay formula: r(t) = r0 * 2^(-t/τ)
	const decayedScore = r0 * Math.pow(2, -daysSinceRevision / halfLife);

	return isNaN(decayedScore) ? 0 : Math.max(0, Math.min(DECAY_CONSTANTS.MAX_SCORE, decayedScore));
}

/**
 * Update decay metrics after a revision based on confidence rating and an
 * optional FSRS grade (1 Again · 2 Hard · 3 Good · 4 Easy, defaulting to Good).
 *
 * @param currentDecay - Current decay metrics
 * @param confidence - Self-evaluation rating (kept for the 0–100 score UI)
 * @param grade - FSRS rating; derived from `confidence` when omitted
 * @returns Updated decay metrics, including FSRS stability and the next due date
 */
export function updateDecayAfterRevision(
	currentDecay: DecayMetrics,
	confidence: ConfidenceRating,
	grade: FsrsGrade = gradeFromConfidence(confidence)
): DecayMetrics {
	const now = Date.now();
	const today = dayKeyOf(new Date(now));

	const initialScore = DECAY_CONSTANTS.INITIAL_SCORE_MULTIPLIERS[confidence];
	const legacyHalfLife = currentDecay?.halfLife || DECAY_CONSTANTS.DEFAULT_HALF_LIFE;
	const hasFsrsState = Boolean(currentDecay?.stability && currentDecay.stability > 0);

	let stability: number;
	let difficulty: number;

	if (!hasFsrsState) {
		// First FSRS review: seed from the grade, but never shrink below the
		// stability implied by the legacy half-life the chapter already earned.
		stability = Math.max(initialStabilityForGrade(grade), stabilityFromHalfLife(legacyHalfLife));
		difficulty = initialDifficultyForGrade(grade);
	} else {
		const currentStability = currentDecay.stability as number;
		const currentDifficulty = clamp(
			currentDecay.difficulty ?? initialDifficultyForGrade(grade),
			FSRS_PARAMS.minDifficulty,
			FSRS_PARAMS.maxDifficulty
		);
		const elapsedDays = currentDecay.lastRevisionAt
			? Math.max(0, (now - currentDecay.lastRevisionAt) / MS_PER_DAY)
			: 0;
		const retrievability = currentDecay.lastRevisionAt
			? calculateFsrsRetrievability(elapsedDays, currentStability)
			: 1;

		stability = grade === 1
			? nextStabilityOnFailure(currentStability, currentDifficulty, retrievability)
			: nextStabilityOnSuccess(currentStability, currentDifficulty, retrievability, grade);
		difficulty = nextDifficulty(currentDifficulty, grade);
	}

	const intervalDays = intervalDaysForRetention(stability);

	// Update history for sparkline visualization
	const newHistory = [...(currentDecay?.history || []), { date: today, score: currentDecay?.currentScore ?? initialScore }];
	// Keep only last 30 data points for sparkline
	while (newHistory.length > 30) {
		newHistory.shift();
	}

	return {
		r0: initialScore,
		halfLife: Math.max(1, halfLifeFromStability(stability)),
		currentScore: initialScore, // Reset to initial score immediately after revision
		lastRevisionAt: now,
		history: newHistory,
		stability,
		difficulty,
		lastGrade: grade,
		nextDueDate: addDaysKey(today, intervalDays),
		nextReviewInDays: intervalDays
	};
}

/**
 * Create initial decay metrics for a new chapter
 *
 * @param initialScore - Starting memory score (default: 80)
 * @param halfLife - Initial half-life in days (default: 7)
 * @returns Initial decay metrics
 */
export function createInitialDecayMetrics(
	initialScore: number = 80,
	halfLife: number = DECAY_CONSTANTS.DEFAULT_HALF_LIFE
): DecayMetrics {
	const now = Date.now();
	const today = dayKeyOf(new Date(now));

	return {
		r0: initialScore,
		halfLife,
		currentScore: initialScore,
		lastRevisionAt: now,
		history: [{ date: today, score: initialScore }]
	};
}

/**
 * Calculate health status based on current decay score
 *
 * @param score - Current decayed memory score (0-100)
 * @returns Health status for UI coloring
 */
export function calculateHealthStatus(score: number): 'fresh' | 'fading' | 'critical' {
	if (score >= DECAY_CONSTANTS.FADING_THRESHOLD) return 'fresh';
	if (score >= DECAY_CONSTANTS.CRITICAL_THRESHOLD) return 'fading';
	return 'critical';
}

/**
 * Calculate priority score for the High-Yield Priority Matrix
 * Formula: Weightage * (Max Score - Current Decay Score)
 *
 * @param weightage - Chapter weightage (1-3)
 * @param currentScore - Current decayed memory score (0-100)
 * @returns Priority score (higher = more urgent)
 */
export function calculatePriorityScore(weightage: 1 | 2 | 3, currentScore: number): number {
	const score = Number.isFinite(currentScore) ? clamp(currentScore, 0, DECAY_CONSTANTS.MAX_SCORE) : 0;
	const w = clamp(weightage || 1, 1, 3) as 1 | 2 | 3;
	return w * (DECAY_CONSTANTS.MAX_SCORE - score);
}

/**
 * Calculate full chapter priority object for sorting
 *
 * @param chapterKey - Chapter identifier
 * @param weightage - Chapter weightage (1-3)
 * @param decay - Decay metrics
 * @returns Chapter priority object
 */
export function calculateChapterPriority(
	chapterKey: string,
	weightage: 1 | 2 | 3,
	decay: DecayMetrics
): ChapterPriority {
	const currentScore = calculateCurrentScore(decay);
	const priorityScore = calculatePriorityScore(weightage, currentScore);
	const health = calculateHealthStatus(currentScore);

	return {
		chapterKey,
		priorityScore,
		currentScore,
		weightage,
		health
	};
}

/**
 * Sort chapters by priority (highest priority first)
 *
 * @param priorities - Array of chapter priority objects
 * @returns Sorted array
 */
export function sortByPriority(priorities: ChapterPriority[]): ChapterPriority[] {
	return [...priorities].sort((a, b) => {
		// First sort by priority score (descending)
		if (b.priorityScore !== a.priorityScore) {
			return b.priorityScore - a.priorityScore;
		}
		// Then by weightage (descending)
		if (b.weightage !== a.weightage) {
			return b.weightage - a.weightage;
		}
		// Finally by current score (ascending - lower score = more urgent)
		return a.currentScore - b.currentScore;
	});
}

/**
 * Get color code for health status
 *
 * @param health - Health status
 * @returns CSS color value
 */
export function getHealthColor(health: 'fresh' | 'fading' | 'critical'): string {
	switch (health) {
		case 'fresh':
			return 'var(--success)';
		case 'fading':
			return 'var(--warning)';
		case 'critical':
			return 'var(--danger)';
	}
}

/**
 * Calculate days until a chapter reaches critical threshold
 *
 * @param decay - Decay metrics
 * @param threshold - Score threshold (default: critical threshold)
 * @returns Number of days until threshold is reached, or Infinity if never
 */
export function daysUntilThreshold(
	decay: DecayMetrics,
	threshold: number = DECAY_CONSTANTS.CRITICAL_THRESHOLD
): number {
	const currentScore = calculateCurrentScore(decay);
	if (currentScore <= threshold || currentScore <= 0) return 0;
	const safeThreshold = Math.max(0.1, threshold);
	const halfLife = Math.max(0.1, decay?.halfLife || DECAY_CONSTANTS.DEFAULT_HALF_LIFE);
	const ratio = safeThreshold / currentScore;
	if (ratio >= 1) return 0;
	const days = -halfLife * Math.log2(ratio);
	return isNaN(days) ? 0 : Math.max(0, days);
}

/**
 * Check if a chapter has actually been studied or revised by the user
 * (has recorded focus/pomodoro time, practice questions, or completed revisions).
 * Ensures phantom / unstudied topics never trigger false revision reminders.
 */
export function isChapterStudied(state: any, chapterKey: string): boolean {
	if (!state || !chapterKey) return false;
	const parts = chapterKey.split(/[-:]/);
	const sub = parts[0]?.trim();
	const chRaw = parts.slice(1).join('-').trim();
	if (!sub || !chRaw) return false;

	const chLower = chRaw.toLowerCase();

	// 1. Check logged focus sessions (Pomodoro, Stopwatch, manual logs)
	const logs = state.log;
	if (Array.isArray(logs)) {
		const foundInLog = logs.some((s: any) => {
			if (!Array.isArray(s)) return false;
			const sSub = s[7];
			const sCh = s[8];
			if (!sSub || !sCh) return false;
			if (sSub !== sub) return false;
			const targetLower = String(sCh).trim().toLowerCase();
			return targetLower === chLower || chLower.includes(targetLower) || targetLower.includes(chLower);
		});
		if (foundInLog) return true;
	}

	// 2. Check subject practice sessions
	const sess = state.sess;
	if (Array.isArray(sess)) {
		const foundInSess = sess.some((s: any) => {
			if (!s || s.sub !== sub || !s.ch) return false;
			const targetLower = String(s.ch).trim().toLowerCase();
			return targetLower === chLower || chLower.includes(targetLower) || targetLower.includes(chLower);
		});
		if (foundInSess) return true;
	}

	// 3. Check active recall chapter data: userAdded OR actual revision history
	const chap = state.rev?.chapters?.[chapterKey];
	if (chap) {
		if (chap.userAdded) return true;
		if (chap.decay?.lastRevisionAt && chap.decay.lastRevisionAt > 0) return true;
		if (chap.nextRevisionDate) return true;
	}

	// 4. Check spaced revision items
	const colonKey = `${sub}:${chRaw}`;
	const item = state.rev?.items?.[colonKey] || state.rev?.items?.[chapterKey];
	if (item?.userAdded || (item?.last && item.last > 0) || item?.remindDate) {
		return true;
	}

	return false;
}
