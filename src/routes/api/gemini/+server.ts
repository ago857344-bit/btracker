import { json } from '@sveltejs/kit';
import { env } from '$env/dynamic/private';
import { SITE_URL } from '$lib/seo';
import type { RequestHandler } from './$types';

export const config = { maxDuration: 60 };

/** Shared provider defaults so every fallback behaves the same. */
const PROVIDER_TIMEOUT_MS = 40_000;
const REQUEST_BUDGET_MS = 50_000;
const DEFAULT_TEMPERATURE = 0.7;
const DEFAULT_MAX_TOKENS = 4096;

function remainingMs(deadline: number): number {
	return Math.max(1_000, Math.min(PROVIDER_TIMEOUT_MS, deadline - Date.now()));
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), timeoutMs);
	try {
		return await fetch(url, { ...init, signal: controller.signal });
	} finally {
		clearTimeout(timeout);
	}
}

// ── Rate Limiter & Security Limits ───────────────────────────────────────────
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT_MAX = 30; // 30 requests per minute
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_ENTRIES = 10_000;
const MAX_PAYLOAD_BYTES = 4 * 1024 * 1024; // 4MB, under Vercel's ~4.5MB function body limit
const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };
const MIN_FALLBACK_BUDGET_MS = 2_000;
let lastRateLimitSweep = Date.now();

async function readJsonPayload(
	request: Request
): Promise<{ ok: true; body: any } | { ok: false; status: number; error: string }> {
	const contentLength = request.headers.get('content-length');
	if (contentLength && parseInt(contentLength, 10) > MAX_PAYLOAD_BYTES) {
		return { ok: false, status: 413, error: 'Payload too large (max 4MB limit exceeded).' };
	}
	if (!request.body) return { ok: false, status: 400, error: 'Malformed JSON payload.' };

	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (!value) continue;
			total += value.byteLength;
			if (total > MAX_PAYLOAD_BYTES) {
				await reader.cancel().catch(() => {});
				return { ok: false, status: 413, error: 'Payload too large (max 4MB limit exceeded).' };
			}
			chunks.push(value);
		}
	} catch {
		return { ok: false, status: 400, error: 'Malformed JSON payload.' };
	}

	try {
		const combined = new Uint8Array(total);
		let offset = 0;
		for (const chunk of chunks) {
			combined.set(chunk, offset);
			offset += chunk.byteLength;
		}
		return { ok: true, body: JSON.parse(new TextDecoder().decode(combined)) };
	} catch {
		return { ok: false, status: 400, error: 'Malformed JSON payload.' };
	}
}

function checkRateLimit(ip: string): boolean {
	const now = Date.now();
	// Lazy sweep every 5 minutes (or when map approaches capacity) — avoids leaking setInterval timers across HMR reloads
	if (now - lastRateLimitSweep > 300_000 || rateLimitMap.size >= RATE_LIMIT_MAX_ENTRIES) {
		lastRateLimitSweep = now;
		for (const [k, v] of rateLimitMap.entries()) {
			if (now > v.resetAt) rateLimitMap.delete(k);
		}
		if (rateLimitMap.size >= RATE_LIMIT_MAX_ENTRIES) {
			const oldestKey = rateLimitMap.keys().next().value;
			if (oldestKey !== undefined) rateLimitMap.delete(oldestKey);
		}
	}
	const entry = rateLimitMap.get(ip);
	if (!entry || now > entry.resetAt) {
		rateLimitMap.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
		return true;
	}
	if (entry.count >= RATE_LIMIT_MAX) {
		return false;
	}
	entry.count++;
	return true;
}

// ── Groq Model Cache (10-minute TTL, 3s timeout) ──────────────────────────────
let cachedGroqModels: { ids: string[]; expiresAt: number } | null = null;
const GROQ_MODEL_CACHE_TTL_MS = 10 * 60 * 1000;

