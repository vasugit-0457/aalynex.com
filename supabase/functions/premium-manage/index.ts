import { endpoint, requestJson } from '../_shared/premium-runtime.ts';
import { HttpError } from '../_shared/premium-core.ts';
Deno.serve(endpoint(async(req,admin,userId)=>{
  await requestJson(req);
  const {data:intents,error:ie}=await admin.from('premium_checkout_intents')
    .select('id,provider_subscription_id,state,created_at').eq('user_id',userId)
    .order('created_at',{ascending:false}).limit(20);
  const {data:subs,error:se}=await admin.from('subscriptions')
    .select('status,autopay,trial_ends_at,current_period_end,razorpay_subscription_id,verified_at')
    .eq('user_id',userId).order('created_at',{ascending:false}).limit(50);
  if(ie||se) throw new HttpError(503,'Could not load subscriptions. Please try refreshing.');
  return {subscriptions:(intents||[]).filter((i:any)=>/^sub_[A-Za-z0-9]+$/.test(i.provider_subscription_id||''))
    .map((i:any)=>{const s=(subs||[]).find((s:any)=>s.razorpay_subscription_id===i.provider_subscription_id);
      return {checkout_intent_id:i.id,subscription_id:i.provider_subscription_id,status:s?.status||'unverified',
        autopay:s?.autopay===true,current_period_end:s?.current_period_end||null,trial_ends_at:s?.trial_ends_at||null,
        verified_at:s?.verified_at||null,can_cancel:!['closed'].includes(i.state)&&!['cancelled','expired'].includes(s?.status)};})};
}));
