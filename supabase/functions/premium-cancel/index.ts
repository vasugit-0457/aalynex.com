import { endpoint, requestJson, intentFor, razorpay, refreshSubscription, env } from '../_shared/premium-runtime.ts';
import { HttpError, deriveSnapshot } from '../_shared/premium-core.ts';
Deno.serve(endpoint(async(req,admin,userId)=>{
  const input=await requestJson(req);
  if(input.confirm_immediate!==true) throw new HttpError(400,'Explicit immediate cancellation confirmation is required');
  if(typeof input.checkout_intent_id!=='string'||! /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(input.checkout_intent_id)) throw new HttpError(400,'Invalid checkout reference');
  const intent=await intentFor(admin,'id',input.checkout_intent_id);
  if(intent.user_id!==userId) throw new HttpError(403,'Subscription does not belong to this account');
  if(!/^sub_[A-Za-z0-9]+$/.test(intent.provider_subscription_id||'')) throw new HttpError(409,'No provider subscription linked; contact support');
  // This endpoint is production-only. Never silently use the separate Test credentials.
  if(!/^rzp_live_[A-Za-z0-9]+$/.test(env('RAZORPAY_KEY_ID'))) throw new HttpError(503,'Live billing configuration requires review');
  const sub=await razorpay('subscriptions/'+encodeURIComponent(intent.provider_subscription_id));
  deriveSnapshot(intent,sub); // Validate exact owner, plan, quantity and intent before any provider mutation.
  if(!['cancelled','completed','expired'].includes(sub.status)) {
    await razorpay('subscriptions/'+encodeURIComponent(intent.provider_subscription_id)+'/cancel',{cancel_at_cycle_end:0});
  }
  const result=await refreshSubscription(admin,intent);
  if(!['cancelled','expired'].includes(result.status)) throw new HttpError(409,'Cancellation is not confirmed. Refresh or contact support; do not start another payment.');
  return {ok:true,status:result.status,premium:result.premium===true,cancellation:'immediate',refund_initiated:false};
}));
