import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.8';
import { HttpError, deriveSnapshot, invoiceEvidence } from './premium-core.ts';
export function env(name: string): string {
  const value = Deno.env.get(name); if (!value) throw new HttpError(503, 'Server configuration incomplete'); return value;
}
export function adminClient() { return createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false, autoRefreshToken: false } }); }
export function cors(req: Request): Record<string, string> {
  const origin = req.headers.get('origin');
  const allowed = (Deno.env.get('PREMIUM_ALLOWED_ORIGINS') || '').split(',').map(x => x.trim()).filter(Boolean);
  if (origin && !allowed.includes(origin)) throw new HttpError(403, 'Origin not allowed');
  return { ...(origin ? { 'Access-Control-Allow-Origin': origin } : {}), Vary: 'Origin', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Cache-Control': 'no-store' };
}
export function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}
export function endpoint(fn: (req: Request, admin: any, userId: string) => Promise<unknown>) {
  return async (req: Request): Promise<Response> => {
    let headers: Record<string, string> = {};
    try {
      headers = cors(req);
      if (req.method === 'OPTIONS') return new Response('ok', { headers });
      if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405, { ...headers, Allow: 'POST, OPTIONS' });
      const token = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') || '')?.[1];
      if (!token) throw new HttpError(401, 'Please log in again');
      const admin = adminClient();
      const { data, error } = await admin.auth.getUser(token);
      if (error || !data.user) throw new HttpError(401, 'Please log in again');
      return json(await fn(req, admin, data.user.id), 200, headers);
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 503;
      // Do not return provider/DB raw errors, secrets, or raw payment payloads.
      console.error('Premium endpoint error', status, error instanceof HttpError ? error.message : 'internal dependency failure');
      return json({ error: error instanceof HttpError ? error.message : 'Service unavailable. Do not retry payment; contact support if charged.' }, status, headers);
    }
  };
}
export async function requestJson(req: Request) {
  const body = await req.text();
  if (new TextEncoder().encode(body).length > 16384) throw new HttpError(413, 'Request too large');
  try { const value = JSON.parse(body || '{}'); if (!value || Array.isArray(value) || typeof value !== 'object') throw 0; return value; }
  catch { throw new HttpError(400, 'Invalid JSON body'); }
}
export async function rpc(admin: any, name: string, args: Record<string, unknown>) {
  const { data, error } = await admin.rpc(name, args);
  if (error) throw new HttpError(503, 'Database operation failed; checkout requires review');
  return data;
}
export async function razorpay(path: string, body?: unknown) {
  const response = await fetch('https://api.razorpay.com/v1/' + path, {
    method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(15000),
    headers: { Authorization: 'Basic ' + btoa(env('RAZORPAY_KEY_ID') + ':' + env('RAZORPAY_KEY_SECRET')), 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new HttpError(503, 'Payment provider request failed; checkout requires review');
  return await response.json();
}
export async function intentFor(admin: any, key: string, value: string) {
  const { data, error } = await admin.from('premium_checkout_intents').select('*').eq(key, value).maybeSingle();
  if (error) throw new HttpError(503, 'Database lookup failed');
  if (!data) throw new HttpError(409, 'Subscription mapping missing; contact support for reconciliation');
  return data;
}
export async function refreshSubscription(admin: any, intent: any, options: { eventId?: string; hash?: string; paymentId?: string } = {}) {
  const generation = await rpc(admin, 'premium_begin_refresh', { p_intent_id: intent.id });
  const sub = await razorpay('subscriptions/' + encodeURIComponent(intent.provider_subscription_id));
  const snapshot = deriveSnapshot(intent, sub);
  let invoice = null;
  if (options.paymentId) {
    if (!/^pay_[A-Za-z0-9]+$/.test(options.paymentId)) throw new HttpError(400, 'Invalid payment ID');
    const payment = await razorpay('payments/' + encodeURIComponent(options.paymentId));
    if (!/^inv_[A-Za-z0-9]+$/.test(payment.invoice_id || '')) throw new HttpError(409, 'Recurring invoice missing');
    const providerInvoice = await razorpay('invoices/' + encodeURIComponent(payment.invoice_id));
    invoice = invoiceEvidence(intent, payment, providerInvoice);
  }
  return await rpc(admin, 'premium_apply_snapshot', {
    p_intent_id: intent.id, p_generation: generation, p_snapshot: snapshot, p_invoice: invoice,
    p_event_id: options.eventId || null, p_body_hash: options.hash || null,
  });
}
