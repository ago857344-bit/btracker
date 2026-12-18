import { tracker, updateTracker, markDeleted } from "./tracker";
import { setSessionBoostHandler } from "./timer-bridge";

function _updateAndSave(updater: (state: TrackerState) => TrackerState | void) {
	updateTracker((draft) => {
		if (!draft.rev) draft.rev = createRevision();
		if (!draft.rev.chapters) draft.rev.chapters = {};
		if (!draft.rev.items) draft.rev.items = {};
		if (!draft.rev.dailyHeatmap) draft.rev.dailyHeatmap = {};
		if (!draft.rev.studyBlocks) draft.rev.studyBlocks = [];
		if (!draft.rev.focusSessions) draft.rev.focusSessions = [];
		const res = updater(draft);
		if (res && res !== draft) {
			Object.assign(draft, res);
		}
	});
}
import type { TrackerState, 
	ChapterRecallData,
	ConfidenceRating,
	FsrsGrade,
	ModalityTag,
	StudyBlock,
	FocusSession
} from '$lib/types/tracker';
import { createChapterRecallData, createRevision } from '$lib/state/defaults';
import { updateDecayAfterRevision, daysUntilThreshold, gradeFromConfidence, confidenceFromGrade } from '$lib/state/decay';
import { recordSubtopicRevision, addSubtopicToChapter } from '$lib/state/subtopics';
import { todayKey, dayKeyOf, addDaysKey } from '$lib/state/dates';
import { intervalFor } from '$lib/state/subjects';
import { applyEloResult, defaultElo } from '$lib/state/gamification';

/**
 * Actions for managing the Active Recall Hub state
 */

/**
 * Add a new chapter to the recall tracking system
 *
 * @param chapterKey - Chapter identifier (e.g., "P-1")
 * @param weightage - High-yield weightage (1-3)
 */
export function addChapterToRecall(
	chapterKey: string,
	weightage: 1 | 2 | 3 = 2,
	method: 'steady' | 'fast' | 'smart' = 'steady'
) {
	_updateAndSave(($tracker) => {
		if ($tracker.rev.chapters[chapterKey]) {
			return $tracker; // Already exists
		}

		const today = todayKey();
		const newCh = createChapterRecallData(chapterKey, weightage);
		newCh.userAdded = true;
		newCh.nextRevisionDate = today;
		newCh.method = method;

		const [sub, ...rest] = chapterKey.split(/[-:]/);
		const chName = rest.join('-').trim();
		const colonKey = `${sub}:${chName}`;
		const hyphenKey = `${sub}-${chName}`;

		if ($tracker.deletedIds) {
			delete $tracker.deletedIds[chapterKey];
			delete $tracker.deletedIds[colonKey];
			delete $tracker.deletedIds[hyphenKey];
		}

		return {
			...$tracker,
			rev: {
				...$tracker.rev,
				chapters: {
					...$tracker.rev.chapters,
					[chapterKey]: newCh
				},
				items: {
					...$tracker.rev.items,
					[colonKey]: {
						weight: weightage,
						last: null,
						method,
						step: 1,
						sub,
						ch: chName,
						ef: 2.5,
						remindDate: today,
						remindDone: false,
						userAdded: true
					}
				}
			}
		};
	});
}

/**
 * Update chapter weightage
 *
 * @param chapterKey - Chapter identifier
 * @param weightage - New weightage (1-3)
 */
export function updateChapterWeightage(chapterKey: string, weightage: 1 | 2 | 3) {
	_updateAndSave(($tracker) => {
		const chapter = $tracker.rev.chapters[chapterKey];
		if (!chapter) return $tracker;

		return {
			...$tracker,
			rev: {
				...$tracker.rev,
				chapters: {
					...$tracker.rev.chapters,
					[chapterKey]: {
						...chapter,
						weightage
					}
				}
			}
		};
	});
}

/**
 * Record a chapter-level revision (updates overall decay metrics)
 *
 * @param chapterKey - Chapter identifier
 * @param confidence - Self-evaluation rating
 * @param modalities - Modalities used
 * @param timeSpentMinutes - Time spent in minutes
 * @param grade - FSRS rating (1 Again · 2 Hard · 3 Good · 4 Easy)
 */
