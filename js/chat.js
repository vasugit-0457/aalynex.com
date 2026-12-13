// Aalynex V9.4: load the compact two-button styles even on older site shells.
// Versioned URL prevents an earlier cached CSS bundle from restoring review controls.
(function axLoadSimpleCheckoutStyle(){
  if(typeof document==='undefined'||document.getElementById('ax-v94-checkout-css'))return;
  const link=document.createElement('link');
  link.id='ax-v94-checkout-css';link.rel='stylesheet';
  link.href='/css/ax-delivery-v88.css?v=aalynex-v95';
  document.head.appendChild(link);
})();
// Text and ordinary chat-video outbox. Protected delivery attachments retain their existing flow.
// Session-memory only: reload/logout clears retry state; no hidden localStorage queue.
const axChatOutbox=new Map();
const axChatUUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function axChatOwner(id) {
 const epoch=window._accountSessionEpoch||0;
 if(!CU||CU.id!==id)throw Error('Account changed');
 return {id,epoch,owns:()=>!!CU&&CU.id===id&&(window._accountSessionEpoch||0)===epoch};
}
function axChatPrune() {
 for(const [id,e]of axChatOutbox)if(!e.owner.owns()){
  e.cancelled=true;e.controller?.abort();axChatOutbox.delete(id);
 }
}
function axChatSameRow(e,r) {
 return !!r&&r.id===e.id&&r.sender_id===e.myId&&r.receiver_id===e.otherId&&r.conversation_id===e.conversationId&&r.text===e.text&&(r.file_url||null)===(e.fileUrl||null)&&
   String(r.reply_to_message_id||'')===String(e.replyToMessageId||'');
}
function axChatObserveRow(row) {
 axChatPrune();const e=axChatOutbox.get(row?.id);
 if(!e||e.status==='uploading'||!e.owner.owns()||!axChatSameRow(e,row))return false;
 e.status='sent';e.time=Date.parse(row.created_at)||e.time;e.serverRow=row;
 return true;
}
function axChatMergeMessages(messages,myId) {
 axChatPrune();const list=Array.isArray(messages)?messages.slice():[];
 for(const e of axChatOutbox.values()){
  if(e.status==='uploading'||e.myId!==myId||e.otherId!==currentChatUserId||!e.owner.owns())continue;
  const index=list.findIndex(m=>m.id===e.id);
  const local={id:e.id,from:e.myId,text:e.text,file_url:e.fileUrl||null,time:e.time,replyToMessageId:e.replyToMessageId||null,_deliveryStatus:e.status};
  if(index<0)list.push(local);else list[index]={...list[index],_deliveryStatus:e.status};
 }
 return list.sort((a,b)=>a.time-b.time||String(a.id).localeCompare(String(b.id)));
}
function axChatPaint(e) {
 if(!e.owner.owns()||currentChatUserId!==e.otherId)return;
 const el=document.getElementById('chat-msgs-el');
 if(el){el.innerHTML=renderMsgs(DB.messages()[e.key]||[],e.myId);scrollChatToBottom();}
}
function axChatPendingHTML(m,isMine) {
 if(!isMine)return '';
 // Delivered/read state is communicated by Chat V2 ticks. Don't repeat "Sent" in text.
 // Pending send uses only a discreet clock; retry is offered ONLY when server
 // confirmation failed, never merely because the receiver is offline.
 if(m._deliveryStatus==='sent')return '';
 if(m._deliveryStatus==='sending')
   return '<div class="msg-time" role="status" aria-label="Sending message" title="Sending"><span aria-hidden="true">◷</span></div>';
 if(m._deliveryStatus==='failed')
   return `<div class="msg-time" role="alert"><span style="color:var(--red);">Not sent</span> <button type="button" class="btn btn-ghost btn-xs" data-chat-retry="${escapeHtml(m.id)}">Retry</button></div>`;
 if(m._deliveryStatus==='blocked')
   return '<div class="msg-time" role="alert">Message ID conflict — contact support.</div>';
 return '';
}
async function axChatWait(e,request) {
 if(!e.owner.owns()||e.cancelled)throw Error('Account changed');
 const controller=new AbortController();e.controller=controller;
 let timer;
 try {
  const query=typeof request.abortSignal==='function'?request.abortSignal(controller.signal):request;
  const result=await Promise.race([Promise.resolve(query),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('Request not confirmed'));},20000);})]);
  if(!e.owner.owns()||e.cancelled)throw Error('Account changed');return result;
 }finally{clearTimeout(timer);if(e.controller===controller)e.controller=null;}
}
async function axChatSession(e) {
 // Check current browser session before each possible database write.
 const {data,error}=await axChatWait(e,supaClient.auth.getSession());
 if(error||data?.session?.user?.id!==e.myId)throw Error('Sign in required');
}
async function axChatConversation(e) {
 const [a,b]=[e.myId,e.otherId].sort();
 const find=()=>supaClient.from('conversations').select('id').eq('user1_id',a).eq('user2_id',b).maybeSingle();
 let result=await axChatWait(e,find());
 if(result.error)throw result.error;
 if(result.data)return result.data.id;
 await axChatSession(e);
 result=await axChatWait(e,supaClient.from('conversations').insert({user1_id:a,user2_id:b}).select('id').single());
 if(result.error?.code==='23505')result=await axChatWait(e,find());
 if(result.error||!result.data?.id)throw Error('Conversation not confirmed');return result.data.id;
}
async function axChatLookup(e) {
 const result=await axChatWait(e,supaClient.from('messages').select('*').eq('id',e.id).maybeSingle());
 if(result.error)throw result.error;
 if(result.data&&!axChatSameRow(e,result.data)){e.status='blocked';throw Error('Message ID conflict');}
 return result.data;
}
function axChatConfirm(e,row) {
 if(!e.owner.owns()||!axChatSameRow(e,row))throw Error('Confirmation mismatch');
 e.status='sent';e.serverRow=row;e.time=Date.parse(row.created_at)||e.time;
 // Save only server-confirmed rows. Keep recent session receipts in memory so
 // a sync snapshot taken before this insert cannot erase a just-sent bubble.
 const all=DB.messages(),arr=all[e.key]||[];
 const message={id:e.id,from:e.myId,text:e.text,file_url:e.fileUrl||null,time:e.time,replyToMessageId:e.replyToMessageId||null};
 const old=arr.findIndex(m=>m.id===e.id);if(old<0)arr.push(message);else arr[old]=message;
 all[e.key]=arr;DB.saveMessages(all);renderedMessageIds.add(e.id);axChatPaint(e);
}
async function axChatAttempt(e) {
 if(!e.owner.owns()||e.inFlight||e.status==='sent'||e.status==='blocked')return {ok:e.status==='sent',id:e.id};
 e.inFlight=true;e.status='sending';axChatPaint(e);
 try {
  if(!supaClient)throw Error('No connection');
  await axChatSession(e);
  if(!e.conversationId)e.conversationId=await axChatConversation(e);
  let row=await axChatLookup(e);
  if(!row){
   await axChatSession(e);
   const result=await axChatWait(e,supaClient.from('messages').insert({id:e.id,conversation_id:e.conversationId,sender_id:e.myId,receiver_id:e.otherId,text:e.text,file_url:e.fileUrl||null,
    ...(e.replyToMessageId?{reply_to_message_id:e.replyToMessageId}:{})}).select('*').single());
   if(result.error){
    if(result.error.code!=='23505')throw result.error;
    row=await axChatLookup(e);
   }else row=result.data;
  }
  if(!row)throw Error('No server confirmation');
  axChatConfirm(e,row);return {ok:true,id:e.id};
 }catch(_){
  if(!e.owner.owns()){e.cancelled=true;axChatOutbox.delete(e.id);return {ok:false,cancelled:true};}
  // Realtime/polling may have confirmed the insert while its HTTP ACK failed.
  if(e.status==='sent'&&e.serverRow)return {ok:true,id:e.id};
  if(e.status!=='blocked')e.status='failed';axChatPaint(e);
  if(currentChatUserId===e.otherId)showToast(e.status==='blocked'?'Message ID conflict. Contact support.':'Message not confirmed. Use Retry on that message; do not retype it.', 'err');
  return {ok:false,id:e.id};
 }finally{e.inFlight=false;}
}
async function retryChatMessage(id) {
 axChatPrune();if(!axChatUUID.test(id))return;
 const e=axChatOutbox.get(id);
 if(!e||!e.owner.owns()||e.status!=='failed')return;
 return axChatAttempt(e);
}
async function sendMsg(myId,otherId,overrideFileUrl=null,overrideFileName=null,overrideText=null) {
 // Preserve protected preview/final delivery behavior. Ordinary chat uploads
 // enter the confirmed-message outbox directly via handleChatUpload.
 if(overrideFileUrl)return axLegacyAttachmentSendMsg(myId,otherId,overrideFileUrl,overrideFileName,overrideText);
 axChatPrune();let owner;
 try{owner=axChatOwner(myId);}catch{return {ok:false,cancelled:true};}
 if(typeof otherId!=='string'||!axChatUUID.test(otherId)||myId===otherId)return {ok:false};
 const inp=document.getElementById('chat-inp-el');
 const programmatic=typeof overrideText==='string'&&overrideText.length>0;
 if(!programmatic&&currentChatUserId!==otherId)return {ok:false};
 const text=programmatic?overrideText:String(inp?.value||'').trim();
 if(!text)return;
 // Avoid unbounded retry state in long-running sessions; never silently drop
 // unconfirmed messages. Confirmed receipts can be evicted after 200 entries.
 if(axChatOutbox.size>=200){for(const [id,e]of axChatOutbox)if(e.status==='sent'){axChatOutbox.delete(id);break;}}
 if(axChatOutbox.size>=200){showToast('Too many unconfirmed messages. Retry existing messages first.','err');return {ok:false};}
 const replyToMessageId=!programmatic&&window.axChatV2?.enabled
    ? window.axChatV2.takeReply(myId,otherId) : null;
 const id=crypto.randomUUID();
 const e={id,myId,otherId,text,owner,key:[myId,otherId].sort().join('_'),time:Date.now(),status:'sending',conversationId:null,inFlight:false,replyToMessageId};
 axChatOutbox.set(id,e);if(!programmatic&&inp)inp.value='';
 return axChatAttempt(e);
}
// Dedicated UUID-only action; no dynamic function-name evaluation / onclick text.
document.addEventListener('click',event=>{
 const button=event.target?.closest?.('[data-chat-retry]');if(!button)return;
 const id=button.getAttribute('data-chat-retry');if(!axChatUUID.test(id||''))return;
 event.preventDefault();void retryChatMessage(id);
});

