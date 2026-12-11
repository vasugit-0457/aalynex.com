export const uuidRe=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const projectIdRe=/^[A-Za-z0-9_-]{1,128}$/;
export const kinds=Object.freeze(['source','chat','preview','final']);
export const allowedMime=/^(image\/(jpeg|png|webp|heic)|video\/(mp4|quicktime|webm|x-matroska|x-msvideo)|audio\/(mpeg|mp4|wav|ogg)|application\/pdf)$/i;
const videoExt=/\.(mp4|mov|webm|m4v|mkv|avi)(?:$|\?)/i;
export function fail(code,status=403){const e=new Error(code);e.status=status;return e;}
export function ensure(v,code,status=403){if(!v)throw fail(code,status);}
export function parseS3Key(key){
 ensure(typeof key==='string'&&key.length<=700&&!key.includes('..')&&!key.includes('\\')&&!key.includes('?')&&!key.includes('#'),'invalid_file_key',400);
 const owner=key.match(/^users\/([0-9a-f-]{36})\//i);ensure(owner&&uuidRe.test(owner[1]),'invalid_file_key',400);
 const scoped=key.match(/^users\/([0-9a-f-]{36})\/projects\/([A-Za-z0-9_-]{1,128})\/(source|chat|preview|final)\/([A-Za-z0-9._-]{1,175})$/);
 return {ownerId:owner[1],projectId:scoped?.[2]??null,kind:scoped?.[3]??null,legacy:!scoped};
}
export function validParticipant(project,userId){return project?.creator_id===userId||project?.freelancer_id===userId;}
export function accepted(project){return project?.status!=='open'&&!!project?.freelancer_id;}
export function authorizeUpload({project,userId,kind,mime,size}){
 ensure(project&&validParticipant(project,userId),'not_a_project_participant');
 ensure(kinds.includes(kind),'invalid_file_kind',400);
 ensure(allowedMime.test(mime),'file_type_not_allowed',400);
 ensure(Number.isSafeInteger(size)&&size>0,'file_size_required',400);
 const max=kind==='preview'?12*1024*1024:kind==='source'||kind==='chat'?250*1024*1024:5*1024*1024*1024;
 ensure(size<=max,'file_too_large',413);
 if(kind==='source')ensure(userId===project.creator_id,'creator_only');
 else ensure(accepted(project),'project_not_accepted');
 if(kind==='preview'||kind==='final'){
  ensure(userId===project.freelancer_id,'accepted_editor_only');
  ensure(/^video\//.test(mime),'video_required',400);
 }
 return max;
}
export function isProtectedEditorFinal({project,message,fileKey,claimedKind}){
 const k=parseS3Key(fileKey);
 return k.kind==='final'||claimedKind==='final'||/^Final Delivery(?:\b|:)/i.test(message?.text||'')||
 (message?.sender_id===project.freelancer_id&&message?.receiver_id===project.creator_id&&videoExt.test(fileKey)&&k.kind!=='preview');
}
export function authorizeBoundMessage({project,userId,key,message,claimedKind,acceptedProjectsForPair=1,legacyLinkConfirmed=false,paymentVerified=false,rated=false,activeHold=false}){
 ensure(project&&validParticipant(project,userId)&&accepted(project),'project_not_accepted');
 const parsed=parseS3Key(key);
 ensure(message?.file_url===key&&uuidRe.test(message.id),'file_message_not_found',404);
 ensure(message.sender_id===parsed.ownerId,'file_owner_mismatch');
 ensure([project.creator_id,project.freelancer_id].includes(message.sender_id)&&[project.creator_id,project.freelancer_id].includes(message.receiver_id),'wrong_project_partner');
 ensure(message.sender_id!==message.receiver_id&&[message.sender_id,message.receiver_id].includes(userId),'not_a_message_participant');
 if(!parsed.legacy){
  ensure(parsed.projectId===project.id,'different_project_file');
  ensure(parsed.kind!=='source','source_file_requires_attachment');
  ensure(parsed.kind===claimedKind,'file_kind_mismatch');
 }else{
  ensure(acceptedProjectsForPair===1||legacyLinkConfirmed===true,'legacy_file_needs_project_link');
  ensure(claimedKind==='chat'||claimedKind==='final','legacy_file_kind_unsupported');
 }
 if(parsed.kind==='preview')ensure(message.sender_id===project.freelancer_id,'preview_editor_only');
 const original=isProtectedEditorFinal({project,message,fileKey:key,claimedKind});
 if(original&&userId===project.creator_id){
  ensure(!activeHold,'payment_held');
  ensure(paymentVerified,'payment_required');
 }
 return {kind:parsed.kind||claimedKind,protectedFinal:original,legacy:parsed.legacy};
}
export function safeFilename(s){return String(s||'file').replace(/[^A-Za-z0-9._-]/g,'_').replace(/^\.+/,'').slice(-100)||'file';}