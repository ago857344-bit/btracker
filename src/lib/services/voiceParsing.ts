import { askGemini } from '$lib/services/gemini';

export async function parseVoiceLog(transcript: string): Promise<{ minutes: number; subject: string; chapter: string } | null> {
    const prompt = `
Extract the study session details from this voice transcript: "${transcript}"

Return exactly a JSON object (no markdown) with:
- "minutes": number of minutes (convert hours to minutes if needed).
- "subject": "P" (Physics), "C" (Chemistry), or "M" (Maths). Guess based on context if not explicit.
- "chapter": The chapter number or name (just the number if possible, e.g. "3" or "Rotational Motion"). If not mentioned, return "".

Example response:
{"minutes": 45, "subject": "P", "chapter": "3"}
`;
    try {
        const res = await askGemini(prompt);
        const match = res.match(/\{[\s\S]*\}/);
        const cleaned = match ? match[0] : res.replace(/```json/g, '').replace(/```/g, '').trim();
        const parsed = JSON.parse(cleaned);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
        return {
            minutes: Math.max(0, Number(parsed.minutes) || 0),
            subject: typeof parsed.subject === 'string' ? parsed.subject : 'P',
            chapter: typeof parsed.chapter === 'string' ? parsed.chapter : String(parsed.chapter ?? '')
        };
    } catch (e) {
        console.error("Voice parse failed:", e);
        return null;
    }
}
