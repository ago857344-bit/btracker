<script lang="ts">
	import { page } from '$app/stores';
	import { browser } from '$app/environment';
	import { tracker, updateTracker, celebration, triggerToast, openFeynmanDuck, openTestDaySheet, openFormulaDrill } from '$lib/stores/tracker';
	import { addChapterToRecall } from '$lib/stores/recall-actions';
	import type { MockTest, MistakeLog, Flashcard } from '$lib/types/tracker';
	import { applyEloResult, defaultElo } from '$lib/state/gamification';
	import { dayKeyOf, parseKey, todayKey } from '$lib/state/dates';
	import { SYLLABUS } from '$lib/state/syllabus';
	import { subjectColor } from '$lib/state/subjects';
	import {
		calculateSubjectBalance,
		calculateNegativeMarkingImpact,
		calculateMarksOverTimeTrend
	} from '$lib/services/btest';
	import Modal from '$lib/components/ui/Modal.svelte';
	import NavIcon from '$lib/components/NavIcon.svelte';
	import GrillMeModal from '$lib/components/ui/GrillMeModal.svelte';
	import { createSectionViewHelper } from '$lib/state/sections';

	$: sec = createSectionViewHelper($tracker.ui, '/tests');
	// VIEW MODE
	let viewMode: 'mocks' | 'mistakes' = 'mocks';
	let lastTestsDefaultView: string | undefined;
	$: if (sec.defaultView !== lastTestsDefaultView) {
		lastTestsDefaultView = sec.defaultView;
		if (!$page.url.searchParams.get('view')) {
			viewMode = sec.defaultView === 'mistakes' ? 'mistakes' : 'mocks';
		}
	}

	$: if ($page.url.searchParams.get('view') === 'mistakes') {
		viewMode = 'mistakes';
	} else if ($page.url.searchParams.get('view') === 'mocks') {
		viewMode = 'mocks';
	}

	let grillingMistake: MistakeLog | null = null;
	$: if (browser && ($page.url.searchParams.get('demo') === '1' || $page.url.searchParams.get('preview') === '1') && filteredTests.length === 0) {
		loadSampleMock();
	}

	// ======== MOCKS LOGIC ========
	let tab: 'Btest' | 'Alt' | 'CET' = 'Btest';
	let testCategory: 'Btest' | 'Alt' | 'CET' = 'Btest';
	
	$: filteredTests = ($tracker.mocks || []).filter(t => t.category === tab || (!t.category && tab === 'Btest'));
	$: totalTests = filteredTests.length;

	// ======== TEST DIAGNOSTICS ========
	let diagnosticsOpen = false;
	$: chronologicalDiagnosticTests = [...filteredTests].sort((a, b) => a.date - b.date);
	$: latestTest = chronologicalDiagnosticTests[chronologicalDiagnosticTests.length - 1] ?? null;
	$: subjectBalance = latestTest ? calculateSubjectBalance(latestTest) : null;
	$: penaltyImpact = latestTest
		? calculateNegativeMarkingImpact(latestTest, $tracker.mistakes || [])
		: null;
	$: marksTrend = calculateMarksOverTimeTrend(chronologicalDiagnosticTests);
	$: motSparkline = (() => {
		const pcts = chronologicalDiagnosticTests.slice(-6).map((test) =>
			test.totalMarks > 0 ? (test.score / test.totalMarks) * 100 : 0
		);
		if (pcts.length < 2) return pcts;
		return pcts.map((_, i) => {
			const window = pcts.slice(Math.max(0, i - 1), i + 1);
			return window.reduce((sum, value) => sum + value, 0) / window.length;
		});
	})();
	$: motPoints = motSparkline
		.map((value, index) => {
			const safeVal = Number.isFinite(value) ? value : 0;
			const x = (index / Math.max(1, motSparkline.length - 1)) * 120;
			const y = 30 - (Math.max(0, Math.min(100, safeVal)) / 100) * 28;
			return `${x.toFixed(1)},${y.toFixed(1)}`;
		})
		.join(' ');
	
	let showModal = false;
	let editingTestId: string | null = null;
	let name = '';
	let dateStr = todayKey();
	let totalMarks = 300;
	
	type PaperPreset = 'jee-main' | 'jee-adv' | 'cet' | 'btest' | 'custom';
	let selectedPreset: PaperPreset = 'jee-main';
	let autoCalculate = true;

	let p = { score: 0, correct: 0, incorrect: 0 };
	let c = { score: 0, correct: 0, incorrect: 0 };
	let m = { score: 0, correct: 0, incorrect: 0 };

	function makeTestId(prefix: string) {
		return typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${prefix}_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
	}

	function applyPreset(preset: PaperPreset) {
		selectedPreset = preset;
		if (preset === 'jee-main') {
			totalMarks = 300;
			if (!editingTestId) name = `JEE Main Mock ${totalTests + 1}`;
			recalcFromAnswers();
		} else if (preset === 'jee-adv') {
			totalMarks = 180;
			if (!editingTestId) name = `JEE Adv Paper 1 Mock ${totalTests + 1}`;
			recalcFromAnswers();
		} else if (preset === 'cet') {
			totalMarks = 200;
			testCategory = 'CET';
			if (!editingTestId) name = `MHT-CET Mock ${totalTests + 1}`;
			recalcFromAnswers();
		} else if (preset === 'btest') {
			totalMarks = 300;
			testCategory = 'Btest';
			if (!editingTestId) name = `BTest Mock ${totalTests + 1}`;
			recalcFromAnswers();
		}
	}

	function recalcFromAnswers() {
		if (!autoCalculate) return;
		const pCor = Number(p.correct) || 0;
		const pInc = Number(p.incorrect) || 0;
		const cCor = Number(c.correct) || 0;
		const cInc = Number(c.incorrect) || 0;
		const mCor = Number(m.correct) || 0;
		const mInc = Number(m.incorrect) || 0;

		if (selectedPreset === 'cet' || testCategory === 'CET') {
			// CET: P (+1, 0), C (+1, 0), M (+2, 0)
			p.score = pCor * 1;
			c.score = cCor * 1;
			m.score = mCor * 2;
		} else if (selectedPreset === 'jee-adv') {
			// Adv estimation: +3, -1
			p.score = (pCor * 3) - (pInc * 1);
			c.score = (cCor * 3) - (cInc * 1);
			m.score = (mCor * 3) - (mInc * 1);
		} else {
			// JEE Main / Standard (+4, -1)
			p.score = (pCor * 4) - (pInc * 1);
			c.score = (cCor * 4) - (cInc * 1);
			m.score = (mCor * 4) - (mInc * 1);
		}
	}

	function openNewTestModal() {
		editingTestId = null;
		testCategory = tab;
		selectedPreset = tab === 'CET' ? 'cet' : tab === 'Btest' ? 'btest' : 'jee-main';
		totalMarks = tab === 'CET' ? 200 : 300;
		name = `${tab} Mock ${totalTests + 1}`;
		dateStr = todayKey();
		autoCalculate = true;
		p = { score: 0, correct: 0, incorrect: 0 };
		c = { score: 0, correct: 0, incorrect: 0 };
		m = { score: 0, correct: 0, incorrect: 0 };
		showModal = true;
	}

	function startEditTest(test: MockTest) {
		editingTestId = test.id;
		testCategory = test.category || tab;
		name = test.name;
		const parsedTestDate = new Date(test.date);
		dateStr = Number.isFinite(parsedTestDate.getTime()) ? dayKeyOf(parsedTestDate) : todayKey();
		totalMarks = Number(test.totalMarks) || 300;
		autoCalculate = false;
		selectedPreset = totalMarks === 200 ? 'cet' : totalMarks === 180 ? 'jee-adv' : 'jee-main';
		
		const phys = test.subjects?.Physics || test.subjects?.P || { score: 0, correct: 0, incorrect: 0 };
		const chem = test.subjects?.Chemistry || test.subjects?.C || { score: 0, correct: 0, incorrect: 0 };
		const math = test.subjects?.Maths || test.subjects?.M || { score: 0, correct: 0, incorrect: 0 };
		
		p = { score: Number(phys.score) || 0, correct: Number(phys.correct) || 0, incorrect: Number(phys.incorrect) || 0 };
		c = { score: Number(chem.score) || 0, correct: Number(chem.correct) || 0, incorrect: Number(chem.incorrect) || 0 };
		m = { score: Number(math.score) || 0, correct: Number(math.correct) || 0, incorrect: Number(math.incorrect) || 0 };
		
		showModal = true;
	}

	function saveTest() {
		const safeTotalMarks = Math.max(1, Number(totalMarks) || 300);
		const parsedDateMs = dateStr ? parseKey(dateStr).getTime() : Date.now();
		
		const pScore = Number(p.score) || 0;
		const pCor = Math.max(0, Number(p.correct) || 0);
		const pInc = Math.max(0, Number(p.incorrect) || 0);
		
		const cScore = Number(c.score) || 0;
		const cCor = Math.max(0, Number(c.correct) || 0);
		const cInc = Math.max(0, Number(c.incorrect) || 0);
		
		const mScore = Number(m.score) || 0;
		const mCor = Math.max(0, Number(m.correct) || 0);
		const mInc = Math.max(0, Number(m.incorrect) || 0);

		const totalScore = pScore + cScore + mScore;
		const totalCor = pCor + cCor + mCor;
		const totalInc = pInc + cInc + mInc;

		// Calculate unattempted questions based on standard question counts
		const estPerSubjectQs = safeTotalMarks === 200 ? 50 : safeTotalMarks === 180 ? 18 : 25;
		const pUnatt = Math.max(0, estPerSubjectQs - (pCor + pInc));
		const cUnatt = Math.max(0, estPerSubjectQs - (cCor + cInc));
		const mUnatt = Math.max(0, estPerSubjectQs - (mCor + mInc));
		const totalUnattempted = pUnatt + cUnatt + mUnatt;

		const subjectsData = {
			Physics: { score: pScore, correct: pCor, incorrect: pInc, unattempted: pUnatt },
			Chemistry: { score: cScore, correct: cCor, incorrect: cInc, unattempted: cUnatt },
			Maths: { score: mScore, correct: mCor, incorrect: mInc, unattempted: mUnatt },
			P: { score: pScore, correct: pCor, incorrect: pInc, unattempted: pUnatt },
			C: { score: cScore, correct: cCor, incorrect: cInc, unattempted: cUnatt },
			M: { score: mScore, correct: mCor, incorrect: mInc, unattempted: mUnatt }
		};

		if (editingTestId) {
			updateTracker(t => {
				if (!t.mocks) t.mocks = [];
				const idx = t.mocks.findIndex(m => m.id === editingTestId);
				if (idx !== -1) {
					t.mocks[idx] = {
						...t.mocks[idx],
						name: name.trim() || `Mock Test`,
						date: parsedDateMs,
						category: testCategory,
						score: totalScore,
						totalMarks: safeTotalMarks,
						correct: totalCor,
						incorrect: totalInc,
						unattempted: totalUnattempted,
						updated: Date.now(),
						subjects: subjectsData
					};
				}
				return t;
			});
			triggerToast('Test updated successfully');
			showModal = false;
			editingTestId = null;
			name = '';
			tab = testCategory;
			return;
		}

		const newTest: MockTest = {
			id: makeTestId('test'),
			name: name.trim() || `Mock Test`,
			date: parsedDateMs,
			category: testCategory,
			score: totalScore,
			totalMarks: safeTotalMarks,
			correct: totalCor,
			incorrect: totalInc,
			unattempted: totalUnattempted,
			updated: Date.now(),
			subjects: subjectsData
		};
		
		updateTracker(t => {
			if (!t.mocks) t.mocks = [];
			t.mocks.push(newTest);
			
			if (!t.gamification) t.gamification = { xp: 0, level: 1, elo: defaultElo() };
			t.gamification.xp += 200; // Mock test XP
			
			// Adjust Elo based on mock performance
			const subMap = { 'P': 'Physics', 'C': 'Chemistry', 'M': 'Maths' } as const;
			const subMax = safeTotalMarks > 0 ? safeTotalMarks / 3 : 100;
			(['P', 'C', 'M'] as const).forEach(code => {
				const sData = (newTest.subjects as any)[subMap[code]];
				if (sData) {
					const attempted = sData.correct + sData.incorrect;
					if (attempted > 0) {
						const accuracy = (sData.correct / attempted) * 100;
						const scorePct = subMax > 0 ? Math.max(0, (sData.score / subMax) * 100) : accuracy;
						const blended = 0.5 * accuracy + 0.5 * scorePct;
						applyEloResult(t.gamification!, code, blended, 100);
					} else if (sData.score > 0) {
						const scorePct = subMax > 0 ? Math.max(0, (sData.score / subMax) * 100) : 50;
						applyEloResult(t.gamification!, code, scorePct, 100);
					}
				}
			});
			return t;
		});
		
		triggerToast(`Logged test "${newTest.name}" (+200 XP)`);
		showModal = false;
		name = '';
		tab = testCategory;
	}

	function deleteTest(id: string) {
		const target = ($tracker.mocks || []).find(m => m.id === id);
		if (!target) return;
		updateTracker(t => {
			t.mocks = (t.mocks || []).filter(m => m.id !== id);
			t.deletedIds ??= {};
			t.deletedIds[id] = Date.now();
			if (t.gamification) {
				t.gamification.xp = Math.max(0, (t.gamification.xp || 0) - 200);
			}
			return t;
		});
		triggerToast({
			text: `Deleted test "${target.name}" (-200 XP)`,
			actionLabel: 'Undo',
			onAction: () => {
				updateTracker(t => {
					if (!t.mocks) t.mocks = [];
					t.mocks.push(target);
					if (t.deletedIds) delete t.deletedIds[id];
					if (!t.gamification) t.gamification = { xp: 0, level: 1, elo: defaultElo() };
					t.gamification.xp += 200;
					return t;
				});
			}
		});
	}

	function loadSampleMock() {
		const sampleDate1 = Date.now() - 86400000 * 10;
		const sampleDate2 = Date.now() - 86400000 * 3;
		
		const sample1: MockTest = {
			id: makeTestId('test'),
			name: `${tab} Full Mock 1`,
			date: sampleDate1,
			category: tab,
			score: tab === 'CET' ? 142 : 162,
			totalMarks: tab === 'CET' ? 200 : 300,
			correct: tab === 'CET' ? 112 : 44,
			incorrect: tab === 'CET' ? 24 : 14,
			unattempted: tab === 'CET' ? 14 : 17,
			updated: Date.now(),
			subjects: {
				Physics: { score: tab === 'CET' ? 36 : 52, correct: 14, incorrect: 4, unattempted: 7 },
				Chemistry: { score: tab === 'CET' ? 42 : 62, correct: 17, incorrect: 6, unattempted: 2 },
				Maths: { score: tab === 'CET' ? 64 : 48, correct: 13, incorrect: 4, unattempted: 8 },
				P: { score: tab === 'CET' ? 36 : 52, correct: 14, incorrect: 4, unattempted: 7 },
				C: { score: tab === 'CET' ? 42 : 62, correct: 17, incorrect: 6, unattempted: 2 },
				M: { score: tab === 'CET' ? 64 : 48, correct: 13, incorrect: 4, unattempted: 8 }
			}
		};

		const sample2: MockTest = {
			id: makeTestId('test'),
			name: `${tab} Full Mock 2`,
			date: sampleDate2,
			category: tab,
			score: tab === 'CET' ? 158 : 188,
			totalMarks: tab === 'CET' ? 200 : 300,
			correct: tab === 'CET' ? 122 : 51,
			incorrect: tab === 'CET' ? 18 : 16,
			unattempted: tab === 'CET' ? 10 : 8,
			updated: Date.now(),
			subjects: {
				Physics: { score: tab === 'CET' ? 42 : 68, correct: 18, incorrect: 4, unattempted: 3 },
				Chemistry: { score: tab === 'CET' ? 46 : 72, correct: 19, incorrect: 4, unattempted: 2 },
				Maths: { score: tab === 'CET' ? 70 : 48, correct: 14, incorrect: 8, unattempted: 3 },
				P: { score: tab === 'CET' ? 42 : 68, correct: 18, incorrect: 4, unattempted: 3 },
				C: { score: tab === 'CET' ? 46 : 72, correct: 19, incorrect: 4, unattempted: 2 },
				M: { score: tab === 'CET' ? 70 : 48, correct: 14, incorrect: 8, unattempted: 3 }
			}
		};

		updateTracker(t => {
			if (!t.mocks) t.mocks = [];
			t.mocks.push(sample1, sample2);
			if (!t.mistakes || t.mistakes.length === 0) {
				t.mistakes = [
					{
						id: makeTestId('mistake'),
						date: sampleDate1,
						subject: 'Physics',
						chapter: 'Rotational Motion',
						errorType: 'Conceptual',
						description: 'Assumed pure rolling on an accelerating incline without checking friction limit. Always verify static friction constraint fs <= mu*N.',
						testName: `${tab} Full Mock 1`,
						resolved: false
					},
					{
						id: makeTestId('mistake'),
						date: sampleDate2,
						subject: 'Maths',
						chapter: 'Definite Integration',
						errorType: 'Silly',
						description: 'Missed factor of 2 when applying King property I = integral f(a+b-x)dx. 2I = sum, divided by 4 by mistake in final step.',
						testName: `${tab} Full Mock 2`,
						resolved: false
					}
				];
			}
			return t;
		});
		triggerToast(`Loaded sample ${tab} mock test papers!`);
	}

	function formatDate(ms: number) {
		return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
	}

	// Basic aggregates for the current tab
	$: avgScore = totalTests > 0 
		? Math.round(filteredTests.reduce((sum, t) => sum + (Number(t.score) || 0), 0) / totalTests) 
		: 0;

	$: highestScore = totalTests > 0
		? Math.max(...filteredTests.map(t => Number(t.score) || 0))
		: 0;

	$: totalCorrect = filteredTests.reduce((sum, t) => sum + (Number(t.correct) || 0), 0);
	$: totalIncorrect = filteredTests.reduce((sum, t) => sum + (Number(t.incorrect) || 0), 0);
	$: accuracy = totalCorrect + totalIncorrect > 0
		? Math.round((totalCorrect / (totalCorrect + totalIncorrect)) * 100)
		: 0;

	// Negative marking penalty (0 for CET, 1 mark per incorrect for JEE/Alt)
	$: directNegativePenalty = tab === 'CET' ? 0 : totalIncorrect;

	$: chronologicalTests = [...filteredTests].sort((a, b) => a.date - b.date);

	$: recentDelta = (() => {
		if (chronologicalTests.length < 2) return null;
		const latest = chronologicalTests[chronologicalTests.length - 1];
		const prev = chronologicalTests[chronologicalTests.length - 2];
		return (Number(latest.score) || 0) - (Number(prev.score) || 0);
	})();

	$: leakSubject = (() => {
		if (totalTests === 0) return null;
		let pErr = 0, cErr = 0, mErr = 0;
		for (const t of filteredTests) {
			pErr += Number(t.subjects?.Physics?.incorrect ?? t.subjects?.P?.incorrect) || 0;
			cErr += Number(t.subjects?.Chemistry?.incorrect ?? t.subjects?.C?.incorrect) || 0;
			mErr += Number(t.subjects?.Maths?.incorrect ?? t.subjects?.M?.incorrect) || 0;
		}
		const maxErr = Math.max(pErr, cErr, mErr);
		if (maxErr === 0) return null;
		if (maxErr === pErr) return { name: 'Physics', errors: pErr, color: '#38bdf8' };
		if (maxErr === cErr) return { name: 'Chemistry', errors: cErr, color: '#34d399' };
		return { name: 'Maths', errors: mErr, color: '#a78bfa' };
	})();

	/* -------- PROGRESSION CHART LOGIC -------- */
	let showTotal = true;
	let showPhysics = true;
	let showChemistry = true;
	let showMaths = true;
	let showPotential = false;
	let hoveredIndex: number | null = null;

	const svgW = 680;
	const svgH = 220;
	const padL = 40;
	const padR = 25;
	const padT = 20;
	const padB = 30;
	const plotW = svgW - padL - padR;
	const plotH = svgH - padT - padB;

	function getChartX(index: number, total: number) {
		if (total <= 1) return padL + plotW / 2;
		return padL + (index / (total - 1)) * plotW;
	}

	function getChartY(percent: number) {
		const safePct = Number.isFinite(percent) ? percent : 0;
		const clamped = Math.max(0, Math.min(100, safePct));
		return padT + (1 - clamped / 100) * plotH;
	}

	function testSubjectPct(t: MockTest, sub: 'P' | 'C' | 'M') {
		const fullName = sub === 'P' ? 'Physics' : sub === 'C' ? 'Chemistry' : 'Maths';
		const s = (t?.subjects as any)?.[fullName] || (t?.subjects as any)?.[sub];
		const score = Number(s?.score) || 0;
		const maxMarks = Math.max(1, (Number(t?.totalMarks) || 300) / 3);
		return Math.round((score / maxMarks) * 100);
	}

	function testTotalPct(t: MockTest) {
		const totalMarks = Math.max(1, Number(t?.totalMarks) || 300);
		const score = Number(t?.score) || 0;
		return Math.round((score / totalMarks) * 100);
	}

	function testPotentialPct(t: MockTest) {
		const totalMarks = Math.max(1, Number(t?.totalMarks) || 300);
		const score = Number(t?.score) || 0;
		const incorrect = Math.max(0, Number(t?.incorrect) || 0);
		// Potential recovers lost negative penalty (+1) and awards positive credit (+4)
		const potentialGain = tab === 'CET' ? 0 : incorrect * 5;
		return Math.min(100, Math.round(((score + potentialGain) / totalMarks) * 100));
	}

	function buildSvgLine(tests: MockTest[], getPct: (t: MockTest) => number) {
		if (!tests.length) return '';
		return tests.map((t, i) => `${i === 0 ? 'M' : 'L'} ${getChartX(i, tests.length).toFixed(1)} ${getChartY(getPct(t)).toFixed(1)}`).join(' ');
	}

	function buildSvgArea(tests: MockTest[], getPct: (t: MockTest) => number) {
		if (tests.length < 2) return '';
		const line = buildSvgLine(tests, getPct);
		const lastX = getChartX(tests.length - 1, tests.length).toFixed(1);
		const firstX = getChartX(0, tests.length).toFixed(1);
		const bottomY = (padT + plotH).toFixed(1);
		return `${line} L ${lastX} ${bottomY} L ${firstX} ${bottomY} Z`;
	}

	// ======== MISTAKES LOGIC ========
	$: mistakes = $tracker.mistakes || [];
	let showMistakeModal = false;

	let mistakeSubject = 'Physics';
	let mistakeChapter = '';
	let mistakeType: MistakeLog['errorType'] = 'Silly';
	let description = '';
	let mistakeTestName = '';
	let mistakeSearch = '';

	$: availableChapters = SYLLABUS.find(s => s.name === mistakeSubject || s.code === mistakeSubject?.charAt(0))?.modules.flatMap(m => m.chapters) || [];

	function openLogMistakeForTest(test: MockTest) {
		mistakeTestName = test.name;
		const pInc = test.subjects?.Physics?.incorrect ?? test.subjects?.P?.incorrect ?? 0;
		const cInc = test.subjects?.Chemistry?.incorrect ?? test.subjects?.C?.incorrect ?? 0;
		const mInc = test.subjects?.Maths?.incorrect ?? test.subjects?.M?.incorrect ?? 0;
		
		if (pInc >= cInc && pInc >= mInc && pInc > 0) {
			mistakeSubject = 'Physics';
		} else if (cInc >= pInc && cInc >= mInc && cInc > 0) {
			mistakeSubject = 'Chemistry';
		} else if (mInc > 0) {
			mistakeSubject = 'Maths';
		} else {
			mistakeSubject = 'Physics';
		}
		
		mistakeChapter = '';
		description = '';
		showMistakeModal = true;
	}

	function saveMistake() {
		const newMistake: MistakeLog = {
			id: makeTestId('mistake'),
			date: Date.now(),
			subject: mistakeSubject,
			chapter: mistakeChapter || undefined,
			errorType: mistakeType,
			description: description.trim(),
			testName: mistakeTestName.trim() || undefined,
			updated: Date.now()
		};

		updateTracker(t => {
			if (!t.mistakes) t.mistakes = [];
			t.mistakes.push(newMistake);
			return t;
		});

		triggerToast('Logged mistake to Mistake Book');
		showMistakeModal = false;
		description = '';
		mistakeTestName = '';
		mistakeChapter = '';
	}

	function deleteMistake(id: string) {
		const target = ($tracker.mistakes || []).find(m => m.id === id);
		if (!target) return;
		updateTracker(t => {
			t.mistakes = (t.mistakes || []).filter(m => m.id !== id);
			t.deletedIds ??= {};
			t.deletedIds[id] = Date.now();
			return t;
		});
		triggerToast({
			text: 'Mistake deleted',
			actionLabel: 'Undo',
			onAction: () => {
				updateTracker(t => {
					if (!t.mistakes) t.mistakes = [];
					t.mistakes.push(target);
					if (t.deletedIds) delete t.deletedIds[id];
					return t;
				});
			}
		});
	}

	let filterSubject = 'All';
	let filterType = 'All';
	let filterStatus: 'active' | 'mastered' | 'all' = 'active';

	function displayMistakeSub(sub: string): string {
		const s = (sub || '').trim();
		if (s === 'P' || s.toLowerCase().startsWith('phy')) return 'Physics';
		if (s === 'C' || s.toLowerCase().startsWith('chem')) return 'Chemistry';
		if (s === 'M' || s.toLowerCase().startsWith('math')) return 'Maths';
		return s || 'Physics';
	}

	$: filteredMistakes = mistakes.filter(m => {
		const normSub = displayMistakeSub(m.subject);
		const matchesSubject = filterSubject === 'All' || normSub === filterSubject;
		const matchesType = filterType === 'All' || m.errorType === filterType;
		const matchesStatus =
			filterStatus === 'all' ? true :
			filterStatus === 'mastered' ? !!m.resolved :
			!m.resolved;
		const q = mistakeSearch.trim().toLowerCase();
		const matchesSearch = !q || (
			(m.description || '').toLowerCase().includes(q) ||
			(m.chapter || '').toLowerCase().includes(q) ||
			(m.testName || '').toLowerCase().includes(q) ||
			(m.errorType || '').toLowerCase().includes(q) ||
			normSub.toLowerCase().includes(q)
		);
		return matchesSubject && matchesType && matchesStatus && matchesSearch;
	});

	function toggleMistakeMastered(m: MistakeLog) {
		const targetId = m.id;
		const wasResolved = !!m.resolved;
		const newResolved = !wasResolved;
		const xpAwarded = !wasResolved && !m.resolvedAt;

		updateTracker(t => {
			if (!t.mistakes) return t;
			const idx = t.mistakes.findIndex(item => item.id === targetId);
			if (idx !== -1) {
				t.mistakes[idx].resolved = newResolved;
				t.mistakes[idx].updated = Date.now();
				if (newResolved && !t.mistakes[idx].resolvedAt) {
					t.mistakes[idx].resolvedAt = Date.now();
				}
			}
			if (xpAwarded) {
				if (!t.gamification) t.gamification = { xp: 50, level: 1, elo: defaultElo() };
				else t.gamification.xp = (t.gamification.xp || 0) + 50;
			}
			return t;
		});

		if (xpAwarded) {
			celebration.set('Mistake mastered! +50 XP 🏆');
		}

		triggerToast({
			text: newResolved ? 'Mistake marked as mastered' : 'Mistake restored to active',
			actionLabel: 'Undo',
			onAction: () => {
				updateTracker(t => {
					if (!t.mistakes) return t;
					const idx = t.mistakes.findIndex(item => item.id === targetId);
					if (idx !== -1) {
						t.mistakes[idx].resolved = wasResolved;
						t.mistakes[idx].updated = Date.now();
					}
					if (xpAwarded) {
						if (t.gamification) t.gamification.xp = Math.max(0, (t.gamification.xp || 0) - 50);
					}
					return t;
				});
			}
		});
	}

	function mistakeCardFront(m: MistakeLog) {
		return `${m.subject} [${m.errorType} Error]: ${m.description}`;
	}

	function isMistakeCardSaved(m: MistakeLog) {
		const target = mistakeCardFront(m);
		return ($tracker.flashcards || []).some(c => c.front === target);
	}

	function convertMistakeToFlashcard(m: MistakeLog) {
		const front = mistakeCardFront(m);
		const testContext = m.testName ? ` (${m.testName})` : '';
		const back = `Takeaway for ${m.subject}${testContext}:\nError Type: ${m.errorType}\nRoot Cause: ${m.description}\nAction item: Focus on the underlying formula or calculation technique to avoid repeating under exam conditions.`;
		
		updateTracker(s => {
			if (!s.flashcards) s.flashcards = [];
			if (s.flashcards.some(c => c.front === front)) return s;
			const card: Flashcard = {
				id: makeTestId('fc'),
				front,
				back,
				subject: (m.subject?.charAt(0).toUpperCase() === 'C' ? 'C' : m.subject?.charAt(0).toUpperCase() === 'M' ? 'M' : 'P') as any,
				chapter: m.chapter || m.testName || 'Mistake Book',
				interval: 1,
				repetition: 0,
				efactor: 2.5,
				nextReviewAt: Date.now()
			};
			s.flashcards.push(card);
			return s;
		});
		triggerToast('Converted to Active Recall Flashcard! 🧠');
	}

	function mistakeRevisionKey(m: MistakeLog): string | null {
		const rawCh = (m.chapter || '').trim();
		if (!rawCh) return null;
		const sub = m.subject?.charAt(0).toUpperCase() === 'C' ? 'C' : m.subject?.charAt(0).toUpperCase() === 'M' ? 'M' : 'P';
		return `${sub}-${rawCh}`;
	}

	function isMistakeInRevision(m: MistakeLog): boolean {
		const key = mistakeRevisionKey(m);
		if (!key) return false;
		return Boolean($tracker.rev?.chapters?.[key]);
	}

	function sendMistakeToRevision(m: MistakeLog) {
		const key = mistakeRevisionKey(m);
		if (!key) {
			triggerToast('Add a chapter name to this mistake to queue it for revision');
			return;
		}
		if ($tracker.rev?.chapters?.[key]) {
			triggerToast('Chapter is already queued in Spaced Revision');
			return;
		}
		addChapterToRecall(key, 3, 'smart');
		triggerToast(`Queued ${m.chapter} in Spaced Revision (due today) 🔁`);
	}

	function drillWeakFormulas() {
		const sub = filterSubject === 'Physics' ? 'P' : filterSubject === 'Chemistry' ? 'C' : filterSubject === 'Maths' ? 'M' : 'all';
		openFormulaDrill(sub);
	}
