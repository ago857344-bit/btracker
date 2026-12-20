import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInitialTrackerState } from '$lib/state/defaults';
import { initialWorkspaceDraft } from '$lib/state/workspace';
import {
	applyWorkspaceAiOperations,
	interpretWorkspaceLocally,
	planWorkspaceWithAI
} from '$lib/services/workspaceAi';

describe('applyWorkspaceAiOperations', () => {
	it('switches sections, pins Bento widgets, sets columns, and protects locked routes/modules', () => {
		const draft = initialWorkspaceDraft();
		const res = applyWorkspaceAiOperations(draft, '/', [
			{ op: 'switch_section', href: '/focus' },
			{ op: 'set_columns', href: '/focus', columns: 2 },
			{ op: 'add_block', href: '/focus', kind: 'widget', id: 'Daily progress', size: '2x1', position: 'top' },
			{ op: 'set_nav_visibility', hide: ['/', '/review', '/settings'] },
			{ op: 'remove_block', href: '/settings', kind: 'module', id: 'settings-workspace' }
		]);

		expect(res.activeSectionHref).toBe('/focus');
		expect(res.draft.sections?.['/focus']?.columns).toBe(2);
		expect(res.draft.sections?.['/focus']?.blocks[0]).toEqual({
			kind: 'widget',
			id: 'daily-progress',
			size: '2x1'
		});
		// Locked sidebar items and locked Settings module remain intact.
		expect(res.draft.visibleNav).toContain('/');
		expect(res.draft.visibleNav).toContain('/settings');
		expect(res.draft.hiddenNav).toContain('/review');
		expect(
			res.draft.sections?.['/settings']?.blocks.some(
				(b) => b.kind === 'module' && b.id === 'settings-workspace'
			)
		).toBe(true);
	});

	it('updates default views and resizes/reorders widgets', () => {
		const draft = initialWorkspaceDraft(createInitialTrackerState().ui);
		const res = applyWorkspaceAiOperations(draft, '/plan', [
			{ op: 'set_default_view', href: '/plan', view: 'Goals Tracker' },
			{ op: 'resize_block', href: '/', id: 'quote', size: '2x2' },
			{ op: 'move_block', href: '/', id: 'quote', position: 'top' }
		]);

		expect(res.draft.sections?.['/plan']?.defaultView).toBe('goals');
		expect(res.draft.widgets[0]).toEqual({ type: 'quote', size: '2x2' });
	});
});

describe('interpretWorkspaceLocally', () => {
	it('parses common column, hide/show, minimal, and pin instructions cleanly', () => {
		const draft = initialWorkspaceDraft();
		const plan = interpretWorkspaceLocally(
			'Pin Daily progress to top of Focus in 2 columns and hide Review',
			draft,
			'/'
		);
		expect(plan.operations.length).toBeGreaterThan(0);
		const applied = applyWorkspaceAiOperations(draft, '/', plan.operations, plan.focusSection);
		expect(applied.activeSectionHref).toBe('/focus');
		expect(applied.draft.sections?.['/focus']?.columns).toBe(2);
		expect(applied.draft.sections?.['/focus']?.blocks[0]).toMatchObject({
			kind: 'widget',
			id: 'daily-progress'
		});
		expect(applied.draft.hiddenNav).toContain('/review');
	});

	it('handles focussed/distractions phrasing by pruning sidebar and all 12 sections across the site', () => {
		const draft = initialWorkspaceDraft();
		const plan = interpretWorkspaceLocally(
			'I want a focussed command center without many distractions',
			draft,
			'/settings'
		);
		expect(plan.operations.length).toBeGreaterThan(5);
		const applied = applyWorkspaceAiOperations(draft, '/settings', plan.operations, plan.focusSection);
		expect(applied.draft.columns).toBe(2);
		expect(applied.draft.visibleNav).toEqual(['/', '/focus', '/log', '/todo', '/settings']);
		expect(applied.sectionsTouched.length).toBeGreaterThanOrEqual(12);
		expect(applied.draft.sections?.['/focus']?.blocks.length).toBeLessThan(6);
		expect(applied.draft.sections?.['/stats']?.blocks.length).toBeLessThan(6);
		expect(
			applied.draft.sections?.['/settings']?.blocks.some(
				(b) => b.kind === 'module' && b.id === 'settings-workspace'
			)
		).toBe(true);
	});

	it('supports site-wide ops: pin_widget_to_sections, remove_widget_everywhere, set_all_columns, reset_all_sections', () => {
		const draft = initialWorkspaceDraft();
		const res1 = applyWorkspaceAiOperations(draft, '/', [
			{ op: 'set_all_columns', columns: 2, includeHome: true },
			{ op: 'pin_widget_to_sections', id: 'new-target', hrefs: ['all'], size: '1x1', position: 'top' }
		]);
		expect(res1.draft.columns).toBe(2);
		expect(res1.draft.sections?.['/focus']?.columns).toBe(2);
		expect(res1.draft.sections?.['/focus']?.blocks[0]).toEqual({
			kind: 'widget',
			id: 'new-target',
			size: '1x1'
		});
		expect(res1.draft.sections?.['/stats']?.blocks[0]).toEqual({
			kind: 'widget',
			id: 'new-target',
			size: '1x1'
		});

		const res2 = applyWorkspaceAiOperations(res1.draft, '/', [
			{ op: 'remove_widget_everywhere', id: 'new-target' }
		]);
		expect(res2.draft.widgets.some((w) => w.type === 'new-target')).toBe(false);
		expect(res2.draft.sections?.['/focus']?.blocks.some((b) => b.kind === 'widget' && b.id === 'new-target')).toBe(false);
		expect(res2.draft.sections?.['/stats']?.blocks.some((b) => b.kind === 'widget' && b.id === 'new-target')).toBe(false);

		const res3 = applyWorkspaceAiOperations(res2.draft, '/', [{ op: 'reset_all_sections' }]);
		expect(res3.draft.visibleNav.length).toBeGreaterThanOrEqual(13);
		expect(res3.sectionsTouched.length).toBeGreaterThanOrEqual(13);
	});
});