// ════════════════════════════════════
//  CHAT — messaging, realtime, polling
// ════════════════════════════════════
function toggleChat() {
  const chatList = document.querySelector('.chat-list');
  const btn = document.getElementById('chatToggleBtn');
  if (!chatList || !btn) return; // ✅ safety
  chatList.classList.toggle('open');
  btn.innerText = chatList.classList.contains('open') ? "Close" : "Chats";
}

function updateChatHeaderPresence() {
  if (!currentChatUserId) return;
  const dot = document.getElementById('chat-online-dot');
  const statusText = document.getElementById('chat-status-text');
  if (!dot || !statusText) return;
  if (onlineUsers.has(currentChatUserId)) {
    dot.style.background = 'var(--green)';
    statusText.textContent = 'Online';
    statusText.style.color = 'var(--green)';
  } else {
    dot.style.background = 'var(--text-3)';
    statusText.textContent = 'Offline';
    statusText.style.color = 'var(--text-3)';
  }
}

function updateChatSidebarPreviews() {
  document.querySelectorAll('.cc-item').forEach(el => {
    const uid = el.getAttribute('data-uid');
    if (uid) {
      const key = [CU.id, uid].sort().join('_');
      const msgs = DB.messages()[key] || [];
      const last = msgs[msgs.length - 1];
      let previewText = 'No messages yet';
      if (last) {
        if (last.file_url) previewText = 'Video Attachment';
        else if (last.text.startsWith('[NEGOTIATION_REQ]')) previewText = 'New Negotiation Offer';
        else previewText = last.text;
      }
      const prevEl = el.querySelector('.cc-prev');
      if (prevEl) prevEl.textContent = previewText;
    }
  });
}

function scrollChatToBottom() {
  const el = document.getElementById('chat-msgs-el');
  if (!el) return;
  requestAnimationFrame(() => {
    el.scrollTop = el.scrollHeight;
    requestAnimationFrame(() => { el.scrollTop = el.scrollHeight; });
  });
}

function chatBack() {
  if(window.axChatV2?.enabled)window.axChatV2.cancelReply();
  document.querySelector('.chat-wrap')?.classList.remove('show-chat');
}

function buildChat(myId, otherDefaultId) {
  if(window.axChatV2?.enabled)window.axChatV2.cancelReply();
  const myProjects = DB.projects().filter(p => (p.creatorId === myId || p.freelancerId === myId) && p.status !== 'open');
  const relatedUserIds = [...new Set(myProjects.map(p => p.creatorId === myId ? p.freelancerId : p.creatorId).filter(id => id))];
  const allUsers = DB.users().filter(u => relatedUserIds.includes(u.id));

  const conversations = allUsers.map(u => {
    const key  = [myId, u.id].sort().join('_');
    const msgs = DB.messages()[key] || [];
    const last = msgs[msgs.length - 1];
    return { user: u, key, msgs, last };
  });
  const activeConvo = conversations.find(c => c.user.id === otherDefaultId) || conversations[0];
  const activeKey   = activeConvo?.key || (otherDefaultId ? [myId, otherDefaultId].sort().join('_') : '');

  return `
  <div class="chat-wrap">
    <button id="chatToggleBtn" class="chat-toggle" onclick="toggleChat()">Chats</button>
    <div class="chat-list">${conversations.map(c => `
        <div class="cc-item${escapeHtml(c.key === activeKey ? ' active' : '')}" data-uid="${escapeHtml(c.user.id)}" data-app-click="${appEvent("switchChat", [String(myId ?? ''), String(c.user.id ?? '')])}">
          <div class="c-av">${escapeHtml(c.user.avatar)}</div>
          <div style="min-width:0;">
            <div class="cc-name">${escapeHtml(c.user.name)}</div>
            <div class="cc-prev">${escapeHtml(c.last?.file_url ? 'Video Attachment' : (c.last?.text?.includes('[NEGOTIATION') ? 'New Offer' : (c.last?.text || 'No messages yet')))}</div>
          </div>
        </div>`).join('') || `<div style="padding:14px;font-size:.78rem;color:var(--text-3);">You must accept a project first</div>`}
    </div>
    <div class="chat-area">${activeConvo ? `
        <div class="ch-header">
          <button class="chat-back" onclick="chatBack()" aria-label="Back">‹</button>
          <div class="c-av" style="width:28px;height:28px;font-size:.7rem;">${escapeHtml(activeConvo.user.avatar)}</div>
          <div class="online-dot" id="chat-online-dot"></div>
          <span>${escapeHtml(activeConvo.user.name)}</span>
          <span id="chat-status-text" style="font-size:.7rem;margin-left:4px;color:var(--text-3);">Connecting…</span>
        </div>
        <div class="chat-msgs" id="chat-msgs-el">${renderMsgs(activeConvo.msgs, myId)}</div>
        <div class="chat-inp-bar">
          <label for="chat-upload-${escapeHtml(activeConvo.user.id)}" style="cursor:pointer; display:flex; align-items:center; margin-right:4px; color:var(--text-3); transition:color .2s;" onmouseover="this.style.color='var(--accent)'" onmouseout="this.style.color='var(--text-3)'">
             <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>
          </label>
          <input type="file" id="chat-upload-${escapeHtml(activeConvo.user.id)}" accept="video/*" style="display:none;" data-app-change="${appEvent("handleChatUpload", [{ appRef: "element" }, String(myId ?? ''), String(activeConvo.user.id ?? '')])}"/>
          <input class="chat-inp" id="chat-inp-el" placeholder="Type a message…"
            data-app-keydown="${appEvent("sendMsg", [String(myId ?? ''), String(activeConvo.user.id ?? '')], { key: 'Enter' })}"/>
          <button class="btn btn-primary btn-sm" data-app-click="${appEvent("sendMsg", [String(myId ?? ''), String(activeConvo.user.id ?? '')])}">Send</button>
        </div>`
      : '<div style="flex:1;display:flex;align-items:center;justify-content:center;color:var(--text-3);font-size:.85rem;">No active conversations</div>'}
    </div>
  </div>`;
}
// A server-confirmed, per-MESSAGE linkage. No filename, date, or pair-based guesses.
const axLegacyLinks = new Map();
const axLegacyPending = new Set();
async function axGetConfirmedLegacyLink(messageId) {
  const id=String(messageId||'');
  if(axLegacyLinks.has(id))return axLegacyLinks.get(id);
  if(!supaClient||!CU)return null;
  const owner=axChatOwner(CU.id);
  const {data,error}=await supaClient.functions.invoke('project-media-v2',
    {body:{action:'resolve_legacy',messageId:id}});
  if(!owner.owns())return null;
  const link=!error&&data?.confirmed===true&&String(data.messageId)===id&&
    typeof data.projectId==='string'?{projectId:data.projectId,projectTitle:String(data.projectTitle||'')}:null;
  axLegacyLinks.set(id,link);
  return link;
}
function axQueueLegacyLookup(messageId){
  const id=String(messageId||'');
  if(axLegacyLinks.has(id)||axLegacyPending.has(id)||!supaClient||!CU)return;
  const owner=axChatOwner(CU.id);
  axLegacyPending.add(id);
  void axGetConfirmedLegacyLink(id).catch(()=>{if(owner.owns())axLegacyLinks.set(id,null);}).finally(()=>{
    if(!owner.owns())return;
    axLegacyPending.delete(id);
    const box=document.getElementById('chat-msgs-el');
    if(!box||!currentChatUserId||!CU)return;
    const key=[CU.id,currentChatUserId].sort().join('_');
    box.innerHTML=renderMsgs(DB.messages()[key]||[],CU.id);
  });
}
// Editor uploads ONLY a low-resolution watermarked sample from a locally selected
// video. The existing original remains untouched and is never served for preview.
function axUploadLegacyPreview(messageId){
  // File picker must open synchronously from the user's click (browser user activation).
  if(!CU||CU.role!=='freelancer'||!currentChatUserId||!supaClient){
    showToast('Editor sign-in required.','err','');return;
  }
  const input=document.createElement('input');input.type='file';input.accept='video/*';
  input.onchange=async()=>{
    const file=input.files?.[0];if(!file)return;
    try{
      if(!file.type.startsWith('video/'))throw Error('Select the original video file for this delivery.');
      const link=await axGetConfirmedLegacyLink(messageId);
      const project=link&&DB.projects().find(p=>String(p.id)===String(link.projectId));
      if(!project||String(project.freelancerId)!==String(CU.id)||String(project.creatorId)!==String(currentChatUserId))
        throw Error('This delivery is not confirmed for your project.');
      if(typeof axMakeSafePreview!=='function'||typeof axUploadScopedPreview!=='function')
        throw Error('Preview generator is unavailable. Open Aalynex in updated desktop Chrome.');
      showToast('Creating a short watermarked preview…','info','');
      const sample=await axMakeSafePreview(file,project.title||project.id);
      const key=await axUploadScopedPreview(sample,project.id);
      const sent=await sendMsg(CU.id,project.creatorId,key,sample.name,'Project Preview: '+String(project.title||project.id));
      if(!sent?.ok)throw Error('Preview uploaded, but chat message was not confirmed. Check before retrying.');
      showToast('Watermarked preview sent. Original stays locked.','ok','');
    }catch(e){showToast('Preview was not sent: '+String(e?.message||e),'err','');}
    finally{input.value='';}
  };
  input.click();
}

