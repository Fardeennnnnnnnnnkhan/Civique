import assert from 'node:assert/strict';
import { buildAdaptiveQuestions, builtInQuestions, describeInsights, evaluateModelCanary, getActiveAiModel, normalizeAiConfidence } from './aiIntakePolicy';

assert.equal(normalizeAiConfidence(0.8), 0.8);
assert.equal(normalizeAiConfidence(1.2), null);
assert.equal(normalizeAiConfidence('0.8'), null);
assert.ok(buildAdaptiveQuestions({ category: 'POTHOLE' }).some((question) => question.id === 'traffic_hazard'));
const own = builtInQuestions();
assert.deepEqual(Object.keys(own).sort(), ['GARBAGE', 'OTHERS', 'POTHOLE', 'SEWAGE', 'STREETLIGHT', 'TRAFFIC_SIGN', 'WATER_LEAK']);
for (const [category, questions] of Object.entries(own)) assert.ok(questions.length >= 4 && questions.length <= 5 && new Set(questions.map((question) => question.id)).size === questions.length && questions.every((question) => question.options?.length === 3 && question.reason), category);
assert.ok(buildAdaptiveQuestions({ category: 'OTHER' }).every((question) => !question.required));
// Insights repeat what the model said and leave the rest empty.
assert.equal(describeInsights({ success: false, category: null, confidence: null }), null);
assert.equal(describeInsights({ success: true, category: null, confidence: null }), null, 'a pending answer is not an insight');
const bare = describeInsights({ success: true, category: 'POTHOLE', confidence: 4, issue: { severity: 'EXTREME', hazards: [' ', 5] }, authenticity: { verdict: 'CERTAIN', confidence: 1, signals: [], limitations: [] } })!;
assert.deepEqual([bare.severity, bare.confidence, bare.summary, bare.hazards, bare.photo], [null, null, null, [], null]);
assert.deepEqual(buildAdaptiveQuestions({ category: 'POTHOLE', decision: 'REJECT' }), []);
const originalKey = process.env.GROQ_API_KEY;
const originalModel = process.env.GROQ_MODEL;
process.env.GROQ_API_KEY = 'test';
process.env.GROQ_MODEL = 'unsupported-test-model';
assert.equal(getActiveAiModel().status, 'DEGRADED');
assert.equal(evaluateModelCanary(getActiveAiModel()).passed, false);
if (originalKey === undefined) delete process.env.GROQ_API_KEY; else process.env.GROQ_API_KEY = originalKey;
if (originalModel === undefined) delete process.env.GROQ_MODEL; else process.env.GROQ_MODEL = originalModel;
console.log('AI intake policy tests passed.');
