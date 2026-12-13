import { endpoint, env, requestJson, intentFor, refreshSubscription } from '../_shared/premium-runtime.ts';
import { HttpError, checkoutMessage, signatureValid } from '../_shared/premium-core.ts';
Deno.serve(endpoint(async (req, admin, userId) => {
  const input = await requestJson(req);
  if (typeof input.checkout_intent_id !== 'string' || !/^[a-f0-9-]{36}$/i.test(input.checkout_intent_id)) throw new HttpError(400, 'Invalid checkout reference');
  const intent = await intentFor(admin, 'id', input.checkout_intent_id);
  if (intent.user_id !== userId) throw new HttpError(403, 'Checkout does not belong to this account');
  const storedId = intent.provider_subscription_id;
  if (!storedId || input.razorpay_subscription_id !== storedId) throw new HttpError(400, 'Subscription ID mismatch');
  if (!signatureValid(checkoutMessage(input.razorpay_payment_id, storedId), input.razorpay_signature, env('RAZORPAY_KEY_SECRET'))) throw new HttpError(400, 'Checkout signature verification failed');
  // HMAC proves checkout authenticity; current provider state decides access.
  const result = await refreshSubscription(admin, intent);
  return { ok: true, premium: result.premium === true, status: result.status };
}));
