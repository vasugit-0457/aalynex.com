import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.8';
const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info','Access-Control-Allow-Methods':'POST,OPTIONS','Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'};
const reply=(payload:unknown,status=200)=>new Response(JSON.stringify(payload),{status,headers:cors});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
Deno.serve(async(req:Request)=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
 if(req.method!=='POST')return reply({error:'method_not_allowed'},405);
 try{
  const token=(req.headers.get('Authorization')||'').match(/^Bearer\s+(\S+)$/i)?.[1];
  if(!token)return reply({error:'sign_in_required'},401);
  const admin=createClient(Deno.env.get('SUPABASE_URL')||'',Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'',{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:{user},error:authError}=await admin.auth.getUser(token);
  if(authError||!user)return reply({error:'sign_in_required'},401);
  const raw=await req.text();if(raw.length>2500)return reply({error:'invalid_request'},400);
  let body:any;try{body=JSON.parse(raw);}catch{return reply({error:'invalid_request'},400);}
  if(!body||typeof body.projectId!=='string'||!uuid.test(body.projectId))return reply({error:'invalid_project'},400);
  const id=body.projectId;
  const {data:p,error:pe}=await admin.from('projects').select('id,title,creator_id,freelancer_id,status,budget,commission_rate,edited_uploaded,paid').eq('id',id).maybeSingle();
  if(pe)return reply({error:'temporarily_unavailable'},503);
  if(!p||p.creator_id!==user.id)return reply({error:'project_not_available'},403);
  const [a,i,prior,proof,review,operator]=await Promise.all([
    admin.from('ax_project_checkout_approvals').select('enabled,review_reference').eq('project_id',id).maybeSingle(),
    admin.from('ax_project_order_intents').select('id,state').eq('project_id',id).maybeSingle(),
    admin.from('payments').select('id').eq('project_id',id).eq('status','paid').limit(1),
    admin.from('ax_project_payment_proofs').select('id').eq('project_id',id).not('verified_at','is',null).limit(1),
    admin.from('ax_project_billing_review_requests').select('status').eq('project_id',id).maybeSingle(),
    admin.from('admin_users').select('auth_id').eq('auth_id',user.id).eq('role','super_admin').maybeSingle()
  ]);
  if(a.error||i.error||prior.error||proof.error||review.error||operator.error)return reply({error:'temporarily_unavailable'},503);
  const hold=i.data?.id?await admin.from('ax_project_payment_holds').select('intent_id').eq('intent_id',i.data.id).eq('active',true).limit(1):{data:[],error:null};
  if(hold.error)return reply({error:'temporarily_unavailable'},503);
  // Auto-readiness is limited to fresh projects with secure preview + final,
  // matching participants and no previous orders or payments. A server-only
  // RPC implements the identical policy enforced again before order creation.
  let autoEligible=false;
  if(!a.data&&!i.data&&!prior.data?.length&&!proof.data?.length&&p.paid!==true){
    const {data:eligible,error:eligibleError}=await admin.rpc('ax_can_auto_checkout_v1',
      {p_project_id:id,p_caller:user.id});
    if(eligibleError)return reply({error:'checkout_eligibility_unavailable'},503);
    autoEligible=eligible===true;
  }
  const testOnly=/(?:test[-_\s]*only|demo[-_\s]*only|sandbox)/i.test(String(a.data?.review_reference||''));
  let status='ready';
  if(p.paid===true||prior.data?.length||proof.data?.length)status='existing_payment';
  else if(hold.data?.length||(i.data && i.data.state!=='ready'))status='checkout_needs_review';
  else if(p.status!=='ongoing'||!p.freelancer_id||p.edited_uploaded!==true)status='final_delivery_pending';
  else if(!Number.isSafeInteger(Number(p.budget))||Number(p.budget)<=0||!Number.isInteger(Number(p.commission_rate))||Number(p.commission_rate)<0||Number(p.commission_rate)>100)status='billing_review_required';
  else if(!a.data?.enabled&&!autoEligible)status='billing_review_required';
  else if(testOnly)status='test_only';
  else if(Deno.env.get('PROJECT_PAYMENTS_ENABLED')!=='true')status='checkout_paused';
  else if(Deno.env.get('PROJECT_PAYMENT_MODE')!=='live'||!String(Deno.env.get('PROJECT_RAZORPAY_KEY_ID')||'').startsWith('rzp_live_')||!Deno.env.get('PROJECT_RAZORPAY_KEY_SECRET')||!Deno.env.get('PROJECT_RAZORPAY_WEBHOOK_SECRET')||!Deno.env.get('PROJECT_PAYMENT_ALLOWED_ORIGINS'))status='live_configuration_required';
  if((status==='test_only'||status==='billing_review_required')&&review.data?.status==='pending')status='review_requested';
  const canRequestReview=(status==='test_only'||status==='billing_review_required') && !i.data && !prior.data?.length && !proof.data?.length && p.status==='ongoing' && p.edited_uploaded===true;
  const canOperatorApprove=status==='review_requested'&&Boolean(operator.data)&&Number.isSafeInteger(Number(p.budget))&&Number(p.budget)>0&&Number(p.budget)<=50000&&!i.data&&!prior.data?.length&&!proof.data?.length;
  const base=Number(p.budget);
  return reply({projectId:id,status,canStartCheckout:status==='ready',canRequestReview,canOperatorApprove,reviewPending:status==='review_requested',existingPayment:status==='existing_payment',budgetRupees:Number.isSafeInteger(base)&&base>0?base:null});
 }catch(e){console.error('AX_BILLING_READINESS_ERROR',e instanceof Error?e.name:'error');return reply({error:'temporarily_unavailable'},503);}
});