let katexModule: any = null;

/** Lazily import KaTeX once and share the instance across every renderer. */
export async function ensureKatex(): Promise<any> {
	if (!katexModule) {
		try {
			const mod: any = await import('katex');
			katexModule = mod.default || mod;
		} catch (err) {
			console.warn('Katex dynamic import error:', err);
		}
	}
	return katexModule;
}

export function escapeHtml(str: string): string {
	return str
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

export function renderMath(tex: string, displayMode = false): string {
	if (katexModule) {
		try {
			return katexModule.renderToString(tex, { displayMode, throwOnError: false });
		} catch {}
	}
	return `<code class="math-fallback">${escapeHtml(tex)}</code>`;
}
