/** The AI service answers only to callers that know the shared key. Without a key, as on a developer's computer, it is open. */
export const mlHeaders = (): Record<string, string> => (process.env.ML_SERVICE_KEY ? { 'x-civique-key': process.env.ML_SERVICE_KEY } : {});
