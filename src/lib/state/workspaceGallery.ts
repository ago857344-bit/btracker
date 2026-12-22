import { ALL_NAV_HREFS, isLockedNavHref } from '$lib/state/nav';
import {
	WORKSPACE_WIDGETS,
	type WidgetSizePreset,
	type WorkspaceDraft,
	type WorkspaceWidgetChoice
} from '$lib/state/workspace';

export const WORKSPACE_GALLERY_TAGS = [
	'Minimal',
	'Focus',
	'Mocks',
	'Revision',
	'Balanced',
	'Full OS'
] as const;

export type WorkspaceGalleryTag = (typeof WORKSPACE_GALLERY_TAGS)[number];
export type WorkspaceGallerySort = 'popular' | 'uses' | 'newest';

export interface GalleryTemplate {
	id: string;
	title: string;
	description: string;
	authorName: string;
	tags: WorkspaceGalleryTag[];
	draft: WorkspaceDraft;
	usesCount: number;
	starsCount: number;
	isOfficial: boolean;
	isMine?: boolean;
	starredByMe?: boolean;
	createdAt: string;
	accentHint?: string;
}

const VALID_HREFS = new Set(ALL_NAV_HREFS);
const VALID_WIDGETS = new Set(WORKSPACE_WIDGETS.map((w) => w.type));
const VALID_SIZES = new Set<WidgetSizePreset>(['1x1', '2x1', '2x2']);
const VALID_TAGS = new Set<string>(WORKSPACE_GALLERY_TAGS);

function makeDraft(
	visibleNav: string[],
	columns: 1 | 2 | 3 | 4,
	widgets: WorkspaceWidgetChoice[]
): WorkspaceDraft {
	const visible = Array.from(
		new Set(['/', ...visibleNav.filter((h) => VALID_HREFS.has(h) && h !== '/'), '/settings'])
	);
	const hidden = ALL_NAV_HREFS.filter((h) => !visible.includes(h));
	return {
		visibleNav: visible,
		hiddenNav: hidden,
		columns,
		widgets: widgets.filter((w) => VALID_WIDGETS.has(w.type) && VALID_SIZES.has(w.size))
	};
}

