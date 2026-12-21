import { describe, expect, it } from 'vitest';
import {
	buildWorkspaceShareUrl,
	decodeWorkspaceTemplate,
	encodeWorkspaceTemplate,
	extractTemplateCode
} from '$lib/utils/workspaceTemplates';
import type { WorkspaceDraft } from '$lib/state/workspace';

describe('shareable workspace templates', () => {
	const sample: WorkspaceDraft = {
		visibleNav: ['/', '/plan', '/focus', '/leaderboard', '/settings'],
		hiddenNav: ['/dump', '/review'],
		columns: 2,
		widgets: [
			{ type: 'daily-progress', size: '2x1' },
			{ type: 'leaderboard-rank', size: '1x1' }
		]
	};

	it('round-trips a valid workspace draft via code and share link', () => {
		const code = encodeWorkspaceTemplate(sample, 'Dropper Minimal');
		expect(code.startsWith('BTWS1-')).toBe(true);

		const decoded = decodeWorkspaceTemplate(code);
		expect(decoded.ok).toBe(true);
		if (!decoded.ok) return;
		expect(decoded.name).toBe('Dropper Minimal');
		expect(decoded.draft.columns).toBe(2);
		expect(decoded.draft.visibleNav).toEqual(sample.visibleNav);
		expect(decoded.draft.widgets).toEqual(sample.widgets);

		const sharedCode = encodeWorkspaceTemplate(sample, 'Shared');
		const url = buildWorkspaceShareUrl(sample, 'https://btracker-three.vercel.app', 'Shared');
		expect(extractTemplateCode(url)).toBe(sharedCode);
		const fromUrl = decodeWorkspaceTemplate(url);
		expect(fromUrl.ok).toBe(true);
	});

	it('rejects malformed or unknown payloads safely', () => {
		expect(decodeWorkspaceTemplate('not-a-code').ok).toBe(false);
		expect(decodeWorkspaceTemplate('BTWS1-%%%invalid%%%').ok).toBe(false);
	});

	it('always preserves locked routes (Home and Settings) on import', () => {
		const lockedMissing: WorkspaceDraft = {
			visibleNav: ['/focus'],
			hiddenNav: ['/', '/settings'],
			columns: 3,
			widgets: []
		};
		const res = decodeWorkspaceTemplate(encodeWorkspaceTemplate(lockedMissing));
		expect(res.ok).toBe(true);
		if (!res.ok) return;
		expect(res.draft.visibleNav).toContain('/');
		expect(res.draft.visibleNav).toContain('/settings');
	});
});
