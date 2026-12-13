import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.8';
const h={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,x-client-info,content-type','Access-Control-Allow-Methods':'POST,OPTIONS'};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:h});
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
Deno.serve(async(req:Request)=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:h});
 if(req.method!=='POST')return reply({error:'method_not_allowed'},405);
 try{
  const token=(req.headers.get('Authorization')||'').match(/^Bearer\s+(\S+)$/i)?.[1];
  if(!token)return reply({error:'sign_in_required'},401);
  const admin=createClient(Deno.env.get('SUPABASE_URL')||'',Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'',{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:{user},error:authError}=await admin.auth.getUser(token);
  if(authError||!user)return reply({error:'sign_in_required'},401);
  const raw=await req.text();if(raw.length>1600)return reply({error:'invalid_request'},400);
  let b:any;try{b=JSON.parse(raw);}catch{return reply({error:'invalid_request'},400);}
  if(!b||typeof b.projectId!=='string'||!uuid.test(b.projectId)||b.confirmation!=='APPROVE LIVE BILLING'||
      b.genuineWorkConfirmed!==true||!Number.isSafeInteger(b.expectedBudgetRupees)||b.expectedBudgetRupees<1||b.expectedBudgetRupees>50000)
      return reply({error:'explicit_live_billing_confirmation_required'},400);
  const {data:operator,error:operatorError}=await admin.from('admin_users').select('auth_id,role')
    .eq('auth_id',user.id).eq('role','super_admin').maybeSingle();
  if(operatorError)return reply({error:'operator_lookup_unavailable'},503);
  if(!operator)return reply({error:'super_admin_required'},403);
  if(Deno.env.get('PROJECT_PAYMENTS_ENABLED')!=='true'||Deno.env.get('PROJECT_PAYMENT_MODE')!=='live')
    return reply({error:'live_checkout_paused'},503);
  const keyId=Deno.env.get('PROJECT_RAZORPAY_KEY_ID')||'';
  const keySecret=Deno.env.get('PROJECT_RAZORPAY_KEY_SECRET')||'';
  if(!/^rzp_live_[A-Za-z0-9]+$/.test(keyId)||!keySecret||
    !Deno.env.get('PROJECT_RAZORPAY_WEBHOOK_SECRET')||
    !(Deno.env.get('PROJECT_PAYMENT_ALLOWED_ORIGINS')||'').includes('https://aalynex.com'))
    return reply({error:'live_payment_configuration_incomplete'},503);
  // Read-only LIVE Razorpay API probe: validates the live key pair without creating orders or charges.
  let probe:Response;
  try{
    probe=await fetch('https://api.razorpay.com/v1/orders?count=1',{
      method:'GET',headers:{Authorization:'Basic '+btoa(keyId+':'+keySecret),Accept:'application/json'},
      signal:AbortSignal.timeout(9000)
    });
  }catch(_){return reply({error:'razorpay_connectivity_unavailable'},503);}
  if(!probe.ok)return reply({error:'razorpay_live_credentials_not_validated',status:probe.status},503);
  const {data,resultError,error}=await (async()=>{
    const r=await admin.rpc('ax_operator_approve_project_billing_v1',{
      p_project_id:b.projectId,p_actor:user.id,p_expected_budget:b.expectedBudgetRupees,p_genuine_work:true
    });
    return {data:r.data,resultError:r.error?.message||null,error:r.error};
  })();
  if(error){console.warn('AX_BILLING_APPROVAL_BLOCKED',String(resultError||'denied').slice(0,160));return reply({error:'operator_approval_conditions_not_met',message:String(resultError||'Review required').slice(0,160)},409);}
  if(data?.ok!==true||data?.status!=='live_approved'||data.projectId!==b.projectId)return reply({error:'approval_state_unconfirmed'},503);
  return reply({ok:true,status:'live_approved',projectId:b.projectId,paymentCreated:false,canProceedToCheckout:true});
 }catch(e){console.error('AX_BILLING_OPERATOR_ERROR',e instanceof Error?e.name:'unexpected');return reply({error:'operator_review_unavailable'},503);}
});