export const OFFICIAL_WORKSPACE_TEMPLATES: GalleryTemplate[] = [
	{
		id: 'official-balanced',
		title: 'Balanced Command Center',
		description: 'Clean everyday JEE setup pairing progress, 7-day consistency, planner, and revision queue.',
		authorName: 'BTracker Team',
		tags: ['Balanced', 'Full OS'],
		usesCount: 0,
		starsCount: 0,
		isOfficial: true,
		createdAt: '2026-12-01T00:00:00Z',
		accentHint: '#6d5dfc',
		draft: makeDraft(
			['/', '/log', '/plan', '/focus', '/revise', '/tests', '/stats', '/leaderboard', '/settings'],
			3,
			[
				{ type: 'daily-progress', size: '2x1' },
				{ type: 'new-target', size: '1x1' },
				{ type: 'weekly-standing', size: '2x1' },
				{ type: 'up-next', size: '1x1' },
				{ type: 'revision-due', size: '2x1' },
				{ type: 'subjects', size: '1x1' }
			]
		)
	},
	{
		id: 'official-deep-focus',
		title: 'Deep Focus Monk Mode',
		description: 'Zero noise, 2-column canvas built around long uninterrupted sprints, target countdown, and quick capture.',
		authorName: 'BTracker Team',
		tags: ['Focus', 'Minimal'],
		usesCount: 0,
		starsCount: 0,
		isOfficial: true,
		createdAt: '2026-12-02T00:00:00Z',
		accentHint: '#0ea5e9',
		draft: makeDraft(['/', '/focus', '/log', '/todo', '/settings'], 2, [
			{ type: 'daily-progress', size: '2x1' },
			{ type: 'new-target', size: '1x1' },
			{ type: 'quote', size: '1x1' },
			{ type: 'brain-dump', size: '2x1' }
		])
	},
	{
		id: 'official-mock-sniper',
		title: 'Mock & Mistake Sniper',
		description: 'Built for test season: surface revision debt, subject balance, due homework, and leaderboard rank.',
		authorName: 'BTracker Team',
		tags: ['Mocks', 'Revision'],
		usesCount: 0,
		starsCount: 0,
		isOfficial: true,
		createdAt: '2026-12-03T00:00:00Z',
		accentHint: '#f43f5e',
		draft: makeDraft(['/', '/tests', '/review', '/revise', '/stats', '/log', '/leaderboard', '/settings'], 3, [
			{ type: 'revision-due', size: '2x1' },
			{ type: 'new-target', size: '1x1' },
			{ type: 'subjects', size: '2x1' },
			{ type: 'standing', size: '1x1' },
			{ type: 'weekly-standing', size: '2x1' },
			{ type: 'leaderboard-rank', size: '1x1' }
		])
	},
	{
		id: 'official-revision-sprint',
		title: 'Revision Sprint Engine',
		description: 'Compact active-recall cockpit keeping decaying chapters, flashcards, and daily targets front and center.',
		authorName: 'BTracker Team',
		tags: ['Revision', 'Focus'],
		usesCount: 0,
		starsCount: 0,
		isOfficial: true,
		createdAt: '2026-12-04T00:00:00Z',
		accentHint: '#10b981',
		draft: makeDraft(['/', '/revise', '/review', '/log', '/focus', '/reminders', '/settings'], 2, [
			{ type: 'revision-due', size: '2x1' },
			{ type: 'daily-progress', size: '1x1' },
			{ type: 'weekly-standing', size: '1x1' },
			{ type: 'yearly-heatmap', size: '2x1' }
		])
	},
	{
		id: 'official-minimal-log',
		title: 'Minimalist Daily Log',
		description: 'Just the essentials: log questions, check streak, write a rough scratchpad note, and move on.',
		authorName: 'BTracker Team',
		tags: ['Minimal'],
		usesCount: 0,
		starsCount: 0,
		isOfficial: true,
		createdAt: '2026-12-05T00:00:00Z',
		accentHint: '#64748b',
		draft: makeDraft(['/', '/log', '/todo', '/settings'], 2, [
			{ type: 'daily-progress', size: '1x1' },
			{ type: 'weekly-standing', size: '1x1' },
			{ type: 'up-next', size: '2x1' }
		])
	},
	{
		id: 'official-dropper-os',
		title: 'Dropper Year Full OS',
		description: 'Every major page enabled with a wide 4-column telemetry grid covering schedule, heatmap, and rank.',
		authorName: 'BTracker Team',
		tags: ['Full OS', 'Balanced'],
		usesCount: 0,
		starsCount: 0,
		isOfficial: true,
		createdAt: '2026-12-06T00:00:00Z',
		accentHint: '#8b5cf6',
		draft: makeDraft([...ALL_NAV_HREFS], 4, [
			{ type: 'daily-progress', size: '2x1' },
			{ type: 'coaching-schedule', size: '2x1' },
			{ type: 'revision-due', size: '2x1' },
			{ type: 'subjects', size: '2x1' },
			{ type: 'weekly-standing', size: '2x1' },
			{ type: 'due-homework', size: '1x1' },
			{ type: 'new-target', size: '1x1' },
			{ type: 'yearly-heatmap', size: '2x2' },
			{ type: 'activity', size: '2x1' },
			{ type: 'leaderboard-rank', size: '2x1' }
		])
	}
];

export function sanitizeTemplateTags(raw: unknown): WorkspaceGalleryTag[] {
	if (!Array.isArray(raw)) return [];
	const out: WorkspaceGalleryTag[] = [];
	for (const item of raw) {
		if (typeof item === 'string' && VALID_TAGS.has(item) && !out.includes(item as WorkspaceGalleryTag)) {
			out.push(item as WorkspaceGalleryTag);
			if (out.length === 3) break;
		}
	}
	return out;
}

