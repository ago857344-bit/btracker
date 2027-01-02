import { describe, expect, it } from 'vitest';
import { preprocessMath, sanitizeHtml } from '$lib/services/markdown';

describe('sanitizeHtml', () => {
	it('removes dangerous elements entirely', () => {
		const clean = sanitizeHtml(
			'<p>ok</p><script>alert(1)</script><iframe src="x"></iframe><svg><circle /></svg><style>body{}</style><object data="x"></object>'
		);
		expect(clean).toContain('<p>ok</p>');
		expect(clean).not.toMatch(/script|iframe|svg|style|object/i);
	});

	it('strips inline event handlers with space and slash delimiters', () => {
		const clean = sanitizeHtml('<img src="x" onerror="alert(1)"><img/onerror=alert(1)><div ONCLICK=\'x()\'>hi</div>');
		expect(clean).not.toMatch(/onerror|onclick/i);
		expect(clean).toContain('hi');
	});

	it('neutralizes dangerous protocols including entity and control-character bypasses', () => {
		for (const href of [
			'javascript:alert(1)',
			'JaVaScRiPt:alert(1)',
			'java&#115;cript:alert(1)',
			'javascript&colon;alert(1)',
			'java\nscript:alert(1)',
			'data:text/html,<script>alert(1)</script>',
			'vbscript:msgbox(1)'
		]) {
			const clean = sanitizeHtml(`<a href="${href}">click</a>`);
			expect(clean).toContain('href="#"');
			expect(clean.toLowerCase()).not.toContain('javascript:');
			expect(clean.toLowerCase()).not.toContain('vbscript:');
			expect(clean.toLowerCase()).not.toContain('data:text/html');
		}
	});

	it('keeps safe links and inline images', () => {
		const clean = sanitizeHtml('<a href="https://example.com">ok</a><img src="data:image/png;base64,AAA">');
		expect(clean).toContain('https://example.com');
		expect(clean).toContain('data:image/png');
	});

	it('handles empty and non-string input defensively', () => {
		expect(sanitizeHtml('')).toBe('');
		expect(sanitizeHtml(null as never)).toBe('');
	});

	it('strips nested tag reconstruction and SVG/tab/newline URI bypasses', () => {
		const nested = sanitizeHtml('<scr<script>ipt>alert(1)</scr</script>ipt>');
		expect(nested.toLowerCase()).not.toContain('<script');
		for (const href of [
			'data:image/svg+xml,<svg onload=alert(1)>',
			'java&tab;script:alert(1)',
			'java&newline;script:alert(1)'
		]) {
			const clean = sanitizeHtml(`<a href="${href}">x</a>`);
			expect(clean).toContain('href="#"');
		}
	});
});

describe('preprocessMath', () => {
	it('normalizes escaped delimiters into dollar math', () => {
		expect(preprocessMath('\\[x^2\\]')).toContain('$$');
		expect(preprocessMath('\\(a+b\\)')).toContain('$a+b$');
		expect(preprocessMath('$\\int\\_0^\\pi$')).toBe('$\\int_0^\\pi$');
		expect(preprocessMath('')).toBe('');
	});
});
