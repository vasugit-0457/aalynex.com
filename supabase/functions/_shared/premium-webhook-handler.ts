import { adminClient, env, json, intentFor, refreshSubscription } from './premium-runtime.ts';
import { signatureValid, bodyHash } from './premium-core.ts';
const supported = new Set(['subscription.authenticated','subscription.activated','subscription.charged',
  'subscription.cancelled','subscription.halted','subscription.pending','subscription.completed',
  'subscription.paused','subscription.resumed','subscription.updated']);
export async function premiumWebhookHandler(req: Request): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405, { Allow: 'POST' });
  try {
    const raw = await req.text();
    if (new TextEncoder().encode(raw).length > 262144) return json({ error: 'Payload too large' }, 413);
    if (!signatureValid(raw, req.headers.get('x-razorpay-signature') || '', env('RAZORPAY_WEBHOOK_SECRET'))) return json({ error: 'Invalid signature' }, 400);
    const event = JSON.parse(raw);
    if (!supported.has(event.event)) return json({ ok: true, ignored: true });
    const subId = event.payload?.subscription?.entity?.id;
    if (typeof subId !== 'string' || !/^sub_[A-Za-z0-9]+$/.test(subId)) return json({ error: 'Missing subscription ID' }, 400);
    const admin = adminClient();
    const intent = await intentFor(admin, 'provider_subscription_id', subId);
    const hash = bodyHash(raw);
    const headerId = req.headers.get('x-razorpay-event-id');
    const eventId = headerId && headerId.length <= 256 ? headerId : 'body:' + hash;
    const { data: prior, error } = await admin.from('premium_webhook_receipts').select('body_hash').eq('event_id',eventId).maybeSingle();
    if (error) throw new Error('Receipt lookup failed');
    if (prior) {
      if (prior.body_hash !== hash) throw new Error('Receipt collision');
      return json({ ok: true, duplicate: true });
    }
    const paymentId = event.event === 'subscription.charged' ? event.payload?.payment?.entity?.id : undefined;
    if (event.event === 'subscription.charged' && !paymentId) return json({ error: 'Missing charged payment' }, 400);
    // Refresh from Razorpay, not stale event.status. SQL receipt+invoice+state commit atomically.
    await refreshSubscription(admin, intent, { eventId, hash, paymentId });
    return json({ ok: true });
  } catch {
    // Missing ownership/DB/provider errors must be retried and investigated, never silently ACKed.
    console.error('Premium webhook processing failed; safe retry required');
    return json({ error: 'Webhook processing failed' }, 503);
  }
}
