import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.8';
const headers={'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,x-client-info,content-type','Access-Control-Allow-Methods':'POST,OPTIONS','Cache-Control':'no-store'};
const response=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers});
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
Deno.serve(async(req:Request)=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return response({error:'method_not_allowed'},405);
 try{
   const jwt=(req.headers.get('Authorization')||'').match(/^Bearer\s+(\S+)$/i)?.[1];
   if(!jwt)return response({error:'sign_in_required'},401);
   const admin=createClient(Deno.env.get('SUPABASE_URL')||'',Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'',{auth:{persistSession:false,autoRefreshToken:false}});
   const {data:{user},error:authError}=await admin.auth.getUser(jwt);
   if(authError||!user)return response({error:'sign_in_required'},401);
   const raw=await req.text();if(raw.length>2048)return response({error:'bad_request'},400);
   let input:any;try{input=JSON.parse(raw);}catch{return response({error:'bad_request'},400);}
   if(!input||typeof input.projectId!=='string'||!uuid.test(input.projectId))return response({error:'invalid_project'},400);
   const projectId=input.projectId;
   const {data:p,error:projectError}=await admin.from('projects')
     .select('id,creator_id,freelancer_id,status,edited_uploaded,paid,budget,commission_rate')
     .eq('id',projectId).maybeSingle();
   if(projectError)return response({error:'project_unavailable'},503);
   if(!p||p.creator_id!==user.id)return response({error:'project_not_owned'},403);
   if(p.status!=='ongoing'||!p.freelancer_id||p.edited_uploaded!==true||
      !Number.isSafeInteger(Number(p.budget))||Number(p.budget)<=0||
      !Number.isInteger(Number(p.commission_rate))||Number(p.commission_rate)<0||
      Number(p.commission_rate)>100)return response({error:'final_delivery_or_pricing_not_ready'},409);
   if(p.paid===true)return response({error:'existing_payment_requires_review'},409);
   const [previous,orders,proofs,preview,finals,approval,existing]=await Promise.all([
     admin.from('payments').select('id').eq('project_id',projectId).limit(1),
     admin.from('ax_project_order_intents').select('id').eq('project_id',projectId).limit(1),
     admin.from('ax_project_payment_proofs').select('id').eq('project_id',projectId).limit(1),
     admin.from('messages').select('id').eq('sender_id',p.freelancer_id).eq('receiver_id',p.creator_id)
       .like('file_url','users/'+p.freelancer_id+'/projects/'+projectId+'/preview/%').like('text','Project Preview:%').limit(1),
     admin.from('messages').select('id').eq('sender_id',p.freelancer_id).eq('receiver_id',p.creator_id)
       .like('file_url','users/'+p.freelancer_id+'/projects/'+projectId+'/final/%').like('text','Final Delivery%').limit(1),
     admin.from('ax_project_checkout_approvals').select('enabled,review_reference').eq('project_id',projectId).maybeSingle(),
     admin.from('ax_project_billing_review_requests').select('status').eq('project_id',projectId).maybeSingle()
   ]);
   if([previous,orders,proofs,preview,finals,approval,existing].some(x=>x.error))return response({error:'review_precheck_unavailable'},503);
   if(previous.data?.length||orders.data?.length||proofs.data?.length)return response({error:'existing_checkout_requires_reconciliation'},409);
   if(!preview.data?.length||!finals.data?.length)return response({error:'scoped_preview_and_final_required'},409);
   const approved=approval.data?.enabled===true && !/(?:test[-_\s]*only|demo[-_\s]*only|sandbox)/i.test(String(approval.data?.review_reference||''));
   if(approved)return response({ok:true,status:'already_approved',canStartCheckout:true});
   if(existing.data?.status==='pending')return response({ok:true,status:'pending',canStartCheckout:false});
   if(existing.data?.status==='rejected')return response({error:'review_rejected_contact_support'},409);
   if(existing.data?.status==='approved')return response({error:'approval_state_requires_review'},409);
   const {error:insertError}=await admin.from('ax_project_billing_review_requests')
     .insert({project_id:projectId,requested_by:user.id,status:'pending'});
   if(insertError){
     const check=await admin.from('ax_project_billing_review_requests').select('status').eq('project_id',projectId).maybeSingle();
     if(check.data?.status==='pending')return response({ok:true,status:'pending',canStartCheckout:false});
     throw insertError;
   }
   return response({ok:true,status:'pending',canStartCheckout:false,message:'Live billing review requested. No payment/order created.'});
 }catch(e){console.error('AX_PROJECT_BILLING_REQUEST',e instanceof Error?e.name:'error');return response({error:'billing_review_request_unavailable'},503);}
});