export function recordChapterRevision(
	chapterKey: string,
	confidence: ConfidenceRating,
	modalities: ModalityTag[],
	timeSpentMinutes: number = 0,
	grade: FsrsGrade = gradeFromConfidence(confidence)
) {
	_updateAndSave(($tracker) => {
		const chapter = $tracker.rev.chapters[chapterKey] || createChapterRecallData(chapterKey, 2);
		chapter.userAdded = true;

		const newDecay = updateDecayAfterRevision(chapter.decay, confidence, grade);
		const today = todayKey();

		// Schedule next revision from the FSRS stability curve (85% retention).
		const daysLeft = newDecay.nextReviewInDays ?? Math.max(1, Math.round(daysUntilThreshold(newDecay, 60)));
		const nextDate = newDecay.nextDueDate ?? addDaysKey(today, daysLeft);

		const updatedChapter: ChapterRecallData = {
			...chapter,
			decay: newDecay,
			modalities: [...new Set([...chapter.modalities, ...modalities])] as ModalityTag[],
			nextRevisionDate: nextDate
		};

		// Also synchronize rev.items
		const [sub, ...rest] = chapterKey.split(/[-:]/);
		const chName = rest.join('-').trim();
		const colonKey = `${sub}:${chName}`;
		const hyphenKey = `${sub}-${chName}`;
		if ($tracker.deletedIds) {
			delete $tracker.deletedIds[chapterKey];
			delete $tracker.deletedIds[colonKey];
			delete $tracker.deletedIds[hyphenKey];
		}
		const existingItem = $tracker.rev.items[colonKey] || $tracker.rev.items[chapterKey];
		const nextStep = existingItem ? (existingItem.step ?? 1) + 1 : 1;
		
		const updatedItems = {
			...$tracker.rev.items,
			[colonKey]: {
				weight: chapter.weightage,
				last: Date.now(),
				method: existingItem?.method ?? 'steady',
				step: nextStep,
				sub,
				ch: chName,
				ef: existingItem?.ef ?? 2.5,
				remindDate: nextDate,
				remindDone: false,
				stability: newDecay.stability,
				difficulty: newDecay.difficulty,
				grade,
				intervalDays: daysLeft,
				userAdded: true
			}
		};

		// Update daily heatmap
		const safeMinutes = Number.isFinite(timeSpentMinutes) ? Math.max(0, Math.round(timeSpentMinutes)) : 0;
		const todayData = $tracker.rev.dailyHeatmap[today] || { revisedCount: 0, totalTimeMinutes: 0 };

		// Gamification Update
		let xpGain = safeMinutes > 0 ? safeMinutes * 10 : 50; // baseline for quick revisions
		const accMap: Record<ConfidenceRating, number> = { 'again': 40, 'hard': 70, 'good': 85, 'easy': 100 };
		const accuracy = accMap[confidence] || 70;
		const subCode = sub || 'P';
		
		const gamification = structuredClone($tracker.gamification || { xp: 0, level: 1, elo: defaultElo() });
		gamification.xp = (Number.isFinite(gamification.xp) ? gamification.xp : 0) + xpGain;
		applyEloResult(gamification, subCode, accuracy, 0);

		return {
			...$tracker,
			gamification,
			rev: {
				...$tracker.rev,
				chapters: {
					...$tracker.rev.chapters,
					[chapterKey]: updatedChapter
				},
				items: updatedItems,
				dailyHeatmap: {
					...$tracker.rev.dailyHeatmap,
					[today]: {
						revisedCount: (Number(todayData.revisedCount) || 0) + 1,
						totalTimeMinutes: (Number(todayData.totalTimeMinutes) || 0) + safeMinutes
					}
				}
			}
		};
	});
}

/**
 * Record an FSRS 4-point review result. Grades are the source of truth; the
 * legacy confidence label is derived so the 0–100 score UI stays in sync.
 */
export function recordRevisionResult(
	chapterKey: string,
	grade: FsrsGrade,
	options: { modalities?: ModalityTag[]; timeSpentMinutes?: number } = {}
) {
	recordChapterRevision(
		chapterKey,
		confidenceFromGrade(grade),
		options.modalities ?? ['blank-page'],
		options.timeSpentMinutes ?? 0,
		grade
	);
}

