export type ChatMessage = { role: 'user' | 'model'; parts: { text?: string; inlineData?: { mimeType: string; data: string } }[] };

/** Client-side ceiling: the server bounds its own providers at 35–45s. */
const AI_TIMEOUT_MS = 60_000;

function abortAfterTimeout(): { signal: AbortSignal; cancel: () => void } {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);
	return { signal: controller.signal, cancel: () => clearTimeout(timer) };
}

function timeoutError() {
	return new Error('AI request timed out. Please check your connection and try again.');
}

export async function askGemini(prompt: string, systemInstruction?: string, jsonMode: boolean = false): Promise<string> {
	return askGeminiChat([{ role: 'user', parts: [{ text: prompt }] }], systemInstruction, jsonMode);
}

const TRANSIENT_FETCH_RE = /load failed|failed to fetch|networkerror|network request failed|fetch failed/i;

export async function askGeminiChat(
	history: ChatMessage[],
	systemInstruction?: string,
	jsonMode: boolean = false
): Promise<string> {
	const { signal, cancel } = abortAfterTimeout();
	const body = JSON.stringify({ history, systemInstruction, jsonMode });
	try {
		for (let attempt = 0; attempt < 2; attempt++) {
			try {
				const res = await fetch('/api/gemini', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					cache: 'no-store',
					body,
					signal
				});
				const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));

				if (!res.ok) {
					throw new Error(data.error || `Failed to communicate with AI server (HTTP ${res.status}).`);
				}

				return data.text ?? '';
			} catch (e: any) {
				if (signal.aborted) throw timeoutError();
				const msg = e?.message ? String(e.message) : '';
				if (attempt === 0 && e instanceof TypeError && TRANSIENT_FETCH_RE.test(msg)) {
					await new Promise((r) => setTimeout(r, 150));
					continue;
				}
				throw e;
			}
		}
		return '';
	} finally {
		cancel();
	}
}

export async function streamGeminiChat(
	history: ChatMessage[],
	systemInstruction: string | undefined,
	onChunk: (chunk: string) => void
): Promise<string> {
	const { signal, cancel } = abortAfterTimeout();
	let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
	try {
		const res = await fetch('/api/gemini', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ history, systemInstruction, stream: true }),
			signal
		});

		if (!res.ok) {
			const err = await res.json().catch(() => ({ error: 'AI request failed' }));
			throw new Error(err.error || `HTTP ${res.status}`);
		}

		if (!res.body) {
			throw new Error('No readable response stream received.');
		}

		reader = res.body.getReader();
		const decoder = new TextDecoder();
		let accumulated = '';

		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			const chunk = decoder.decode(value, { stream: true });
			if (chunk) {
				accumulated += chunk;
				onChunk(chunk);
			}
		}

		return accumulated;
	} catch (e) {
		if (signal.aborted) throw timeoutError();
		throw e;
	} finally {
		cancel();
		reader?.releaseLock();
	}
}
