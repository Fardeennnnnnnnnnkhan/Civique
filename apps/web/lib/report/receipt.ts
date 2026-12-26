/** Kept for this tab only, so reloading the confirmation page does not lose the secret code. */
export type Receipt = { trackingId: string; secretCode?: string; reportId: string; ward: { name: string } | null; joinedTrackingId: string | null };
const KEY = 'civique_report_receipt';
export const saveReceipt = (receipt: Receipt) => sessionStorage.setItem(KEY, JSON.stringify(receipt));
export const readReceipt = () => sessionStorage.getItem(KEY);
