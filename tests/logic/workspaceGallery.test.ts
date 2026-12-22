import { describe, expect, it } from 'vitest';
import {
	OFFICIAL_WORKSPACE_TEMPLATES,
	filterAndSortTemplates,
	sanitizeTemplateTags,
	sanitizeWorkspaceDraftPayload,
	validatePublishInput
} from '$lib/state/workspaceGallery';

describe('workspaceGallery', () => {
	it('provides 6 valid curated official templates with locked nav routes preserved', () => {
		expect(OFFICIAL_WORKSPACE_TEMPLATES).toHaveLength(6);
		for (const tpl of OFFICIAL_WORKSPACE_TEMPLATES) {
			expect(tpl.isOfficial).toBe(true);
			expect(tpl.draft.visibleNav).toContain('/');
			expect(tpl.draft.visibleNav).toContain('/settings');
			expect(tpl.draft.widgets.length).toBeGreaterThan(0);
		}
	});

	it('sanitizes untrusted draft payloads by stripping invalid nav, widgets, and duplicates', () => {
		const clean = sanitizeWorkspaceDraftPayload({
			visibleNav: ['/log', '/evil-route', '/log'],
			columns: 99,
			widgets: [
				{ type: 'daily-progress', size: '2x1' },
				{ type: 'daily-progress', size: '1x1' },
				{ type: 'fake-widget', size: '1x1' },
				{ type: 'new-target', size: '9x9' }
			]
		});
		expect(clean).not.toBeNull();
		expect(clean!.visibleNav).toEqual(['/', '/log', '/settings']);
		expect(clean!.columns).toBe(3);
		expect(clean!.widgets).toEqual([{ type: 'daily-progress', size: '2x1' }]);
	});

	it('validates publish input and limits tags to 3 known values', () => {
		expect(validatePublishInput({ title: 'x', description: '', tags: [] }).ok).toBe(false);
		const ok = validatePublishInput({
			title: '  Monk Mode  ',
			description: '  Two-column clean focus setup. ',
			tags: ['Focus', 'Minimal', 'Mocks', 'Revision', 'InvalidTag']
		});
		expect(ok.ok).toBe(true);
		if (ok.ok) {
			expect(ok.title).toBe('Monk Mode');
			expect(ok.tags).toEqual(['Focus', 'Minimal', 'Mocks']);
		}
		expect(sanitizeTemplateTags('not-an-array')).toEqual([]);
	});

	it('filters by tag/search and sorts by popular, uses, and newest', () => {
		const filtered = filterAndSortTemplates(OFFICIAL_WORKSPACE_TEMPLATES, {
			tag: 'Mocks',
			search: 'sniper'
		});
		expect(filtered.map((t) => t.id)).toEqual(['official-mock-sniper']);

		const newest = filterAndSortTemplates(OFFICIAL_WORKSPACE_TEMPLATES, { sort: 'newest' });
		expect(newest[0].id).toBe('official-dropper-os');
	});
});
