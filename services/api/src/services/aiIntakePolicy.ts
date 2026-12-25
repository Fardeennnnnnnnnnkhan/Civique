export const AI_INTAKE_SCHEMA_VERSION = 'm13-v2';
export const DEFAULT_AI_MODEL_REGISTRY = ['qwen/qwen3.8-27b'] as const;

export type AiModelDescriptor = {
  provider: 'groq' | 'local' | 'unavailable';
  model: string;
  schemaVersion: string;
  status: 'ACTIVE' | 'DEGRADED' | 'NOT_CONFIGURED';
  advisoryOnly: true;
};

export type AdaptiveQuestion = {
  id: string;
  prompt: string;
  input: 'BOOLEAN' | 'CHOICE' | 'TEXT';
  options?: string[];
  required: boolean;
  reason: string;
};

export type CivicVisionDecision = 'ACCEPT' | 'REJECT' | 'REVIEW_REQUIRED';
export type CivicRelevanceStatus = 'CIVIC_ISSUE_VISIBLE' | 'NO_CIVIC_ISSUE_VISIBLE' | 'AMBIGUOUS';

export function normalizeAiQuestions(value: unknown, decision: CivicVisionDecision): AdaptiveQuestion[] {
  if (decision === 'REJECT' || !Array.isArray(value)) return [];
  return value.filter((question): question is Record<string, unknown> => Boolean(question && typeof question === 'object'))
    .slice(0, 5)
    .map((question, index) => ({
      id: typeof question.id === 'string' && question.id.trim() ? question.id.trim() : `image_question_${index + 1}`,
      prompt: typeof question.prompt === 'string' ? question.prompt.trim() : '',
      input: (question.input === 'BOOLEAN' || question.input === 'CHOICE' || question.input === 'TEXT' ? question.input : 'TEXT') as AdaptiveQuestion['input'],
      options: Array.isArray(question.options) ? question.options.filter((option): option is string => typeof option === 'string').slice(0, 3) : undefined,
      required: question.required === true,
      reason: typeof question.reason === 'string' ? question.reason.trim() : 'It helps officials decide what to do first.',
    }))
    // Longer texts would be refused when the answers come back with the report.
    .filter((question, index, all) => question.prompt.length >= 10 && question.prompt.length <= 240 && question.id.length <= 60 && question.options?.length === 3 && question.options.every((option) => option.trim() && option.length <= 240) && all.findIndex((other) => other.id === question.id) === index)
    .map((question) => ({ ...question, input: 'CHOICE' as const }));
}

export function evaluateModelCanary(model: AiModelDescriptor): { passed: boolean; checks: string[] } {
  const checks: string[] = [];
  if (model.advisoryOnly === true) checks.push('ADVISORY_ONLY');
  if (model.schemaVersion === AI_INTAKE_SCHEMA_VERSION) checks.push('SCHEMA_COMPATIBLE');
  if (model.status === 'ACTIVE') checks.push('PROVIDER_CONFIGURED');
  return { passed: checks.includes('ADVISORY_ONLY') && checks.includes('SCHEMA_COMPATIBLE') && model.status !== 'DEGRADED', checks };
}

export function getActiveAiModel(): AiModelDescriptor {
  const apiKey = Boolean(process.env.GROQ_API_KEY);
  const configuredModel = process.env.GROQ_MODEL?.trim() || 'qwen/qwen3.8-27b';
  const allowed = new Set((process.env.CIVIQUE_ALLOWED_AI_MODELS || DEFAULT_AI_MODEL_REGISTRY.join(',')).split(',').map((model) => model.trim()).filter(Boolean));
  const compatible = allowed.has(configuredModel);
  return {
    provider: apiKey ? 'groq' : 'unavailable',
    model: configuredModel,
    schemaVersion: AI_INTAKE_SCHEMA_VERSION,
    status: !apiKey ? 'NOT_CONFIGURED' : compatible ? 'ACTIVE' : 'DEGRADED',
    advisoryOnly: true,
  };
}

