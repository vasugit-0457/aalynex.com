import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.49.8';
import {S3Client,PutObjectCommand,GetObjectCommand} from 'https://esm.sh/@aws-sdk/client-s3@3';
import {getSignedUrl} from 'https://esm.sh/@aws-sdk/s3-request-presigner@3';
import {uuidRe,projectIdRe,parseS3Key,authorizeUpload,authorizeBoundMessage,validParticipant,accepted,ensure,safeFilename,fail} from './policy.mjs';
const headers={'Content-Type':'application/json; charset=utf-8','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info','Access-Control-Allow-Methods':'POST,OPTIONS','Cache-Control':'no-store'};
const answer=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
const env=(k:string)=>{const v=Deno.env.get(k);if(!v)throw fail('server_configuration_missing',503);return v;};
const admin=createClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false,autoRefreshToken:false}});
function s3(){return new S3Client({region:env('AWS_REGION'),credentials:{accessKeyId:env('AWS_ACCESS_KEY_ID'),secretAccessKey:env('AWS_SECRET_ACCESS_KEY')}});}
async function getProject(id:string){
 const {data,error}=await admin.from('projects').select('id,title,creator_id,freelancer_id,status,paid,rating,edited_uploaded').eq('id',id).maybeSingle();
 if(error)throw fail('project_lookup_failed',503);ensure(data,'project_not_found',404);return data;
}
async function paymentProof(project:any){
 const {data:proof,error}=await admin.from('ax_project_payment_proofs').select('id').eq('project_id',project.id).not('verified_at','is',null).limit(1);
 if(error)throw fail('payment_evidence_unavailable',503);
 const {data:intents,error:ie}=await admin.from('ax_project_order_intents').select('id').eq('project_id',project.id).limit(20);
 if(ie)throw fail('payment_hold_lookup_failed',503);
 let held=false;
 if(intents?.length){
  const {data:holds,error:he}=await admin.from('ax_project_payment_holds').select('intent_id').in('intent_id',intents.map((i:any)=>i.id)).eq('active',true).limit(1);
  if(he)throw fail('payment_hold_lookup_failed',503);held=!!holds?.length;
 }
 const verified=project.paid===true&&!!proof?.length&&!held;
 const rated=Number.isInteger(project.rating)&&project.rating>=1&&project.rating<=5;
 return {verified,rated,held,unlocked:verified};
}
async function acceptedProjectCount(project:any){
 const {data,error}=await admin.from('projects').select('id').eq('creator_id',project.creator_id).eq('freelancer_id',project.freelancer_id).neq('status','open').limit(2);
 if(error)throw fail('legacy_link_lookup_failed',503);
 return data?.length??0;
}
async function handle(req:Request){
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return answer({error:'method_not_allowed'},405);
 const match=(req.headers.get('Authorization')||'').match(/^Bearer\s+(\S+)$/i);
 if(!match)return answer({error:'sign_in_required'},401);
 const {data:{user},error:authErr}=await admin.auth.getUser(match[1]);
 if(authErr||!user)return answer({error:'sign_in_required'},401);
 const raw=await req.text();ensure(raw.length<=16000,'request_too_large',413);
 let b:any;try{b=JSON.parse(raw);}catch{throw fail('invalid_json',400);}
 ensure(b&&typeof b==='object'&&!Array.isArray(b),'invalid_request',400);
 if(b.action==='resolve_legacy'){
  ensure(uuidRe.test(String(b.messageId||'')),'message_id_required',400);
  const {data:link,error:le}=await admin.from('ax_legacy_delivery_links')
   .select('message_id,project_id,file_key').eq('message_id',b.messageId).maybeSingle();
  if(le)throw fail('legacy_link_lookup_failed',503);
  if(!link)return answer({messageId:b.messageId,confirmed:false,reason:'legacy_file_needs_project_link'});
  const linkedProject=await getProject(link.project_id);
  ensure(validParticipant(linkedProject,user.id)&&accepted(linkedProject),'not_a_project_participant');
  const {data:linkedMessage,error:me}=await admin.from('messages')
   .select('id,sender_id,receiver_id,file_url,text').eq('id',b.messageId).maybeSingle();
  if(me)throw fail('message_lookup_failed',503);
  ensure(linkedMessage&&linkedMessage.file_url===link.file_key&&
   linkedMessage.sender_id===linkedProject.freelancer_id&&
   linkedMessage.receiver_id===linkedProject.creator_id&&
   /^Final Delivery(?:\b|:)/i.test(String(linkedMessage.text||'')),
   'legacy_file_needs_project_link',403);
  const {data:previews,error:pe}=await admin.from('messages').select('id')
   .eq('sender_id',linkedProject.freelancer_id).eq('receiver_id',linkedProject.creator_id)
   .like('file_url','%/projects/'+linkedProject.id+'/preview/%')
   .like('text','Project Preview:%').limit(1);
  if(pe)throw fail('preview_lookup_failed',503);
  const proof=await paymentProof(linkedProject);
  return answer({messageId:b.messageId,projectId:linkedProject.id,projectTitle:linkedProject.title,
    confirmed:true,previewAvailable:!!previews?.length,
    paid:linkedProject.paid===true,verified:proof.verified,rated:proof.rated,
    downloadUnlocked:proof.unlocked});
 }
ensure(typeof b.projectId==='string'&&projectIdRe.test(b.projectId),'invalid_project',400);
 const project=await getProject(b.projectId);ensure(validParticipant(project,user.id),'not_a_project_participant');
 if(b.action==='payment_status'){
  const proof=await paymentProof(project);
  return answer({projectId:project.id,editedUploaded:project.edited_uploaded===true,paid:project.paid===true,verified:proof.verified,rated:proof.rated,paymentHeld:proof.held,downloadUnlocked:proof.unlocked});
 }
 if(b.action==='upload'){
  const mime=String(b.mimeType||b.fileType||'');const kind=String(b.kind||'');const size=Number(b.size);
  const limit=authorizeUpload({project,userId:user.id,kind,mime,size});
  if(kind==='preview'||kind==='final'){
   const {data:bound,error:be}=await admin.from('ax_project_order_intents').select('id')
    .eq('project_id',project.id).not('ax_final_message_id','is',null).limit(1);
   if(be||!Array.isArray(bound))throw fail('delivery_lock_lookup_failed',503);
   ensure(!bound.length,'delivery_revision_locked',403);
  }
  const writeOnce=b.writeOnce===true;
  const key='users/'+user.id+'/projects/'+project.id+'/'+kind+'/'+crypto.randomUUID()+'-'+safeFilename(b.fileName);
  let url:string;
  try {
   url=await getSignedUrl(s3(),new PutObjectCommand({Bucket:env('S3_BUCKET_NAME'),Key:key,ContentType:mime,
    ...(writeOnce?{IfNoneMatch:'*'}:{})}),{expiresIn:60,...(writeOnce?{signableHeaders:new Set(['if-none-match'])}:{})});
   // Fail closed if the SDK failed to include the conditional header in the signature.
   if(writeOnce&&!new URL(url).searchParams.get('X-Amz-SignedHeaders')?.split(';').includes('if-none-match'))
    throw Error('Conditional upload header not signed');
  } catch(e) {
   console.error('PMV2_UPLOAD_SIGN_ERROR',JSON.stringify({
    type:e instanceof Error?e.name:'unknown',regionConfigured:!!Deno.env.get('AWS_REGION'),
    accessConfigured:!!Deno.env.get('AWS_ACCESS_KEY_ID'),
    secretConfigured:!!Deno.env.get('AWS_SECRET_ACCESS_KEY'),
    bucketConfigured:!!Deno.env.get('S3_BUCKET_NAME')
   }));
   throw fail('upload_signing_unavailable',503);
  }
  return answer({key,uploadUrl:url,expiresIn:60,maxBytes:limit,contentType:mime,...(writeOnce?{uploadHeaders:{'If-None-Match':'*'}}:{})});
 }
 if(b.action==='download'){
  ensure(typeof b.fileKey==='string','invalid_file_key',400);
  const parsed=parseS3Key(b.fileKey);const requested=String(b.kind||'');
  if(parsed.kind){ensure(parsed.projectId===project.id,'different_project_file');ensure(parsed.kind===requested,'file_kind_mismatch');}
  else ensure(requested==='chat'||requested==='final'||requested==='source','legacy_file_kind_unsupported');
  if(requested==='source'){
   ensure(parsed.ownerId===project.creator_id,'source_file_not_creator_owned');
   const {data:attachment,error}=await admin.from('project_attachments').select('id').eq('project_id',project.id).eq('file_url',b.fileKey).limit(1);
   if(error)throw fail('file_lookup_failed',503);ensure(attachment?.length,'file_not_in_project',404);
   if(user.id===project.freelancer_id)ensure(accepted(project),'project_not_accepted');
  }else{
   ensure(uuidRe.test(b.messageId),'message_id_required',400);
   const {data:message,error}=await admin.from('messages').select('id,sender_id,receiver_id,text,file_url').eq('id',b.messageId).eq('file_url',b.fileKey).maybeSingle();
   if(error)throw fail('message_lookup_failed',503);ensure(message,'file_message_not_found',404);
   const proof=await paymentProof(project);
   let legacyLinkConfirmed=false;
   if(parsed.legacy){
    const {data:verifiedLink,error:verifiedLinkError}=await admin.from('ax_legacy_delivery_links')
     .select('message_id').eq('message_id',b.messageId).eq('project_id',project.id)
     .eq('file_key',b.fileKey).maybeSingle();
    if(verifiedLinkError)throw fail('legacy_link_lookup_failed',503);
    legacyLinkConfirmed=!!verifiedLink;
   }
   const pairCount=parsed.legacy&&!legacyLinkConfirmed?await acceptedProjectCount(project):1;
   const access=authorizeBoundMessage({project,userId:user.id,key:b.fileKey,message,claimedKind:requested,acceptedProjectsForPair:pairCount,legacyLinkConfirmed,paymentVerified:proof.verified,rated:proof.rated,activeHold:proof.held});
   if(access.protectedFinal&&user.id===project.creator_id){
    const {data:decision,error:decisionError}=await admin.rpc('ax_authorize_paid_revision_download',{
     p_project_id:project.id,p_creator:user.id,p_message_id:message.id,p_file_key:b.fileKey
    });
    if(decisionError)throw fail('paid_revision_lookup_failed',503);
    ensure(decision==='allowed',
      ['payment_required','payment_held','paid_revision_mismatch','not_a_project_participant'].includes(decision)?decision:'paid_revision_lookup_failed',
      ['payment_required','payment_held','paid_revision_mismatch','not_a_project_participant'].includes(decision)?403:503);
   }
  }
  const disposition=requested==='final'?'attachment':'inline';
  const url=await getSignedUrl(s3(),new GetObjectCommand({Bucket:env('S3_BUCKET_NAME'),Key:b.fileKey,ResponseContentDisposition:disposition}),{expiresIn:60});
  return answer({downloadUrl:url,expiresIn:60});
 }
 return answer({error:'unknown_action'},400);
}
Deno.serve(async(req)=>{try{return await handle(req);}catch(e){const status=Number((e as any)?.status)||503;
 const safeCodes=new Set(['invalid_request','invalid_json','invalid_project','invalid_file_key','file_too_large','file_type_not_allowed','file_size_required','video_required','creator_only','accepted_editor_only','project_not_accepted','not_a_project_participant','invalid_file_kind','file_message_not_found','file_kind_mismatch','payment_required','rating_required','payment_held','paid_revision_mismatch','legacy_file_needs_project_link','file_not_in_project','different_project_file','message_id_required','wrong_project_partner','file_owner_mismatch','source_file_requires_attachment','legacy_file_kind_unsupported','file_owner_not_in_project','preview_editor_only','request_too_large','upload_signing_unavailable','delivery_revision_locked','delivery_lock_lookup_failed']);
 const code=(e instanceof Error&&safeCodes.has(e.message))?e.message:'secure_media_unavailable';
 return answer({error:code},status===400||status===403||status===404||status===413?status:503);
}});