async function getAvailableGroqModels(groqKey: string): Promise<string[] | null> {
	const now = Date.now();
	if (cachedGroqModels && now < cachedGroqModels.expiresAt) {
		return cachedGroqModels.ids;
	}

	try {
		const modelsRes = await fetchWithTimeout(
			'https://api.groq.com/openai/v1/models',
			{ headers: { Authorization: `Bearer ${groqKey}` } },
			3000
		);
		if (modelsRes.ok) {
			const modelsData = await modelsRes.json();
			const ids: string[] = (modelsData.data ?? []).map((m: any) => m.id as string);
			if (ids.length > 0) {
				cachedGroqModels = {
					ids,
					expiresAt: now + GROQ_MODEL_CACHE_TTL_MS
				};
				return ids;
			}
		}
	} catch {
		// Ignore dynamic fetch failure, fallback to stale cache or defaults
	}

	return cachedGroqModels?.ids || null;
}

// Convert Gemini-style history to OpenAI-style messages (supporting text, images, and Groq JSON requirement)
function toOpenAIMessages(history: any[], systemInstruction?: string, jsonMode?: boolean) {
	const messages: any[] = [];
	if (systemInstruction) {
		messages.push({ role: 'system', content: systemInstruction });
	}
	const safeHistory = Array.isArray(history) ? history : [];
	for (const turn of safeHistory) {
		if (!turn || typeof turn !== 'object') continue;
		const role = turn.role === 'model' || turn.role === 'assistant' ? 'assistant' : 'user';
		const parts = Array.isArray(turn.parts) ? turn.parts : [];
		const hasImages = parts.some(
			(p: any) =>
				p?.inlineData &&
				typeof p.inlineData.mimeType === 'string' &&
				typeof p.inlineData.data === 'string' &&
				p.inlineData.mimeType.trim().length > 0 &&
				p.inlineData.data.length > 0
		);
		if (hasImages) {
			const content: any[] = [];
			for (const part of parts) {
				if (
					part?.inlineData &&
					typeof part.inlineData.mimeType === 'string' &&
					typeof part.inlineData.data === 'string' &&
					part.inlineData.mimeType.trim().length > 0 &&
					part.inlineData.data.length > 0
				) {
					content.push({
						type: 'image_url',
						image_url: { url: `data:${part.inlineData.mimeType};base64,${part.inlineData.data}` }
					});
				} else if (typeof part?.text === 'string') {
					content.push({ type: 'text', text: part.text });
				}
			}
			if (content.length > 0) {
				messages.push({ role, content });
			}
		} else {
			const text = parts.map((p: any) => (typeof p?.text === 'string' ? p.text : '')).join('');
			if (text.trim()) {
				messages.push({ role, content: text });
			}
		}
	}
	// Groq strictly requires the word "json" in prompt/system message when jsonMode is true
	if (jsonMode) {
		const hasJsonWord = messages.some((m: any) => {
			if (typeof m.content === 'string') return m.content.toLowerCase().includes('json');
			if (Array.isArray(m.content)) {
				return m.content.some((c: any) => c.text && c.text.toLowerCase().includes('json'));
			}
			return false;
		});
		if (!hasJsonWord) {
			messages.unshift({ role: 'system', content: 'You must respond with valid JSON output.' });
		}
	}
	return messages;
}

function streamOpenAICompatible(response: Response): Response {
	let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
	const encoder = new TextEncoder();
	const emitLine = (line: string, controller: ReadableStreamDefaultController<Uint8Array>) => {
		const trimmed = line.trim();
		if (!trimmed.startsWith('data:')) return;
		const jsonStr = trimmed.slice(5).trim();
		if (jsonStr === '[DONE]') return;
		try {
			const parsed = JSON.parse(jsonStr);
			const delta = parsed.choices?.[0]?.delta?.content;
			if (delta) {
				controller.enqueue(encoder.encode(delta));
			}
		} catch {}
	};
	const textStream = new ReadableStream({
		async start(controller) {
			reader = response.body?.getReader();
			if (!reader) {
				controller.close();
				return;
			}
			const decoder = new TextDecoder();
			let buffer = '';
			try {
				while (true) {
					const { done, value } = await reader.read();
					if (done) break;
					buffer += decoder.decode(value, { stream: true });
					const lines = buffer.split('\n');
					buffer = lines.pop() || '';
					for (const line of lines) {
						emitLine(line, controller);
					}
				}
				buffer += decoder.decode();
				if (buffer.trim()) emitLine(buffer, controller);
				controller.close();
			} catch (err) {
				controller.error(err);
			} finally {
				try { reader?.releaseLock(); } catch {}
			}
		},
		async cancel(reason) {
			try {
				await reader?.cancel(reason);
			} catch {}
		}
	});

	return new Response(textStream, {
		headers: {
			'Content-Type': 'text/plain; charset=utf-8',
			'Cache-Control': 'no-cache, no-store, no-transform'
		}
	});
}

