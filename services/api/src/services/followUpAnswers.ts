export type FollowUpAnswer = { id: string; question: string; answer: string };

/** Answers arrive as JSON text beside the photo. Returns null when they are not usable. */
export function parseFollowUpAnswers(text: unknown): FollowUpAnswer[] | null {
  if (text === undefined || text === '') return [];
  if (typeof text !== 'string' || text.length > 4000) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return null; }
  if (!Array.isArray(parsed) || parsed.length > 5) return null;
  const short = (value: unknown, max: number) => typeof value === 'string' && value.trim() && value.trim().length <= max ? value.trim() : null;
  const answers = parsed.map((item) => ({ id: short(item?.id, 60), question: short(item?.question, 240), answer: short(item?.answer, 240) }));
  return answers.every((item) => item.id && item.question && item.answer) ? answers as FollowUpAnswer[] : null;
}
