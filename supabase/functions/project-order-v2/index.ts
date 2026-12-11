import {recoverIntent} from '../_shared/project-recovery.ts';
import { requestJson, cors, reply, context, env, razorpay, providerKeys, failure } from '../_shared/project-payment-http.ts';
import { assertOrder } from '../_shared/project-payment-core.mjs';
Deno.serve(async(req:Request)=>{
 let h:Headers|undefined;
 try {
  h=cors(req); if(req.method==='OPTIONS') return new Response(null,{status:204,headers:h});
  if(req.method!=='POST') return reply(h,{error:'Method not allowed'},405);
  if(Deno.env.get('PROJECT_PAYMENTS_ENABLED')!=='true') return reply(h,{error:'Project checkout is paused'},503);
  const {user,admin}=await context(req);
  const {projectId,revision}=await requestJson(req);
  if(typeof projectId!=='string'||!projectId||projectId.length>200) return reply(h,{error:'Invalid project'},400);
  // Hard production boundary: test-mode keys never create real-money project orders.
  if(Deno.env.get('PROJECT_PAYMENT_MODE')!=='live') return reply(h,{error:'Live project checkout requires live provider configuration'},503);
  providerKeys(); env('PROJECT_PAYMENT_ALLOWED_ORIGINS'); env('PROJECT_RAZORPAY_WEBHOOK_SECRET');
  // Existing test-only/historical approvals remain blocked. A new project created
  // after cutover may be automatically approved ONLY when DB validates an accepted
  // editor, both scoped preview and final, agreed budget, and zero payment history.
  // This does not charge a customer; the Razorpay popup still requires a click.
  // Reject demos and test-only approval records before any order intent / provider call.
  const {data:project,error:projectError}=await admin.from('projects').select('id,creator_id').eq('id',projectId).maybeSingle();
  if(projectError||!project||project.creator_id!==user.id)return reply(h,{error:'Project unavailable'},403);
  let {data:approval,error:approvalError}=await admin.from('ax_project_checkout_approvals')
    .select('enabled,review_reference').eq('project_id',projectId).maybeSingle();
  if(approvalError)return reply(h,{error:'Billing approval unavailable'},503);
  if(!approval){
    const {data:autoApproved,error:autoError}=await admin.rpc('ax_auto_confirm_checkout_v1',
      {p_project_id:projectId,p_caller:user.id});
    if(autoError)return reply(h,{error:'Project checkout eligibility check unavailable'},503);
    if(autoApproved===true)approval={enabled:true,review_reference:'auto_new_scoped_delivery_20261112'};
  }
  if(!approval?.enabled)return reply(h,{error:'Project requires live billing approval'},403);
  if(/(?:test[-_\s]*only|demo[-_\s]*only|sandbox)/i.test(String(approval.review_reference||'')))
    return reply(h,{error:'Project has test-only billing approval; real-money checkout is not allowed'},403);
  const {data:i,error}=await admin.rpc('ax_prepare_reviewed_project_order',{p_project_id:projectId,p_caller:user.id,p_revision:revision??null});
  if(error?.code==='22023')return reply(h,{error:'Delivery revision could not be verified. Review the latest video before paying.'},422);
  if(error||!i) throw new Error('Project not eligible');
  if(i.is_new) {
   // If the network fails after provider creation, KEEP 'creating'. Never blindly create a second order.
   const order=await razorpay('orders','POST',{amount:Number(i.amount_paise),currency:i.currency,receipt:i.receipt,partial_payment:false,notes:{ax_intent_id:i.id,project_id:i.project_id}});
   assertOrder(order,{...i,provider_order_id:order.id});
   if(!/^order_[A-Za-z0-9]+$/.test(order.id)) throw new Error('Invalid provider order');
   const {error:bindError}=await admin.rpc('ax_attach_project_order',{p_intent_id:i.id,p_order_id:order.id});
   if(bindError) throw new Error('Order binding failed');
   i.provider_order_id=order.id;
  } else {
   if(i.state!=='ready'||!i.provider_order_id) return reply(h,{error:'Checkout is pending reconciliation. Do not pay again.'},409);
   const recovery=await recoverIntent(admin,i);
   if(recovery.status!=='unpaid') return reply(h,{error:'Existing checkout requires review. Do not pay again.',status:recovery.status},409);
   const order=await razorpay('orders/'+i.provider_order_id); assertOrder(order,i);
   if(order.status!=='created'||order.amount_paid!==0) return reply(h,{error:'An attempted payment needs reconciliation. Do not pay again.'},409);
  }
  return reply(h,{id:i.provider_order_id,amount:Number(i.amount_paise),currency:i.currency,key_id:providerKeys().id,project_id:i.project_id,
    revision:i.ax_final_message_id?{previewId:i.ax_preview_message_id,finalId:i.ax_final_message_id,previewKey:i.ax_preview_file_key,finalKey:i.ax_final_file_key}:null});
 }catch(e){return failure(h,e);}
});
