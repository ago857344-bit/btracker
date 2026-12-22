import type { UniversalSource } from '$lib/types/tracker';

export type NaturalCommand =
	| { kind: 'focus'; minutes: number; subject: 'P' | 'C' | 'M' | null; label: string }
	| { kind: 'log'; count: number; subject: 'P' | 'C' | 'M'; source: UniversalSource; label: string }
	| { kind: 'revise'; subject: 'P' | 'C' | 'M' | null; label: string }
	| { kind: 'formula-drill'; subject: 'P' | 'C' | 'M' | 'all'; label: string }
	| { kind: 'route'; href: string; label: string };

const SUB_MAP: Record<string, 'P' | 'C' | 'M'> = {
	p: 'P',
	phy: 'P',
	phys: 'P',
	physics: 'P',
	c: 'C',
	chem: 'C',
	chemistry: 'C',
	m: 'M',
	math: 'M',
	maths: 'M',
	mathematics: 'M'
};

const SUB_LABEL: Record<'P' | 'C' | 'M', string> = {
	P: 'Physics',
	C: 'Chemistry',
	M: 'Maths'
};

function findSubject(text: string): 'P' | 'C' | 'M' | null {
	const tokens = text.toLowerCase().split(/[^a-z]+/).filter(Boolean);
	for (const tok of tokens) {
		if (SUB_MAP[tok]) return SUB_MAP[tok];
	}
	return null;
}

/**
 * Parses short natural-language queries typed in Command Palette (⌘K).
 * Returns null if the query doesn't look like a direct action.
 */
export function parseNaturalCommand(raw: string): NaturalCommand | null {
	const q = raw.trim().toLowerCase();
	if (q.length < 3) return null;

	// "start 45m maths", "focus 30 physics", "timer 25m"
	const focusMatch = q.match(/^(?:start|focus|timer|study)\s+(\d{1,3})\s*(?:m|min|mins|minutes|h|hr|hrs)?\b/);
	if (focusMatch) {
		const isHours = /\b\d+\s*(?:h|hr|hrs)\b/.test(focusMatch[0]);
		const num = Math.max(1, parseInt(focusMatch[1], 10));
		const minutes = Math.min(240, isHours ? num * 60 : num);
		const remainder = q.slice(focusMatch[0].length);
		const subject = findSubject(remainder);
		return {
			kind: 'focus',
			minutes,
			subject,
			label: `Start ${minutes}m${subject ? ` ${SUB_LABEL[subject]}` : ''} focus timer`
		};
	}

	// "log 20 chem", "log 15 physics pyq", "solved 10 maths"
	const logMatch = q.match(/^(?:log|solved|add)\s+(\d{1,3})\b/);
	if (logMatch) {
		const count = Math.min(250, Math.max(1, parseInt(logMatch[1], 10)));
		const remainder = q.slice(logMatch[0].length);
		const subject = findSubject(remainder);
		if (subject) {
			const source: UniversalSource = /\bpyq/.test(q)
				? 'pyq'
				: /\bbook/.test(q)
					? 'book'
					: /\btest|\bmock/.test(q)
						? 'test'
						: 'dpp';
			return {
				kind: 'log',
				count,
				subject,
				source,
				label: `Quick-log ${count} ${SUB_LABEL[subject]} ${source.toUpperCase()} Qs`
			};
		}
	}

	// "formula drill", "drill maths formulas", "commute sprint"
	if (/\b(?:drill|sprint|commute)\b/.test(q) && /\b(?:formula|formulas|card|cards|flash)?\b/.test(q)) {
		const subject = findSubject(q);
		return {
			kind: 'formula-drill',
			subject: subject ?? 'all',
			label: `Start 2-min ${subject ? `${SUB_LABEL[subject]} ` : ''}Formula Drill`
		};
	}

	// "revise physics", "revise chem"
	if (/^revise\b/.test(q)) {
		const subject = findSubject(q);
		return {
			kind: 'revise',
			subject,
			label: `Open Revise${subject ? ` (${SUB_LABEL[subject]})` : ''}`
		};
	}

	// Quick open aliases
	if (/^(?:open\s+)?(?:mocks?|tests?)$/.test(q)) {
		return { kind: 'route', href: '/tests', label: 'Open Mock Tests & Mistakes' };
	}
	if (/^(?:open\s+)?(?:rank|ranks|leaderboard|board)$/.test(q)) {
		return { kind: 'route', href: '/leaderboard', label: 'Open Leaderboard & Challenges' };
	}

	return null;
}
