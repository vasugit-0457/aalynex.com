// Project-Payment-02 REVIEW: requires matching migration and Edge Functions.
// This changes project checkout only; Premium subscription billing is separate.
// Pin the exact reviewed pair; a new delivery must be reviewed before checkout.
function axCheckoutRevisionSnapshot(revision) {
 if(!revision?.paired||revision.pendingNewPreview||!revision.final?.id||!revision.preview?.id)return null;
 return {finalId:String(revision.final.id),previewId:String(revision.preview.id),
  finalKey:revision.final.file_url,previewKey:revision.preview.file_url};
}
async function axVerifyCheckoutRevision(project,expected,owns) {
 const fail=()=>Error('Delivery changed or could not be verified. Open the latest preview in chat before paying.');
 if(!expected||!owns()||!supaClient)throw fail();
 const {data:auth,error:authError}=await supaClient.auth.getSession();
 if(authError||!owns()||auth?.session?.user?.id!==project.creatorId)throw fail();
 const {data:p,error}=await supaClient.from('projects').select('id,creator_id,freelancer_id,status,edited_uploaded,paid')
   .eq('id',project.id).eq('creator_id',project.creatorId).maybeSingle();
 if(error||!owns()||p?.id!==project.id||p.creator_id!==project.creatorId||
    p.freelancer_id!==project.freelancerId||p.status!=='ongoing'||p.edited_uploaded!==true||p.paid===true)throw fail();
 if(!/^[A-Za-z0-9_-]{1,128}$/.test(p.id)||!/^[0-9a-f-]{36}$/i.test(p.freelancer_id))throw fail();
 const prefix='users/'+p.freelancer_id+'/projects/'+p.id+'/';
 const pattern=prefix.replace(/[\\%_]/g,'\\$&')+'%';
 const messages=[];
 // Do not silently accept a truncated response as the complete revision history.
 for(let offset=0;offset<2000;offset+=200){
   const {data:rows,error:readError}=await supaClient.from('messages').select('id,sender_id,receiver_id,text,file_url,created_at')
     .eq('sender_id',p.freelancer_id).eq('receiver_id',p.creator_id).like('file_url',pattern)
     .order('created_at',{ascending:true}).order('id',{ascending:true}).range(offset,offset+199);
   if(readError||!owns()||!Array.isArray(rows))throw fail();
   for(const r of rows){
     if(r.sender_id!==p.freelancer_id||r.receiver_id!==p.creator_id||typeof r.file_url!=='string'||!r.file_url.startsWith(prefix))throw fail();
     const kind=r.file_url.slice(prefix.length);
     if(!/^(preview|final)\//.test(kind))continue;
     const time=Date.parse(r.created_at);
     if(!Number.isFinite(time)||!r.id)throw fail();
     messages.push({id:r.id,from:r.sender_id,text:r.text,file_url:r.file_url,time});
   }
   if(rows.length<200){
     const current=axCheckoutRevisionSnapshot(axDeliveryRevision.latest(messages,{id:p.id,freelancerId:p.freelancer_id}));
     if(!current||!['finalId','previewId','finalKey','previewKey'].every(k=>typeof expected[k]==='string'&&expected[k]===current[k]))throw fail();
     return current;
   }
 }
 throw fail();
}
let _axProjectCheckoutBusy = false;
async function completePayment(request = null) {
 if(_axProjectCheckoutBusy)return;
 const p=DB.projects().find(x=>x.id===(request?.projectId||activeManageProjectId));
 if(!p||!CU) {showToast('Project not found or sign-in required','err','');return;}
 const userId=CU.id, projectId=p.id, epoch=window._accountSessionEpoch;
 if(CU.role!=='creator'||p.creatorId!==userId)return;
 const startedInChat=!!request;
 const expected=request?.revision||axCheckoutRevisionSnapshot(axDeliveryRevision.latest(DB.messages()[[userId,p.freelancerId].sort().join('_')]||[],p));
 const owns=()=>CU?.id===userId && window._accountSessionEpoch===epoch;
 const btns=[...document.querySelectorAll('.ax-secure-pay-btn')].filter(x=>x.closest('[data-ax-project-id]')?.getAttribute('data-ax-project-id')===projectId);
 const previous=btns.map(btn=>({btn,label:btn.innerHTML}));
 const reset=()=>{_axProjectCheckoutBusy=false;if(owns())for(const {btn,label} of previous){if(btn.isConnected){btn.disabled=false;btn.removeAttribute('aria-busy');btn.innerHTML=label;}}};
 async function call(name,body) {
  const {data:{session},error:sessionError}=await supaClient.auth.getSession();
  if(sessionError||!owns()||!session||session.user.id!==userId) throw new Error('Account changed. Sign in with the paying account; do not pay again.');
  // The SDK sends the publishable apikey plus the user's session JWT.
  // Keep the same authenticated transport used by chat and media calls.
  const {data,error}=await supaClient.functions.invoke(name,{body});
  if(error){
   let status=0,details=null;
   const context=error.context;
   if(context && typeof context.status==='number')status=context.status;
   if(context && typeof context.clone==='function'){
    try{details=await context.clone().json();}catch(_){/* Keep safe generic message */}
   }
   const message=String(details?.error||'');
   if(status===503 && message==='Project checkout is paused')
    throw new Error('Razorpay project checkout is paused by the server. Merchant activation is still pending; no charge was created.');
   if(status===403 && /test.only|demo|live approval/i.test(message))
    throw new Error('This project is test-only. It requires genuine live billing approval before a real-money payment.');
   if(status===409)throw new Error('Existing checkout needs reconciliation. Do not pay again.');
   throw new Error(message||'Secure payment service unavailable. No new payment should be attempted.');
  }
  if(!owns()||!data||typeof data!=='object')throw new Error('Invalid session or payment response.');
  return data;
 }
 _axProjectCheckoutBusy=true;
 for(const {btn} of previous){btn.disabled=true;btn.setAttribute('aria-busy','true');btn.textContent='Opening secure checkout…';}
 try {
  // Check signed server evidence before attempting any charge.
  const state=await call('project-media-v2',{action:'payment_status',projectId});
  if(state.projectId!==projectId)throw new Error('Payment proof project mismatch');
  if(state.verified===true||state.paid===true){
   if(state.downloadUnlocked===true){
    if(startedInChat && typeof axCheckVerifiedChatPayment==='function')
      await axCheckVerifiedChatPayment(projectId);
    showToast('Payment already verified. Original download is available.','ok','');
   }else showToast('Existing payment is awaiting verification. Do not pay again.','info','');
   reset();return;
  }
  // First check an existing checkout without creating/capturing another payment.
  const recovery=await call('project-recover-v2',{projectId});
  if(!owns()){reset();return;}
  if(recovery.project_id!==projectId)throw new Error('Recovery project mismatch');
  if(recovery.status==='verified'){
   await syncFromSupabase(CU);if(!owns()){reset();return;}
   if(startedInChat){
     
     if(typeof axCheckVerifiedChatPayment==='function') await axCheckVerifiedChatPayment(projectId);
   } else {activeManageProjectId=projectId;wfStep=7;renderC('new');}
   showToast('Existing payment verified. No new charge created.','ok','');reset();return;
  }
  if(!['no_managed_checkout','unpaid'].includes(recovery.status))throw new Error('Existing checkout needs review. Do not pay again.');
  // Read-only readiness must agree before creating a provider order.
  // The project-order-v2 Edge Function still performs the authoritative checks.
  const readiness=await call('project-billing-readiness-v1',{projectId});
  if(readiness.projectId!==projectId||readiness.canStartCheckout!==true)
    throw new Error(typeof axBillingText==='function'?axBillingText(readiness.status):'Live project billing review required.');
  await axVerifyCheckoutRevision(p,expected,owns);
  const order=await call('project-order-v2',{projectId,revision:expected});
  if(!order.revision||!['finalId','previewId','finalKey','previewKey'].every(k=>order.revision[k]===expected[k]))
    throw new Error('Payment order revision could not be verified. Do not pay; refresh the latest delivery.');
  if(!owns()){reset();return;}
  if(order.project_id!==projectId||!/^order_[A-Za-z0-9]+$/.test(order.id||'')||!/^rzp_live_/.test(order.key_id||'')||!Number.isSafeInteger(order.amount)||order.amount<=0||order.currency!=='INR') throw new Error('Invalid server checkout response');
  // A new revision may have arrived while the order was prepared. Do not open checkout.
  await axVerifyCheckoutRevision(p,expected,owns);
  if(typeof window.Razorpay!=='function')throw new Error('Razorpay Checkout failed to load. Reload the secure site before trying again.');
  const rzp=new window.Razorpay({
   key:order.key_id, amount:order.amount, currency:order.currency, order_id:order.id,
   name:'Aalynex',description:`Payment for: ${p.title}`,image:'aalynex-logo.png',
   prefill:{name:CU.name,email:CU.email,contact:CU.phone||''},theme:{color:'#E05C2A'},
   handler:async(response)=>{
    try {
     if(response.razorpay_order_id!==order.id) throw new Error('Checkout order mismatch');
     const result=await call('project-verify-v2',{projectId,razorpay_order_id:response.razorpay_order_id,razorpay_payment_id:response.razorpay_payment_id,razorpay_signature:response.razorpay_signature});
     if(!result.ok||result.project_id!==projectId) throw new Error('Payment requires reconciliation');
     if(!owns()) return;
     // Never trust the browser callback alone: check server-verified payment evidence.
     const entitlement=await call('project-media-v2',{action:'payment_status',projectId});
     if(entitlement.projectId!==projectId || entitlement.verified!==true || entitlement.downloadUnlocked!==true)
       throw new Error('Payment accepted but final unlock still needs server reconciliation. Do not pay again.');
     await syncFromSupabase(CU);
     if(!owns()) return;
     if(startedInChat){
     
     if(typeof axCheckVerifiedChatPayment==='function') await axCheckVerifiedChatPayment(projectId);
   } else {activeManageProjectId=projectId;wfStep=7;renderC('new');}
     showToast('Payment verified. Your original video can now be downloaded.','ok','');
    }catch(e){if(owns()) showToast('Payment verify nahi hua: '+e.message+' Paisa cut gaya ho to dobara pay mat karo; support se contact karo.','err','');}
    finally{reset();}
   },
   modal:{ondismiss:()=>{if(owns())showToast('Checkout closed. If charged, wait for verification; do not pay again.','info','');reset();}}
  });
  rzp.on('payment.failed',()=>{if(owns())showToast('Payment attempt failed. If debited, contact support before retrying.','err','');reset();});
  rzp.open();
 }catch(e){if(owns())showToast(e.message,'err','');reset();}
}

// Deep link from Aalynex Android: open EXACT project chat after account sync.
// No automatic order creation, signature reuse, or payment attempt.
(function axCheckoutDeepLink(){
  let target=null;
  try{target=new URL(location.href).searchParams.get('checkoutProject');}catch(_){return;}
  if(!target||!/^[a-f0-9]{8}-[a-f0-9-]{27,}$/i.test(target))return;
  let done=false,tries=0,running=false;
  const resolve=async()=>{
    if(done||running||!CU||!supaClient)return;
    if(CU.role!=='creator'){done=true;showToast('Sign in as the project creator to review checkout.','err','');return;}
    running=true;
    const me=CU.id,epoch=window._accountSessionEpoch;
    try{
      let project=DB.projects().find(p=>p.id===target && p.creatorId===me);
      if(!project){await syncFromSupabase(CU,{coreOnly:true});project=DB.projects().find(p=>p.id===target && p.creatorId===me);}
      if(!project){if(++tries>=3){done=true;showToast('This project is not available in your creator account.','err','');}return;}
      if(!project.freelancerId||project.status==='open'){done=true;showToast('A freelancer must accept before payment.','info','');return;}
      if(!CU||CU.id!==me||window._accountSessionEpoch!==epoch)return;
      done=true;
      currentChatUserId=project.freelancerId;
      cPage('chat',document.querySelector('#screen-creator .nav-item[data-page="chat"]'));
      await syncFromSupabase(CU);
      if(!CU||CU.id!==me||window._accountSessionEpoch!==epoch||currentChatUserId!==project.freelancerId)return;
      const key=[me,project.freelancerId].sort().join('_');
      const container=document.getElementById('chat-msgs-el');
      if(container)container.innerHTML=renderMsgs(DB.messages()[key]||[],me);
      await axCheckVerifiedChatPayment(target);
      const card=[...document.querySelectorAll('.ax-protected-delivery')].find(el=>el.getAttribute('data-ax-project-id')===target);
      if(card)card.scrollIntoView({behavior:'smooth',block:'center'});
      // Consume only the checkout-project query parameter; retain all others.
      const url=new URL(location.href);url.searchParams.delete('checkoutProject');
      history.replaceState(history.state,'',url.pathname+url.search+url.hash);
    }catch(_){if(tries++>=3){done=true;showToast('Could not open this project. Open Messages and try again.','err','');}}
    finally{running=false;}
  };
  window.addEventListener('load',()=>{
    // Main app may be restoring a session asynchronously. Bounded retry.
    let ticks=0;
    const interval=setInterval(()=>{if(done||++ticks>900){clearInterval(interval);return;}void resolve();},650);
  });
})();
