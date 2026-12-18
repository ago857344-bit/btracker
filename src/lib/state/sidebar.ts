import { ALL_NAV_HREFS, isLockedNavHref } from './nav';

export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 420;
export const SIDEBAR_COLLAPSED_WIDTH = 76;

/** Clamp a desktop sidebar width in px to the supported [200, 420] range. */
export function clampSidebarWidth(width: number): number {
	if (!Number.isFinite(width)) return 280;
	return Math.round(Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, width)));
}

/**
 * Order available nav items according to a persisted `navOrder` list.
 * Deduplicates saved entries (preventing duplicate keyed-each crashes) and
 * appends any newly added tools that were absent from older saves.
 */
export function resolveSidebarOrder<T extends { href: string }>(
	availableTools: readonly T[],
	savedOrder?: readonly string[] | null
): T[] {
	if (!Array.isArray(savedOrder) || savedOrder.length === 0) {
		return [...availableTools];
	}
	const uniqueSaved = Array.from(new Set(savedOrder));
	const toolMap = new Map(availableTools.map((tool) => [tool.href, tool]));
	const ordered: T[] = [];
	const seen = new Set<string>();

	for (const href of uniqueSaved) {
		const tool = toolMap.get(href);
		if (tool && !seen.has(href)) {
			ordered.push(tool);
			seen.add(href);
		}
	}

	for (const tool of availableTools) {
		if (!seen.has(tool.href)) {
			ordered.push(tool);
		}
	}

	return ordered;
}

/**
 * Validate a saved hidden-nav list: unknown/legacy hrefs are dropped, duplicates
 * collapse, and locked routes (Home/Settings) can never be hidden.
 */
export function sanitizeHiddenNav(
	hidden: readonly string[] | null | undefined,
	validHrefs: readonly string[] = ALL_NAV_HREFS
): string[] {
	if (!Array.isArray(hidden)) return [];
	const valid = new Set(validHrefs);
	const result: string[] = [];
	for (const href of hidden) {
		if (typeof href !== 'string') continue;
		if (!valid.has(href) || isLockedNavHref(href) || result.includes(href)) continue;
		result.push(href);
	}
	return result;
}

/** Visible sidebar hrefs in saved order, excluding hidden pages. */
export function resolveVisibleNavHrefs(
	allHrefs: readonly string[],
	savedOrder?: readonly string[] | null,
	hiddenHrefs?: readonly string[] | null
): string[] {
	const hidden = new Set(sanitizeHiddenNav(hiddenHrefs, allHrefs));
	const available = allHrefs.filter((href) => !hidden.has(href)).map((href) => ({ href }));
	return resolveSidebarOrder(available, savedOrder).map((tool) => tool.href);
}

/**
 * Persistable nav order after a custom workspace edit: selected visible pages
 * keep their chosen order while previously known pages stay appended so hiding
 * and re-showing a page later lands at the end instead of jumping to the top.
 */
export function buildNavOrder(
	selectedHrefs: readonly string[],
	existingOrder?: readonly string[] | null,
	allHrefs: readonly string[] = ALL_NAV_HREFS
): string[] {
	const valid = new Set(allHrefs);
	const result: string[] = [];
	const add = (href: string) => {
		if (valid.has(href) && !result.includes(href)) result.push(href);
	};
	for (const href of selectedHrefs) add(href);
	for (const href of existingOrder ?? []) add(href);
	for (const href of allHrefs) add(href);
	return result;
}

/**
 * Reorder visible sidebar hrefs after dragging `fromHref` onto `toHref`,
 * placing the dragged item before the target when moving up and after the
 * target when moving down so every position (including top and bottom) is reachable.
 */
export function reorderNavHrefs(
	visibleHrefs: readonly string[],
	fromHref: string,
	toHref: string,
	existingOrder?: readonly string[] | null
): string[] | null {
	if (!fromHref || !toHref || fromHref === toHref) return null;
	const fromIdx = visibleHrefs.indexOf(fromHref);
	const targetIdx = visibleHrefs.indexOf(toHref);
	if (fromIdx < 0 || targetIdx < 0) return null;

	const withoutFrom = visibleHrefs.filter((h) => h !== fromHref);
	const targetAfterRemoval = withoutFrom.indexOf(toHref);
	if (targetAfterRemoval < 0) return null;

	const insertAt = fromIdx < targetIdx ? targetAfterRemoval + 1 : targetAfterRemoval;
	withoutFrom.splice(insertAt, 0, fromHref);

	const visibleSet = new Set(withoutFrom);
	const hidden = Array.from(new Set(existingOrder ?? [])).filter((h) => !visibleSet.has(h));
	return [...withoutFrom, ...hidden];
}
