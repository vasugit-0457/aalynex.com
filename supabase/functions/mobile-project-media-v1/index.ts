// Aalynex Mobile Project Media v1 — authenticated, project-scoped S3 signing.
// New endpoint only. Does not change legacy web S3 signer, database or Razorpay.
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2';
import {S3Client, PutObjectCommand, GetObjectCommand} from 'https://esm.sh/@aws-sdk/client-s3@3';
import {getSignedUrl} from 'https://esm.sh/@aws-sdk/s3-request-presigner@3';

const cors={
 'Access-Control-Allow-Origin':'*',
 'Access-Control-Allow-Headers':'authorization,apikey,x-client-info,content-type',
 'Access-Control-Allow-Methods':'POST,OPTIONS',
 'Content-Type':'application/json; charset=utf-8',
 'Cache-Control':'no-store'
};
const respond=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:cors});
const validId=(v:unknown)=>typeof v==='string'&&v.length>0&&v.length<=128&&/^[A-Za-z0-9_-]+$/.test(v);
const validUuid=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const getError=(e:unknown)=>e instanceof Error?e.message:String(e);
const EXT_VIDEO=/\.(mp4|mov|m4v|mkv|webm|avi)$/i;
const allowedMime=/^(video\/(mp4|quicktime|webm|x-matroska|x-msvideo)|image\/(jpeg|png|webp|heic)|audio\/(mpeg|mp4|wav|ogg)|application\/pdf)$/i;
const MAX_BYTES=250*1024*1024; // intentional mobile-only limit; web's multipart 10GB is separate
const safeName=(n:unknown)=>String(n||'file').replace(/[^A-Za-z0-9._-]/g,'_').slice(-110)||'file';

