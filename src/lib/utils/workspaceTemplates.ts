import { ALL_NAV_HREFS, isLockedNavHref } from '$lib/state/nav';
import { SECTION_DEFINITIONS, normalizeSectionLayout } from '$lib/state/sections';
import {
	WORKSPACE_WIDGETS,
	type WidgetSizePreset,
	type WorkspaceDraft,
	type WorkspaceWidgetChoice
} from '$lib/state/workspace';
import type { SectionLayoutConfig } from '$lib/types/tracker';

const TEMPLATE_PREFIX = 'BTWS1-';
const MAX_TEMPLATE_LEN = 12_000;
const VALID_SIZES = new Set<WidgetSizePreset>(['1x1', '2x1', '2x2']);
const VALID_HREFS = new Set(ALL_NAV_HREFS);
const VALID_WIDGETS = new Set(WORKSPACE_WIDGETS.map((w) => w.type));

interface CompactWorkspaceTemplate {
	v: 1;
	n?: string;
	vn: string[];
	c: 1 | 2 | 3 | 4;
	w: Array<[string, WidgetSizePreset]>;
	s?: Record<string, SectionLayoutConfig>;
}

function toBase64Url(str: string): string {
	const bytes = new TextEncoder().encode(str);
	let bin = '';
	for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
	return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64: string): string {
	const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
	const bin = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + pad);
	const bytes = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
	return new TextDecoder().decode(bytes);
}

/**
 * Encodes a WorkspaceDraft into a compact, URL-safe share code (BTWS1-...).
 */
export function encodeWorkspaceTemplate(draft: WorkspaceDraft, name?: string): string {
	const payload: CompactWorkspaceTemplate = {
		v: 1,
		...(name?.trim() ? { n: name.trim().slice(0, 40) } : {}),
		vn: draft.visibleNav.filter((h) => VALID_HREFS.has(h)),
		c: draft.columns,
		w: draft.widgets
			.filter((w) => VALID_WIDGETS.has(w.type) && VALID_SIZES.has(w.size))
			.map((w) => [w.type, w.size])
	};
	if (draft.sections && Object.keys(draft.sections).length > 0) {
		payload.s = draft.sections;
	}
	return TEMPLATE_PREFIX + toBase64Url(JSON.stringify(payload));
}

/**
 * Extracts a BTWS1-... code from either a raw code or a full share URL.
 */
export function extractTemplateCode(input: string): string | null {
	const trimmed = input.trim();
	if (!trimmed) return null;
	if (trimmed.startsWith(TEMPLATE_PREFIX)) return trimmed;
	try {
		const url = new URL(trimmed);
		const param = url.searchParams.get('workspace');
		if (param && param.startsWith(TEMPLATE_PREFIX)) return param;
	} catch {}
	const idx = trimmed.indexOf(TEMPLATE_PREFIX);
	if (idx >= 0) {
		const candidate = trimmed.slice(idx).split(/[\s&#]/)[0];
		if (candidate.startsWith(TEMPLATE_PREFIX)) return candidate;
	}
	return null;
}

/**
 * Validates and decodes a workspace share code or link back into a safe WorkspaceDraft.
 */
export function decodeWorkspaceTemplate(
	rawInput: string
): { ok: true; draft: WorkspaceDraft; name?: string } | { ok: false; error: string } {
	const code = extractTemplateCode(rawInput);
	if (!code) {
		return { ok: false, error: 'Paste a valid BTracker template code (starts with BTWS1-) or share link.' };
	}
	if (code.length > MAX_TEMPLATE_LEN) {
		return { ok: false, error: 'Template code is too large to import.' };
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(fromBase64Url(code.slice(TEMPLATE_PREFIX.length)));
	} catch {
		return { ok: false, error: 'Could not decode template code. Check that the entire code was copied.' };
	}

	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		return { ok: false, error: 'Template format is invalid.' };
	}
	const obj = parsed as Partial<CompactWorkspaceTemplate>;
	if (obj.v !== 1 || !Array.isArray(obj.vn) || !Array.isArray(obj.w)) {
		return { ok: false, error: 'Unsupported or corrupted workspace template.' };
	}

	const colsRaw = Number(obj.c);
	const columns = (colsRaw === 1 || colsRaw === 2 || colsRaw === 3 || colsRaw === 4 ? colsRaw : 3) as 1 | 2 | 3 | 4;

	const seenNav = new Set<string>();
	const visibleNav: string[] = [];
	for (const href of obj.vn) {
		if (typeof href === 'string' && VALID_HREFS.has(href) && !seenNav.has(href)) {
			seenNav.add(href);
			visibleNav.push(href);
		}
	}
	// Ensure locked routes (Home, Settings) are always present.
	for (const href of ALL_NAV_HREFS) {
		if (isLockedNavHref(href) && !seenNav.has(href)) {
			seenNav.add(href);
			if (href === '/') visibleNav.unshift(href);
			else visibleNav.push(href);
		}
	}
	const hiddenNav = ALL_NAV_HREFS.filter((href) => !seenNav.has(href));

	const seenWidgets = new Set<string>();
	const widgets: WorkspaceWidgetChoice[] = [];
	for (const entry of obj.w) {
		if (!Array.isArray(entry) || entry.length < 2) continue;
		const [type, size] = entry;
		if (
			typeof type === 'string' &&
			VALID_WIDGETS.has(type) &&
			VALID_SIZES.has(size as WidgetSizePreset) &&
			!seenWidgets.has(type)
		) {
			seenWidgets.add(type);
			widgets.push({ type, size: size as WidgetSizePreset });
		}
	}

	let sections: Record<string, SectionLayoutConfig> | undefined;
	if (obj.s && typeof obj.s === 'object' && !Array.isArray(obj.s)) {
		const cleaned: Record<string, SectionLayoutConfig> = {};
		for (const [href, cfg] of Object.entries(obj.s)) {
			if (SECTION_DEFINITIONS[href] && cfg && typeof cfg === 'object') {
				cleaned[href] = normalizeSectionLayout(href, cfg as SectionLayoutConfig);
			}
		}
		if (Object.keys(cleaned).length > 0) sections = cleaned;
	}

	const name = typeof obj.n === 'string' && obj.n.trim() ? obj.n.trim().slice(0, 40) : undefined;
	return {
		ok: true,
		name,
		draft: { visibleNav, hiddenNav, widgets, columns, ...(sections ? { sections } : {}) }
	};
}

export function buildWorkspaceShareUrl(draft: WorkspaceDraft, origin: string, name?: string): string {
	const code = encodeWorkspaceTemplate(draft, name);
	return `${origin}/settings?workspace=${encodeURIComponent(code)}`;
}