function streamGeminiCompatible(response: Response): Response {
	let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
	const encoder = new TextEncoder();
	const emitLine = (line: string, controller: ReadableStreamDefaultController<Uint8Array>) => {
		const trimmed = line.trim();
		if (!trimmed.startsWith('data:')) return;
		const jsonStr = trimmed.slice(5).trim();
		try {
			const parsed = JSON.parse(jsonStr);
			const text = parsed.candidates?.[0]?.content?.parts?.[0]?.text;
			if (text) {
				controller.enqueue(encoder.encode(text));
			}
		} catch {}
	};
	const textStream = new ReadableStream({
		async start(controller) {
			reader = response.body?.getReader();
			if (!reader) {
				controller.close();
				return;
			}
			const decoder = new TextDecoder();
			let buffer = '';
			try {
				while (true) {
					const { done, value } = await reader.read();
					if (done) break;
					buffer += decoder.decode(value, { stream: true });
					const lines = buffer.split('\n');
					buffer = lines.pop() || '';
					for (const line of lines) {
						emitLine(line, controller);
					}
				}
				buffer += decoder.decode();
				if (buffer.trim()) emitLine(buffer, controller);
				controller.close();
			} catch (err) {
				controller.error(err);
			} finally {
				try { reader?.releaseLock(); } catch {}
			}
		},
		async cancel(reason) {
			try {
				await reader?.cancel(reason);
			} catch {}
		}
	});

	return new Response(textStream, {
		headers: {
			'Content-Type': 'text/plain; charset=utf-8',
			'Cache-Control': 'no-cache, no-store, no-transform'
		}
	});
}