</script>

<svelte:head>
	<title>Assessments & Mock Engine · BTracker</title>
</svelte:head>

<div class="tests-container">
	<header class="page-header">
		<div class="page-header-copy">
			<span class="page-eyebrow">Academic Benchmark Engine</span>
			<h1 class="page-title">Assessments</h1>
			<p class="page-subtitle">Track your mock test performance, score analytics, and log mistake patterns to optimize exam strategy.</p>
		</div>
		<div class="page-header-actions">
			<div class="segmented-control view-segmented" role="tablist" aria-label="Assessment views">
				<button type="button" role="tab" class:active={viewMode === 'mocks'} on:click={() => viewMode = 'mocks'}>Mock Scores</button>
				<button type="button" role="tab" class:active={viewMode === 'mistakes'} on:click={() => viewMode = 'mistakes'}>Mistake Book</button>
			</div>
			<button type="button" class="paper-sheet-btn" on:click={() => openTestDaySheet()} title="Generate Test Day Paper Sheet">
				<NavIcon name="printer" size={15} />
				<span>Test Day Sheet</span>
			</button>
			{#if viewMode === 'mocks'}
				<button class="primary-btn" on:click={openNewTestModal}>
					<NavIcon name="plus" size={16} /> Log Test
				</button>
			{:else}
				<button class="primary-btn" on:click={() => showMistakeModal = true}>
					<NavIcon name="plus" size={16} /> Log Mistake
				</button>
			{/if}
		</div>
	</header>

	{#if viewMode === 'mocks'}
		<div class="sec-flow" style="display: flex; flex-direction: column; gap: 1.15rem;">
		{#if sec.has('tests-categories')}
		<div class="segmented-control category-tabs" style="margin-bottom: 0.5rem; order: {sec.orderOf('tests-categories')};">
			<button class:active={tab === 'Btest'} on:click={() => tab = 'Btest'}>BTest Mocks</button>
			<button class:active={tab === 'Alt'} on:click={() => tab = 'Alt'}>Alt Mocks</button>
			<button class:active={tab === 'CET'} on:click={() => tab = 'CET'}>CET Mocks</button>
		</div>
		{/if}

		{#if sec.has('tests-kpis')}
		<div class="analytics-grid" style:order={sec.orderOf('tests-kpis')}>
			<div class="stat-card glass">
				<span class="stat-label">Total Tests Logged</span>
				<div class="stat-row">
					<span class="stat-value">{totalTests}</span>
					<span class="stat-badge">{tab} Category</span>
				</div>
			</div>

			<div class="stat-card glass">
				<span class="stat-label">Avg. Score</span>
				<div class="stat-row">
					<span class="stat-value">{avgScore}</span>
					{#if highestScore > 0}
						<span class="pb-badge" title="Personal Best Score">PB: {highestScore}</span>
					{/if}
				</div>
			</div>
			
			<div class="stat-card glass negative-analysis">
				<span class="stat-label">Accuracy & Negative Bleed</span>
				<div class="negative-stats">
					<div class="n-stat">
						<small>Overall Accuracy</small>
						<span class="acc-val">{accuracy}%</span>
					</div>
					{#if tab !== 'CET'}
						<div class="n-stat danger">
							<small>Direct Penalty</small>
							<span>-{directNegativePenalty} marks</span>
						</div>
					{/if}
					{#if leakSubject}
						<div class="n-stat leak">
							<small>Most Leaking Subject</small>
							<span style="color: {leakSubject.color};">{leakSubject.name} ({leakSubject.errors} err)</span>
						</div>
					{/if}
					{#if recentDelta !== null}
						<div class="n-stat trend">
							<small>Recent Momentum</small>
							<span class:positive={recentDelta >= 0} class:negative={recentDelta < 0}>
								{recentDelta >= 0 ? `+${recentDelta}` : recentDelta} marks
							</span>
						</div>
					{/if}
				</div>
			</div>
		</div>
		{/if}

		{#if sec.has('tests-trend')}
		<div style:order={sec.orderOf('tests-trend')}>
		<!-- Single Test Baseline Card -->
		{#if chronologicalTests.length === 1}
			{@const st = chronologicalTests[0]}
			<div class="single-test-card glass">
				<div class="stc-header">
					<div class="stc-title">
						<NavIcon name="trophy" size={16} />
						<h3>Baseline Benchmark Recorded</h3>
					</div>
					<span class="stc-score-badge">{st.score} / {st.totalMarks} ({testTotalPct(st)}%)</span>
				</div>
				<p class="stc-note">
					Great job on logging <strong>{st.name}</strong> on {formatDate(st.date)}. Log 1 more mock to unlock progression trend curves, subject variance overlays, and negative mark leak diagnostics.
				</p>
				<div class="stc-sub-bars">
					<div class="stc-bar">
						<span class="stc-bar-name"><span class="sub-dot" style="background: #38bdf8;"></span>Physics: {st.subjects?.Physics?.score ?? st.subjects?.P?.score ?? 0}m</span>
						<div class="stc-meter"><div class="stc-fill p" style="width: {testSubjectPct(st, 'P')}%"></div></div>
					</div>
					<div class="stc-bar">
						<span class="stc-bar-name"><span class="sub-dot" style="background: #34d399;"></span>Chemistry: {st.subjects?.Chemistry?.score ?? st.subjects?.C?.score ?? 0}m</span>
						<div class="stc-meter"><div class="stc-fill c" style="width: {testSubjectPct(st, 'C')}%"></div></div>
					</div>
					<div class="stc-bar">
						<span class="stc-bar-name"><span class="sub-dot" style="background: #a78bfa;"></span>Maths: {st.subjects?.Maths?.score ?? st.subjects?.M?.score ?? 0}m</span>
						<div class="stc-meter"><div class="stc-fill m" style="width: {testSubjectPct(st, 'M')}%"></div></div>
					</div>
				</div>
			</div>
		{/if}

		{#if filteredTests.length >= 2}
			<div class="trend-chart-card glass">
				<div class="chart-header">
					<div class="chart-title-wrap">
						<NavIcon name="trend" size={16} />
						<h3>Score Progression & Subject Breakdown</h3>
					</div>
					<div class="chart-toggles">
						<button type="button" class="chip-toggle total" class:active={showTotal} on:click={() => showTotal = !showTotal}>
							<span class="chip-dot"></span> Total ({chronologicalTests[chronologicalTests.length - 1].score}/{chronologicalTests[chronologicalTests.length - 1].totalMarks})
						</button>
						<button type="button" class="chip-toggle potential" class:active={showPotential} on:click={() => showPotential = !showPotential}>
							<span class="chip-dot"></span> No-Negative Potential
						</button>
						<button type="button" class="chip-toggle phys" class:active={showPhysics} on:click={() => showPhysics = !showPhysics}>
							<span class="chip-dot"></span> Physics
						</button>
						<button type="button" class="chip-toggle chem" class:active={showChemistry} on:click={() => showChemistry = !showChemistry}>
							<span class="chip-dot"></span> Chemistry
						</button>
						<button type="button" class="chip-toggle math" class:active={showMaths} on:click={() => showMaths = !showMaths}>
							<span class="chip-dot"></span> Maths
						</button>
					</div>
				</div>

				<div class="svg-container">
					<svg viewBox="0 0 {svgW} {svgH}" class="progression-svg" preserveAspectRatio="none">
						<defs>
							<linearGradient id="totalAreaGrad" x1="0" y1="0" x2="0" y2="1">
								<stop offset="0%" stop-color="var(--accent)" stop-opacity="0.28" />
								<stop offset="100%" stop-color="var(--accent)" stop-opacity="0.0" />
							</linearGradient>
						</defs>

						<!-- Grid lines -->
						{#each [0, 25, 50, 75, 100] as gridPct}
							{@const y = getChartY(gridPct)}
							<line x1={padL} y1={y} x2={svgW - padR} y2={y} class="grid-line" />
							<text x={padL - 8} y={y + 3.5} class="axis-label" text-anchor="end">{gridPct}%</text>
						{/each}

						<!-- Area under Total -->
						{#if showTotal}
							<path d={buildSvgArea(chronologicalTests, testTotalPct)} fill="url(#totalAreaGrad)" />
						{/if}

						<!-- Subject Lines -->
						{#if showPotential}
							<path d={buildSvgLine(chronologicalTests, testPotentialPct)} class="chart-path potential-path" stroke-dasharray="4 4" />
						{/if}
						{#if showPhysics}
							<path d={buildSvgLine(chronologicalTests, (t) => testSubjectPct(t, 'P'))} class="chart-path phys-path" />
						{/if}
						{#if showChemistry}
							<path d={buildSvgLine(chronologicalTests, (t) => testSubjectPct(t, 'C'))} class="chart-path chem-path" />
						{/if}
						{#if showMaths}
							<path d={buildSvgLine(chronologicalTests, (t) => testSubjectPct(t, 'M'))} class="chart-path math-path" />
						{/if}
						{#if showTotal}
							<path d={buildSvgLine(chronologicalTests, testTotalPct)} class="chart-path total-path" />
						{/if}

						<!-- Dots and Hover Columns -->
						{#each chronologicalTests as test, i}
							{@const cx = getChartX(i, chronologicalTests.length)}
							{@const totalY = getChartY(testTotalPct(test))}
							{@const isHovered = hoveredIndex === i}

							{#if isHovered}
								<line x1={cx} y1={padT} x2={cx} y2={padT + plotH} class="hover-guide-line" />
							{/if}

							<!-- Total dot -->
							{#if showTotal}
								<circle cx={cx} cy={totalY} r={isHovered ? 6 : 4} class="chart-dot total-dot" />
							{/if}

							<!-- Interactive hover & tap hit column -->
							<rect
								role="presentation"
								x={cx - (plotW / (chronologicalTests.length - 1 || 1)) / 2}
								y={padT}
								width={plotW / (chronologicalTests.length - 1 || 1)}
								height={plotH + padB}
								fill="transparent"
								class="hit-rect"
								on:mouseenter={() => (hoveredIndex = i)}
								on:mouseleave={() => (hoveredIndex = null)}
								on:click={() => (hoveredIndex = hoveredIndex === i ? null : i)}
							/>
						{/each}
					</svg>

					{#if hoveredIndex !== null && chronologicalTests[hoveredIndex]}
						{@const ht = chronologicalTests[hoveredIndex]}
						{@const hx = getChartX(hoveredIndex, chronologicalTests.length)}
						{@const isLeftEdge = hoveredIndex <= 0}
						{@const isRightEdge = hoveredIndex >= chronologicalTests.length - 1}
						<div
							class="chart-tooltip glass"
							style="left: calc({(hx / svgW) * 100}%); transform: translateX({isLeftEdge ? '0%' : isRightEdge ? '-100%' : '-50%'});"
						>
							<div class="tip-head">
								<b>{ht.name}</b>
								<small>{formatDate(ht.date)}</small>
							</div>
							<div class="tip-row total">
								<span>Total:</span>
								<b>{ht.score} / {ht.totalMarks} ({testTotalPct(ht)}%)</b>
							</div>
							{#if showPotential}
								<div class="tip-row potential" style="color: #ec4899; font-size: 0.72rem; display: flex; justify-content: space-between; margin-top: 0.15rem;">
									<span>Potential:</span>
									<b>{testPotentialPct(ht)}% (Bleed: -{Math.max(0, testPotentialPct(ht) - testTotalPct(ht))}%)</b>
								</div>
							{/if}
							<div class="tip-subjects">
								<span class="sub-pill p">P: {ht.subjects?.Physics?.score ?? ht.subjects?.P?.score ?? 0}</span>
								<span class="sub-pill c">C: {ht.subjects?.Chemistry?.score ?? ht.subjects?.C?.score ?? 0}</span>
								<span class="sub-pill m">M: {ht.subjects?.Maths?.score ?? ht.subjects?.M?.score ?? 0}</span>
							</div>
						</div>
					{/if}
				</div>
			</div>
		{/if}
		</div>
		{/if}

		{#if sec.has('tests-list')}
		<div class="tests-list" style:order={sec.orderOf('tests-list')}>
			<div class="tests-list-header">
				<h2>Past {tab === 'CET' ? 'CET ' : tab} Tests</h2>
				{#if filteredTests.length > 0}
					<span class="tests-count-badge">{filteredTests.length} papers recorded</span>
				{/if}
			</div>

			{#if filteredTests.length > 0}
				<div class="grid">
					{#each [...filteredTests].sort((a, b) => b.date - a.date) as test (test.id)}
						{@const pScore = Number(test.subjects?.Physics?.score ?? test.subjects?.P?.score) || 0}
						{@const cScore = Number(test.subjects?.Chemistry?.score ?? test.subjects?.C?.score) || 0}
						{@const mScore = Number(test.subjects?.Maths?.score ?? test.subjects?.M?.score) || 0}
						{@const posP = Math.max(0, pScore)}
						{@const posC = Math.max(0, cScore)}
						{@const posM = Math.max(0, mScore)}
						{@const scoreSum = (posP + posC + posM) || 1}
						{@const pPct = (posP / scoreSum) * 100}
						{@const cPct = (posC / scoreSum) * 100}
						{@const mPct = (posM / scoreSum) * 100}
						<div class="test-card glass">
							<div class="test-header">
								<h3>{test.name}</h3>
								<div class="test-actions">
									<button class="icon-btn edit" on:click={() => startEditTest(test)} aria-label="Edit test" title="Edit test">
										<NavIcon name="edit" size={15} />
									</button>
									<button class="icon-btn danger" on:click={() => deleteTest(test.id)} aria-label="Delete test" title="Delete test">
										<NavIcon name="trash" size={15} />
									</button>
								</div>
							</div>
							<div class="test-meta">
								<span>{formatDate(test.date)}</span>
								<span class="score-badge">{test.score} / {test.totalMarks}</span>
							</div>
							
							{#if (test.correct || 0) > 0 || (test.incorrect || 0) > 0}
								<div class="test-stats">
									<div class="stat"><span class="correct">✓ {test.correct || 0}</span></div>
									<div class="stat"><span class="incorrect">✗ {test.incorrect || 0}</span></div>
									{#if test.unattempted && test.unattempted > 0}
										<div class="stat"><span class="unattempted">⚪ {test.unattempted} Unattempted</span></div>
									{/if}
								</div>
							{/if}

							<div class="score-stacked-bar" title="Score Share: P {Math.round(pPct)}% · C {Math.round(cPct)}% · M {Math.round(mPct)}%">
								<div class="bar-seg p" style="width: {pPct}%; background: {subjectColor('P')}"></div>
								<div class="bar-seg c" style="width: {cPct}%; background: {subjectColor('C')}"></div>
								<div class="bar-seg m" style="width: {mPct}%; background: {subjectColor('M')}"></div>
							</div>

							<div class="subject-breakdown">
								{#each [
									{ name: 'Physics', code: 'P', color: subjectColor('P') },
									{ name: 'Chemistry', code: 'C', color: subjectColor('C') },
									{ name: 'Maths', code: 'M', color: subjectColor('M') }
								] as sub}
									{@const data = test.subjects?.[sub.name] || test.subjects?.[sub.code] || { score: 0, correct: 0, incorrect: 0 }}
									<div class="sub-perf-row">
										<span class="sub-name"><span class="sub-dot" style="background: {sub.color}"></span>{sub.name}</span>
										<span class="sub-score"><strong>{data.score}</strong> marks{#if data.correct || data.incorrect} <small class="sub-ci">({data.correct}✓, {data.incorrect}✗)</small>{/if}</span>
									</div>
								{/each}
							</div>

							<div class="test-footer-actions">
								<button type="button" class="btn-log-error-pill" on:click={() => openLogMistakeForTest(test)} title="Log question error or trap from this paper into Mistake Book">
									<NavIcon name="plus" size={12} />
									<span>Log Mistake</span>
								</button>
								<span class="test-pct-tag">{testTotalPct(test)}%</span>
							</div>
						</div>
					{/each}
				</div>
			{:else}
				<div class="empty-state glass">
					<div class="empty-state-icon">
						<NavIcon name="tests" size={28} />
					</div>
					<h3 class="empty-state-title">No {tab === 'CET' ? 'CET ' : tab} Tests Logged Yet</h3>
					<p class="empty-state-desc">Log your timed mock papers, audit question accuracy, and pinpoint mark leaks before test day.</p>
					<div class="empty-state-actions">
						<button class="primary-btn" on:click={openNewTestModal}>
							<NavIcon name="plus" size={15} /> Log First Test
						</button>
						<button class="sample-btn" on:click={loadSampleMock} title="Pre-fill sample mock test papers to preview analytics">
							<NavIcon name="bolt" size={14} /> Load Sample {tab} Mocks
						</button>
					</div>
				</div>
			{/if}
		</div>
		{/if}
			{#if sec.has('tests-diagnostics') && latestTest && subjectBalance && penaltyImpact}
				<section class="diagnostics-card glass" style:order={sec.orderOf('tests-diagnostics')}>
					<button
						type="button"
						class="diag-head"
						aria-expanded={diagnosticsOpen}
						on:click={() => (diagnosticsOpen = !diagnosticsOpen)}
					>
						<div class="diag-head-title">
							<NavIcon name="trend" size={16} />
							<div>
								<h3>Test Diagnostics</h3>
								<p>Latest paper · {latestTest.name}</p>
							</div>
						</div>
						<div class="diag-head-meta">
							<span class="parity-chip" class:skewed={subjectBalance.parityScore < 70}>
								Balance {subjectBalance.parityScore}/100
							</span>
							<span class="diag-chevron" class:open={diagnosticsOpen}><NavIcon name="chevron-down" size={16} /></span>
						</div>
					</button>

					{#if diagnosticsOpen}
						<div class="diag-body">
							<div class="diag-block">
								<span class="diag-label">P : C : M SCORE SPLIT</span>
								<div class="diag-split-bar">
									<div class="diag-seg" style="width: {subjectBalance.physicsPct}%; background: {subjectColor('P')}"></div>
									<div class="diag-seg" style="width: {subjectBalance.chemistryPct}%; background: {subjectColor('C')}"></div>
									<div class="diag-seg" style="width: {subjectBalance.mathsPct}%; background: {subjectColor('M')}"></div>
								</div>
								<div class="diag-split-legend">
									<span><i style="background: {subjectColor('P')}"></i>Physics {subjectBalance.physicsPct}%</span>
									<span><i style="background: {subjectColor('C')}"></i>Chemistry {subjectBalance.chemistryPct}%</span>
									<span><i style="background: {subjectColor('M')}"></i>Maths {subjectBalance.mathsPct}%</span>
								</div>
							</div>

							<div class="diag-block">
								<span class="diag-label">NEGATIVE MARKING PENALTY</span>
								{#if penaltyImpact.lostMarks > 0}
									<p class="diag-alert">
										<NavIcon name="alert" size={13} />
										<span>
											<b>-{penaltyImpact.lostMarks} marks</b> lost to negative marking
											{#if penaltyImpact.preventableMarks > 0}({penaltyImpact.preventableMarks} from Silly/Formula slips){/if};
											could have scored <b>{penaltyImpact.potentialScore}</b>
											<span class="diag-ile">~{penaltyImpact.potentialPercentileEstimate} %ile est.</span>
										</span>
									</p>
								{:else}
									<p class="diag-ok"><NavIcon name="check-circle" size={13} /> No negative marking bleed recorded on this paper.</p>
								{/if}
							</div>

							<div class="diag-block">
								<span class="diag-label">MOT MOVING AVERAGE TRENDLINE</span>
								<div class="diag-trend-row">
									<svg class="mot-spark" viewBox="0 0 120 32" preserveAspectRatio="none" aria-hidden="true">
										<line x1="0" y1="30" x2="120" y2="30" class="mot-baseline" />
										<polyline points={motPoints} class="mot-line" />
									</svg>
									<div class="mot-stats">
										<span class="mot-badge {marksTrend.trend}">{marksTrend.trend}</span>
										<small>
											{marksTrend.slope >= 0 ? '+' : ''}{marksTrend.slope} pts/test · projected
											<b>{marksTrend.projectedNextScore}</b>/{latestTest.totalMarks}
										</small>
									</div>
								</div>
							</div>
						</div>
					{/if}
				</section>
			{/if}
		</div>
	{:else}
		<div class="filters glass">
			<div class="filter-group search-group">
				<label for="mistakeSearch">Search Mistakes</label>
				<div class="search-input-wrap">
					<NavIcon name="search" size={14} />
					<input
						id="mistakeSearch"
						type="text"
						bind:value={mistakeSearch}
						placeholder="Filter by concept, trap, paper..."
					/>
					{#if mistakeSearch}
						<button class="clear-search-btn" on:click={() => (mistakeSearch = '')} aria-label="Clear search">✕</button>
					{/if}
				</div>
			</div>
			<div class="filter-group">
				<label for="filterSubject">Subject</label>
				<select id="filterSubject" bind:value={filterSubject}>
					<option value="All">All Subjects</option>
					<option value="Physics">Physics</option>
					<option value="Chemistry">Chemistry</option>
					<option value="Maths">Maths</option>
				</select>
			</div>
			<div class="filter-group">
				<label for="filterType">Error Type</label>
				<select id="filterType" bind:value={filterType}>
					<option value="All">All Types</option>
					<option value="Silly">Silly (Calculation/Reading)</option>
					<option value="Formula">Formula (Forgot/Wrong)</option>
					<option value="Conceptual">Conceptual (Gap)</option>
					<option value="Time">Time (Rushed/Too slow)</option>
				</select>
			</div>
			<div class="filter-group">
				<label for="filterStatus">Status</label>
				<div id="filterStatus" class="segmented-control">
					<button type="button" class:active={filterStatus === 'active'} on:click={() => filterStatus = 'active'}>Active</button>
					<button type="button" class:active={filterStatus === 'mastered'} on:click={() => filterStatus = 'mastered'}>Mastered</button>
					<button type="button" class:active={filterStatus === 'all'} on:click={() => filterStatus = 'all'}>All</button>
				</div>
			</div>
		</div>

		{#if sec.has('tests-mistake-sheet')}
		<!-- Test Day Paper Sheet Callout Banner -->
		<div class="sheet-cta-banner glass">
			<div class="cta-left">
				<div class="cta-icon"><NavIcon name="printer" size={18} /></div>
				<div class="cta-text">
					<b>Test Day Paper Sheet Generator</b>
					<p>Compile your personal mistakes, common traps to avoid, and starred formulas into a high-density, printable exam cheat sheet.</p>
				</div>
			</div>
			<div class="sheet-cta-actions">
				<button type="button" class="btn-sheet-ghost" on:click={drillWeakFormulas}>
					<NavIcon name="bolt" size={14} />
					<span>Drill Weak Formulas</span>
				</button>
				<button type="button" class="btn-sheet-cta" on:click={() => openTestDaySheet()}>
					<NavIcon name="printer" size={14} />
					<span>Generate Paper Sheet</span>
				</button>
			</div>
		</div>
		{/if}

		<div class="grid">
			{#if filteredMistakes.length === 0}
				<div class="empty-state glass">
					<div class="empty-state-icon">
						<NavIcon name="book" size={28} />
					</div>
					<h3 class="empty-state-title">No mistakes found</h3>
					<p class="empty-state-desc">Capture conceptual traps, calculation errors, or silly slips to eliminate repeat mistakes.</p>
					<button class="primary-btn" on:click={() => showMistakeModal = true}>
						<NavIcon name="plus" size={15} /> Log First Mistake
					</button>
				</div>
			{:else}
				{#each filteredMistakes as mistake (mistake.id)}
					<div class="mistake-card glass" class:is-resolved={mistake.resolved}>
						<div class="card-header">
							<span class="badge {displayMistakeSub(mistake.subject).toLowerCase()}">{displayMistakeSub(mistake.subject)}</span>
							{#if mistake.chapter}
								<span class="badge chapter font-mono">{mistake.chapter}</span>
							{/if}
							<span class="badge type">{mistake.errorType}</span>
							<button
								type="button"
								class="master-pill-btn"
								class:mastered={mistake.resolved}
								title={mistake.resolved ? "Mastered (click to unresolve)" : "Mark as Mastered (+50 XP)"}
								on:click={() => toggleMistakeMastered(mistake)}
							>
								<NavIcon name={mistake.resolved ? "check" : "circle"} size={12} />
								<span>{mistake.resolved ? 'Mastered' : 'Master'}</span>
							</button>
							<div class="card-actions-cluster">
								{#if isMistakeCardSaved(mistake)}
									<span class="icon-btn saved" title="Already added to Flashcards" style="color: var(--success); cursor: default;">
										<NavIcon name="check" size={13} />
									</span>
								{:else}
									<button class="icon-btn" title="Convert to Active Recall Flashcard" on:click={() => convertMistakeToFlashcard(mistake)}>
										<NavIcon name="layers" size={13} />
									</button>
								{/if}
								{#if mistake.chapter}
									{#if isMistakeInRevision(mistake)}
										<span class="icon-btn saved" title="Queued in Spaced Revision" style="color: var(--accent); cursor: default;">
											<NavIcon name="revise" size={13} />
										</span>
									{:else}
										<button class="icon-btn" title="Send chapter to Spaced Revision" aria-label="Send chapter to Spaced Revision" on:click={() => sendMistakeToRevision(mistake)}>
											<NavIcon name="revise" size={13} />
										</button>
									{/if}
								{/if}
								<button class="icon-btn" style="color: #e0455a;" title="Grill Me on this mistake" on:click={() => (grillingMistake = mistake)}>
									<NavIcon name="flame" size={14} />
								</button>
								<button class="icon-btn" style="color: #f59e0b; font-size: 0.95rem; line-height: 1;" title="Explain mistake to Feynman Duck" on:click={() => openFeynmanDuck({ subject: mistake.subject.charAt(0).toUpperCase(), chapter: mistake.chapter || mistake.testName || 'Mistake Analysis', concept: `${mistake.errorType} Error: ${mistake.description}` })}>
									🦆
								</button>
								<button class="icon-btn danger" on:click={() => deleteMistake(mistake.id)} aria-label="Delete mistake">
									<NavIcon name="trash" size={14} />
								</button>
							</div>
						</div>
						<div class="card-body">
							<p>{mistake.description}</p>
						</div>
						<div class="card-footer">
							<span>{new Date(mistake.date).toLocaleDateString()}</span>
							{#if mistake.testName}
								<span><NavIcon name="tests" size={12} /> {mistake.testName}</span>
							{/if}
						</div>
					</div>
				{/each}
			{/if}
		</div>
	{/if}
</div>

<!-- Log / Edit Test Modal -->
<Modal bind:open={showModal} title="{editingTestId ? 'Edit' : 'Log New'} Mock Assessment" width="540px">
	<div class="modal-body-content">
		<!-- Paper Preset selector -->
		<div class="form-group">
			<label for="paperPreset">Exam Template / Marking Preset</label>
			<div class="preset-pills" id="paperPreset">
				<button type="button" class="preset-pill" class:active={selectedPreset === 'jee-main'} on:click={() => applyPreset('jee-main')}>
					🎯 JEE Main (300)
				</button>
				<button type="button" class="preset-pill" class:active={selectedPreset === 'jee-adv'} on:click={() => applyPreset('jee-adv')}>
					⚡ Advanced (180)
				</button>
				<button type="button" class="preset-pill" class:active={selectedPreset === 'cet'} on:click={() => applyPreset('cet')}>
					🏛️ MHT-CET (200)
				</button>
				<button type="button" class="preset-pill" class:active={selectedPreset === 'btest'} on:click={() => applyPreset('btest')}>
					📘 BTest (300)
				</button>
				<button type="button" class="preset-pill" class:active={selectedPreset === 'custom'} on:click={() => applyPreset('custom')}>
					🛠️ Custom
				</button>
			</div>
		</div>

		<div class="form-row">
			<div class="form-group">
				<label for="testName">Paper / Mock Name</label>
				<input id="testName" type="text" bind:value={name} placeholder="e.g. {tab} Mock 1" />
			</div>
			<div class="form-group">
				<label for="testCat">Category Tab</label>
				<select id="testCat" bind:value={testCategory}>
					<option value="Btest">BTest Mocks</option>
					<option value="Alt">Alt Mocks</option>
					<option value="CET">CET Mocks</option>
				</select>
			</div>
		</div>

		<div class="form-row">
			<div class="form-group">
				<label for="date">Date Taken</label>
				<input id="date" type="date" bind:value={dateStr} />
			</div>
			<div class="form-group">
				<label for="totalMarks">Maximum Marks</label>
				<input id="totalMarks" type="number" inputmode="numeric" bind:value={totalMarks} />
			</div>
		</div>

		<div class="subjects-input">
			<div class="sub-header-bar">
				<h3>Subject Performance</h3>
				<label class="auto-calc-label">
					<input type="checkbox" bind:checked={autoCalculate} on:change={recalcFromAnswers} />
					<span>Auto-calculate scores (+4/-1)</span>
				</label>
			</div>

			<div class="sub-row header-row">
				<strong class="col-label"><span class="desktop-name">Subject</span><span class="mobile-name">Sub</span></strong>
				<span class="col-label correct-label"><span class="desktop-name">Correct (✓)</span><span class="mobile-name">✓ Cor</span></span>
				<span class="col-label incorrect-label"><span class="desktop-name">Wrong (✗)</span><span class="mobile-name">✗ Err</span></span>
				<span class="col-label"><span class="desktop-name">Score</span><span class="mobile-name">Marks</span></span>
			</div>
			<div class="sub-row">
				<strong class="sub-name-cell phy" style="color: #38bdf8;"><span class="desktop-name">Physics</span><span class="mobile-name">Phy</span></strong>
				<input type="number" inputmode="numeric" placeholder="Correct" bind:value={p.correct} on:input={recalcFromAnswers} />
				<input type="number" inputmode="numeric" placeholder="Wrong" bind:value={p.incorrect} on:input={recalcFromAnswers} />
				<input type="number" inputmode="numeric" placeholder="Score" bind:value={p.score} />
			</div>
			<div class="sub-row">
				<strong class="sub-name-cell chem" style="color: #34d399;"><span class="desktop-name">Chemistry</span><span class="mobile-name">Chem</span></strong>
				<input type="number" inputmode="numeric" placeholder="Correct" bind:value={c.correct} on:input={recalcFromAnswers} />
				<input type="number" inputmode="numeric" placeholder="Wrong" bind:value={c.incorrect} on:input={recalcFromAnswers} />
				<input type="number" inputmode="numeric" placeholder="Score" bind:value={c.score} />
			</div>
			<div class="sub-row">
				<strong class="sub-name-cell math" style="color: #a78bfa;"><span class="desktop-name">Maths</span><span class="mobile-name">Math</span></strong>
				<input type="number" inputmode="numeric" placeholder="Correct" bind:value={m.correct} on:input={recalcFromAnswers} />
				<input type="number" inputmode="numeric" placeholder="Wrong" bind:value={m.incorrect} on:input={recalcFromAnswers} />
				<input type="number" inputmode="numeric" placeholder="Score" bind:value={m.score} />
			</div>
		</div>

		<!-- Live Calculated Summary Preview Banner -->
		<div class="modal-score-preview glass">
			<div class="msp-left">
				<span class="msp-label">Computed Total</span>
				<strong class="msp-value">
					{Number(p.score || 0) + Number(c.score || 0) + Number(m.score || 0)}
					<small>/ {totalMarks || 300}</small>
				</strong>
			</div>
			<div class="msp-right">
				<span>Accuracy: <strong>{Math.round(((Number(p.correct||0)+Number(c.correct||0)+Number(m.correct||0)) / Math.max(1, (Number(p.correct||0)+Number(c.correct||0)+Number(m.correct||0)) + (Number(p.incorrect||0)+Number(c.incorrect||0)+Number(m.incorrect||0)))) * 100)}%</strong></span>
				<span>Negative: <strong>-{testCategory === 'CET' ? 0 : (Number(p.incorrect||0)+Number(c.incorrect||0)+Number(m.incorrect||0))}m</strong></span>
			</div>
		</div>
	</div>
	<svelte:fragment slot="footer">
		<button class="text-btn" on:click={() => showModal = false}>Cancel</button>
		<button class="primary-btn" on:click={saveTest} disabled={!name.trim()}>
			{editingTestId ? 'Update Assessment' : 'Save Assessment'}
		</button>
	</svelte:fragment>
</Modal>

<Modal bind:open={showMistakeModal} title="Log a Mistake" width="480px">
	<div class="modal-body-content">
		<div class="form-row">
			<div class="form-group">
				<label for="mistakeSubject">Subject</label>
				<select id="mistakeSubject" bind:value={mistakeSubject}>
					<option value="Physics">Physics</option>
					<option value="Chemistry">Chemistry</option>
					<option value="Maths">Maths</option>
				</select>
			</div>
			<div class="form-group">
				<label for="mistakeType">Error Type</label>
				<select id="mistakeType" bind:value={mistakeType}>
					<option value="Silly">Silly (Calculation/Reading)</option>
					<option value="Formula">Formula (Forgot/Used Wrong)</option>
					<option value="Conceptual">Conceptual (Didn't know)</option>
					<option value="Time">Time (Rushed/Too slow)</option>
				</select>
			</div>
		</div>
		<div class="form-group">
			<label for="mistakeChapter">Chapter (Optional)</label>
			<select id="mistakeChapter" bind:value={mistakeChapter}>
				<option value="">-- None / General --</option>
				{#each availableChapters as ch}
					<option value={ch.name}>{ch.no}. {ch.name}</option>
				{/each}
			</select>
		</div>
		<div class="form-group">
			<label for="mistakeTestName">Test / Paper Name (Optional)</label>
			<input id="mistakeTestName" type="text" bind:value={mistakeTestName} placeholder="e.g. BTest 3" />
		</div>
		<div class="form-group">
			<label for="mistakeDesc">Description & Root Cause</label>
			<textarea id="mistakeDesc" bind:value={description} placeholder="What did you get wrong and why?" rows="3"></textarea>
		</div>
	</div>
	<svelte:fragment slot="footer">
		<button class="text-btn" on:click={() => showMistakeModal = false}>Cancel</button>
		<button class="primary-btn" on:click={saveMistake} disabled={!description.trim()}>Save Mistake</button>
	</svelte:fragment>
</Modal>

<GrillMeModal mistake={grillingMistake} on:close={() => (grillingMistake = null)} />

<style>
	.tests-container { padding: 1.5rem; max-width: 1200px; margin: 0 auto; display: flex; flex-direction: column; gap: 1.75rem; }
	.glass { background: var(--surface-panel); border: 1px solid var(--border-subtle); backdrop-filter: var(--glass-filter); -webkit-backdrop-filter: var(--glass-filter); border-radius: 16px; }
	
	.page-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 1.5rem;
		flex-wrap: wrap;
	}
	.page-header-copy {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}
	.page-eyebrow {
		font-size: 0.72rem;
		font-weight: 750;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		color: var(--accent);
	}
	.page-title {
		font-size: 1.85rem;
		font-weight: 850;
		letter-spacing: -0.03em;
		color: var(--text-primary);
		margin: 0;
	}
	.page-subtitle {
		font-size: 0.88rem;
		color: var(--text-secondary);
		margin: 0;
		max-width: 600px;
		line-height: 1.4;
	}
	.page-header-actions {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		flex-wrap: wrap;
	}
	.paper-sheet-btn {
		background: color-mix(in srgb, var(--accent) 12%, transparent);
		color: var(--accent);
		border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent);
		padding: 0.65rem 1.15rem;
		border-radius: 12px;
		font-weight: 700;
		font-size: 0.86rem;
		display: inline-flex;
		align-items: center;
		gap: 0.45rem;
		cursor: pointer;
		transition: all 0.2s cubic-bezier(0.32, 0.72, 0, 1);
	}
	.paper-sheet-btn:hover {
		background: color-mix(in srgb, var(--accent) 22%, transparent);
		border-color: var(--accent);
		transform: translateY(-1px);
		box-shadow: 0 4px 14px -3px color-mix(in srgb, var(--accent) 30%, transparent);
	}

	.sheet-cta-banner {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1.25rem;
		padding: 1.1rem 1.4rem;
		background: color-mix(in srgb, var(--accent) 8%, var(--surface-panel));
		border: 1px solid color-mix(in srgb, var(--accent) 25%, var(--border-subtle));
		border-radius: 14px;
		margin-bottom: 0.5rem;
		flex-wrap: wrap;
	}
	.cta-left { display: flex; align-items: center; gap: 1rem; flex: 1; min-width: 250px; }
	.cta-icon {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 40px;
		height: 40px;
		border-radius: 12px;
		background: color-mix(in srgb, var(--accent) 18%, transparent);
		color: var(--accent);
		border: 1px solid color-mix(in srgb, var(--accent) 35%, transparent);
		flex-shrink: 0;
	}
	.cta-text b { display: block; font-size: 0.95rem; font-weight: 800; color: var(--text-primary); margin-bottom: 0.15rem; }
	.cta-text p { margin: 0; font-size: 0.8rem; color: var(--text-secondary); line-height: 1.35; }
	.sheet-cta-actions {
		display: inline-flex;
		align-items: center;
		gap: 0.55rem;
		flex-wrap: wrap;
	}
	.btn-sheet-ghost {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.65rem 1rem;
		border-radius: 10px;
		background: var(--surface-subtle);
		color: var(--text-primary);
		border: 1px solid var(--border-subtle);
		font-weight: 750;
		font-size: 0.82rem;
		cursor: pointer;
		transition: border-color 0.16s ease, background 0.16s ease;
		white-space: nowrap;
	}
	.btn-sheet-ghost:hover {
		border-color: color-mix(in srgb, var(--accent) 45%, transparent);
		background: color-mix(in srgb, var(--accent) 10%, var(--surface-subtle));
	}
	.btn-sheet-cta {
		display: inline-flex;
		align-items: center;
		gap: 0.45rem;
		padding: 0.65rem 1.15rem;
		border-radius: 10px;
		background: var(--accent);
		color: var(--accent-contrast, #ffffff);
		border: 1px solid var(--accent);
		font-weight: 750;
		font-size: 0.82rem;
		cursor: pointer;
		transition: all 0.18s ease;
		box-shadow: 0 4px 12px -2px color-mix(in srgb, var(--accent) 40%, transparent);
		white-space: nowrap;
	}
	.btn-sheet-cta:hover { filter: brightness(1.1); transform: translateY(-1px); }
	
	.primary-btn { background: var(--accent); color: var(--accent-contrast, white); border: none; padding: 0.65rem 1.25rem; border-radius: 12px; font-weight: 600; font-size: 0.88rem; display: inline-flex; align-items: center; gap: 0.5rem; cursor: pointer; transition: transform 0.15s ease, box-shadow 0.15s ease; }
	.primary-btn:hover:not(:disabled) { transform: translateY(-1px); box-shadow: 0 4px 12px color-mix(in srgb, var(--accent), transparent 60%); }
	.primary-btn:disabled { opacity: 0.5; cursor: not-allowed; }
	
	.analytics-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 1.25rem; }
	.stat-card { padding: 1.25rem 1.4rem; display: flex; flex-direction: column; gap: 0.5rem; }
	.stat-label { color: var(--text-secondary); font-weight: 700; font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.06em; }
	.stat-row { display: flex; align-items: baseline; gap: 0.75rem; }
	.stat-value { font-size: 2.2rem; font-weight: 850; letter-spacing: -0.03em; color: var(--text-primary); line-height: 1; }
	.stat-badge { font-size: 0.72rem; font-weight: 700; color: var(--accent); background: color-mix(in srgb, var(--accent) 14%, transparent); padding: 0.2rem 0.55rem; border-radius: 99px; }
	.pb-badge { font-size: 0.75rem; font-weight: 750; color: #10b981; background: color-mix(in srgb, #10b981 14%, transparent); border: 1px solid color-mix(in srgb, #10b981 30%, transparent); padding: 0.2rem 0.6rem; border-radius: 99px; }
	.negative-analysis { grid-column: span 2; }
	@media (max-width: 768px) { .negative-analysis { grid-column: span 1; } }
	
	.negative-stats { display: flex; gap: 1.5rem; margin-top: 0.35rem; flex-wrap: wrap; }
	.n-stat { display: flex; flex-direction: column; }
	.n-stat small { color: var(--text-secondary); font-size: 0.72rem; font-weight: 600; margin-bottom: 0.2rem; }
	.n-stat span { font-size: 1.25rem; font-weight: 800; letter-spacing: -0.02em; }
	.acc-val { color: var(--text-primary); }
	.danger span { color: #ef4444; }
	.trend span.positive { color: #10b981; }
	.trend span.negative { color: #ef4444; }

	/* Single Test Baseline Card */
	.single-test-card {
		padding: 1.25rem 1.4rem;
		display: flex;
		flex-direction: column;
		gap: 0.85rem;
		border: 1px solid color-mix(in srgb, var(--accent) 25%, var(--border-subtle));
	}
	.stc-header { display: flex; justify-content: space-between; align-items: center; }
	.stc-title { display: flex; align-items: center; gap: 0.5rem; color: var(--accent); }
	.stc-title h3 { margin: 0; font-size: 1rem; font-weight: 750; color: var(--text-primary); }
	.stc-score-badge { font-size: 0.85rem; font-weight: 750; color: var(--accent); background: color-mix(in srgb, var(--accent) 15%, transparent); padding: 0.25rem 0.65rem; border-radius: 8px; }
	.stc-note { margin: 0; font-size: 0.85rem; color: var(--text-secondary); line-height: 1.4; }
	.stc-sub-bars { display: grid; grid-template-columns: repeat(3, 1fr); gap: 1rem; margin-top: 0.25rem; }
	.stc-bar { display: flex; flex-direction: column; gap: 0.35rem; font-size: 0.8rem; font-weight: 600; color: var(--text-secondary); }
	.stc-bar-name { display: flex; align-items: center; gap: 0.4rem; }
	.stc-meter { width: 100%; height: 6px; border-radius: 99px; background: var(--surface-subtle); overflow: hidden; }
	.stc-fill { height: 100%; border-radius: 99px; transition: width 0.3s ease; }
	.stc-fill.p { background: #38bdf8; }
	.stc-fill.c { background: #34d399; }
	.stc-fill.m { background: #a78bfa; }

	/* Progression Trend Chart */
	.trend-chart-card {
		padding: 1.25rem 1.4rem;
		border-radius: 16px;
		display: flex;
		flex-direction: column;
		gap: 1rem;
		position: relative;
	}
	.chart-header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 1rem;
		flex-wrap: wrap;
	}
	.chart-title-wrap {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		color: var(--accent);
	}
	.chart-title-wrap h3 {
		margin: 0;
		font-size: 0.95rem;
		font-weight: 750;
		color: var(--text-primary);
	}
	.chart-toggles {
		display: flex;
		gap: 0.4rem;
		flex-wrap: wrap;
	}
	.chip-toggle {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.25rem 0.65rem;
		border-radius: 8px;
		font-size: 0.74rem;
		font-weight: 650;
		background: transparent;
		border: 1px solid var(--border-subtle);
		color: var(--text-secondary);
		cursor: pointer;
		transition: all 0.15s ease;
	}
	.chip-dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
	}
	.chip-toggle.total .chip-dot { background: var(--accent); }
	.chip-toggle.potential .chip-dot { background: #ec4899; }
	.chip-toggle.phys .chip-dot { background: #38bdf8; }
	.chip-toggle.chem .chip-dot { background: #34d399; }
	.chip-toggle.math .chip-dot { background: #a78bfa; }
	.chip-toggle.active {
		background: color-mix(in srgb, var(--surface-panel), transparent 20%);
		color: var(--text-primary);
		border-color: currentColor;
	}
	.chip-toggle:hover {
		color: var(--text-primary);
		border-color: var(--accent);
	}

	.svg-container {
		position: relative;
		width: 100%;
		height: 220px;
		overflow: visible;
	}
	.progression-svg {
		width: 100%;
		height: 100%;
		overflow: visible;
	}
	.grid-line {
		stroke: var(--border-subtle);
		stroke-dasharray: 3 4;
		stroke-width: 0.9;
		opacity: 0.65;
	}
	.axis-label {
		fill: var(--text-secondary);
		font-size: 10px;
		font-weight: 600;
		font-family: inherit;
	}
	.chart-path {
		fill: none;
		stroke-width: 2.2;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.chart-path.total-path { stroke: var(--accent); stroke-width: 2.8; filter: drop-shadow(0 2px 8px color-mix(in srgb, var(--accent), transparent 60%)); }
	.chart-path.potential-path { stroke: #ec4899; stroke-width: 2.2; opacity: 0.85; }
	.chart-path.phys-path { stroke: #38bdf8; opacity: 0.85; }
	.chart-path.chem-path { stroke: #34d399; opacity: 0.85; }
	.chart-path.math-path { stroke: #a78bfa; opacity: 0.85; }

	.chart-dot {
		fill: var(--surface-panel);
		stroke-width: 2.5;
		transition: r 0.15s ease;
	}
	.chart-dot.total-dot { stroke: var(--accent); }

	.hover-guide-line {
		stroke: var(--accent);
		stroke-width: 1.2;
		stroke-dasharray: 2 3;
		opacity: 0.6;
	}
	.hit-rect { cursor: crosshair; }

	.chart-tooltip {
		position: absolute;
		top: 15px;
		padding: 0.6rem 0.85rem;
		border-radius: 12px;
		pointer-events: none;
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		z-index: 10;
		min-width: 160px;
		border: 1px solid var(--border-subtle);
		background: color-mix(in srgb, var(--surface-panel), rgba(15, 18, 28, 0.94) 70%);
		box-shadow: 0 10px 25px rgba(0, 0, 0, 0.25);
		transition: left 0.1s ease;
	}
	.tip-head {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 0.5rem;
		font-size: 0.82rem;
		border-bottom: 1px solid var(--border-subtle);
		padding-bottom: 0.25rem;
	}
	.tip-head b { color: var(--text-primary); }
	.tip-head small { color: var(--text-secondary); font-size: 0.7rem; }
	.tip-row { display: flex; justify-content: space-between; font-size: 0.78rem; color: var(--text-secondary); }
	.tip-row b { color: var(--text-primary); }
	.tip-subjects { display: flex; gap: 0.35rem; margin-top: 0.2rem; }
	.tip-subjects .sub-pill { font-size: 0.68rem; font-weight: 700; padding: 0.1rem 0.35rem; border-radius: 4px; }
	.tip-subjects .sub-pill.p { color: #38bdf8; background: rgba(56, 189, 248, 0.15); }
	.tip-subjects .sub-pill.c { color: #34d399; background: rgba(52, 211, 153, 0.15); }
	.tip-subjects .sub-pill.m { color: #a78bfa; background: rgba(167, 139, 250, 0.15); }

	/* Tests List */
	.tests-list { display: flex; flex-direction: column; gap: 1rem; }
	.tests-list-header { display: flex; justify-content: space-between; align-items: center; }
	.tests-list-header h2 { margin: 0; font-size: 1.25rem; font-weight: 800; color: var(--text-primary); }
	.tests-count-badge { font-size: 0.78rem; font-weight: 600; color: var(--text-secondary); }

	/* Test Diagnostics */
	.diagnostics-card { border-radius: 16px; padding: 0.85rem 1.1rem; display: grid; gap: 0.75rem; }
	.diag-head {
		display: flex; align-items: center; justify-content: space-between; gap: 0.75rem;
		width: 100%; padding: 0; border: 0; background: transparent; color: inherit;
		cursor: pointer; text-align: left; font-family: inherit;
	}
	.diag-head-title { display: flex; align-items: center; gap: 0.6rem; color: var(--accent); }
	.diag-head-title h3 { margin: 0; font-size: 0.95rem; font-weight: 800; color: var(--text-primary); }
	.diag-head-title p { margin: 0.1rem 0 0; font-size: 0.72rem; color: var(--text-secondary); }
	.diag-head-meta { display: flex; align-items: center; gap: 0.55rem; }
	.parity-chip {
		font-size: 0.68rem; font-weight: 750; padding: 0.18rem 0.5rem; border-radius: 99px;
		color: var(--success); background: color-mix(in srgb, var(--success) 14%, transparent);
		border: 1px solid color-mix(in srgb, var(--success) 30%, transparent);
	}
	.parity-chip.skewed {
		color: var(--warning); background: color-mix(in srgb, var(--warning) 14%, transparent);
		border-color: color-mix(in srgb, var(--warning) 30%, transparent);
	}
	.diag-chevron { display: inline-flex; color: var(--text-secondary); transition: transform 0.18s ease; }
	.diag-chevron.open { transform: rotate(180deg); }
	.diag-body { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 1rem; padding-top: 0.35rem; border-top: 1px solid var(--border-subtle); }
	.diag-block { display: grid; gap: 0.45rem; align-content: start; }
	.diag-label { font-size: 0.62rem; font-weight: 800; letter-spacing: 0.07em; color: var(--text-secondary); }
	.diag-split-bar { display: flex; height: 10px; border-radius: 99px; overflow: hidden; background: var(--surface-subtle); }
	.diag-seg { height: 100%; transition: width 0.25s ease; }
	.diag-split-legend { display: flex; flex-wrap: wrap; gap: 0.7rem; font-size: 0.7rem; color: var(--text-secondary); }
	.diag-split-legend span { display: inline-flex; align-items: center; gap: 0.3rem; }
	.diag-split-legend i { width: 7px; height: 7px; border-radius: 99px; display: inline-block; }
	.diag-alert, .diag-ok { display: flex; gap: 0.4rem; align-items: flex-start; margin: 0; font-size: 0.75rem; line-height: 1.4; color: var(--text-secondary); }
	.diag-alert { color: var(--danger); }
	.diag-alert b { color: var(--text-primary); }
	.diag-ile { margin-left: 0.25rem; color: var(--text-secondary); }
	.diag-ok { color: var(--success); }
	.diag-trend-row { display: flex; align-items: center; gap: 0.75rem; }
	.mot-spark { width: 120px; height: 32px; flex: 0 0 auto; overflow: visible; }
	.mot-baseline { stroke: var(--border-subtle); stroke-width: 1; }
	.mot-line { fill: none; stroke: var(--accent); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
	.mot-stats { display: grid; gap: 0.15rem; }
	.mot-badge {
		width: fit-content; font-size: 0.64rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em;
		padding: 0.12rem 0.45rem; border-radius: 99px;
		color: var(--text-secondary); background: var(--surface-subtle);
	}
	.mot-badge.improving { color: var(--success); background: color-mix(in srgb, var(--success) 14%, transparent); }
	.mot-badge.declining { color: var(--danger); background: color-mix(in srgb, var(--danger) 14%, transparent); }
	.mot-stats small { font-size: 0.7rem; color: var(--text-secondary); }
	.mot-stats small b { color: var(--text-primary); }
	
	.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 1.25rem; }
	.test-card { padding: 1.25rem 1.4rem; display: flex; flex-direction: column; gap: 0.85rem; border-radius: 16px; transition: transform 0.2s, box-shadow 0.2s; }
	.test-card:hover { transform: translateY(-2px); box-shadow: var(--shadow-card); }
	.test-header { display: flex; justify-content: space-between; align-items: flex-start; }
	.test-header h3 { margin: 0; font-size: 1.05rem; font-weight: 750; color: var(--text-primary); }
	.test-actions { display: flex; gap: 0.35rem; }
	.icon-btn { background: transparent; border: none; color: var(--text-secondary); cursor: pointer; padding: 0.3rem; border-radius: 6px; display: inline-flex; align-items: center; justify-content: center; }
	.icon-btn:hover { background: var(--surface-subtle); color: var(--text-primary); }
	.icon-btn.danger:hover { color: #ff4d4f; background: color-mix(in srgb, #ff4d4f, transparent 90%); }
	
	.test-meta { display: flex; justify-content: space-between; align-items: center; color: var(--text-secondary); font-size: 0.85rem; }
	.score-badge { background: color-mix(in srgb, var(--accent) 15%, transparent); color: var(--accent); padding: 0.25rem 0.75rem; border-radius: 999px; font-weight: 800; font-size: 0.88rem; }
	.test-stats { display: flex; gap: 1rem; font-size: 0.85rem; font-weight: 650; }
	.correct { color: #10b981; }
	.incorrect { color: #ef4444; }
	.unattempted { color: var(--text-secondary); font-size: 0.78rem; }

	.score-stacked-bar {
		display: flex;
		height: 6px;
		border-radius: 99px;
		overflow: hidden;
		background: var(--surface-subtle);
		gap: 2px;
	}
	.score-stacked-bar .bar-seg {
		height: 100%;
		transition: width 0.3s ease;
	}
	.score-stacked-bar .bar-seg.p { background: #4da3ff; }
	.score-stacked-bar .bar-seg.c { background: #ff8a3d; }
	.score-stacked-bar .bar-seg.m { background: #ff5c8a; }
	
	.subject-breakdown {
		border-top: 1px solid var(--border-subtle);
		padding-top: 0.75rem;
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		font-size: 0.82rem;
		color: var(--text-secondary);
	}
	.sub-perf-row {
		display: flex;
		justify-content: space-between;
		align-items: center;
	}
	.sub-name {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		font-weight: 600;
	}
	.sub-dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		display: inline-block;
	}
	.sub-score strong { color: var(--text-primary); }
	.sub-ci { font-size: 0.72rem; color: var(--text-secondary); margin-left: 0.2rem; }

	.test-footer-actions {
		display: flex;
		justify-content: space-between;
		align-items: center;
		border-top: 1px solid var(--border-subtle);
		padding-top: 0.75rem;
		margin-top: 0.25rem;
	}
	.btn-log-error-pill {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.3rem 0.7rem;
		border-radius: 8px;
		font-size: 0.76rem;
		font-weight: 700;
		background: color-mix(in srgb, #ef4444 10%, transparent);
		color: #ef4444;
		border: 1px solid color-mix(in srgb, #ef4444 30%, transparent);
		cursor: pointer;
		transition: all 0.15s ease;
	}
	.btn-log-error-pill:hover {
		background: color-mix(in srgb, #ef4444 20%, transparent);
		transform: translateY(-1px);
	}
	.test-pct-tag {
		font-size: 0.75rem;
		font-weight: 700;
		color: var(--text-secondary);
	}
	
	.empty-state {
		grid-column: 1 / -1;
		padding: 3.5rem 2rem;
		text-align: center;
		color: var(--text-secondary);
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.85rem;
	}
	.empty-state-icon {
		width: 52px;
		height: 52px;
		border-radius: 14px;
		display: flex;
		align-items: center;
		justify-content: center;
		background: color-mix(in srgb, var(--accent) 15%, transparent);
		color: var(--accent);
		margin-bottom: 0.25rem;
	}
	.empty-state-title {
		margin: 0;
		font-size: 1.15rem;
		font-weight: 800;
		color: var(--text-primary);
	}
	.empty-state-desc {
		margin: 0;
		font-size: 0.88rem;
		color: var(--text-secondary);
		max-width: 440px;
		line-height: 1.45;
	}
	.empty-state-actions {
		display: flex;
		gap: 0.75rem;
		margin-top: 0.5rem;
		flex-wrap: wrap;
		justify-content: center;
	}
	.sample-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.65rem 1.15rem;
		border-radius: 12px;
		background: var(--surface-subtle);
		border: 1px solid var(--border-subtle);
		color: var(--text-primary);
		font-size: 0.85rem;
		font-weight: 650;
		cursor: pointer;
		transition: all 0.15s ease;
	}
	.sample-btn:hover {
		border-color: var(--accent);
		color: var(--accent);
		transform: translateY(-1px);
	}
	
	/* Modal Form Styles */
	.modal-body-content { display: flex; flex-direction: column; gap: 1.15rem; }
	.form-group { display: flex; flex-direction: column; gap: 0.4rem; }
	.form-row { display: grid; grid-template-columns: 1fr 1fr; gap: 0.85rem; }
	label { font-size: 0.82rem; font-weight: 700; color: var(--text-secondary); text-transform: uppercase; letter-spacing: 0.04em; }
	
	.preset-pills { display: flex; gap: 0.4rem; flex-wrap: wrap; }
	.preset-pill {
		padding: 0.35rem 0.75rem;
		border-radius: 8px;
		font-size: 0.78rem;
		font-weight: 700;
		background: var(--surface-subtle);
		border: 1px solid var(--border-subtle);
		color: var(--text-secondary);
		cursor: pointer;
		transition: all 0.15s ease;
	}
	.preset-pill:hover { border-color: var(--accent); color: var(--accent); }
	.preset-pill.active {
		background: color-mix(in srgb, var(--accent) 18%, transparent);
		border-color: var(--accent);
		color: var(--accent);
	}

	input[type="text"], input[type="date"], input[type="number"] {
		background: var(--surface-subtle);
		border: 1px solid var(--border-subtle);
		color: var(--text-primary);
		padding: 0.55rem 0.75rem;
		border-radius: 8px;
		font-family: inherit;
		font-size: 0.9rem;
	}
	input:focus { border-color: var(--accent); outline: none; }

	.subjects-input { margin-top: 0.25rem; }
	.sub-header-bar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.65rem; }
	.sub-header-bar h3 { font-size: 0.95rem; margin: 0; color: var(--text-primary); font-weight: 750; }
	.auto-calc-label {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		font-size: 0.74rem;
		text-transform: none;
		letter-spacing: normal;
		font-weight: 600;
		color: var(--accent);
		cursor: pointer;
	}
	.sub-row { display: grid; grid-template-columns: 85px minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr); gap: 0.45rem; align-items: center; margin-bottom: 0.55rem; width: 100%; }
	.sub-row input { min-width: 0; width: 100%; padding: 0.45rem; font-size: 0.85rem; border-radius: 6px; border: 1px solid var(--border-subtle); background: var(--surface-subtle); color: var(--text-primary); text-align: center; }
	.sub-row strong { color: var(--text-secondary); font-size: 0.85rem; overflow: hidden; text-overflow: ellipsis; }
	.col-label { font-size: 0.65rem; color: var(--text-secondary); font-weight: 750; text-transform: uppercase; letter-spacing: 0.05em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-align: center; }
	.correct-label { color: #10b981; }
	.incorrect-label { color: #ef4444; }

	.modal-score-preview {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 0.75rem 1rem;
		border-radius: 12px;
		border: 1px solid color-mix(in srgb, var(--accent) 25%, var(--border-subtle));
		background: color-mix(in srgb, var(--accent) 8%, var(--surface-panel));
	}
	.msp-left { display: flex; flex-direction: column; }
	.msp-label { font-size: 0.7rem; font-weight: 700; text-transform: uppercase; color: var(--text-secondary); }
	.msp-value { font-size: 1.25rem; font-weight: 850; color: var(--accent); }
	.msp-value small { font-size: 0.85rem; color: var(--text-secondary); font-weight: 600; }
	.msp-right { display: flex; flex-direction: column; align-items: flex-end; font-size: 0.78rem; color: var(--text-secondary); gap: 0.15rem; }
	.msp-right strong { color: var(--text-primary); }
	
	.text-btn { background: transparent; border: none; color: var(--text-secondary); font-weight: 600; cursor: pointer; padding: 0.5rem 1rem; border-radius: 8px; }
	.text-btn:hover { background: var(--surface-subtle); color: var(--text-primary); }

	/* MISTAKES SPECIFIC */
	.filters { padding: 1rem 1.4rem; display: flex; gap: 1.25rem; flex-wrap: wrap; align-items: flex-end; }
	.filter-group { display: flex; flex-direction: column; gap: 0.35rem; }
	.filter-group.search-group { flex: 1; min-width: 200px; }
	.filter-group label { font-size: 0.75rem; font-weight: 700; color: var(--text-secondary); text-transform: uppercase; letter-spacing: 0.05em; }
	.search-input-wrap {
		position: relative;
		display: flex;
		align-items: center;
	}
	.search-input-wrap :global(svg) {
		position: absolute;
		left: 0.75rem;
		color: var(--text-secondary);
		pointer-events: none;
	}
	.search-input-wrap input {
		width: 100%;
		padding-left: 2.25rem;
		padding-right: 1.85rem;
	}
	.clear-search-btn {
		position: absolute;
		right: 0.65rem;
		background: transparent;
		border: none;
		color: var(--text-secondary);
		cursor: pointer;
		font-size: 0.75rem;
	}
	select { background: var(--surface-subtle); border: 1px solid var(--border-subtle); color: var(--text-primary); padding: 0.55rem 0.95rem; border-radius: 8px; font-family: inherit; font-size: 0.9rem; }
	select:focus { outline: none; border-color: var(--accent); }

	.mistake-card { padding: 1.35rem; display: flex; flex-direction: column; gap: 0.85rem; transition: transform 0.2s, box-shadow 0.2s; border-radius: 16px; }
	.mistake-card:hover { transform: translateY(-2px); box-shadow: var(--shadow-card); }
	.mistake-card.is-resolved {
		opacity: 0.82;
		border-color: color-mix(in srgb, #10b981 30%, var(--border-subtle));
	}
	.card-header { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
	.card-actions-cluster { display: inline-flex; align-items: center; gap: 0.35rem; margin-left: auto; }
	.master-pill-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		padding: 0.2rem 0.55rem;
		border-radius: 99px;
		font-size: 0.7rem;
		font-weight: 700;
		background: var(--surface-subtle);
		border: 1px solid var(--border-subtle);
		color: var(--text-secondary);
		cursor: pointer;
		transition: all 0.15s ease;
	}
	.master-pill-btn:hover {
		background: color-mix(in srgb, #eab308 15%, transparent);
		border-color: #eab308;
		color: #eab308;
	}
	.master-pill-btn.mastered {
		background: color-mix(in srgb, #10b981 18%, transparent);
		border-color: #10b981;
		color: #10b981;
	}
	.badge { padding: 0.25rem 0.6rem; border-radius: 6px; font-size: 0.75rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; }
	.badge.physics { background: color-mix(in srgb, #3b82f6, transparent 80%); color: #60a5fa; }
	.badge.chemistry { background: color-mix(in srgb, #f59e0b, transparent 80%); color: #fbbf24; }
	.badge.maths { background: color-mix(in srgb, #ef4444, transparent 80%); color: #f87171; }
	.badge.chapter { background: color-mix(in srgb, var(--accent) 12%, var(--surface-subtle)); color: var(--accent); font-size: 0.72rem; text-transform: none; max-width: 140px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.badge.type { background: var(--surface-subtle); color: var(--text-secondary); margin-right: auto; }
	.card-body p { margin: 0; color: var(--text-primary); font-size: 0.95rem; line-height: 1.5; white-space: pre-wrap; }
	.card-footer { display: flex; justify-content: space-between; align-items: center; border-top: 1px solid var(--border-subtle); padding-top: 0.75rem; color: var(--text-secondary); font-size: 0.8rem; }
	.card-footer span { display: flex; align-items: center; gap: 0.4rem; }

	.mobile-name { display: none; }
	.desktop-name { display: inline; }

	textarea { background: var(--surface-subtle); border: 1px solid var(--border-subtle); color: var(--text-primary); padding: 0.75rem; border-radius: 8px; font-family: inherit; font-size: 0.95rem; resize: vertical; }
	textarea:focus { outline: none; border-color: var(--accent); }

	@media (max-width: 768px) {
		.mobile-name { display: inline; }
		.desktop-name { display: none; }
		.tests-container {
			padding: 0.75rem 0.75rem calc(84px + env(safe-area-inset-bottom, 16px));
			gap: 1.15rem;
			max-width: 100vw;
			overflow-x: hidden;
		}
		.page-header {
			flex-direction: column;
			align-items: stretch;
			gap: 0.85rem;
			width: 100%;
		}
		.page-header-copy {
			width: 100%;
		}
		.page-title {
			font-size: 1.6rem;
		}
		.page-subtitle {
			font-size: 0.82rem;
		}
		.page-header-actions {
			width: 100%;
			display: grid;
			grid-template-columns: 1fr 1fr;
			gap: 0.55rem;
		}
		.view-segmented {
			grid-column: 1 / -1;
			width: 100% !important;
			display: flex !important;
		}
		.view-segmented button {
			flex: 1 !important;
			text-align: center;
			justify-content: center;
			padding: 0.55rem 0.5rem !important;
			font-size: 0.84rem !important;
		}
		.paper-sheet-btn {
			grid-column: 1;
			width: 100%;
			justify-content: center;
			min-height: 44px;
			font-size: 0.82rem;
			padding: 0.55rem 0.5rem;
			white-space: nowrap;
		}
		.primary-btn {
			grid-column: 2;
			width: 100%;
			justify-content: center;
			min-height: 44px;
			font-size: 0.84rem;
			padding: 0.55rem 0.5rem;
		}
		.category-tabs {
			width: 100% !important;
			display: flex !important;
		}
		.category-tabs button {
			flex: 1 !important;
			text-align: center;
			justify-content: center;
			padding: 0.5rem 0.25rem !important;
			font-size: 0.82rem !important;
		}
		.analytics-grid {
			grid-template-columns: 1fr 1fr;
			gap: 0.65rem;
		}
		.analytics-grid .stat-card {
			padding: 0.95rem 1rem;
		}
		.stat-value {
			font-size: 1.85rem;
		}
		.negative-analysis {
			grid-column: 1 / -1 !important;
		}
		.negative-stats {
			display: grid;
			grid-template-columns: 1fr 1fr;
			gap: 0.65rem 0.85rem;
			margin-top: 0.35rem;
		}
		.n-stat small {
			font-size: 0.68rem;
		}
		.n-stat span {
			font-size: 1.1rem;
		}
		.single-test-card {
			padding: 1rem 0.9rem;
		}
		.stc-header {
			flex-wrap: wrap;
			gap: 0.45rem;
		}
		.stc-sub-bars {
			grid-template-columns: 1fr;
			gap: 0.5rem;
		}
		.trend-chart-card {
			padding: 1rem 0.85rem;
		}
		.chart-header {
			flex-direction: column;
			align-items: flex-start;
			gap: 0.65rem;
		}
		.chart-toggles {
			width: 100%;
			display: flex;
			gap: 0.35rem;
			overflow-x: auto;
			padding-bottom: 0.25rem;
			-webkit-overflow-scrolling: touch;
			scrollbar-width: none;
		}
		.chart-toggles::-webkit-scrollbar {
			display: none;
		}
		.chip-toggle {
			flex-shrink: 0;
			white-space: nowrap;
		}
		.svg-container {
			height: 180px;
		}
		.sheet-cta-banner {
			flex-direction: column;
			align-items: stretch;
			gap: 0.85rem;
			padding: 1rem;
		}
		.cta-left {
			min-width: 0;
			width: 100%;
			gap: 0.75rem;
		}
		.sheet-cta-actions {
			width: 100%;
			flex-direction: column;
		}
		.btn-sheet-ghost,
		.btn-sheet-cta {
			width: 100%;
			justify-content: center;
			min-height: 42px;
		}
		.grid {
			grid-template-columns: 1fr;
			gap: 0.85rem;
		}
		.test-card {
			padding: 1rem;
			gap: 0.75rem;
		}
		.test-header h3 {
			font-size: 1rem;
		}
		.test-actions .icon-btn {
			min-width: 38px;
			min-height: 38px;
			padding: 0.45rem;
		}
		.form-row {
			grid-template-columns: 1fr;
			gap: 0.75rem;
		}
		.preset-pills {
			display: grid;
			grid-template-columns: 1fr 1fr;
			gap: 0.4rem;
		}
		.preset-pill {
			text-align: center;
			justify-content: center;
			min-height: 40px;
			display: flex;
			align-items: center;
			padding: 0.4rem 0.5rem;
			font-size: 0.78rem;
		}
		.preset-pill:last-child:nth-child(odd) {
			grid-column: 1 / -1;
		}
		.sub-row {
			grid-template-columns: 46px minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr);
			gap: 0.35rem;
		}
		.sub-name-cell {
			font-size: 0.75rem;
			padding: 0.25rem 0.2rem;
			border-radius: 6px;
			text-align: center;
			display: inline-flex;
			align-items: center;
			justify-content: center;
		}
		.sub-name-cell.phy { background: rgba(56, 189, 248, 0.15); color: #38bdf8 !important; }
		.sub-name-cell.chem { background: rgba(52, 211, 153, 0.15); color: #34d399 !important; }
		.sub-name-cell.math { background: rgba(167, 139, 250, 0.15); color: #a78bfa !important; }
		.sub-row input {
			padding: 0.5rem 0.25rem;
			font-size: 16px !important;
			height: 42px;
			border-radius: 8px;
		}
		input[type="text"], input[type="date"], input[type="number"], select, textarea {
			font-size: 16px !important;
			min-height: 42px;
		}
		.filters {
			flex-direction: column;
			gap: 0.75rem;
			padding: 1rem 0.9rem;
		}
		.filter-group {
			width: 100%;
		}
		.mistake-card {
			padding: 1rem;
		}
		.card-header {
			gap: 0.4rem;
		}
		.card-actions-cluster {
			width: 100%;
			justify-content: flex-end;
			margin-top: 0.25rem;
		}
		.card-actions-cluster .icon-btn {
			min-width: 36px;
			min-height: 36px;
			padding: 0.4rem;
		}
		.modal-score-preview {
			flex-direction: column;
			align-items: flex-start;
			gap: 0.5rem;
			padding: 0.75rem 0.9rem;
		}
		.msp-right {
			align-items: flex-start;
		}
	}

	@media (max-width: 480px) {
		.subjects-input {
			overflow-x: auto;
			-webkit-overflow-scrolling: touch;
		}
		.sub-row input {
			min-width: 64px;
		}
	}

	@media (max-width: 380px) {
		.sub-row.header-row {
			display: none;
		}
		.sub-row {
			grid-template-columns: repeat(2, minmax(64px, 1fr));
			gap: 0.45rem;
			padding: 0.6rem;
			border: 1px solid var(--border-subtle);
			border-radius: 10px;
			background: var(--surface-subtle);
		}
		.sub-row .sub-name-cell {
			grid-column: 1 / -1;
			justify-self: start;
			display: inline-flex;
			width: auto;
			min-height: 0;
			padding: 0.15rem 0.5rem;
			text-align: left;
			font-size: 0.8rem;
		}
		.sub-row input {
			min-width: 64px;
			height: 42px;
		}
	}
</style>