const HOW_LONG = { id: 'duration', prompt: 'How long has it been like this?', options: ['Since today', 'A few days', 'A week or more'], reason: 'Shows how fast a team is needed.' };
const DANGER = { id: 'traffic_hazard', prompt: 'Is anyone at risk right now?', options: ['No', 'Traffic has to swerve', 'Someone was hurt'], reason: 'Shows whether the place is dangerous.' };
const BLOCKED = { id: 'obstruction', prompt: 'What does it block?', options: ['Nothing', 'Part of the road or footpath', 'All of it'], reason: 'Shows how many people it affects.' };
const WHO = { id: 'affected_people', prompt: 'Who does it affect?', options: ['One house or shop', 'One street', 'A busy place with many people'], reason: 'Helps officials decide what to do first.' };
/** The web app translates these by id, so keep the ids and the order of the options. */
const QUESTIONS: Record<string, Array<Omit<AdaptiveQuestion, 'input' | 'required'>>> = {
  POTHOLE: [{ id: 'size', prompt: 'How big is it?', options: ['Smaller than a plate', 'About a car tyre', 'Bigger than that'], reason: 'Helps the team bring the right material.' }, DANGER, HOW_LONG, BLOCKED, WHO],
  TRAFFIC_SIGN: [{ id: 'sign_state', prompt: 'What is wrong with it?', options: ['Not working or missing', 'Broken or bent', 'Hidden from view'], reason: 'Helps the team bring the right parts.' }, DANGER, HOW_LONG, WHO],
  GARBAGE: [{ id: 'waste_place', prompt: 'Where is the waste?', options: ['On the road', 'On a footpath or at an entrance', 'In a drain or water'], reason: 'Shows which team and vehicle can reach it.' }, BLOCKED, HOW_LONG, WHO],
  WATER_LEAK: [{ id: 'water_flow', prompt: 'How much water is coming out?', options: ['It drips', 'It runs slowly', 'It gushes'], reason: 'Shows how much water is being lost.' }, HOW_LONG, BLOCKED, WHO],
  SEWAGE: [{ id: 'open_manhole', prompt: 'Is a manhole open?', options: ['No', 'Yes', 'I cannot tell'], reason: 'An open manhole has to be covered first.' }, HOW_LONG, BLOCKED, WHO],
  STREETLIGHT: [{ id: 'lights_out', prompt: 'How many lights are out?', options: ['One', 'A few', 'The whole street'], reason: 'Separates a broken lamp from a power fault.' }, { id: 'light_fault', prompt: 'What does the light do?', options: ['It stays off', 'It flickers', 'It is on all day'], reason: 'Helps the team bring the right parts.' }, HOW_LONG, WHO],
  OTHERS: [DANGER, BLOCKED, HOW_LONG, WHO],
};
/** Civique's own questions for a type, used whenever the model offers none. Always optional. */
export function buildAdaptiveQuestions(input: { category?: string | null; decision?: CivicVisionDecision | null }): AdaptiveQuestion[] {
  if (input.decision === 'REJECT') return [];
  const category = input.category?.toUpperCase().replace(/^OTHER$/, 'OTHERS') ?? '';
  return (QUESTIONS[category] ?? []).map((question) => ({ ...question, input: 'CHOICE', required: false }));
}
/** What the report page needs to ask a question. */
export const askable = ({ id, prompt, options, reason }: AdaptiveQuestion) => ({ id, prompt, options, reason });
/** Every type's own questions, so the page can ask them with the AI off or after the person picks another type. */
export const builtInQuestions = () => Object.fromEntries(Object.keys(QUESTIONS).map((category) => [category, buildAdaptiveQuestions({ category }).map(askable)]));

const LEVELS = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const VERDICTS = ['REAL', 'LIKELY_REAL', 'SUSPICIOUS', 'LIKELY_SYNTHETIC', 'INCONCLUSIVE'];
type AiAnswer = { success: boolean; category: string | null; confidence: number | null; summary?: string; issue?: Record<string, unknown>; authenticity?: { verdict: string; confidence: number; signals: string[]; limitations: string[] }; decision?: CivicVisionDecision; civicRelevance?: { reason?: string } };

/** What the model said about a photo, for the person reporting. Anything it left out is null or empty, never filled in. */
export function describeInsights(answer: AiAnswer) {
  if (!answer.success || !answer.category) return null;
  const line = (value: unknown, max = 600) => typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;
  const lines = (value: unknown) => Array.isArray(value) ? value.map((item) => line(item, 240)).filter((item): item is string => item !== null).slice(0, 6) : [];
  const issue = answer.issue ?? {}, photo = answer.authenticity;
  const verdict = photo && VERDICTS.includes(photo.verdict) ? photo.verdict : null;
  return {
    notCivic: answer.decision === 'REJECT',
    reason: line(answer.civicRelevance?.reason),
    title: line(issue.title, 120),
    summary: line(issue.summary, 1500) ?? line(answer.summary, 1500),
    severity: LEVELS.includes(String(issue.severity)) ? String(issue.severity) : null,
    confidence: normalizeAiConfidence(answer.confidence),
    rationale: line(issue.category_rationale),
    observations: lines(issue.visual_observations),
    hazards: lines(issue.hazards),
    impact: line(issue.impact),
    action: line(issue.recommended_action),
    alternatives: (Array.isArray(issue.alternative_categories) ? issue.alternative_categories : [])
      .filter((item) => item && typeof item === 'object' && line(item.category, 40)).slice(0, 3)
      .map((item) => ({ category: String(item.category).trim().toUpperCase(), confidence: normalizeAiConfidence(item.confidence), reason: line(item.reason) })),
    photo: verdict && photo ? { verdict, confidence: normalizeAiConfidence(photo.confidence), signals: lines(photo.signals), limitations: lines(photo.limitations) } : null,
  };
}

export function normalizeAiConfidence(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;
}
