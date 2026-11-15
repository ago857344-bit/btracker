import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const IMMUTABLE = '.svelte-kit/output/client/_app/immutable';

const BUDGETS = {
	shellRawKb: 750,
	shellGzipKb: 280,
	totalRawKb: 3200,
	largestChunkKb: 400
};

if (!fs.existsSync(IMMUTABLE)) {
	console.error('Bundle budget: no client build found. Run `npm run build` first.');
	process.exit(1);
}

const entry = fs
	.readdirSync(path.join(IMMUTABLE, 'nodes'))
	.find((file) => /^0\..*\.js$/.test(file));

if (!entry) {
	console.error('Bundle budget: could not locate the root layout chunk (nodes/0.*.js).');
	process.exit(1);
}

const importsOf = (source) => {
	const targets = [];
	const pattern = /(?:from\s*|import\s*)["'](\.{1,2}\/[^"']+\.js)["']/g;
	for (const match of source.matchAll(pattern)) targets.push(match[1]);
	return targets;
};

const seen = new Set();
let shellRaw = 0;
let shellGzip = 0;

function walk(relative) {
	const absolute = path.join(IMMUTABLE, relative);
	if (seen.has(absolute) || !fs.existsSync(absolute)) return;
	seen.add(absolute);
	const source = fs.readFileSync(absolute);
	shellRaw += source.byteLength;
	shellGzip += zlib.gzipSync(source, { level: 9 }).byteLength;
	for (const target of importsOf(source.toString('utf8'))) {
		walk(path.normalize(path.join(path.dirname(relative), target)));
	}
}

walk(path.join('nodes', entry));

let totalRaw = 0;
let largest = { file: '', bytes: 0 };
const stack = [IMMUTABLE];
while (stack.length) {
	const directory = stack.pop();
	for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
		const absolute = path.join(directory, entry.name);
		if (entry.isDirectory()) {
			stack.push(absolute);
		} else if (absolute.endsWith('.js')) {
			const bytes = fs.statSync(absolute).size;
			totalRaw += bytes;
			if (bytes > largest.bytes) largest = { file: absolute, bytes };
		}
	}
}

const kb = (bytes) => Math.round(bytes / 1024);
const failures = [];

if (kb(shellRaw) > BUDGETS.shellRawKb) {
	failures.push(`root shell raw JS ${kb(shellRaw)} KB > ${BUDGETS.shellRawKb} KB`);
}
if (kb(shellGzip) > BUDGETS.shellGzipKb) {
	failures.push(`root shell gzip JS ${kb(shellGzip)} KB > ${BUDGETS.shellGzipKb} KB`);
}
if (kb(totalRaw) > BUDGETS.totalRawKb) {
	failures.push(`total client JS ${kb(totalRaw)} KB > ${BUDGETS.totalRawKb} KB`);
}
if (kb(largest.bytes) > BUDGETS.largestChunkKb) {
	failures.push(
		`largest chunk ${path.basename(largest.file)} ${kb(largest.bytes)} KB > ${BUDGETS.largestChunkKb} KB`
	);
}

console.log(
	`Bundle budget: shell ${kb(shellRaw)} KB raw / ${kb(shellGzip)} KB gzip across ${seen.size} files; ` +
		`total ${kb(totalRaw)} KB; largest ${path.basename(largest.file)} ${kb(largest.bytes)} KB`
);

if (failures.length) {
	for (const failure of failures) console.error(`Bundle budget exceeded: ${failure}`);
	process.exit(1);
}