/**
 * Record a subtopic-level revision
 *
 * @param chapterKey - Chapter identifier
 * @param subtopicId - Subtopic identifier
 * @param subtopicName - Subtopic display name (if new)
 * @param modalities - Modalities used
 * @param confidence - Self-evaluation rating
 * @param timeSpentMinutes - Time spent in minutes
 */
export function recordSubtopicRevisionAction(
	chapterKey: string,
	subtopicId: string,
	subtopicName: string,
	modalities: ModalityTag[],
	confidence: ConfidenceRating,
	timeSpentMinutes: number = 0
) {
	_updateAndSave(($tracker) => {
		let chapter = $tracker.rev.chapters[chapterKey];
		if (!chapter) {
			chapter = createChapterRecallData(chapterKey, 2);
		}

		// Add subtopic if it doesn't exist
		chapter.subtopics ??= {};
		if (!chapter.subtopics[subtopicId]) {
			chapter = addSubtopicToChapter(chapter, subtopicId, subtopicName);
		}

		// Record the revision
		const updatedChapter = recordSubtopicRevision(chapter, subtopicId, modalities, confidence);

		// Update daily heatmap
		const safeMinutes = Number.isFinite(timeSpentMinutes) ? Math.max(0, Math.round(timeSpentMinutes)) : 0;
		const today = todayKey();
		const todayData = $tracker.rev.dailyHeatmap[today] || { revisedCount: 0, totalTimeMinutes: 0 };

		return {
			...$tracker,
			rev: {
				...$tracker.rev,
				chapters: {
					...$tracker.rev.chapters,
					[chapterKey]: updatedChapter
				},
				dailyHeatmap: {
					...$tracker.rev.dailyHeatmap,
					[today]: {
						revisedCount: (Number(todayData.revisedCount) || 0) + 1,
						totalTimeMinutes: (Number(todayData.totalTimeMinutes) || 0) + safeMinutes
					}
				}
			}
		};
	});
}

/**
 * Add a study block to the timeline
 *
 * @param block - Study block to add
 */
export function addStudyBlock(block: StudyBlock) {
	_updateAndSave(($tracker) => ({
		...$tracker,
		rev: {
			...$tracker.rev,
			studyBlocks: [...$tracker.rev.studyBlocks, block]
		}
	}));
}

/**
 * Update a study block
 *
 * @param blockId - Block identifier
 * @param updates - Partial updates to the block
 */
export function updateStudyBlock(blockId: string, updates: Partial<StudyBlock>) {
	_updateAndSave(($tracker) => ({
		...$tracker,
		rev: {
			...$tracker.rev,
			studyBlocks: $tracker.rev.studyBlocks.map((block) =>
				block.id === blockId ? { ...block, ...updates } : block
			)
		}
	}));
}

/**
 * Remove a study block
 *
 * @param blockId - Block identifier
 */
export function removeStudyBlock(blockId: string) {
	_updateAndSave(($tracker) => ({
		...$tracker,
		rev: {
			...$tracker.rev,
			studyBlocks: $tracker.rev.studyBlocks.filter((block) => block.id !== blockId)
		}
	}));
}

/**
 * Schedule a revision slot for a chapter
 *
 * @param chapterKey - Chapter identifier
 * @param start - ISO datetime string for start
 * @param end - ISO datetime string for end
 * @param parentBlockId - Optional parent study block ID
 */
