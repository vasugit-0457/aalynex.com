// Pure policy/crypto helpers; no network calls. Used by endpoints and regression tests.
import { createHmac, createHash, timingSafeEqual } from 'node:crypto';
export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export function signatureValid(body: string, signature: string, secret: string): boolean {
  if (typeof secret !== 'string' || !secret || typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(body).digest();
  const received = Uint8Array.from(signature.match(/../g)!, h => parseInt(h, 16));
  return received.length === expected.length && timingSafeEqual(expected, received);
}
export function bodyHash(body: string): string { return createHash('sha256').update(body).digest('hex'); }
export function checkoutMessage(paymentId: string, storedSubscriptionId: string): string {
  if (!/^pay_[A-Za-z0-9]+$/.test(paymentId) || !/^sub_[A-Za-z0-9]+$/.test(storedSubscriptionId)) throw new HttpError(400, 'Invalid provider identifiers');
  return paymentId + '|' + storedSubscriptionId;
}
function epoch(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value < 4765046400 ? value : null;
}
function iso(value: number | null): string | null { return value ? new Date(value * 1000).toISOString() : null; }
export function deriveSnapshot(intent: any, sub: any, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (sub.id !== intent.provider_subscription_id || sub.plan_id !== intent.provider_plan_id ||
      sub.notes?.user_id !== intent.user_id || sub.notes?.checkout_intent !== intent.id ||
      sub.notes?.plan_key !== 'aalynex_premium' || sub.quantity !== 1) {
    throw new HttpError(409, 'Provider ownership or plan mismatch');
  }
  const start = epoch(sub.current_start), end = epoch(sub.current_end);
  const scheduled = epoch(sub.start_at);
  const storedScheduled = intent.scheduled_start ? Math.floor(Date.parse(intent.scheduled_start) / 1000) : null;
  let status = 'pending', accessEnd: number | null = null, trialEnd: number | null = null;
  if (sub.status === 'authenticated' && intent.trial_days > 0 && scheduled && scheduled === storedScheduled && scheduled > nowSeconds) {
    status = 'trialing'; accessEnd = scheduled; trialEnd = scheduled;
  } else if (sub.status === 'active' && Number.isInteger(sub.paid_count) && sub.paid_count > 0 && start && end && start <= nowSeconds + 300 && end > start && end > nowSeconds) {
    status = 'active'; accessEnd = end;
  } else if (['pending', 'halted', 'paused'].includes(sub.status)) status = 'past_due';
  else if (sub.status === 'cancelled') status = 'cancelled';
  else if (['completed', 'expired'].includes(sub.status)) status = 'expired';
  else if (!['created', 'authenticated', 'active'].includes(sub.status)) throw new HttpError(409, 'Unsupported provider subscription state');
  return {
    status, autopay: status === 'active' || status === 'trialing',
    current_period_start: iso(start || (status === 'trialing' ? nowSeconds : null)),
    current_period_end: iso(accessEnd), trial_ends_at: iso(trialEnd),
    provider_status: sub.status,
    customer_id: typeof sub.customer_id === 'string' && /^cus[t]?_[A-Za-z0-9]+$/.test(sub.customer_id) ? sub.customer_id : null,
  };
}
export function invoiceEvidence(intent: any, payment: any, invoice: any) {
  if (!/^pay_[A-Za-z0-9]+$/.test(payment?.id || '') || payment.status !== 'captured' ||
      payment.amount !== Number(intent.price_paise) || payment.currency !== 'INR' ||
      invoice?.subscription_id !== intent.provider_subscription_id || invoice.payment_id !== payment.id ||
      invoice.id !== payment.invoice_id || invoice.status !== 'paid' || invoice.amount_paid !== payment.amount ||
      invoice.currency !== 'INR' || !epoch(payment.created_at)) {
    throw new HttpError(409, 'Captured recurring payment evidence mismatch');
  }
  return { payment_id: payment.id, invoice_id: invoice.id, amount_paise: payment.amount, currency: 'INR', paid_at: iso(epoch(invoice.paid_at) || epoch(payment.created_at)) };
}
