import { askGemini } from '$lib/services/gemini';
import { SEASON_START_ELO } from '$lib/state/gamification';
import type { TodoItem } from '$lib/types/tracker';

export async function triageTodos(
    todos: TodoItem[],
    elo: Record<string, number>,
    academicConstraints: string = ''
): Promise<Record<string, 'High ROI' | 'Time Trap' | 'Normal' | 'Core'>> {
    const prompt = `
You are an elite JEE Mentor AI. The student has requested an "AI Smart Triage" of their To-Do list based on game theory and their current Elo ratings.
${academicConstraints}
Current Elo Ratings (Scale: ${SEASON_START_ELO} = Starting/Bronze, 500–800 = Silver, 800–1200 = Gold, 1200+ = Diamond/Elite, 1600+ = Grandmaster):
Physics: ${elo.P ?? SEASON_START_ELO}
Chemistry: ${elo.C ?? SEASON_START_ELO}
Maths: ${elo.M ?? SEASON_START_ELO}

Here are their pending tasks (ID and Title):
${todos.map(t => `- [${t.id}] ${t.title}`).join('\n')}

For each task, categorize it into exactly ONE of the following:
1. "High ROI": Task involves a weak subject/topic or tickmarked active chapter where they can gain a lot of marks quickly.
2. "Time Trap": Task involves a topic they are already very strong in (high Elo) but might be wasting time over-practicing.
3. "Core": Essential maintenance tasks or highly important fundamentals within their active grade level.
4. "Normal": Standard tasks that don't fit the extremes.

Respond ONLY with a valid JSON object mapping the Task ID to the category string. No markdown, no explanation.
Example:
{
  "task-123": "High ROI",
  "task-456": "Time Trap"
}
`;

    try {
        const result = await askGemini(prompt);
        const match = result.match(/\{[\s\S]*\}/);
        const cleaned = match ? match[0] : result.replace(/```json/g, '').replace(/```/g, '').trim();
        const parsed = JSON.parse(cleaned);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
        const allowed = new Set(['High ROI', 'Time Trap', 'Normal', 'Core']);
        const clean: Record<string, 'High ROI' | 'Time Trap' | 'Normal' | 'Core'> = {};
        for (const [id, category] of Object.entries(parsed)) {
            if (typeof category !== 'string') continue;
            const trimmed = category.trim();
            if (allowed.has(trimmed)) clean[id] = trimmed as 'High ROI' | 'Time Trap' | 'Normal' | 'Core';
        }
        return clean;
    } catch (e) {
        console.error("AI Triage failed:", e);
        return {};
    }
}

export async function getMicroChallenge(
    subjectName: string,
    chapterName: string,
    academicConstraints: string = ''
): Promise<string> {
    const prompt = `
Generate a single, one-sentence "micro-challenge" question for a JEE student about the chapter "${chapterName}" in "${subjectName}".
${academicConstraints}
The question must test a core formula, property, or concept strictly aligned with their academic grade level. 
DO NOT include the answer. 
DO NOT use markdown formatting, just plain text or standard math notation.
Keep it under 15 words.
Example: What is the condition for resonance in an LCR circuit?
`;
    try {
        const result = await askGemini(prompt);
        return result.trim();
    } catch (e) {
        return "Failed to load challenge.";
    }
}
