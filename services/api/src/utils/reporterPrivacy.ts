/** Officials work on the problem, not on the person. A report leaves the API without who sent it; `fromAccount` only says if they can answer. */
export function withoutReporter<T extends { submitterRef?: string | null; citizenName?: string | null; citizenPhone?: string | null }>(report: T) {
  const { submitterRef, citizenName: _name, citizenPhone: _phone, ...rest } = report;
  return { ...rest, fromAccount: Boolean(submitterRef) };
}
