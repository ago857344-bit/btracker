export interface ChangelogEntry {
	id: string;
	date: string;
	tag: 'New' | 'Improved' | 'Fixed';
	title: string;
	summary: string;
}

export const CHANGELOG_SEEN_KEY = 'btracker_changelog_seen_v1';

export const CHANGELOG_ENTRIES: ChangelogEntry[] = [
	{
		id: '2026-12-21-roadmap',
		date: 'Dec 21, 2026',
		tag: 'New',
		title: 'What’s New Drawer & Shareable Workspace Templates',
		summary:
			'View release updates quietly from your Account Menu and export/import any custom Workspace Builder layout via a short share code or link.'
	},
	{
		id: '2026-12-21-popups',
		date: 'Dec 21, 2026',
		tag: 'Improved',
		title: 'Cleaner Startup Experience',
		summary:
			'Removed intrusive announcement popups while keeping daily revision reminders. Added a one-time Leaderboard intro with a direct Ghost Mode toggle.'
	},
	{
		id: '2026-12-21-leaderboard-active',
		date: 'Dec 21, 2026',
		tag: 'New',
		title: 'Hybrid Leaderboard & Active-Week Filter',
		summary:
			'Compete across Overall and P/C/M boards with server-verified focus hours (≥5 min), healthy 10h/day & 250 Q/day caps, Ghost Mode, and a rolling 2-of-7-day active rule.'
	},
	{
		id: '2026-12-20-ai-architect',
		date: 'Dec 20, 2026',
		tag: 'New',
		title: 'Whole-Site AI Workspace Architect',
		summary:
			'Chat with the AI Architect inside Workspace Builder to reorganize sidebar pages, columns, widgets, and sections across all 12 routes at once.'
	},
	{
		id: '2026-12-19-halo-sync',
		date: 'Dec 19, 2026',
		tag: 'Improved',
		title: 'Cross-Device Workspace Sync & Cursor Halo',
		summary:
			'Custom layouts now sync cleanly across devices with timestamp resolution. Added an optional site-wide Cursor Halo Glow toggle in Settings (off by default).'
	}
];

export const LATEST_CHANGELOG_ID = CHANGELOG_ENTRIES[0]?.id ?? '';

export function hasUnreadChangelog(): boolean {
	if (typeof localStorage === 'undefined' || !LATEST_CHANGELOG_ID) return false;
	try {
		return localStorage.getItem(CHANGELOG_SEEN_KEY) !== LATEST_CHANGELOG_ID;
	} catch {
		return false;
	}
}

export function markChangelogSeen(): void {
	if (typeof localStorage === 'undefined' || !LATEST_CHANGELOG_ID) return;
	try {
		localStorage.setItem(CHANGELOG_SEEN_KEY, LATEST_CHANGELOG_ID);
	} catch {}
}