async function axMessageSignedUrl(messageId) {
  if (!CU || !currentChatUserId || !supaClient) throw new Error('Sign in and open a conversation.');
  const key = [CU.id, currentChatUserId].sort().join('_');
  const msg = (DB.messages()[key] || []).find(m => String(m.id) === String(messageId));
  if (!msg || !msg.file_url || !isS3Key(msg.file_url)) throw new Error('Secure project attachment unavailable.');
  const scoped = String(msg.file_url).match(/\/projects\/([A-Za-z0-9_-]+)\/(source|chat|preview|final)\//);
  const possible = DB.projects().filter(p => p.status !== 'open' &&
    ((String(p.creatorId) === String(CU.id) && String(p.freelancerId) === String(currentChatUserId)) ||
     (String(p.creatorId) === String(currentChatUserId) && String(p.freelancerId) === String(CU.id))));
  const link = scoped ? null : await axGetConfirmedLegacyLink(messageId);
  const project = scoped ? possible.find(p => String(p.id) === scoped[1]) : link ? possible.find(p => String(p.id) === String(link.projectId)) : (possible.length === 1 ? possible[0] : null);
  if (!project) throw new Error('This older attachment needs exact project verification. Contact support; do not pay twice.');
  const kind = scoped ? scoped[2] :
    (/^Final Delivery/.test(String(msg.text||'')) ||
     (String(msg.from) === String(project.freelancerId) && /\.(mp4|mov|webm|m4v|mkv|avi)$/i.test(String(msg.file_url)))) ? 'final' : 'chat';
  const {data,error} = await supaClient.functions.invoke('project-media-v2',
    {body:{action:'download',projectId:project.id,kind,fileKey:msg.file_url,messageId:msg.id}});
  if (error || !data?.downloadUrl) {
    const reason=String(data?.error||'');
    throw new Error(reason==='payment_required'?'Original locked until verified payment.':
      reason==='rating_required'?'Original needs server verification before download.':
      reason==='legacy_file_needs_project_link'?'Older file needs exact project verification.':
      'Secure attachment could not be authorized.');
  }
  const valid = validatedHttpUrl(data.downloadUrl);
  if(!valid)throw new Error('Secure download URL invalid.');
  return valid;
}

async function axOpenMessageMedia(messageId, elementId) {
  try {
    const url = await axMessageSignedUrl(messageId);
    const container = document.getElementById(elementId);
    if (!container) return;
    container.replaceChildren();
    const video = document.createElement('video');
    video.controls = true; video.preload = 'metadata'; video.playsInline = true;
    video.controlsList = 'nodownload'; video.src = url;
    video.style.cssText = 'max-width:100%;max-height:250px;border-radius:12px;';
    container.appendChild(video);
    video.play().catch(()=>{});
  } catch (e) {showToast(e.message || 'Cannot open attachment.','err','');}
}
async function axDownloadMessageFile(messageId) {
  try {
    const url = await axMessageSignedUrl(messageId);
    const a = document.createElement('a');a.href=url;a.target='_blank';a.rel='noopener noreferrer';
    document.body.appendChild(a);a.click();a.remove();
  } catch (e) {showToast(e.message || 'Cannot download attachment.','err','');}
}

// Read-only status refresh. Paint offer cards only, never rebuild the chat
// or infer an offer's state from unrelated free-text messages.
let axOfferStatusTimer = null, axOfferStatusBusy = false;
function axOfferStatusView(row, allowActions, failed = false) {
  if (failed) return {key:'error',label:'Offer status unavailable — checking again',actions:false};
  const labels = {
    pending:'Awaiting response', accepted:'Offer Accepted', rejected:'Offer Rejected',
    outdated:'Outdated Offer', expired:'Offer Expired', unavailable:'Offer Unavailable',
    payment_locked:'Payment locked — offer unavailable'
  };
  const state = row?.state;
  if (!Object.prototype.hasOwnProperty.call(labels,state)) return {key:'unverified',label:'Unverified offer — request a fresh counter-offer',actions:false};
  const actions = state === 'pending' && row.can_respond === true && allowActions === true;
  return {key:state+(actions?':actions':''),label:labels[state],actions};
}
function axPaintOfferStatus(node, view) {
  const target = node.querySelector('[data-ax-offer-status]');
  if (!target || target.dataset.axOfferStatus === view.key) return;
  // A locally submitted response may still be in flight. Do not replace its controls.
  if (target.querySelector('button:disabled')) return;
  target.dataset.axOfferStatus = view.key;
  target.replaceChildren();
  const label = document.createElement('span');
  label.textContent = view.label;
  label.style.cssText = 'font-size:0.8rem;font-weight:600;color:var(--text-3)';
  if (view.key==='accepted') label.style.color='var(--green)';
  if (view.key==='rejected') label.style.color='var(--red)';
  target.appendChild(label);
  if (view.actions) {
    const template = node.querySelector('template');
    if (template) target.appendChild(template.content.cloneNode(true));
  }
}
function axQueueOfferStatus(delay = 0) {
  if (axOfferStatusBusy) return;
  if (axOfferStatusTimer !== null) clearTimeout(axOfferStatusTimer);
  axOfferStatusTimer = setTimeout(() => { axOfferStatusTimer = null; void axRefreshOfferStatuses(); },delay);
}
async function axOfferStatusRequest(request) {
  let timer;
  const controller = new AbortController();
  try {
    const query = typeof request?.abortSignal === 'function' ? request.abortSignal(controller.signal) : request;
    return await Promise.race([Promise.resolve(query), new Promise((_, reject) => {
      timer=setTimeout(()=>{controller.abort();reject(Error('Offer status timeout'));},10000);
    })]);
  } finally { clearTimeout(timer); }
}
async function axRefreshOfferStatuses() {
  if (axOfferStatusBusy || !CU?.id || !supaClient) return;
  const account = String(CU.id), epoch = String(window._accountSessionEpoch || 0);
  const box = document.getElementById('chat-msgs-el');
  const scoped = () => Array.from(box?.querySelectorAll('[data-ax-offer-id]') || []).filter(n =>
    n.dataset.axOfferAccount === account && n.dataset.axOfferEpoch === epoch);
  const nodes = scoped();
  if (!nodes.length) return;
  const current = () => String(CU?.id || '') === account &&
    String(window._accountSessionEpoch || 0) === epoch && document.getElementById('chat-msgs-el') === box;
  if (document.hidden) { axQueueOfferStatus(6000); return; }
  axOfferStatusBusy = true;
  try {
    const ids = [...new Set(nodes.map(n=>n.dataset.axOfferId).filter(id=>axChatUUID.test(id)))];
    const auth = await axOfferStatusRequest(supaClient.auth.getSession());
    if (!current()) return;
    if (auth?.error || auth?.data?.session?.user?.id !== account) throw Error('Session changed');
    const rows = new Map();
    for (let i=0;i<ids.length;i+=100) {
      const batch = ids.slice(i,i+100);
      const result = await axOfferStatusRequest(supaClient.rpc('ax_negotiation_offer_statuses',{p_offer_ids:batch}));
      if (!current()) return;
      if (result?.error || !Array.isArray(result?.data)) throw Error('Offer status unavailable');
      for (const row of result.data) if (batch.includes(row?.offer_id)) rows.set(row.offer_id,row);
    }
    for (const n of nodes) {
      if (!current() || !box.contains(n)) continue;
      axPaintOfferStatus(n,axOfferStatusView(rows.get(n.dataset.axOfferId), n.dataset.axOfferAction==='true'));
    }
  } catch (_) {
    if (current()) for (const n of nodes) if (box.contains(n)) axPaintOfferStatus(n,axOfferStatusView(null,false,true));
  } finally {
    axOfferStatusBusy = false;
    // Stop when the chat closes. Re-rendered cards get an immediate follow-up.
    const active = document.getElementById('chat-msgs-el');
    if (CU?.id && active?.querySelector('[data-ax-offer-id]')) {
      axQueueOfferStatus(current() && scoped().every(n=>nodes.includes(n)) ? 6000 : 0);
    }
  }
}

function renderMsgs(msgs, myId) {
  msgs = axChatMergeMessages(msgs, myId);
  if (!msgs || !msgs.length)
    return '<div style="text-align:center;">Start the conversation!</div>';

  const isCreator = CU.role === 'creator';

  return msgs.map((m, idx) => {
    const isMine    = String(m.from).toLowerCase() === String(myId).toLowerCase();
    const chatV2Ticks = window.axChatV2?.enabled ? window.axChatV2.ticks(m, isMine) : '';
    const replyQuote = window.axChatV2?.enabled ? window.axChatV2.quotedMessage(m,msgs) : '';
    const replyAction = window.axChatV2?.enabled ? window.axChatV2.replyButton(m) : '';
    const timeAlign = isMine ? 'text-align:right' : '';
    const flexAlign = isMine ? 'flex-end' : 'flex-start';

    if(isMine && ['sending','failed','blocked'].includes(m._deliveryStatus)) {
      return `<div style="display:flex;flex-direction:column;align-items:flex-end;margin-bottom:8px"><div class="msg sent">${replyQuote}${escapeHtml(m.text)}</div>${axChatPendingHTML(m,true)}</div>`;
    }
    if (m.file_url) {
      // Each preview is tied to its own project and one final revision.
      const previewScope = String(m.file_url).match(/\/projects\/([A-Za-z0-9_-]+)\/preview\//);
      if (previewScope && /^Project Preview:/i.test(String(m.text || ''))) {
        const previewProject = DB.projects().find(p =>
          String(p.id) === previewScope[1] &&
          String(p.freelancerId) === String(m.from) &&
          [p.creatorId,p.freelancerId].some(id => String(id) === String(myId)) &&
          [p.creatorId,p.freelancerId].some(id => String(id) === String(currentChatUserId)));
        if (previewProject) {
          const current = axDeliveryRevision.latest(msgs,previewProject);
          // The latest preview is opened from its final card. Do not duplicate it.
          if (current?.preview && String(current.preview.id) === String(m.id)) return '';
          const awaiting = !current || Number(m.time) > Number(current.final.time);
          return '<div class="msg-time" style="margin:9px 0;text-align:center;">'
            + escapeHtml(awaiting ? 'Watermarked preview uploaded · final delivery pending'
              : 'Earlier watermarked preview · replaced by newer delivery')
            + '</div>';
        }
      }      // Legacy acceptance messages reused a creator upload under the editor's
      // sender_id. Their metadata is not a final delivery or payment evidence.
      if (/^📁 Project File \(uploaded by creator\):/.test(String(m.text||''))) {
        const att=(DB.attachments()||[]).find(a=>a.file_url===m.file_url);
        const project=att&&DB.projects().find(p=>
          String(p.id)===String(att.projectId)&&p.status!=='open'&&
          [p.creatorId,p.freelancerId].some(id=>String(id)===String(myId))&&
          [p.creatorId,p.freelancerId].some(id=>String(id)===String(currentChatUserId)));
        const verified=!!(project&&att?.id);
        const fromCreator=verified&&String(project.creatorId)===String(myId);
        const controls=verified
          ? '<button type="button" class="btn btn-ghost btn-xs" data-app-click="'+appEvent('axOpenCreatorSource',[String(project.id),String(att.id),'view'])+'">▶ Open</button>'
           +'<button type="button" class="btn btn-ghost btn-xs" data-app-click="'+appEvent('axOpenCreatorSource',[String(project.id),String(att.id),'download'])+'">⬇ Save</button>'
          : '<span style="font-size:.75rem;color:var(--text-3);">Open Ongoing → Raw Files, or contact support to verify this legacy attachment.</span>';
        const fileName=att?.name||String(m.text).replace(/^📁 Project File \(uploaded by creator\):\s*/,'');
        return '<div style="display:flex;justify-content:'+(fromCreator?'flex-end':'flex-start')+';margin-bottom:9px;">'
          +'<div class="msg-video" style="padding:12px;max-width:340px;">'
          +'<div class="msg-video-label"><strong>'+(verified?'Creator source attachment':'Unverified source attachment')+'</strong></div>'
          +'<div class="ax-delivery-filename">'+escapeHtml(fileName)+'</div>'
          +'<div class="ax-delivery-actions">'+controls+'</div>'
          +'<div class="msg-video-footer"><span>'+(verified?(fromCreator?'You (creator)':'From creator'):'Project verification needed')+'</span><span>'+escapeHtml(fmtTime(m.time))+'</span></div>'
          +'</div></div>';
      }
      const fnameFromMessage = axDeliveryRevision.cleanText(m.text).replace(/^(Raw Video: |Video: |Final Delivery: |Final Delivery)/, '').trim();
      const fname = /\/final\//.test(String(m.file_url)) ? axFinalOriginalName(m.file_url) : (fnameFromMessage || 'attachment');
      const scoped = String(m.file_url).match(/\/projects\/([A-Za-z0-9_-]+)\//);
      const possible = DB.projects().filter(p => p.status !== 'open' &&
        ((String(p.creatorId) === String(myId) && String(p.freelancerId) === String(currentChatUserId)) ||
         (String(p.freelancerId) === String(myId) && String(p.creatorId) === String(currentChatUserId))));
      const legacyFinal = !scoped && /^Final Delivery/.test(String(m.text||''));
      if(legacyFinal && !axLegacyLinks.has(String(m.id)) && !axLegacyPending.has(String(m.id)))
        Promise.resolve().then(()=>axQueueLegacyLookup(m.id));
      const confirmedLink = legacyFinal ? axLegacyLinks.get(String(m.id)) : null;
      const proj = scoped ? possible.find(p => String(p.id) === scoped[1]) :
        confirmedLink ? possible.find(p => String(p.id) === String(confirmedLink.projectId)) :
        (possible.length === 1 ? possible[0] : null);
      const final = /^Final Delivery/.test(String(m.text||'')) || /\/final\//.test(String(m.file_url)) ||
        (!isMine && isCreator && !String(m.file_url).includes('/preview/') && /\.(mp4|mov|webm|m4v|mkv|avi)$/i.test(String(m.file_url)));
      const secureFinal = final && !isMine && isCreator;
      const revision = (proj && final) ? axDeliveryRevision.forFinal(msgs,proj,m.id) : null;
      const latestRevision = revision?.isLatest === true;
      const oldRevision = !!revision && !latestRevision;
      // Payment is server-owned. Never trust the local project.paid cache as an unlock.
      const payProof = proj ? axVerifiedChatPayments.get(axChatProofKey(proj.id)) : null;
      const unlocked = !!(payProof && payProof.verified && payProof.unlocked);
      if(secureFinal && proj && latestRevision) axQueueVerifiedChatPayment(String(proj.id));
      // Only separately uploaded PREVIEW objects (not the original) are eligible
      // for prepayment playback. It must be from the actual assigned editor.
      const previewMsg = revision?.preview || null;
      const id = `ax-media-${idx}`;
      // A freelancer's own final is a delivery revision, not an ordinary chat attachment.
      // The helper uses the already verified project/revision and preserves secure media actions.
      if (isMine && CU.role === 'freelancer' && proj && revision) {
        return axEditorFinalCard(m, proj, revision, previewMsg, id);
      }
      const openAction = appEvent('axOpenMessageMedia', [String(m.id||''), id]);
      const saveAction = appEvent('axDownloadMessageFile', [String(m.id||'')]);
      let controls = '';
      if (secureFinal) {
        if (oldRevision) {
          controls = '<span style="font-size:.78rem;color:var(--text-3);">Earlier revision — replaced by newer final. No checkout on old uploads.</span>';
        } else if (!proj || !latestRevision || revision.pendingNewPreview) {
          controls = '<span style="font-size:.78rem;color:var(--text-3);">A newer preview is awaiting its final, or this delivery needs verification. Do not pay yet.</span>';
        } else {
          // A preview must belong to THIS exact final (never the first preview).
          const previewControl = previewMsg
            ? `<button class="btn btn-ghost btn-xs ax-two-preview" data-app-click="${appEvent('axOpenMessageMedia',[String(previewMsg.id),id])}">▶ Preview</button>`
            : `<button class="btn btn-ghost btn-xs ax-two-preview" disabled aria-disabled="true" title="No confirmed matching preview">▶ Preview</button>`;
          const actionControl = unlocked
            ? `<button class="btn btn-primary btn-xs ax-two-action ax-download-original" data-app-click="${saveAction}">⬇ Download</button>`
            : `<button class="btn btn-primary btn-xs ax-two-action ax-secure-pay-btn" ${!previewMsg?'disabled aria-disabled="true" title="Waiting for this final’s matching preview"':''} data-app-click="${appEvent('axPayInChat',[String(proj.id),String(m.id)])}">Pay</button>`;
          controls = `${previewControl}${actionControl}`;
        }
      } else if(final && isMine && oldRevision) {
        controls = '<span style="font-size:.78rem;color:var(--text-3);">Earlier final revision — replaced.</span>';
      } else if(final && isMine && legacyFinal && proj && String(proj.freelancerId)===String(myId) && !previewMsg) {
        controls = `<button class="btn btn-primary btn-xs" data-app-click="${appEvent('axUploadLegacyPreview',[String(m.id)])}">🎬 Upload watermarked preview</button>`;
      } else {
        controls = `<button class="btn btn-ghost btn-xs" data-app-click="${openAction}">▶ Open</button>
                    <button class="btn btn-ghost btn-xs" data-app-click="${saveAction}">⬇ Save</button>`;
      }
      const label = oldRevision ? 'Earlier final delivery (replaced)' : secureFinal ? 'Protected final delivery' : 'Project attachment';
      // The final action is always server-verified, not a UI flag.
      return `<div style="display:flex;flex-direction:column;align-items:${escapeHtml(flexAlign)};margin-bottom:9px;width:100%;">
        <div class="msg-video ${escapeHtml(isMine?'sent-video':'')} ${secureFinal?'ax-protected-delivery':''}" ${secureFinal&&proj?`data-ax-project-id="${escapeHtml(String(proj.id))}"`:''} style="padding:12px;max-width:340px;">

          <div class="msg-video-label"><span style="font-weight:800">${escapeHtml(label)}</span></div>
          ${secureFinal && proj ? `<div class="ax-delivery-project">${escapeHtml(proj.title||proj.id)}</div>` : ''}
          <div class="ax-delivery-filename">${escapeHtml(fname)}</div>

          <div id="${id}"></div>
          <div class="ax-delivery-actions">${controls}</div>
          <div class="msg-video-footer"><span>${escapeHtml(isMine?'You':'Sent')}</span><span>${escapeHtml(fmtTime(m.time))}</span></div>
        </div>
      </div>`;
    }

    if (m.text.startsWith('[NEGOTIATION_REQ]')) {
      const parts = m.text.split('|');
      const projId = parts[1];
      const newPrice = parts[2];
      const newDate = parts[3];
      const note = parts[4] || '';

      const allowActions = !isMine && isCreator;
      const actionsHtml = allowActions ? `
            <div style="display:flex; gap:6px; margin-top:10px;">
              <button class="btn btn-green-btn btn-xs" data-app-click="${appEvent("acceptNegotiation", [{ appRef: "element" }, String(attrSafe(projId) ?? ''), String(attrSafe(newPrice) ?? ''), String(attrSafe(newDate) ?? ''), String(attrSafe(m.from) ?? ''), String(m.id ?? '')])}">Accept Offer</button>
              <button class="btn btn-danger btn-xs" style="border:1px solid var(--red); color:var(--red);" data-app-click="${appEvent("rejectNegotiation", [{ appRef: "element" }, String(attrSafe(projId) ?? ''), String(attrSafe(m.from) ?? ''), String(m.id ?? '')])}">Reject</button>
            </div>` : '';
      const buttonsHtml = `<div data-ax-offer-id="${escapeHtml(String(m.id || ''))}" data-ax-offer-account="${escapeHtml(String(myId))}" data-ax-offer-epoch="${escapeHtml(String(window._accountSessionEpoch || 0))}" data-ax-offer-action="${allowActions}" style="margin-top:10px;">
        <div data-ax-offer-status="" role="status"><span style="font-size:0.8rem;color:var(--text-3);">Checking offer status…</span></div>
        <template>${actionsHtml}</template></div>`;
      axQueueOfferStatus();

      return `
      <div style="display:flex; flex-direction:column; align-items:${escapeHtml(flexAlign)}; margin-bottom:8px; width:100%;">
        <div class="msg ${escapeHtml(isMine ? 'sent' : 'received')}" style="border:2px solid var(--accent); background: ${escapeHtml(isMine ? 'var(--accent)' : 'var(--accent-soft)')};">
          <strong style="display:block; margin-bottom:4px;">Negotiation Offer</strong>
          <div>New Price: <strong>₹${escapeHtml(fmt(newPrice))}</strong></div>
          <div>New Deadline: <strong>${escapeHtml(fmtDate(newDate))}</strong></div>
          ${note ? `<div style="margin-top:6px; font-style:italic;">"${escapeHtml(note)}"</div>` : ''}
          ${buttonsHtml}
        </div>
        <div class="msg-time" style="${escapeHtml(timeAlign)}; width:100%; margin-top:2px;">${escapeHtml(fmtTime(m.time))}${chatV2Ticks}</div>${axChatPendingHTML(m,isMine)}
      </div>`;
    }

    return `
      <div style="display:flex; flex-direction:column; align-items:${escapeHtml(flexAlign)}; margin-bottom:8px; width:100%;">
        <div class="msg ${escapeHtml(isMine ? 'sent' : 'received')}" data-axv2-msg-id="${escapeHtml(String(m.id||''))}">${replyQuote}${escapeHtml(m.text)}</div>
        <div class="msg-time" style="${escapeHtml(timeAlign)}; width:100%; margin-top:2px;">${replyAction}${escapeHtml(fmtTime(m.time))}${chatV2Ticks}</div>${axChatPendingHTML(m,isMine)}
      </div>`;
  }).join('');
}

// Reserve one outbox slot before upload; keep a confirmed object key on message
// failure so Retry sends the same UUID/key without another S3 PUT.
async function handleChatUpload(input, myId, otherId) {
  const file = input.files?.[0];
  if (!file) return;
  input.value = '';
  axChatPrune();
  let owner;
  try { owner = axChatOwner(myId); } catch (_) { return; }
  if (!supaClient || !axChatUUID.test(otherId||'') || myId === otherId || currentChatUserId !== otherId) {
    showToast('Sign in and open the intended chat before uploading.', 'err'); return;
  }
  if (!Number.isFinite(file.size) || file.size <= 0 || file.size > 5*1024*1024*1024) {
    showToast('Choose a non-empty video up to 5 GB.', 'err'); return;
  }
  const fingerprint = JSON.stringify([file.name,file.size,file.type,file.lastModified]);
  for (const pending of axChatOutbox.values()) {
    if (!pending.owner.owns() || pending.otherId !== otherId || !pending.uploadFingerprint) continue;
    if (pending.status === 'uploading') {
      showToast('A video upload is already in progress in this chat.', 'info'); return;
    }
    if (pending.uploadFingerprint === fingerprint && ['sending','failed','blocked'].includes(pending.status)) {
      showToast('This video has an unconfirmed message. Use Retry in chat, or contact support if blocked.', 'err'); return;
    }
  }
  const projects = DB.projects().filter(x => x.status !== 'open' &&
    ((String(x.creatorId) === String(myId) && String(x.freelancerId) === String(otherId)) ||
     (String(x.creatorId) === String(otherId) && String(x.freelancerId) === String(myId))));
  if (projects.length !== 1) {
    showToast('Select the exact project files screen when this chat does not have one unique project.', 'err'); return;
  }
  if (axChatOutbox.size >= 200) {
    for (const [id,e] of axChatOutbox) if (e.status === 'sent' && !e.inFlight) { axChatOutbox.delete(id); break; }
  }
  if (axChatOutbox.size >= 200) {
    showToast('Too many unconfirmed messages. Retry existing messages first.', 'err'); return;
  }
  const id = crypto.randomUUID();
  const e = {id,myId,otherId,text:'Video: '+file.name,owner,key:[myId,otherId].sort().join('_'),
    time:Date.now(),status:'uploading',conversationId:null,inFlight:false,replyToMessageId:null,uploadFingerprint:fingerprint};
  axChatOutbox.set(id,e);
  try {
    await axChatSession(e);
    const mime = file.type || 'application/octet-stream';
    const projectId = projects[0].id;
    showToast('Uploading video attachment...', 'info');
    const writeOnce=AX_PROJECT_WRITE_ONCE;
    const response = await axChatWait(e,supaClient.functions.invoke('project-media-v2', {
      body:axProjectUploadRequest({action:'upload',kind:'chat',projectId,fileName:file.name,fileType:mime,size:file.size},writeOnce)
    }));
    const fileKey = response.data?.key;
    const scope = typeof fileKey === 'string' && fileKey.match(/\/projects\/([A-Za-z0-9_-]+)\/chat\//);
    if (response.error || !response.data?.uploadUrl || !scope || scope[1] !== String(projectId)) {
      throw Error('Could not authorize project-scoped chat upload.');
    }
    await axChatSession(e);
    // Do not use the message ACK timeout for potentially large video PUTs.
    const controller = new AbortController(); e.controller = controller;
    try {
      await axProjectUploadPut(response.data,file,mime,writeOnce,controller.signal);
    } finally { if (e.controller === controller) e.controller = null; }
    if (!owner.owns() || e.cancelled) return;
    e.fileUrl = fileKey; e.status = 'sending'; e.time = Date.now();
    const result = await axChatAttempt(e);
    if (owner.owns() && currentChatUserId === otherId && result?.ok === true) {
      showToast('Video sent successfully!', 'ok');
    }
  } catch (error) {
    if (owner.owns() && currentChatUserId === otherId) {
      showToast('Upload not confirmed: '+(error?.message||'Try again.'), 'err');
    }
  } finally {
    // Unconfirmed PUTs cannot safely be reused. Never delete storage objects
    // based on a client-side timeout or an uncertain database response.
    if (!e.fileUrl || !owner.owns() || e.cancelled) axChatOutbox.delete(id);
  }
}

/* ── REVISION & APPROVE ACTIONS ── */
function requestRevision(freelancerId) {
  sendMsg(CU.id, freelancerId, null, null, '🔄 Needs Revision: Please check the video again and make the necessary changes.');
  showToast('Revision requested!', 'info', '');
}

// V9.0 — non-billing readiness checks, cached by authenticated account and project.
// Never infer project payment readiness from its name or from frontend flags.
const axBillingReady = new Map();
const axBillingPending = new Set();
const axBillingStatuses = Object.freeze({
  ready: 'Ready for secure checkout. Final amount will be shown by Razorpay.',
  test_only: 'This delivery is not eligible for a new charge. Contact support.',
  billing_review_required: 'Checkout unavailable for this delivery. A project-linked preview and final are required.',
  review_requested: 'Checkout is not available for this delivery yet.',
  final_delivery_pending: 'The editor must submit the final delivery before checkout.',
  checkout_paused: 'New project payments are temporarily paused.',
  live_configuration_required: 'Live payment configuration needs verification.',
  checkout_needs_review: 'An earlier checkout needs review. Please do not pay again.',
  existing_payment: 'Payment history exists. Verify the payment before trying again.',
  service_unavailable: 'Unable to check payment eligibility. Retry when connected.'
});
function axBillingKey(id) { return String(CU?.id||'')+':'+String(id); }
function axBillingText(status) { return axBillingStatuses[status]||'Payment review is required.'; }
function axBillingMarkup(projectId){
  const v=axBillingReady.get(axBillingKey(projectId));
  if(!v){return '<div class="ax-billing-meta is-checking" role="status"><span class="ax-status-dot"></span>Checking checkout eligibility…</div>';}
  const status=v.status||'service_unavailable';
  const ready=v.canStartCheckout===true && status==='ready';
  const budget=Number(v.budgetRupees);
  const money=Number.isSafeInteger(budget)&&budget>0?`<span>Project budget <strong>₹${budget.toLocaleString('en-IN')}</strong></span>`:'';
  const requestAllowed=v.canRequestReview===true && !ready;
  const canOperatorApprove=v.canOperatorApprove===true && !ready && status==='review_requested';
  const btn=ready?`<button type="button" class="btn btn-primary btn-xs ax-secure-pay-btn" data-app-click="${appEvent('axPayInChat',[String(projectId)])}">Pay securely with Razorpay <span aria-hidden="true">→</span></button>`
     :canOperatorApprove?`<button type="button" class="btn btn-primary btn-xs ax-operator-approve-btn" data-app-click="${appEvent('axOperatorApproveBilling',[String(projectId)])}">Review & enable LIVE billing <span aria-hidden="true">→</span></button><button type="button" class="btn btn-ghost btn-xs ax-billing-refresh" data-app-click="${appEvent('axRefreshBillingStatus',[String(projectId)])}">↻ Refresh</button>`
     :requestAllowed?`<button type="button" class="btn btn-primary btn-xs ax-review-request-btn" data-app-click="${appEvent('axRequestBillingReview',[String(projectId)])}">Request live-billing review <span aria-hidden="true">→</span></button><button type="button" class="btn btn-ghost btn-xs ax-billing-refresh" data-app-click="${appEvent('axRefreshBillingStatus',[String(projectId)])}">↻ Refresh status</button>`
     :`<button type="button" class="btn btn-ghost btn-xs ax-billing-refresh" data-app-click="${appEvent('axRefreshBillingStatus',[String(projectId)])}">↻ Check status</button>`;
  return `<div class="ax-billing-meta ${ready?'is-ready':'is-review'}" role="status"><span class="ax-status-dot"></span><span>${escapeHtml(axBillingText(status))}</span></div>
    ${ready?`<div class="ax-billing-amount">${money}<span>Fees shown at checkout</span></div>`:''}${btn}`;
}
async function axRefreshBillingStatus(projectId){
  const id=String(projectId||''),userId=CU?.id;
  if(!userId||!supaClient||!axChatUUID.test(id))return;
  const cacheKey=axBillingKey(id);
  if(axBillingPending.has(cacheKey))return;
  axBillingPending.add(cacheKey);
  const epoch=window._accountSessionEpoch;
  try{
    const {data,error}=await supaClient.functions.invoke('project-billing-readiness-v1',{body:{projectId:id}});
    if(!CU||CU.id!==userId||epoch!==window._accountSessionEpoch)return;
    if(error||!data||data.projectId!==id||typeof data.status!=='string')throw Error('readiness_unavailable');
    axBillingReady.set(cacheKey,{status:data.status,canStartCheckout:data.canStartCheckout===true,canRequestReview:data.canRequestReview===true,canOperatorApprove:data.canOperatorApprove===true,budgetRupees:data.budgetRupees});
  }catch(_){if(CU?.id===userId)axBillingReady.set(cacheKey,{status:'service_unavailable',canStartCheckout:false});}
  finally{
    axBillingPending.delete(cacheKey);
    // Repaint ONLY controls, never the video/preview DOM or the message list.
    if(CU?.id===userId)document.querySelectorAll('[data-ax-billing-project-id]').forEach(element=>{
      if(element.getAttribute('data-ax-billing-project-id')===id)element.innerHTML=axBillingMarkup(id);
    });
  }
}
function axQueueBillingStatus(projectId){
  const key=axBillingKey(projectId);
  if(!axBillingReady.has(key)&&!axBillingPending.has(key))queueMicrotask(()=>{void axRefreshBillingStatus(projectId);});
}
// Explicit super-admin LIVE approval: server validates owner, secure final, existing payments,
// active live Razorpay credentials and requires a recorded operator audit. No charge here.
function axOperatorApproveBilling(projectId){
  const id=String(projectId||'');
  if(!CU||!supaClient||!axChatUUID.test(id)){showToast('Sign in to review live billing.','err','');return;}
  const project=DB.projects().find(p=>String(p.id)===id&&String(p.creatorId)===String(CU.id));
  const state=axBillingReady.get(axBillingKey(id));
  const budget=Number(state?.budgetRupees);
  if(!project||state?.canOperatorApprove!==true||!Number.isSafeInteger(budget)||budget<=0){showToast('Operator billing review is not available for this project.','err','');return;}
  const title=String(project.title||'Project');
  showModal('Approve LIVE billing — ₹'+budget.toLocaleString('en-IN'),
    'Only approve genuine completed editor work at the agreed budget for '+title+'. This authorizes a REAL Razorpay checkout. It does not charge anyone now or unlock the original video. Confirm the amount and the work before proceeding.',
    async()=>{
      const account=CU?.id,epoch=window._accountSessionEpoch;
      try{
        const {data,error}=await supaClient.functions.invoke('project-billing-operator-approve-v1',{
          body:{projectId:id,expectedBudgetRupees:budget,genuineWorkConfirmed:true,confirmation:'APPROVE LIVE BILLING'}
        });
        if(CU?.id!==account||window._accountSessionEpoch!==epoch)return;
        if(error||data?.ok!==true||data?.status!=='live_approved'){
          let detail='The server did not approve live billing. No charge was created.';
          try{const x=await error?.context?.clone?.().json();if(x?.error)detail=String(x.error).replaceAll('_',' ');}catch(_){}
          throw Error(detail);
        }
        axBillingReady.delete(axBillingKey(id));
        await axRefreshBillingStatus(id);
        const approved=axBillingReady.get(axBillingKey(id))?.canStartCheckout===true;
        showToast(approved?'Live billing approved. Use Pay with Razorpay in this chat.':'Operator approved billing; server readiness still needs review.','ok','');
      }catch(e){showToast(e?.message||'Live billing review could not be completed.','err','');}
    });
  const btn=document.getElementById('modal-confirm');
  if(btn)btn.textContent='Confirm LIVE billing for ₹'+budget.toLocaleString('en-IN');
}
// Genuine project billing review request: NEVER creates a Razorpay order or enables billing.
function axRequestBillingReview(projectId){
  if(!CU||CU.role!=='creator'||!supaClient){showToast('Creator account required.','err','');return;}
  const project=DB.projects().find(p=>String(p.id)===String(projectId) && String(p.creatorId)===String(CU.id));
  if(!project){showToast('Open a project you own to request billing review.','err','');return;}
  showModal('Request live billing review',
    'Request approval ONLY for a genuine creator-editor agreement and delivered work. This does not collect money, change your Razorpay keys, or unlock the original video.',async()=>{
      const owner=CU?.id;
      try{
        const {data,error}=await supaClient.functions.invoke('project-billing-review-request-v1',{body:{projectId:String(projectId)}});
        if(!CU||CU.id!==owner)return;
        if(error||data?.ok!==true){
          let message='Billing review request could not be submitted.';
          try{const info=await error?.context?.clone?.().json();if(info?.error)message=String(info.error).replaceAll('_',' ');}catch(_){}
          throw Error(message);
        }
        showToast(data.status==='already_approved'?'Billing already approved; refresh to pay.':'Review request submitted. No payment was created.','ok','');
        await axRefreshBillingStatus(String(projectId));
      }catch(e){showToast(e.message||'Review request unavailable.','err','');}
    });
  const confirm=document.getElementById('modal-confirm');if(confirm)confirm.textContent='Request review';
}

const axVerifiedChatPayments = new Map();
const axChatProofPending = new Set();
function axChatProofKey(projectId){ return String(CU?.id||'')+':'+String(projectId); }
function axQueueVerifiedChatPayment(projectId){
  if(!CU||CU.role!=='creator'||!supaClient||!currentChatUserId)return;
  const key=axChatProofKey(projectId);
  const known=axVerifiedChatPayments.get(key);
  if(axChatProofPending.has(key)||(known&&Date.now()-known.checkedAt<30000))return;
  axChatProofPending.add(key);
  queueMicrotask(()=>{void axCheckVerifiedChatPayment(projectId,true).finally(()=>axChatProofPending.delete(key));});
}
async function axCheckVerifiedChatPayment(projectId,silent=false){
  if(!supaClient||!CU||CU.role!=='creator'||!currentChatUserId)return null;
  const me=String(CU.id),peer=String(currentChatUserId),epoch=window._accountSessionEpoch;
  const key=axChatProofKey(projectId);
  try{
    const response=await supaClient.functions.invoke('project-media-v2',{body:{action:'payment_status',projectId}});
    if(response.error||response.data?.projectId!==projectId||typeof response.data?.verified!=='boolean'||typeof response.data?.downloadUnlocked!=='boolean')
      throw Error('Payment proof service unavailable. Do not pay again.');
    if(!CU||String(CU.id)!==me||String(currentChatUserId)!==peer||epoch!==window._accountSessionEpoch)return null;
    const result={paid:response.data.paid===true,verified:response.data.verified===true,
      unlocked:response.data.downloadUnlocked===true,checkedAt:Date.now(),error:false};
    if(result.unlocked&&!result.verified)throw Error('Payment status inconsistency; contact support.');
    const previous=axVerifiedChatPayments.get(key);
    axVerifiedChatPayments.set(key,result);
    const changed=!previous||previous.paid!==result.paid||previous.verified!==result.verified||previous.unlocked!==result.unlocked||previous.error;
    if(changed){
      const container=document.getElementById('chat-msgs-el');
      if(container){
        const wasNearBottom=container.scrollHeight-container.scrollTop-container.clientHeight<90;
        const scrollTop=container.scrollTop;
        const conversationKey=[me,peer].sort().join('_');
        container.innerHTML=renderMsgs(DB.messages()[conversationKey]||[],me);
        container.scrollTop=wasNearBottom?container.scrollHeight:scrollTop;
      }
    }
    return result;
  }catch(e){
    if(CU&&String(CU.id)===me&&String(currentChatUserId)===peer){
      const old=axVerifiedChatPayments.get(key);
      axVerifiedChatPayments.set(key,{paid:old?.paid===true,verified:false,unlocked:false,checkedAt:Date.now(),error:true});
      // Replace the spinner with a safe retry action, without refreshing the preview media.
      const container=document.getElementById('chat-msgs-el');
      if(container){
        const scrollTop=container.scrollTop;
        const conversationKey=[me,peer].sort().join('_');
        container.innerHTML=renderMsgs(DB.messages()[conversationKey]||[],me);
        container.scrollTop=scrollTop;
      }
    }
    if(!silent)showToast(e.message||'Payment status could not be verified.','err','');
    return null;
  }
}

// V8.3: use the site's existing authenticated, verified checkout flow
// without jumping away from chat. This does not bypass the server's
// PROJECT_PAYMENTS_ENABLED flag, payment proof, or signature verification.
async function axPayInChat(projectId, finalMessageId = null) {
  if (!CU || CU.role !== 'creator' || !supaClient) { showToast('Creator sign-in required.','err',''); return; }
  if(typeof _axProjectCheckoutBusy !== 'undefined' && _axProjectCheckoutBusy)return;
  const account=CU.id, epoch=window._accountSessionEpoch, peer=currentChatUserId;
  const owns=()=>CU?.id===account&&window._accountSessionEpoch===epoch&&currentChatUserId===peer;
  const p = DB.projects().find(x => String(x.id) === String(projectId));
  if (!p || String(p.creatorId) !== String(CU.id) || !p.editedUploaded) {
    showToast('Verified project delivery is required before payment.','err',''); return;
  }
  if (typeof completePayment !== 'function') {
    showToast('Secure checkout is unavailable. Do not send money outside Aalynex.','err',''); return;
  }
  const conversationKey=[CU.id,p.freelancerId].sort().join('_');
  const latest=axDeliveryRevision.latest(DB.messages()[conversationKey]||[],p);
  if(!latest?.paired || latest.pendingNewPreview || (finalMessageId && String(latest.final.id)!==String(finalMessageId))) {
    showToast('Latest final needs its own matching watermarked preview. Payment was not started.','err','');
    return;
  }
  const revision=axCheckoutRevisionSnapshot(latest);
  if(!revision)return;
  // Fresh server proof must be checked BEFORE any new order, even if the local
  // project cache still says unpaid. Server recovery is the second guard.
  const payment=await axCheckVerifiedChatPayment(String(projectId),true);
  if(!owns())return;
  if(!payment){showToast('Could not verify existing payments. No new charge started.','err','');return;}
  if(payment.paid||payment.verified||payment.unlocked){showToast('Already paid. Use Download Original Video in chat.','ok','');return;}
  const readiness=axBillingReady.get(axBillingKey(projectId));
  if(!readiness||readiness.canStartCheckout!==true){
    await axRefreshBillingStatus(projectId);
    if(!owns())return;
    const latest=axBillingReady.get(axBillingKey(projectId));
    if(!latest?.canStartCheckout){showToast(axBillingText(latest?.status),'err','');return;}
  }
  if(!owns()||_axProjectCheckoutBusy)return;
  await completePayment({projectId:String(projectId),revision});
}

function triggerApproveAndPay(projectId) {
  if (!projectId || projectId === 'undefined') {
    showToast('Project not found.', 'err', '');
    return;
  }
  showModal('Proceed to Payment', 'Are you sure you want to approve this video and proceed to the payment screen?', async () => {
    const p = DB.projects().find(x => x.id === projectId);
    if (!p || !p.editedUploaded) {showToast('No confirmed final delivery for this project.','err','');return;}
    // Approval is navigation only. Never fabricate a delivery server flag.
    activeManageProjectId = projectId;
    wfStep = 7;
    cPage('new', document.querySelector('[data-page="new"]'));
  });
  document.getElementById('modal-confirm').textContent = 'Proceed';
}
async function getOrCreateConversation(userId1, userId2) {
  if (!supaClient) return null;
  const [uid1, uid2] = [userId1, userId2].sort();

  const { data: existing } = await supaClient
    .from('conversations')
    .select('id')
    .eq('user1_id', uid1)
    .eq('user2_id', uid2)
    .maybeSingle();

  if (existing) return existing.id;

  const { data: created, error } = await supaClient
    .from('conversations')
    .insert({ user1_id: uid1, user2_id: uid2 })
    .select('id')
    .single();

  if (error) {
    axDiagnostic('chat_create_failed');
    return null;
  }
  return created.id;
}

let _subLock = false;
let _pendingSub = null;
let axSubscriptionGeneration=0,axSubscriptionSerial=0;
function axClearChatSession(){
  ++axSubscriptionGeneration;_pendingSub=null;_subLock=false;
  axChatPrune();axLegacyLinks.clear();axLegacyPending.clear();
  axBillingReady.clear();axVerifiedChatPayments.clear();
  if(axOfferStatusTimer!==null)clearTimeout(axOfferStatusTimer);
  axOfferStatusTimer=null;
}

async function subscribeToConversation(conversationId, otherUserId) {
  if (!supaClient || !conversationId || !CU) return;
  if (currentConversationId === conversationId && currentChatChannel) return;

  _pendingSub = { conversationId, otherUserId };
  if (_subLock) return;

  _subLock = true;
  const generation=axSubscriptionGeneration,owner=axChatOwner(CU.id);
  const owns=()=>owner.owns()&&generation===axSubscriptionGeneration;
  try {
    while (_pendingSub&&owns()) {
      const { conversationId: cid, otherUserId: oid } = _pendingSub;
      _pendingSub = null;

      if (currentConversationId === cid && currentChatChannel) continue;

      // Tear down old channel
      if (currentChatChannel) {
        const old = currentChatChannel;
        currentChatChannel = null;
        currentConversationId = null;
        try { await supaClient.removeChannel(old); } catch (e) {}
      }

      if(!owns())return;
      currentConversationId = cid;

      // Build new channel and WAIT for SUBSCRIBED
      await new Promise((resolve) => {
        const channelName = `chat_${cid}_${owner.id}_${owner.epoch}_${++axSubscriptionSerial}`;
        const ch = supaClient
          .channel(channelName)
          .on(
            'postgres_changes',
            {
              event: 'INSERT',
              schema: 'public',
              table: 'messages',
              filter: `conversation_id=eq.${cid}`
            },
            async (payload) => {
              if(owns()&&currentConversationId===cid&&currentChatChannel===ch)await handleIncomingRealtimeMessage(payload, oid);
            }
          )
          .subscribe((status) => {
            if(!owns()||currentConversationId!==cid||currentChatChannel!==ch){try{Promise.resolve(supaClient.removeChannel(ch)).catch(()=>{});}catch(_){}resolve();return;}
            if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') axDiagnostic('chat_subscribe_failed');
            if (status === 'SUBSCRIBED') {
              currentChatChannel = ch;
              resolve();
            } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
              currentChatChannel = ch;
              resolve();
            }
          });

        // Track immediately so logout removes even a connecting channel.
        currentChatChannel=ch;
        setTimeout(resolve, 6000);
      });
    }
  } finally {
    if(owns())_subLock = false;
    if (owns()&&window.axChatV2?.enabled && currentConversationId && currentChatUserId) {
      try { window.axChatV2.onConversation(currentConversationId, currentChatUserId); } catch (_) {}
    }
  }
}

async function handleIncomingRealtimeMessage(payload, otherUserId) {
  const newMsg = payload.new;
  if (!newMsg?.id||!CU) return;
  if(!((newMsg.sender_id===CU.id&&newMsg.receiver_id===otherUserId)||(newMsg.sender_id===otherUserId&&newMsg.receiver_id===CU.id)))return;
  if (newMsg.sender_id === CU.id) {
    if(axChatObserveRow(newMsg)){const e=axChatOutbox.get(newMsg.id);axChatConfirm(e,newMsg);}
    return;
  }

  const key = [CU.id, otherUserId].sort().join('_');
  const allMsgs = DB.messages();
  if (!allMsgs[key]) allMsgs[key] = [];

  // If already stored — just re-render (don't skip silently)
  const alreadyStored = allMsgs[key].find(m => m.id === newMsg.id);
  if (alreadyStored) {
    if (currentChatUserId === otherUserId) {
      const el = document.getElementById('chat-msgs-el');
      if (el) {
        el.innerHTML = renderMsgs(allMsgs[key], CU.id);
        scrollChatToBottom();
      }
    }
    return;
  }

  renderedMessageIds.add(newMsg.id);

  // Keep server-owned S3 key; sign only when an authorised user taps Open/Save.
  const fileUrl = newMsg.file_url || null;

  // Save to local store
  allMsgs[key].push({
    id:       newMsg.id,
    from:     newMsg.sender_id,
    text:     newMsg.text,
    file_url: fileUrl,
    replyToMessageId: newMsg.reply_to_message_id || null,
    time:     new Date(newMsg.created_at).getTime()
  });
  DB.saveMessages(allMsgs);

  // Update UI
  if (currentChatUserId === otherUserId) {
    const el = document.getElementById('chat-msgs-el');
    if (el) {
      el.innerHTML = renderMsgs(allMsgs[key], CU.id);
      scrollChatToBottom();
    }
  } else {
    // User is in a different chat — show toast
    const sender = DB.users().find(u => u.id === newMsg.sender_id);
    if (newMsg.sender_id !== CU.id) {
      showToast(`New message from ${sender?.name || 'someone'}`, 'info', '💬');
    }
  }

  updateChatSidebarPreviews();
}

let _chatPollInterval = null;
let axChatPollGeneration = 0;
function startChatPolling() {
  stopChatPolling();
  const generation = axChatPollGeneration;
  let busy = false;
  _chatPollInterval = setInterval(async () => {
    if (busy || !CU || !currentChatUserId || !supaClient) return;
    const owner = axChatOwner(CU.id), other = currentChatUserId;
    const current = () => owner.owns() && generation === axChatPollGeneration && currentChatUserId === other;
    busy = true;
    try {
      // Polling is read-only; switching chats must never create a conversation.
      const [a,b] = [owner.id,other].sort();
      const {data: convo,error: convoError} = await supaClient.from('conversations').select('id').eq('user1_id',a).eq('user2_id',b).maybeSingle();
      if (!current() || convoError || !convo?.id) return;
      const key = [owner.id,other].sort().join('_');
      const cached = DB.messages()[key] || [];
      const latest = cached.reduce((max,m) => Math.max(max,Number(m.time)||0),0);
      const {data:fresh,error} = await supaClient.from('messages').select('*')
        .eq('conversation_id',convo.id).gte('created_at',new Date(latest).toISOString())
        .order('created_at',{ascending:true});
      if (!current() || error || !Array.isArray(fresh)) return;
      // Re-read after the network wait so concurrent realtime inserts are retained.
      const allMsgs = DB.messages(), msgs = (allMsgs[key] || []).slice();
      const ids = new Set(msgs.map(m => m.id));
      let updated = false;
      for (const m of fresh) {
        if (!m?.id || m.conversation_id !== convo.id ||
          !((m.sender_id===owner.id && m.receiver_id===other)||(m.sender_id===other && m.receiver_id===owner.id))) continue;
        axChatObserveRow(m);
        if (ids.has(m.id)) continue;
        ids.add(m.id);
        msgs.push({id:m.id,from:m.sender_id,text:m.text,file_url:m.file_url||null,
          replyToMessageId:m.reply_to_message_id||null,time:new Date(m.created_at).getTime()});
        renderedMessageIds.add(m.id);
        updated = true;
      }
      if (updated && current()) {
        msgs.sort((a,b)=>a.time-b.time||String(a.id).localeCompare(String(b.id)));
        allMsgs[key] = msgs;
        DB.saveMessages(allMsgs);
        const el=document.getElementById('chat-msgs-el');
        if(el){el.innerHTML=renderMsgs(msgs,owner.id);scrollChatToBottom();}
        updateChatSidebarPreviews();
      }
    } catch (_) { /* polling remains best-effort */ }
    finally { busy = false; }
  },4000);
}
function stopChatPolling() {
  ++axChatPollGeneration;
  if (_chatPollInterval !== null) clearInterval(_chatPollInterval);
  _chatPollInterval = null;
}

async function axLegacyAttachmentSendMsg(myId, otherId, overrideFileUrl = null, overrideFileName = null, overrideText = null) {
  // ── Resolve message text ──
  let text = '';
  const inp = document.getElementById('chat-inp-el');

  if (overrideText) {
    text = overrideText;
  } else if (overrideFileUrl) {
    text = 'Video: ' + (overrideFileName || 'attachment');
  } else {
    if (!inp || !inp.value.trim()) return;
    text = inp.value.trim();
    inp.value = '';
  }

  // S3 object keys stay private until explicitly opened and server-authorised.
  const displayFileUrl = overrideFileUrl;

  // ── 1. Optimistic update (with temp ID) ──
  const tempId = 'opt_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
  const key = [myId, otherId].sort().join('_');
  const allMsgs = DB.messages();
  if (!allMsgs[key]) allMsgs[key] = [];

  allMsgs[key].push({
    id:       tempId,
    from:     myId,
    text,
    file_url: displayFileUrl,
    time:     Date.now()
  });
  renderedMessageIds.add(tempId);
  DB.saveMessages(allMsgs);

  const el = document.getElementById('chat-msgs-el');
  if (el) {
    el.innerHTML = renderMsgs(allMsgs[key], myId);
    scrollChatToBottom();
  }
  updateChatSidebarPreviews();

  if (!supaClient) return;

  try {
    const conversationId = await getOrCreateConversation(myId, otherId);
    if (!conversationId) throw new Error('Could not resolve conversation ID');

    const { data: inserted, error } = await supaClient
      .from('messages')
      .insert({
        conversation_id: conversationId,
        sender_id:       myId,
        receiver_id:     otherId,
        text,
        file_url:        overrideFileUrl
      })
      .select('id')
      .single();

    if (error) throw error;

    // ✅ KEY FIX: Replace tempId with real DB id
    // This prevents realtime AND polling from adding it again
    if (inserted?.id) {
      const msgs = DB.messages();
      const arr  = msgs[key] || [];
      const tempMsg = arr.find(m => m.id === tempId);
      if (tempMsg) {
        tempMsg.id = inserted.id;  // swap temp id → real id
        DB.saveMessages(msgs);
      }
      renderedMessageIds.add(inserted.id);
    }

    if (currentConversationId !== conversationId) {
      await subscribeToConversation(conversationId, otherId);
    }
    return {ok:true,id:inserted.id};
  } catch (e) {
    axDiagnostic('chat_send_failed');
    showToast('Message failed to send.', 'err');
    return {ok:false};
  }
}

async function switchChat(myId, otherId) {
  if(window.axChatV2?.enabled)window.axChatV2.cancelReply();
  document.querySelector('.chat-list')?.classList.remove('open');
  const btn = document.getElementById('chatToggleBtn');
  if (btn) btn.innerText = 'Chats';

  currentChatUserId = otherId;

  const key   = [myId, otherId].sort().join('_');
  const msgs  = DB.messages()[key] || [];
  const other = DB.users().find(u => u.id === otherId) || { id: otherId, name: 'User', avatar: 'U' };

  // Highlight active chat in sidebar
  document.querySelectorAll('.cc-item').forEach(el => el.classList.remove('active'));
  const sidebarItem = document.querySelector(`.cc-item[data-uid="${otherId}"]`);
  if (sidebarItem) sidebarItem.classList.add('active');

  // Render chat area
  const area = document.querySelector('.chat-area');
  if (area) {
    area.innerHTML = `
      <div class="ch-header">
        <button class="chat-back" onclick="chatBack()" aria-label="Back">‹</button>
        <div class="c-av" style="width:28px;height:28px;font-size:.7rem;">${escapeHtml(other.avatar)}</div>
        <div class="online-dot" id="chat-online-dot" style="background:var(--text-3);"></div>
        <span>${escapeHtml(other.name)}</span>
        <span id="chat-status-text" style="font-size:.7rem;margin-left:4px;color:var(--text-3);">–</span>
      </div>
      <div class="chat-msgs" id="chat-msgs-el">${renderMsgs(msgs, myId)}</div>
      <div class="chat-inp-bar">
        <label for="chat-upload-${escapeHtml(otherId)}"
          style="cursor:pointer;display:flex;align-items:center;margin-right:4px;color:var(--text-3);transition:color .2s;"
          onmouseover="this.style.color='var(--accent)'"
          onmouseout="this.style.color='var(--text-3)'">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>
          </svg>
        </label>
        <input type="file" id="chat-upload-${escapeHtml(otherId)}" accept="video/*" style="display:none;"
          data-app-change="${appEvent("handleChatUpload", [{ appRef: "element" }, String(myId ?? ''), String(otherId ?? '')])}"/>
        <input class="chat-inp" id="chat-inp-el" placeholder="Type a message…"
          data-app-keydown="${appEvent("sendMsg", [String(myId ?? ''), String(otherId ?? '')], { key: 'Enter' })}"/>
        <button class="btn btn-primary btn-sm"
          data-app-click="${appEvent("sendMsg", [String(myId ?? ''), String(otherId ?? '')])}">Send</button>
      </div>`;

    document.querySelector('.chat-wrap')?.classList.add('show-chat');
    const msgEl = document.getElementById('chat-msgs-el');
    if (msgEl) scrollChatToBottom();
  }

  updateChatHeaderPresence();

  // Subscribe to realtime
  if (supaClient) {
    const conversationId = await getOrCreateConversation(myId, otherId);
    if (conversationId) await subscribeToConversation(conversationId, otherId);
  }

  // Start polling as backup (in case realtime drops)
  startChatPolling();
}