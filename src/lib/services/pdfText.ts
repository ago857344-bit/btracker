import { browser } from '$app/environment';

export interface PdfTextOptions {
	/** Stop after this many pages. Defaults to every page. */
	maxPages?: number;
	/** Prefix each page with a `--- Page N ---` marker. */
	pageMarkers?: boolean;
	/** Insert a space when horizontal gaps separate text runs (needed for timetable columns). */
	spacing?: boolean;
	timeoutMs?: number;
	/** Treat shorter output as a scanned/image PDF and throw. */
	minChars?: number;
	/** Return '' instead of throwing when extraction fails. */
	swallowErrors?: boolean;
}

async function configureWorker(pdfjs: typeof import('pdfjs-dist')): Promise<void> {
	if (pdfjs.GlobalWorkerOptions.workerSrc) return;
	try {
		const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default as string;
		pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
	} catch {
		pdfjs.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjs.version || '4.10.38'}/pdf.worker.min.mjs`;
	}
}

/**
 * Single PDF-to-text pipeline shared by the question-bank, timetable and dump importers.
 * Always destroys the loading document and clears its timeout, even on failure.
 */
export async function extractPdfTextDocument(blob: Blob, options: PdfTextOptions = {}): Promise<string> {
	if (!browser) return '';
	const {
		maxPages = Number.POSITIVE_INFINITY,
		pageMarkers = false,
		spacing = false,
		timeoutMs = 12000,
		minChars,
		swallowErrors = false
	} = options;

	try {
		const pdfjs = await import('pdfjs-dist');
		await configureWorker(pdfjs);

		const data = await blob.arrayBuffer();
		const loadingTask = pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: true });

		let timeoutId: ReturnType<typeof setTimeout> | undefined;
		const doc = await Promise.race([
			loadingTask.promise,
			new Promise<never>((_, reject) => {
				timeoutId = setTimeout(() => reject(new Error('PDF parsing timed out')), timeoutMs);
			})
		]).finally(() => clearTimeout(timeoutId));

		try {
			let fullText = '';
			const pageCount = Math.min(doc.numPages, maxPages);

			for (let pageNum = 1; pageNum <= pageCount; pageNum += 1) {
				const page = await doc.getPage(pageNum);
				const textContent = await page.getTextContent();
				let lastY: number | null = null;
				let lastX: number | null = null;
				let pageText = '';

				for (const item of textContent.items as any[]) {
					if (typeof item.str !== 'string') continue;
					const y = item.transform?.[5] ?? 0;
					const x = item.transform?.[4] ?? 0;
					if (lastY !== null && Math.abs(y - lastY) > 4) {
						pageText += '\n';
						lastX = null;
					} else if (spacing && lastX !== null && x > lastX + 2) {
						if (pageText && !pageText.endsWith(' ') && !item.str.startsWith(' ')) pageText += ' ';
					} else if (pageText && !pageText.endsWith(' ') && !item.str.startsWith(' ')) {
						pageText += ' ';
					}
					pageText += item.str;
					lastY = y;
					lastX = x + (item.width || item.str.length * 6);
				}

				fullText += pageMarkers
					? `--- Page ${pageNum} ---\n${pageText.trim()}\n\n`
					: `${pageText.trim()}\n`;
			}

			const text = fullText.trim();
			if (minChars !== undefined && text.length < minChars) {
				throw new Error('This PDF appears to be scanned/image-based. Please convert it to images and upload as JPG/PNG instead, or use a text-based PDF.');
			}
			return text;
		} finally {
			try {
				await doc.destroy();
			} catch {}
		}
	} catch (err) {
		if (swallowErrors) {
			console.warn('PDF text extraction error:', err);
			return '';
		}
		throw err;
	}
}

/** Extracts plain text from a PDF Blob or File, reading up to `maxPages`. */
export async function extractTextFromPdfBlob(blob: Blob, maxPages = 20): Promise<string> {
	return extractPdfTextDocument(blob, {
		maxPages,
		pageMarkers: true,
		timeoutMs: 9000,
		swallowErrors: true
	});
}