describe('planWorkspaceWithAI', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('returns source="ai" when /api/gemini succeeds', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () =>
				new Response(
					JSON.stringify({
						text: JSON.stringify({
							reply: 'Groq arranged Focus cleanly.',
							focusSection: '/focus',
							operations: [{ op: 'set_columns', href: '/focus', columns: 2 }]
						})
					}),
					{ status: 200, headers: { 'Content-Type': 'application/json' } }
				)
			)
		);

		const plan = await planWorkspaceWithAI(
			[{ role: 'user', text: 'Make Focus 2 columns' }],
			initialWorkspaceDraft(),
			'/'
		);
		expect(plan.source).toBe('ai');
		expect(plan.fallbackReason).toBeUndefined();
		expect(plan.reply).toBe('Groq arranged Focus cleanly.');
		expect(plan.operations).toEqual([{ op: 'set_columns', href: '/focus', columns: 2 }]);
	});

	it('surfaces a clear fallbackReason when GROQ_API_KEY is missing locally', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () =>
				new Response(
					JSON.stringify({
						error: 'No AI provider is configured on the server. Set GROQ_API_KEY (recommended), OPENAI_API_KEY, or GEMINI_API_KEY in .env.'
					}),
					{ status: 500, headers: { 'Content-Type': 'application/json' } }
				)
			)
		);

		const plan = await planWorkspaceWithAI(
			[{ role: 'user', text: 'Make Focus 2 columns' }],
			initialWorkspaceDraft(),
			'/focus'
		);
		expect(plan.source).toBe('local');
		expect(plan.fallbackReason).toContain('GROQ_API_KEY');
		expect(plan.operations).toEqual([{ op: 'set_columns', href: '/focus', columns: 2 }]);
	});

	it('retries once on transient Safari Load failed errors and succeeds with Groq AI', async () => {
		let calls = 0;
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => {
				calls += 1;
				if (calls === 1) throw new TypeError('Load failed');
				return new Response(
					JSON.stringify({
						text: JSON.stringify({
							reply: 'Built a focused command center.',
							focusSection: '/',
							operations: [{ op: 'set_columns', href: '/', columns: 2 }]
						})
					}),
					{ status: 200, headers: { 'Content-Type': 'application/json' } }
				);
			})
		);

		const plan = await planWorkspaceWithAI(
			[{ role: 'user', text: 'I want a focussed command center without many distractions' }],
			initialWorkspaceDraft(),
			'/'
		);
		expect(calls).toBe(2);
		expect(plan.source).toBe('ai');
		expect(plan.reply).toBe('Built a focused command center.');
	});
});