export function sanitizeWorkspaceDraftPayload(raw: unknown): WorkspaceDraft | null {
	if (!raw || typeof raw !== 'object') return null;
	const obj = raw as Record<string, unknown>;
	const rawNav = Array.isArray(obj.visibleNav) ? obj.visibleNav : [];
	const visibleNav: string[] = [];
	for (const href of rawNav) {
		if (typeof href === 'string' && VALID_HREFS.has(href) && !visibleNav.includes(href)) {
			visibleNav.push(href);
		}
	}
	for (const href of ALL_NAV_HREFS) {
		if (isLockedNavHref(href) && !visibleNav.includes(href)) {
			if (href === '/') visibleNav.unshift(href);
			else visibleNav.push(href);
		}
	}
	const hiddenNav = ALL_NAV_HREFS.filter((h) => !visibleNav.includes(h));

	const rawCol = Number(obj.columns);
	const columns: 1 | 2 | 3 | 4 =
		rawCol === 1 || rawCol === 2 || rawCol === 3 || rawCol === 4 ? rawCol : 3;

	const rawWidgets = Array.isArray(obj.widgets) ? obj.widgets : [];
	const seen = new Set<string>();
	const widgets: WorkspaceWidgetChoice[] = [];
	for (const w of rawWidgets) {
		if (!w || typeof w !== 'object') continue;
		const rec = w as Record<string, unknown>;
		const type = typeof rec.type === 'string' ? rec.type : '';
		const size = typeof rec.size === 'string' ? rec.size : '';
		if (!VALID_WIDGETS.has(type) || !VALID_SIZES.has(size as WidgetSizePreset) || seen.has(type)) continue;
		seen.add(type);
		widgets.push({ type, size: size as WidgetSizePreset });
	}

	const sections =
		obj.sections && typeof obj.sections === 'object' && !Array.isArray(obj.sections)
			? (obj.sections as WorkspaceDraft['sections'])
			: undefined;

	return {
		visibleNav,
		hiddenNav,
		columns,
		widgets,
		...(sections ? { sections } : {})
	};
}

export function validatePublishInput(input: {
	title: string;
	description: string;
	tags: string[];
}): { ok: true; title: string; description: string; tags: WorkspaceGalleryTag[] } | { ok: false; error: string } {
	const title = input.title.trim();
	const description = input.description.trim();
	const tags = sanitizeTemplateTags(input.tags);
	if (title.length < 2 || title.length > 60) {
		return { ok: false, error: 'Title must be between 2 and 60 characters.' };
	}
	if (description.length > 280) {
		return { ok: false, error: 'Description must be 280 characters or less.' };
	}
	return { ok: true, title, description, tags };
}

export function filterAndSortTemplates(
	items: GalleryTemplate[],
	opts: {
		search?: string;
		tag?: WorkspaceGalleryTag | 'All';
		sort?: WorkspaceGallerySort;
	}
): GalleryTemplate[] {
	const q = (opts.search || '').trim().toLowerCase();
	const tag = opts.tag && opts.tag !== 'All' ? opts.tag : null;
	const sort = opts.sort || 'popular';

	const filtered = items.filter((t) => {
		if (tag && !t.tags.includes(tag)) return false;
		if (!q) return true;
		return (
			t.title.toLowerCase().includes(q) ||
			t.description.toLowerCase().includes(q) ||
			t.authorName.toLowerCase().includes(q) ||
			t.tags.some((tg) => tg.toLowerCase().includes(q))
		);
	});

	return filtered.sort((a, b) => {
		if (sort === 'newest') return b.createdAt.localeCompare(a.createdAt);
		if (sort === 'uses') return b.usesCount - a.usesCount || b.starsCount - a.starsCount;
		return b.starsCount - a.starsCount || b.usesCount - a.usesCount;
	});
}