export function scheduleRevisionSlot(
	chapterKey: string,
	start: string,
	end: string,
	parentBlockId?: string
) {
	_updateAndSave(($tracker) => {
		const chapter = $tracker.rev.chapters[chapterKey];
		if (!chapter) return $tracker;

		const slotId = `${chapterKey}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

		return {
			...$tracker,
			rev: {
				...$tracker.rev,
				chapters: {
					...$tracker.rev.chapters,
					[chapterKey]: {
						...chapter,
						scheduledSlots: [
							...chapter.scheduledSlots,
							{ id: slotId, start, end, parentBlockId }
						]
					}
				}
			}
		};
	});
}

/**
 * Remove a scheduled revision slot
 *
 * @param chapterKey - Chapter identifier
 * @param slotId - Slot identifier
 */
export function removeRevisionSlot(chapterKey: string, slotId: string) {
	_updateAndSave(($tracker) => {
		const chapter = $tracker.rev.chapters[chapterKey];
		if (!chapter) return $tracker;

		return {
			...$tracker,
			rev: {
				...$tracker.rev,
				chapters: {
					...$tracker.rev.chapters,
					[chapterKey]: {
						...chapter,
						scheduledSlots: chapter.scheduledSlots.filter((slot) => slot.id !== slotId)
					}
				}
			}
		};
	});
}

/**
 * Create a new focus session (brain dump mode)
 *
 * @param chapterKey - Chapter identifier
 * @param subtopicIds - Array of subtopic IDs to focus on
 * @param timerDuration - Timer duration in seconds
 * @returns The created focus session ID
 */
export function createFocusSession(
	chapterKey: string,
	subtopicIds: string[],
	timerDuration: number
): string {
	const sessionId = `focus-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
	const session: FocusSession = {
		id: sessionId,
		chapterKey,
		subtopicIds,
		startedAt: Date.now(),
		timerDuration,
		elapsedSeconds: 0,
		isRunning: true,
		phase: 'timer'
	};

	_updateAndSave(($tracker) => ({
		...$tracker,
		rev: {
			...$tracker.rev,
			focusSessions: [...$tracker.rev.focusSessions, session]
		}
	}));

	return sessionId;
}

/**
 * Update focus session progress
 *
 * @param sessionId - Session identifier
 * @param updates - Partial updates to the session
 */
export function updateFocusSession(sessionId: string, updates: Partial<FocusSession>) {
	_updateAndSave(($tracker) => ({
		...$tracker,
		rev: {
			...$tracker.rev,
			focusSessions: $tracker.rev.focusSessions.map((session) =>
				session.id === sessionId ? { ...session, ...updates } : session
			)
		}
	}));
}

/**
 * Complete a focus session with confidence rating
 *
 * @param sessionId - Session identifier
 * @param confidence - Self-evaluation rating
 * @param notes - Optional notes from the session
 */
export function completeFocusSession(
	sessionId: string,
	confidence: ConfidenceRating,
	notes?: string
) {
	_updateAndSave(($tracker) => {
		const session = $tracker.rev.focusSessions.find((s) => s.id === sessionId);
		if (!session) return $tracker;

		// Record the revision for each subtopic
		const chapter = $tracker.rev.chapters[session.chapterKey];
		if (chapter) {
			const updatedSubtopics = { ...(chapter.subtopics || {}) };
			session.subtopicIds.forEach((subtopicId) => {
				const subtopic = updatedSubtopics[subtopicId];
				if (subtopic) {
					updatedSubtopics[subtopicId] = {
						...subtopic,
						lastRevisedAt: Date.now(),
						decay: updateDecayAfterRevision(subtopic.decay, confidence)
					};
				}
			});

			// Also update chapter-level decay
			const newDecay = updateDecayAfterRevision(chapter.decay, confidence);
			const today = todayKey();
			const daysLeft = newDecay.nextReviewInDays ?? Math.max(1, Math.round(daysUntilThreshold(newDecay, 60)));
			const nextDate = newDecay.nextDueDate ?? addDaysKey(today, daysLeft);

			const updatedChapter: ChapterRecallData = {
				...chapter,
				decay: newDecay,
				subtopics: updatedSubtopics,
				nextRevisionDate: nextDate,
				userAdded: true
			};

			const [sub, ...rest] = session.chapterKey.split(/[-:]/);
			const chName = rest.join('-').trim();
			const colonKey = `${sub}:${chName}`;
			const existingItem = $tracker.rev.items[colonKey] || $tracker.rev.items[session.chapterKey];
			const nextStep = existingItem ? (existingItem.step ?? 1) + 1 : 1;

			const updatedItems = {
				...$tracker.rev.items,
				[colonKey]: {
					weight: chapter.weightage,
					last: Date.now(),
					method: existingItem?.method ?? chapter.method ?? 'steady',
					step: nextStep,
					sub,
					ch: chName,
					ef: existingItem?.ef ?? 2.5,
					remindDate: nextDate,
					remindDone: false,
					stability: newDecay.stability,
					difficulty: newDecay.difficulty,
					grade: gradeFromConfidence(confidence),
					intervalDays: daysLeft,
					userAdded: true
				}
			};

			// Update daily heatmap
			const todayData = $tracker.rev.dailyHeatmap[today] || {
				revisedCount: 0,
				totalTimeMinutes: 0
			};
			const timeSpentMinutes = Number.isFinite(session.elapsedSeconds)
				? Math.max(0, Math.round(session.elapsedSeconds / 60))
				: 0;

			return {
				...$tracker,
				rev: {
					...$tracker.rev,
					chapters: {
						...$tracker.rev.chapters,
						[session.chapterKey]: updatedChapter
					},
					items: updatedItems,
					dailyHeatmap: {
						...$tracker.rev.dailyHeatmap,
						[today]: {
							revisedCount: (Number(todayData.revisedCount) || 0) + 1,
							totalTimeMinutes: (Number(todayData.totalTimeMinutes) || 0) + timeSpentMinutes
						}
					},
					focusSessions: $tracker.rev.focusSessions.map((s) =>
						s.id === sessionId
							? { ...s, isRunning: false, phase: 'complete', confidenceRating: confidence, notes }
							: s
					)
				}
			};
		}

		return {
			...$tracker,
			rev: {
				...$tracker.rev,
				focusSessions: $tracker.rev.focusSessions.map((s) =>
					s.id === sessionId
						? { ...s, isRunning: false, phase: 'complete', confidenceRating: confidence, notes }
						: s
				)
			}
		};
	});
}

/**
 * Delete a focus session
 *
 * @param sessionId - Session identifier
 */
export function deleteFocusSession(sessionId: string) {
	_updateAndSave(($tracker) => ({
		...$tracker,
		rev: {
			...$tracker.rev,
			focusSessions: $tracker.rev.focusSessions.filter((session) => session.id !== sessionId)
		}
	}));
}

/**
 * Remove a chapter from recall tracking
 *
 * @param chapterKey - Chapter identifier
 */
export function removeChapterFromRecall(chapterKey: string) {
	_updateAndSave(($tracker) => {
		const { [chapterKey]: removed, ...remainingChapters } = $tracker.rev.chapters;

		const [sub, ...rest] = chapterKey.split(/[-:]/);
		const chName = rest.join('-').trim();
		const colonKey = `${sub}:${chName}`;
		const hyphenKey = `${sub}-${chName}`;

		markDeleted($tracker, chapterKey);
		markDeleted($tracker, colonKey);
		markDeleted($tracker, hyphenKey);

		const remainingItems = { ...$tracker.rev.items };
		delete remainingItems[colonKey];
		delete remainingItems[hyphenKey];
		delete remainingItems[chapterKey];

		return {
			...$tracker,
			deletedIds: { ...$tracker.deletedIds },
			rev: {
				...$tracker.rev,
				chapters: remainingChapters,
				items: remainingItems
			}
		};
	});
}

/**
 * Bulk add chapters to recall tracking
 *
 * @param chapterKeys - Array of chapter identifiers
 * @param defaultWeightage - Default weightage for all chapters
 */
export function bulkAddChaptersToRecall(chapterKeys: string[], defaultWeightage: 1 | 2 | 3 = 2) {
	_updateAndSave(($tracker) => {
		const newChapters: Record<string, ChapterRecallData> = {};

		chapterKeys.forEach((key) => {
			if (!$tracker.rev.chapters[key]) {
				const ch = createChapterRecallData(key, defaultWeightage);
				ch.userAdded = true;
				newChapters[key] = ch;
			}
		});

		if (Object.keys(newChapters).length === 0) {
			return $tracker;
		}

		return {
			...$tracker,
			rev: {
				...$tracker.rev,
				chapters: {
					...$tracker.rev.chapters,
					...newChapters
				}
			}
		};
	});
}

export function boostChapterFromPractice(chapterKey: string, durationMinutes: number = 25, confidence: ConfidenceRating = 'good') {
	_updateAndSave(($tracker) => {
		const today = todayKey();
		const chapter = $tracker.rev.chapters[chapterKey];
		
		let updatedChapters = { ...$tracker.rev.chapters };
		let updatedChapter: ChapterRecallData;

		if (!chapter) {
			// Doesn't exist, so add it fresh with 100% initial retention
			const newCh = createChapterRecallData(chapterKey, 2);
			newCh.userAdded = true;
			newCh.decay = {
				r0: 100,
				halfLife: 7,
				currentScore: 100,
				lastRevisionAt: Date.now(),
				history: [{ date: today, score: 100 }]
			};
			// Spaced repetition: first review scheduled for tomorrow
			newCh.nextRevisionDate = addDaysKey(today, 1);
			updatedChapter = newCh;
			updatedChapters[chapterKey] = newCh;
		} else {
			// Already exists
			const lastRevDate = chapter.decay.lastRevisionAt ? dayKeyOf(new Date(chapter.decay.lastRevisionAt)) : 0;
			
			const newDecay = lastRevDate === today
				? { ...chapter.decay, currentScore: 100, r0: 100, lastRevisionAt: Date.now() }
				: updateDecayAfterRevision(chapter.decay, confidence);

			const daysToAdd = Math.max(1, Math.min(14, newDecay.nextReviewInDays ?? Math.round((newDecay.halfLife || 7) * 0.5)));
			const nextDate = newDecay.nextDueDate ?? addDaysKey(today, daysToAdd);

			updatedChapter = {
				...chapter,
				decay: newDecay,
				nextRevisionDate: nextDate,
				userAdded: true
			};
			updatedChapters[chapterKey] = updatedChapter;
		}

		// Also synchronize rev.items for the legacy / dueRevision / modal systems
		const [sub, ...rest] = chapterKey.split(/[-:]/);
		const chName = rest.join('-').trim();
		const colonKey = `${sub}:${chName}`;
		const hyphenKey = `${sub}-${chName}`;
		if ($tracker.deletedIds) {
			delete $tracker.deletedIds[chapterKey];
			delete $tracker.deletedIds[colonKey];
			delete $tracker.deletedIds[hyphenKey];
		}
		const existingItem = $tracker.rev.items[colonKey] || $tracker.rev.items[chapterKey];
		const nextStep = existingItem ? (existingItem.step ?? 1) + 1 : 1;
		const nextInterval = intervalFor(existingItem?.method ?? 'steady', nextStep, existingItem?.ef ?? 2.5);
		const remindDate = addDaysKey(today, nextInterval);

		const updatedItems = {
			...$tracker.rev.items,
			[colonKey]: {
				weight: updatedChapter.weightage ?? 2,
				last: Date.now(),
				method: existingItem?.method ?? updatedChapter.method ?? 'steady',
				step: nextStep,
				sub,
				ch: chName,
				ef: existingItem?.ef ?? 2.5,
				remindDate,
				remindDone: false,
				stability: updatedChapter.decay.stability,
				difficulty: updatedChapter.decay.difficulty,
				grade: updatedChapter.decay.lastGrade,
				intervalDays: nextInterval,
				userAdded: true
			}
		};

		// Also update daily heatmap
		const safeMinutes = Number.isFinite(durationMinutes) ? Math.max(0, Math.round(durationMinutes)) : 0;
		const todayData = $tracker.rev.dailyHeatmap[today] || { revisedCount: 0, totalTimeMinutes: 0 };
		const updatedHeatmap = {
			...$tracker.rev.dailyHeatmap,
			[today]: {
				revisedCount: (Number(todayData.revisedCount) || 0) + 1,
				totalTimeMinutes: (Number(todayData.totalTimeMinutes) || 0) + safeMinutes
			}
		};

		return {
			...$tracker,
			rev: {
				...$tracker.rev,
				chapters: updatedChapters,
				items: updatedItems,
				dailyHeatmap: updatedHeatmap
			}
		};
	});
}

/**
 * Boost chapter memory from a theory/lecture session.
 * Uses 'hard' confidence since passive watching is less effective than active recall.
 * Still resets r0 to 100 on same-day repeat to prevent double-dipping.
 */
export function boostChapterFromTheory(chapterKey: string, durationMinutes: number) {
	boostChapterFromPractice(chapterKey, durationMinutes, 'hard');
}

// Register with the tracker store so logStudySession can boost recall.
// `timer-bridge` is a leaf module, so it is fully initialized even when this
// module is evaluated in the middle of the tracker ↔ timerState cycle on SSR.
setSessionBoostHandler((sub, ch, duration) => {
	boostChapterFromPractice(`${sub}-${ch}`, duration);
});
