import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import type { TrackerState } from '$lib/types/tracker';

vi.mock('$lib/stores/tracker', async () => {
	const { writable } = await import('svelte/store');
	const { createInitialTrackerState } = await import('$lib/state/defaults');
	const tracker = writable<TrackerState>(createInitialTrackerState());
	const updateTracker = (fn: (state: TrackerState) => void) => {
		tracker.update((state) => {
			const next = structuredClone(state);
			fn(next);
			return next;
		});
	};
	return { tracker, updateTracker };
});

import { tracker } from '$lib/stores/tracker';
import { createInitialTrackerState } from '$lib/state/defaults';
import { normalizeState } from '$lib/services/hydrate';
import {
	PREMADE_LAYOUT_SECTIONS,
	hasPremadeCustomization,
	movePremadeSection,
	resetPremadeCustomization,
	resolvePremadeSections,
	setCompactDefaultTab,
	togglePremadeSection
} from '$lib/dashboard/premade';

describe('premade layout customization', () => {
	beforeEach(() => {
		tracker.set(createInitialTrackerState());
	});

	it('resolves defaults and filters unknown or duplicate ids', () => {
		const resolved = resolvePremadeSections('minimalist', {
			order: ['heatmap', 'unknown-id', 'heatmap', 'velocity'],
			hidden: ['activity', 'unknown-id']
		});

		expect(resolved.map((s) => s.id)).toEqual(['heatmap', 'velocity', 'subjects', 'activity']);
		expect(resolved.find((s) => s.id === 'activity')?.visible).toBe(false);
		expect(resolved.find((s) => s.id === 'heatmap')?.visible).toBe(true);
	});

	it('toggles visibility and resets cleanly', () => {
		expect(hasPremadeCustomization('minimalist', get(tracker).ui)).toBe(false);

		togglePremadeSection('minimalist', 'velocity');
		expect(hasPremadeCustomization('minimalist', get(tracker).ui)).toBe(true);
		let resolved = resolvePremadeSections('minimalist', get(tracker).ui.premadeCustomizations?.minimalist);
		expect(resolved.find((s) => s.id === 'velocity')?.visible).toBe(false);

		togglePremadeSection('minimalist', 'velocity');
		resolved = resolvePremadeSections('minimalist', get(tracker).ui.premadeCustomizations?.minimalist);
		expect(resolved.find((s) => s.id === 'velocity')?.visible).toBe(true);

		resetPremadeCustomization('minimalist');
		expect(hasPremadeCustomization('minimalist', get(tracker).ui)).toBe(false);
	});

	it('reorders sections within a group without crossing group boundaries', () => {
		movePremadeSection('focus', 'quote', -1, 'side');
		const focusSections = resolvePremadeSections('focus', get(tracker).ui.premadeCustomizations?.focus);
		const sideIds = focusSections.filter((s) => s.group === 'side').map((s) => s.id);
		const mainIds = focusSections.filter((s) => s.group === 'main').map((s) => s.id);

		expect(sideIds).toEqual(['quote', 'countdown', 'subject-strip']);
		expect(mainIds).toEqual(['hero-timer', 'action-deck']);

		// Boundary move does nothing
		movePremadeSection('focus', 'quote', -1, 'side');
		const afterBoundary = resolvePremadeSections('focus', get(tracker).ui.premadeCustomizations?.focus);
		expect(afterBoundary.filter((s) => s.group === 'side').map((s) => s.id)).toEqual([
			'quote',
			'countdown',
			'subject-strip'
		]);
	});

	it('persists compact default tab and custom layout through hydration', () => {
		setCompactDefaultTab('activity');
		const compactCustom = get(tracker).ui.premadeCustomizations?.compact;
		expect(compactCustom?.defaultTab).toBe('activity');

		const base = createInitialTrackerState();
		base.ui.dashboardLayout = 'custom';
		base.ui.premadeCustomizations = {
			minimalist: { hidden: ['heatmap'], order: ['activity', 'subjects', 'velocity', 'heatmap'] },
			compact: { defaultTab: 'subjects' }
		};

		const normalized = normalizeState(base);
		expect(normalized.ui.dashboardLayout).toBe('custom');
		expect(normalized.ui.premadeCustomizations?.minimalist?.hidden).toEqual(['heatmap']);
		expect(normalized.ui.premadeCustomizations?.compact?.defaultTab).toBe('subjects');
		expect(PREMADE_LAYOUT_SECTIONS.compact.length).toBe(4);
	});
});
