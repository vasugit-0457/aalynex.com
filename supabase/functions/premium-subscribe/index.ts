import { endpoint, env, rpc, razorpay, refreshSubscription, requestJson } from '../_shared/premium-runtime.ts';
import { HttpError } from '../_shared/premium-core.ts';

Deno.serve(endpoint(async (req, admin, userId) => {
  if (env('PREMIUM_CHECKOUT_ENABLED') !== 'true') throw new HttpError(503, 'Premium checkout is temporarily paused for a security update');
  await requestJson(req); // Client cannot select price, trial duration or entitlement state.
  const reserved = await rpc(admin, 'premium_reserve_checkout', { p_user_id: userId });
  if (reserved.already_active) return { already_active: true, premium: true };
  if (reserved.requires_review) throw new HttpError(409, 'Existing subscription requires support review; do not pay again');
  let intent = reserved.intent;
  if (!Number.isSafeInteger(Number(intent.price_paise)) || Number(intent.price_paise) <= 0) throw new HttpError(503, 'Invalid server plan price');
  try {
    if (reserved.reused) {
      const current = await refreshSubscription(admin, intent);
      if (current.premium) return { already_active: true, premium: true };
      if (['cancelled','expired'].includes(current.status)) throw new HttpError(409, 'Previous checkout has ended. Refresh the page before starting again');
    } else {
      const plan = reserved.plan;
      let providerPlan: any = null;
      if (/^plan_[A-Za-z0-9]+$/.test(plan.razorpay_plan_id || '')) {
        providerPlan = await razorpay('plans/' + encodeURIComponent(plan.razorpay_plan_id));
      }
      if (!providerPlan || providerPlan.period !== 'monthly' || providerPlan.interval !== 1 ||
          providerPlan.item?.amount !== Number(intent.price_paise) || providerPlan.item?.currency !== 'INR') {
        providerPlan = await razorpay('plans', { period: 'monthly', interval: 1,
          item: { name: 'Aalynex Premium', amount: Number(intent.price_paise), currency: 'INR', description: 'Managed Editing access' } });
        if (!/^plan_[A-Za-z0-9]+$/.test(providerPlan.id || '')) throw new HttpError(503, 'Invalid provider plan response');
        const { error } = await admin.from('subscription_plans').update({ razorpay_plan_id: providerPlan.id, razorpay_plan_price: Number(intent.price_paise)/100 })
          .eq('id', intent.plan_id).eq('price', Number(intent.price_paise)/100);
        if (error) throw new HttpError(503, 'Could not save provider plan');
      }
      const startAt = intent.trial_days > 0 ? Math.floor(Date.now()/1000) + intent.trial_days*86400 : null;
      const sub = await razorpay('subscriptions', {
        plan_id: providerPlan.id, total_count: 12, quantity: 1, customer_notify: 1,
        ...(startAt ? { start_at: startAt } : {}),
        notes: { user_id: userId, plan_key: 'aalynex_premium', checkout_intent: intent.id },
      });
      if (!/^sub_[A-Za-z0-9]+$/.test(sub.id || '') || sub.plan_id !== providerPlan.id ||
          (startAt && sub.start_at !== startAt)) throw new HttpError(503, 'Unexpected provider subscription response');
      intent = await rpc(admin, 'premium_bind_subscription', { p_intent_id: intent.id, p_provider_id: sub.id,
        p_plan_id: providerPlan.id, p_scheduled_start: startAt ? new Date(startAt*1000).toISOString() : null });
    }
    return { checkout_intent_id: intent.id, subscription_id: intent.provider_subscription_id, key_id: env('RAZORPAY_KEY_ID'),
      price: Number(intent.price_paise)/100, trial_days: intent.trial_days, plan_db_id: intent.plan_id };
  } catch (error) {
    if (!reserved.reused) {
      // An API timeout may have created a real mandate. Never auto-create another.
      const { error: markError } = await admin.from('premium_checkout_intents').update({ state: 'needs_review', updated_at: new Date().toISOString() })
        .eq('id', intent.id).eq('state','creating');
      if (markError) console.error('Checkout review marker failed');
    }
    throw error;
  }
}));