export const POST: RequestHandler = async ({ request, getClientAddress }) => {
	try {
		// 1. IP Rate Limiting Guard
		let clientIp = 'unknown';
		try {
			clientIp = getClientAddress();
		} catch {}
		if (!clientIp || clientIp === 'unknown') {
			clientIp = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
		}

		if (!checkRateLimit(clientIp)) {
			return json({ error: 'Rate limit exceeded (30 requests/minute). Please slow down.' }, { status: 429, headers: NO_STORE_HEADERS });
		}

		// 2. Payload size guard (also streams the body so a missing Content-Length cannot bypass it)
		const parsed = await readJsonPayload(request);
		if (!parsed.ok) {
			return json({ error: parsed.error }, { status: parsed.status, headers: NO_STORE_HEADERS });
		}
		if (!parsed.body || typeof parsed.body !== 'object' || Array.isArray(parsed.body)) {
			return json({ error: 'Malformed JSON payload.' }, { status: 400, headers: NO_STORE_HEADERS });
		}
		const body: any = parsed.body;
		const deadline = Date.now() + REQUEST_BUDGET_MS;

		const { history, systemInstruction: rawSystemInstruction, jsonMode, stream } = body;
		const systemInstruction = typeof rawSystemInstruction === 'string' ? rawSystemInstruction : undefined;
		const safeHistory = Array.isArray(history) ? history : [];

		const groqKey = env.GROQ_API_KEY;
		const geminiKey = env.GEMINI_API_KEY;
		const openaiKey = env.OPENAI_API_KEY;
		const openrouterKey = env.OPENROUTER_API_KEY;

		if (!groqKey && !geminiKey && !openaiKey && !openrouterKey) {
			return json({ error: 'No AI provider is configured on the server. Set GROQ_API_KEY, OPENAI_API_KEY, OPENROUTER_API_KEY, or GEMINI_API_KEY in your environment variables.' }, { status: 500, headers: NO_STORE_HEADERS });
		}

		const hasVision = safeHistory.some((turn: any) =>
			Array.isArray(turn?.parts) && turn.parts.some((part: any) => part?.inlineData)
		);

		const isStreaming = Boolean(stream && !jsonMode);
		let groqErr = '';

		// ── 1. PRIMARY: Groq (ultra-fast, primary provider) ──────────────────
		if (groqKey) {
			let groqCandidateModels = hasVision
				? ['llama-3.2-11b-vision-preview', 'llama-3.2-90b-vision-preview']
				: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'];

			const available = await getAvailableGroqModels(groqKey);
			if (available && available.length > 0) {
				if (hasVision) {
					const visionModels = available.filter(id => id.includes('vision'));
					if (visionModels.length) groqCandidateModels = visionModels;
				} else {
					const textModels = available.filter(id =>
						!id.includes('whisper') && !id.includes('tts') && !id.includes('embed') && !id.includes('guard') && !id.includes('vision')
					);
					if (textModels.length) {
						const rankGroqModel = (id: string) => {
							if (id === 'llama-3.3-70b-versatile') return 0;
							if (id.includes('llama-3.3')) return 1;
							if (id === 'llama-3.1-8b-instant') return 2;
							if (jsonMode && (id.includes('deepseek') || id.includes('compound'))) return 5;
							if (id.includes('70b')) return 3;
							return 4;
						};
						groqCandidateModels = [...textModels].sort((a, b) => rankGroqModel(a) - rankGroqModel(b));
					}
				}
			}

			const messages = toOpenAIMessages(safeHistory, systemInstruction, jsonMode);

			for (const model of groqCandidateModels.slice(0, 3)) {
				if (deadline - Date.now() < MIN_FALLBACK_BUDGET_MS) break;
				try {
					const groqPayload: any = {
						model,
						messages,
						temperature: DEFAULT_TEMPERATURE,
						stream: isStreaming
					};
					if (jsonMode) groqPayload.response_format = { type: 'json_object' };

					const groqRes = await fetchWithTimeout(
						'https://api.groq.com/openai/v1/chat/completions',
						{
							method: 'POST',
							headers: {
								'Content-Type': 'application/json',
								Authorization: `Bearer ${groqKey}`
							},
							body: JSON.stringify(groqPayload)
						},
						remainingMs(deadline)
					);

					if (groqRes.ok) {
						if (isStreaming) {
							return streamOpenAICompatible(groqRes);
						}
						const data = await groqRes.json();
						const text = data.choices?.[0]?.message?.content ?? '';
						return json({ text }, { headers: NO_STORE_HEADERS });
					}

					const errData = await groqRes.json().catch(() => ({}));
					groqErr = errData?.error?.message ?? `Groq returned status ${groqRes.status}`;
				} catch (e: any) {
					groqErr = e?.message ?? 'Groq request failed.';
				}
			}

			// If no fallback keys exist, return Groq's error directly
			if (!geminiKey && !openaiKey && !openrouterKey) {
				return json({ error: `Groq error: ${groqErr || 'No usable models found.'}` }, { status: 500, headers: NO_STORE_HEADERS });
			}
		}

		// ── 2. Fallback: OpenAI ───────────────────────────────────────────────
		if (openaiKey && deadline - Date.now() >= MIN_FALLBACK_BUDGET_MS) {
			try {
				const openaiMessages = toOpenAIMessages(safeHistory, systemInstruction, jsonMode);
				const openaiBody: any = {
					model: hasVision ? 'gpt-4o' : 'gpt-4o-mini',
					messages: openaiMessages,
					temperature: DEFAULT_TEMPERATURE,
					max_tokens: DEFAULT_MAX_TOKENS,
					stream: isStreaming
				};
				if (jsonMode) openaiBody.response_format = { type: 'json_object' };

				const res = await fetchWithTimeout(
					'https://api.openai.com/v1/chat/completions',
					{
						method: 'POST',
						headers: {
							'Content-Type': 'application/json',
							Authorization: `Bearer ${openaiKey}`
						},
						body: JSON.stringify(openaiBody)
					},
					remainingMs(deadline)
				);

				if (res.ok) {
					if (isStreaming) {
						return streamOpenAICompatible(res);
					}
					const data = await res.json();
					const text = data.choices?.[0]?.message?.content ?? '';
					return json({ text }, { headers: NO_STORE_HEADERS });
				}
				await res.body?.cancel().catch(() => {});
			} catch (e) {
				console.warn('OpenAI fallback failed:', e);
			}
		}

		// ── 3. Fallback: OpenRouter ───────────────────────────────────────────
		if (openrouterKey && deadline - Date.now() >= MIN_FALLBACK_BUDGET_MS) {
			try {
				const openrouterMessages = toOpenAIMessages(safeHistory, systemInstruction, jsonMode);
				const primaryModel = hasVision ? 'meta-llama/llama-3.2-11b-vision-instruct:free' : 'meta-llama/llama-3.3-70b-instruct:free';
				const openrouterBody: any = {
					model: primaryModel,
					models: [primaryModel],
					messages: openrouterMessages,
					temperature: DEFAULT_TEMPERATURE,
					max_tokens: DEFAULT_MAX_TOKENS,
					stream: isStreaming
				};
				if (jsonMode) openrouterBody.response_format = { type: 'json_object' };

				const res = await fetchWithTimeout(
					'https://openrouter.ai/api/v1/chat/completions',
					{
						method: 'POST',
						headers: {
							'Content-Type': 'application/json',
							Authorization: `Bearer ${openrouterKey}`,
							'HTTP-Referer': SITE_URL,
							'X-Title': 'BTracker'
						},
						body: JSON.stringify(openrouterBody)
					},
					remainingMs(deadline)
				);

				if (res.ok) {
					if (isStreaming) {
						return streamOpenAICompatible(res);
					}
					const data = await res.json();
					const text = data.choices?.[0]?.message?.content ?? '';
					if (text && text.trim().length >= 2) {
						return json({ text }, { headers: NO_STORE_HEADERS });
					}
				} else {
					await res.body?.cancel().catch(() => {});
				}
			} catch (e: any) {
				console.warn('OpenRouter fallback failed:', e?.message ?? e);
			}
		}

		// ── 4. Fallback: Gemini ────────────────────────────────────────────────
		if (geminiKey && deadline - Date.now() >= MIN_FALLBACK_BUDGET_MS) {
			const normalizedContents = safeHistory
				.map((turn: any) => ({
					role: turn?.role === 'model' || turn?.role === 'assistant' ? 'model' : 'user',
					parts: Array.isArray(turn?.parts) ? turn.parts : []
				}))
				.filter((turn: any) => turn.parts.length > 0);
			const geminiBody: any = {
				contents: normalizedContents,
				generationConfig: { temperature: DEFAULT_TEMPERATURE }
			};
			if (systemInstruction) geminiBody.systemInstruction = { parts: [{ text: systemInstruction }] };
			if (jsonMode) geminiBody.generationConfig.responseMimeType = 'application/json';

			const GEMINI_MODELS = [
				'gemini-2.5-flash',
				'gemini-2.5-pro',
				'gemini-2.0-flash',
				'gemini-1.5-flash'
			];

			let geminiRes: Response | null = null;
			for (const model of GEMINI_MODELS) {
				if (deadline - Date.now() < MIN_FALLBACK_BUDGET_MS) break;
				try {
					const endpoint = isStreaming
						? `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`
						: `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

					geminiRes = await fetchWithTimeout(
						endpoint,
						{
							method: 'POST',
							headers: {
								'Content-Type': 'application/json',
								'x-goog-api-key': geminiKey
							},
							body: JSON.stringify(geminiBody)
						},
						remainingMs(deadline)
					);
				} catch {
					geminiRes = null;
				}
				if (geminiRes && (geminiRes.ok || (geminiRes.status !== 503 && geminiRes.status !== 429 && geminiRes.status !== 404))) {
					break;
				}
				if (geminiRes) {
					await geminiRes.body?.cancel().catch(() => {});
					geminiRes = null;
				}
			}

			if (geminiRes && geminiRes.ok) {
				if (isStreaming) {
					return streamGeminiCompatible(geminiRes);
				}
				const data = await geminiRes.json();
				const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
				return json({ text }, { headers: NO_STORE_HEADERS });
			}
			await geminiRes?.body?.cancel().catch(() => {});
		}

		return json({ error: `AI request failed. ${groqErr || 'Please check your GROQ_API_KEY.'}` }, { status: 500, headers: NO_STORE_HEADERS });

	} catch (e: any) {
		return json({ error: e.message ?? 'Unknown error occurred.' }, { status: 500, headers: NO_STORE_HEADERS });
	}
};