Deno.serve(async(req:Request)=>{
 if(req.method==='OPTIONS')return new Response('ok',{headers:cors});
 if(req.method!=='POST')return respond({error:'method_not_allowed'},405);
 const bearer=(req.headers.get('Authorization')||'').match(/^Bearer\s+(\S+)$/i);
 if(!bearer)return respond({error:'sign_in_required'},401);
 try{
  const env=(k:string)=>{const value=Deno.env.get(k);if(!value)throw Error(`Missing server configuration: ${k}`);return value};
  const admin=createClient(env('SUPABASE_URL'),env('SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:{user},error:authError}=await admin.auth.getUser(bearer[1]);
  if(authError||!user)return respond({error:'sign_in_required'},401);
  const raw=await req.text();
  if(raw.length>12000)return respond({error:'request_too_large'},413);
  const input=(()=>{try{return JSON.parse(raw)}catch{return null}})();
  if(!input||typeof input!=='object'||Array.isArray(input))return respond({error:'bad_request'},400);
  const action=input.action;
  const projectId=input.projectId;
  if(!validId(projectId))return respond({error:'invalid_project'},400);
  const {data:project,error:projectError}=await admin.from('projects')
   .select('id,creator_id,freelancer_id,status,paid,edited_uploaded,budget')
   .eq('id',projectId).maybeSingle();
  if(projectError)return respond({error:'project_unavailable'},503);
  if(!project)return respond({error:'project_not_found'},404);
  const creator=project.creator_id===user.id;
  const editor=project.freelancer_id===user.id;
  if(!creator&&!editor)return respond({error:'not_a_project_participant'},403);
  const accepted=project.status!=='open'&&Boolean(project.freelancer_id);
  const verified=async()=>{
   if(project.paid!==true)return false;
   const {data,error}=await admin.from('ax_project_payment_proofs')
    .select('id').eq('project_id',projectId).not('verified_at','is',null).limit(1);
   if(error)throw Error('payment_evidence_unavailable');
   if(!data?.length)return false;
   const {data:intent,error:ie}=await admin.from('ax_project_order_intents').select('id').eq('project_id',projectId).maybeSingle();
   if(ie)throw Error('payment_hold_lookup_failed');
   if(intent){
    const {data:hold,error:he}=await admin.from('ax_project_payment_holds').select('intent_id').eq('intent_id',intent.id).eq('active',true).maybeSingle();
    if(he)throw Error('payment_hold_lookup_failed');
    if(hold)return false;
   }
   return true;
  };
  if(action==='payment_status'){
   const proof=await verified();
   return respond({projectId,editedUploaded:project.edited_uploaded===true,
    paid:project.paid===true,verified:proof,
    downloadUnlocked:project.paid===true&&proof});
  }
  if(action==='upload'){
   const kind=input.kind;
   if(!['source','chat','final'].includes(kind))return respond({error:'invalid_file_kind'},400);
   if(kind==='source'&&!creator)return respond({error:'creator_only'},403);
   if(kind==='final'&&(!editor||!accepted))return respond({error:'accepted_editor_only'},403);
   if(kind==='chat'&&!accepted)return respond({error:'chat_not_accepted'},403);
   const mime=String(input.mimeType||'');const size=Number(input.size);
   if(!allowedMime.test(mime)||!Number.isSafeInteger(size)||size<1||size>MAX_BYTES)
    return respond({error:'file_type_or_size_not_allowed',maxBytes:MAX_BYTES},400);
   if(kind==='final'){
    const {data:bound,error:be}=await admin.from('ax_project_order_intents').select('id')
     .eq('project_id',projectId).not('ax_final_message_id','is',null).limit(1);
    if(be||!Array.isArray(bound))return respond({error:'delivery_lock_lookup_failed'},503);
    if(bound.length)return respond({error:'delivery_revision_locked'},403);
   }
   const writeOnce=input.writeOnce===true;
   const filename=safeName(input.fileName);
   const key=`users/${user.id}/projects/${projectId}/${kind}/${crypto.randomUUID()}-${filename}`;
   const s3=new S3Client({region:env('AWS_REGION'),credentials:{accessKeyId:env('AWS_ACCESS_KEY_ID'),secretAccessKey:env('AWS_SECRET_ACCESS_KEY')}});
   const uploadUrl=await getSignedUrl(s3,new PutObjectCommand({Bucket:env('S3_BUCKET_NAME'),Key:key,ContentType:mime,
    ...(writeOnce?{IfNoneMatch:'*'}:{})}),{expiresIn:90,...(writeOnce?{signableHeaders:new Set(['if-none-match'])}:{})});
   if(writeOnce&&!new URL(uploadUrl).searchParams.get('X-Amz-SignedHeaders')?.split(';').includes('if-none-match'))
    return respond({error:'upload_signing_unavailable'},503);
   return respond({uploadUrl,key,contentType:mime,maxBytes:MAX_BYTES,expiresIn:90,...(writeOnce?{uploadHeaders:{'If-None-Match':'*'}}:{})});
  }
  if(action==='download'){
   const kind=input.kind;const fileKey=input.fileKey;
   if(!['source','chat','final'].includes(kind)||typeof fileKey!=='string'||fileKey.length>600||!/^users\/[0-9a-f-]{36}\//i.test(fileKey)||fileKey.includes('..'))
    return respond({error:'invalid_file_reference'},400);
   const ownerId=fileKey.split('/')[1];
   if(ownerId!==project.creator_id&&ownerId!==project.freelancer_id)return respond({error:'file_owner_not_in_project'},403);
   if(fileKey.includes('/projects/')&&!fileKey.includes(`/projects/${projectId}/`))return respond({error:'different_project_file'},403);
   if(kind==='source'){
    if(ownerId!==project.creator_id)return respond({error:'source_file_not_creator_owned'},403);
    const {data,error}=await admin.from('project_attachments').select('id').eq('project_id',projectId).eq('file_url',fileKey).limit(1);
    if(error)return respond({error:'file_reference_unavailable'},503);
    if(!data?.length)return respond({error:'file_not_in_project'},404);
    if(editor&&!accepted)return respond({error:'project_not_accepted'},403);
   }else{
    if(!validUuid(input.messageId))return respond({error:'message_id_required'},400);
    if(!accepted)return respond({error:'project_not_accepted'},403);
    const {data:message,error}=await admin.from('messages')
     .select('id,sender_id,receiver_id,text,file_url,conversation_id').eq('id',input.messageId).eq('file_url',fileKey).maybeSingle();
    if(error)return respond({error:'message_unavailable'},503);
    if(!message)return respond({error:'file_message_not_found'},404);
    if(message.sender_id!==ownerId)return respond({error:'file_owner_mismatch'},403);
    const pair=[project.creator_id,project.freelancer_id].sort().join('|');
    if([message.sender_id,message.receiver_id].sort().join('|')!==pair)return respond({error:'wrong_project_partner'},403);
    if(![message.sender_id,message.receiver_id].includes(user.id))return respond({error:'not_a_message_participant'},403);
    const embedded=fileKey.includes(`/projects/${projectId}/`);
    if(!embedded){
     // Old S3 paths omit project ID. When multiple jobs use the same pair,
     // a paid project's ID must never unlock a different unpaid video's key.
     const {data:related,error:relatedError}=await admin.from('projects').select('id')
      .or(`and(creator_id.eq.${project.creator_id},freelancer_id.eq.${project.freelancer_id}),and(creator_id.eq.${project.freelancer_id},freelancer_id.eq.${project.creator_id})`).limit(2);
     if(relatedError)return respond({error:'ambiguous_legacy_file'},503);
     if((related||[]).length!==1)return respond({error:'legacy_file_needs_project_link'},403);
    }
    // Treat any editor-to-creator video as potential final work even when
    // old web clients label it merely 'Video: ...'. Never expose prepayment URL.
    const editorToCreator=message.sender_id===project.freelancer_id&&message.receiver_id===project.creator_id;
    const protectedFinal=kind==='final'||String(message.text||'').startsWith('Final Delivery')||
      fileKey.includes('/final/')||(editorToCreator&&EXT_VIDEO.test(fileKey));
    if(creator&&editorToCreator&&protectedFinal){
     // The old mobile API has no preview kind. Preserve its existing payment
     // gate for ordinary scoped preview downloads, not the final-file pin.
     const ordinaryPreview=kind==='chat'&&fileKey.startsWith('users/'+project.freelancer_id+'/projects/'+projectId+'/preview/')&&
       !fileKey.includes('/final/')&&!/^Final Delivery(?:\b|:)/i.test(String(message.text||''));
     if(ordinaryPreview){
      if(!(await verified()))return respond({error:'payment_required'},403);
     }else{
      const {data:decision,error:decisionError}=await admin.rpc('ax_authorize_paid_revision_download',{
       p_project_id:projectId,p_creator:user.id,p_message_id:message.id,p_file_key:fileKey
      });
      if(decisionError)return respond({error:'paid_revision_lookup_failed'},503);
      if(decision!=='allowed'){
       const known=['payment_required','payment_held','paid_revision_mismatch','not_a_project_participant'].includes(decision);
       return respond({error:known?decision:'paid_revision_lookup_failed'},known?403:503);
      }
     }
    }
   }
   const s3=new S3Client({region:env('AWS_REGION'),credentials:{accessKeyId:env('AWS_ACCESS_KEY_ID'),secretAccessKey:env('AWS_SECRET_ACCESS_KEY')}});
   const downloadUrl=await getSignedUrl(s3,new GetObjectCommand({Bucket:env('S3_BUCKET_NAME'),Key:fileKey}),{expiresIn:90});
   return respond({downloadUrl,expiresIn:90});
  }
  return respond({error:'unknown_action'},400);
 }catch(e){console.error('mobile-project-media-v1',getError(e));return respond({error:'temporary_service_issue'},503);}
});
