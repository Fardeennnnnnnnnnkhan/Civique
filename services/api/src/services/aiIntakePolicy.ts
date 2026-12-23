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
      reason: typeof question.reason === 'string' ? question.reason.trim() : 'This answer improves civic triage.',
    }))
    .filter((question) => question.prompt.length >= 10 && question.options?.length === 3)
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
/** The web app translates these by id, so keep the ids and the order of the options. */
const QUESTIONS: Record<string, Array<Omit<AdaptiveQuestion, 'input' | 'required'>>> = {
  POTHOLE: [{ id: 'size', prompt: 'How big is it?', options: ['Smaller than a plate', 'About a car tyre', 'Bigger than that'], reason: 'Helps the team bring the right material.' }, DANGER],
  TRAFFIC_SIGN: [DANGER, HOW_LONG],
  GARBAGE: [BLOCKED, HOW_LONG],
  WATER_LEAK: [HOW_LONG, BLOCKED],
  SEWAGE: [HOW_LONG, BLOCKED],
  STREETLIGHT: [{ id: 'lights_out', prompt: 'How many lights are out?', options: ['One', 'A few', 'The whole street'], reason: 'Separates a broken lamp from a power fault.' }, HOW_LONG],
};
/** Civique's own two questions for a type, used when the model offers none. Always optional. */
export function buildAdaptiveQuestions(input: { category?: string | null; decision?: CivicVisionDecision | null }): AdaptiveQuestion[] {
  if (input.decision === 'REJECT') return [];
  return (QUESTIONS[input.category?.toUpperCase() ?? ''] ?? []).map((question) => ({ ...question, input: 'CHOICE', required: false }));
}

export function normalizeAiConfidence(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;
}
