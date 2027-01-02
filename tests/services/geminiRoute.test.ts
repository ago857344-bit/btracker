import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$env/dynamic/public', () => ({ env: {} }));

const ENDPOINT = 'https://app.example/api/gemini';

type RouteModule = typeof import('../../src/routes/api/gemini/+server');
type EnvModule = typeof import('$env/dynamic/private');

function jsonResponse(payload: unknown, status = 200): Response {
	return new Response(JSON.stringify(payload), {
		status,
		headers: { 'content-type': 'application/json' }
	});
}

function sseResponse(text: string): Response {
	return new Response(text, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

function event(request: Request, ip = '203.0.113.7') {
	return { request, getClientAddress: () => ip } as never;
}

async function loadRoute(): Promise<{ POST: RouteModule['POST']; env: EnvModule['env'] }> {
	vi.resetModules();
	const envModule = await import('$env/dynamic/private');
	const route = await import('../../src/routes/api/gemini/+server');
	return { POST: route.POST, env: envModule.env };
}

function clearEnv(env: EnvModule['env']) {
	env.GROQ_API_KEY = undefined;
	env.GEMINI_API_KEY = undefined;
	env.OPENAI_API_KEY = undefined;
	env.OPENROUTER_API_KEY = undefined;
}

function post(body: unknown, headers: Record<string, string> = {}): Request {
	return new Request(ENDPOINT, {
		method: 'POST',
		headers: { 'content-type': 'application/json', ...headers },
		body: typeof body === 'string' ? body : JSON.stringify(body)
	});
}

function chatBody(init: RequestInit): Record<string, any> {
	return JSON.parse(String(init.body));
}

beforeEach(() => {
	vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('request guards', () => {
	it('rejects malformed JSON', async () => {
		const { POST, env } = await loadRoute();
		clearEnv(env);
		const res = await POST(event(post('{not json')));
		expect(res.status).toBe(400);
	});

	it('rejects payloads over the declared content-length limit', async () => {
		const { POST, env } = await loadRoute();
		clearEnv(env);
		const res = await POST(event(post('{}', { 'content-length': String(6 * 1024 * 1024) })));
		expect(res.status).toBe(413);
	});

	it('rejects oversized chunked bodies that omit content-length', async () => {
		const { POST, env } = await loadRoute();
		clearEnv(env);
		const chunk = new Uint8Array(1024 * 1024);
		const stream = new ReadableStream<Uint8Array>({
			start(controller) {
				for (let index = 0; index < 6; index++) controller.enqueue(chunk);
				controller.close();
			}
		});
		const request = new Request(ENDPOINT, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: stream,
			duplex: 'half'
		} as RequestInit);

		const res = await POST(event(request));
		expect(res.status).toBe(413);
	});

	it('returns a clear error when no provider is configured', async () => {
		const { POST, env } = await loadRoute();
		clearEnv(env);
		const res = await POST(event(post({ history: [] })));
		expect(res.status).toBe(500);
		expect((await res.json()).error).toContain('No AI provider');
	});

	it('rate limits by the platform client address, not the spoofable header', async () => {
		const { POST, env } = await loadRoute();
		clearEnv(env);
		let lastStatus = 0;
		for (let index = 0; index < 31; index++) {
			const request = post({}, { 'x-forwarded-for': `198.51.100.${index}` });
			const res = await POST(event(request, '10.9.8.7'));
			lastStatus = res.status;
		}
		expect(lastStatus).toBe(429);
	});
});

describe('provider routing', () => {
	it('streams Groq completions through the SSE translator', async () => {
		const { POST, env } = await loadRoute();
		clearEnv(env);
		env.GROQ_API_KEY = 'gsk-test';
		vi.mocked(fetch)
			.mockResolvedValueOnce(jsonResponse({ data: [{ id: 'llama-3.3-70b-versatile' }] }))
			.mockResolvedValueOnce(
				sseResponse('data: {"choices":[{"delta":{"content":"Hi"}}]}\n\ndata: [DONE]\n\n')
			);

		const res = await POST(
			event(post({ stream: true, history: [{ role: 'user', parts: [{ text: 'hello' }] }] }))
		);

		expect(res.status).toBe(200);
		expect(res.headers.get('content-type')).toContain('text/plain');
		expect(await res.text()).toBe('Hi');
	});

	it('sends a system JSON nudge and json response_format in JSON mode', async () => {
		const { POST, env } = await loadRoute();
		clearEnv(env);
		env.GROQ_API_KEY = 'gsk-test';
		vi.mocked(fetch)
			.mockResolvedValueOnce(jsonResponse({ data: [{ id: 'llama-3.3-70b-versatile' }] }))
			.mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: '{"ok":true}' } }] }));

		const res = await POST(
			event(post({ jsonMode: true, history: [{ role: 'user', parts: [{ text: 'rate this' }] }] }))
		);

		expect((await res.json()).text).toBe('{"ok":true}');
		const payload = chatBody(vi.mocked(fetch).mock.calls[1][1] as RequestInit);
		expect(payload.response_format).toEqual({ type: 'json_object' });
		expect(payload.messages[0].role).toBe('system');
		expect(payload.messages[0].content.toLowerCase()).toContain('json');
	});

	it('selects a vision-capable Groq model for inline images', async () => {
		const { POST, env } = await loadRoute();
		clearEnv(env);
		env.GROQ_API_KEY = 'gsk-test';
		vi.mocked(fetch)
			.mockResolvedValueOnce(jsonResponse({ data: [{ id: 'llama-3.2-11b-vision-preview' }] }))
			.mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: 'diagram' } }] }));

		await POST(
			event(
				post({
					history: [
						{
							role: 'user',
							parts: [{ text: 'read this' }, { inlineData: { mimeType: 'image/png', data: 'AAAA' } }]
						}
					]
				})
			)
		);

		const payload = chatBody(vi.mocked(fetch).mock.calls[1][1] as RequestInit);
		expect(payload.model).toContain('vision');
		expect(payload.messages[0].content[1].image_url.url).toBe('data:image/png;base64,AAAA');
	});

	it('falls back to OpenAI with a bounded token budget', async () => {
		const { POST, env } = await loadRoute();
		clearEnv(env);
		env.OPENAI_API_KEY = 'sk-test';
		vi.mocked(fetch).mockResolvedValueOnce(
			jsonResponse({ choices: [{ message: { content: 'openai answer' } }] })
		);

		const res = await POST(event(post({ history: [{ role: 'user', parts: [{ text: 'hi' }] }] })));

		expect((await res.json()).text).toBe('openai answer');
		const [url, init] = vi.mocked(fetch).mock.calls[0];
		expect(String(url)).toContain('api.openai.com');
		const payload = chatBody(init as RequestInit);
		expect(payload.model).toBe('gpt-4o-mini');
		expect(payload.max_tokens).toBe(4096);
	});

	it('falls back to OpenRouter free models with attribution headers', async () => {
		const { POST, env } = await loadRoute();
		clearEnv(env);
		env.OPENROUTER_API_KEY = 'or-test';
		vi.mocked(fetch).mockResolvedValueOnce(
			jsonResponse({ choices: [{ message: { content: 'router answer' } }] })
		);

		const res = await POST(event(post({ history: [{ role: 'user', parts: [{ text: 'hi' }] }] })));

		expect((await res.json()).text).toBe('router answer');
		const [url, init] = vi.mocked(fetch).mock.calls[0];
		expect(String(url)).toContain('openrouter.ai');
		expect((init as RequestInit & { headers: Record<string, string> }).headers['HTTP-Referer']).toBe(
			'https://btracker-three.vercel.app'
		);
		expect(chatBody(init as RequestInit).models).toEqual(['meta-llama/llama-3.3-70b-instruct:free']);
	});

	it('uses the Gemini fallback when it is the only configured provider', async () => {
		const { POST, env } = await loadRoute();
		clearEnv(env);
		env.GEMINI_API_KEY = 'gem-test';
		vi.mocked(fetch).mockResolvedValueOnce(
			jsonResponse({ candidates: [{ content: { parts: [{ text: 'gemini answer' }] } }] })
		);

		const res = await POST(event(post({ history: [{ role: 'user', parts: [{ text: 'hi' }] }] })));

		expect((await res.json()).text).toBe('gemini answer');
		const [url, init] = vi.mocked(fetch).mock.calls[0];
		expect(String(url)).toContain('generativelanguage.googleapis.com');
		expect(String(url)).not.toContain('key=');
		expect((init as RequestInit & { headers: Record<string, string> }).headers['x-goog-api-key']).toBe(
			'gem-test'
		);
		expect(res.headers.get('cache-control')).toBe('no-store');
	});

	it('handles non-array turn.parts and non-object JSON bodies without crashing', async () => {
		const { POST, env } = await loadRoute();
		clearEnv(env);
		env.GROQ_API_KEY = 'gsk-test';

		const arrRes = await POST(event(post('[]')));
		expect(arrRes.status).toBe(400);
		expect(arrRes.headers.get('cache-control')).toBe('no-store');

		vi.mocked(fetch)
			.mockResolvedValueOnce(jsonResponse({ data: [{ id: 'llama-3.3-70b-versatile' }] }))
			.mockResolvedValueOnce(jsonResponse({ choices: [{ message: { content: 'ok' } }] }));

		const badPartsRes = await POST(
			event(post({ history: [{ role: 'user', parts: 'not-an-array' }] }))
		);
		expect(badPartsRes.status).toBe(200);
		expect((await badPartsRes.json()).text).toBe('ok');
	});

	it('flushes a trailing SSE line without a newline and omits Transfer-Encoding', async () => {
		const { POST, env } = await loadRoute();
		clearEnv(env);
		env.GROQ_API_KEY = 'gsk-test';
		vi.mocked(fetch)
			.mockResolvedValueOnce(jsonResponse({ data: [{ id: 'llama-3.3-70b-versatile' }] }))
			.mockResolvedValueOnce(sseResponse('data: {"choices":[{"delta":{"content":"EOF"}}]}'));

		const res = await POST(
			event(post({ stream: true, history: [{ role: 'user', parts: [{ text: 'hi' }] }] }))
		);
		expect(res.headers.get('transfer-encoding')).toBeNull();
		expect(res.headers.get('cache-control')).toContain('no-store');
		expect(await res.text()).toBe('EOF');
	});

	it('surfaces the provider error when every Groq model fails without fallbacks', async () => {
		const { POST, env } = await loadRoute();
		clearEnv(env);
		env.GROQ_API_KEY = 'gsk-test';
		vi.mocked(fetch)
			.mockResolvedValueOnce(
				jsonResponse({
					data: [
						{ id: 'llama-3.3-70b-versatile' },
						{ id: 'llama-3.1-8b-instant' },
						{ id: 'mixtral-8x7b-32768' }
					]
				})
			)
			.mockImplementation(async () => jsonResponse({ error: { message: 'overloaded' } }, 429));

		const res = await POST(event(post({ history: [{ role: 'user', parts: [{ text: 'hi' }] }] })));

		expect(res.status).toBe(500);
		expect((await res.json()).error).toContain('overloaded');
		expect(vi.mocked(fetch)).toHaveBeenCalledTimes(4);
	});
});
