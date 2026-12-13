/* ════════════════════════════════════════
   FREELANCER PAGES
════════════════════════════════════════ */
// Open Market requests are separate from private creator invitations.
function axIsFreelancerRequest(p) {
  return p && p.status === 'open' && !p.freelancerId &&
    ((p.openMarket === true && p.marketReady === true) ||
      (Array.isArray(p.invited_freelancers) && p.invited_freelancers.includes(CU?.id)));
}
let axMarketChannel = null;
let axMarketSubscriberId = null;
const axMarketNoticeIds = new Set();
function axClearMarketSession(){
  const old=axMarketChannel;axMarketChannel=null;axMarketSubscriberId=null;axMarketNoticeIds.clear();
  if(old){try{Promise.resolve(supaClient.removeChannel(old)).catch(()=>{});}catch(_){}}
}
function axEnsureOpenMarketRealtime(user) {
  if (!supaClient || !user || user.role !== 'freelancer') return;
  if (axMarketSubscriberId === user.id && axMarketChannel) return;
  if (axMarketChannel) { try { supaClient.removeChannel(axMarketChannel); } catch (_) {} }
  axMarketSubscriberId = user.id;
  axMarketNoticeIds.clear();
  const subscribedId = user.id,epoch=window._accountSessionEpoch||0;
  axMarketChannel = supaClient.channel('ax-market-' + subscribedId + '-' + epoch)
    .on('postgres_changes', {
      event: '*', schema: 'public', table: 'projects', filter: 'open_market=eq.true'
    }, async payload => {
      if (!CU || CU.id !== subscribedId || CU.role !== 'freelancer'||(window._accountSessionEpoch||0)!==epoch) return;
      const next = payload.new || {};
      const fresh = !!next.id && next.open_market === true && next.market_ready === true &&
        next.status === 'open' && next.freelancer_id == null;
      if (fresh && !axMarketNoticeIds.has(next.id)) {
        axMarketNoticeIds.add(next.id);
        showToast('New Open Market project is available in Project Requests.', 'info', '');
      }
      await axRefreshOpenMarketRequests();
    }).subscribe();
}
async function axRefreshOpenMarketRequests() {
  if (!supaClient || !CU || CU.role !== 'freelancer') return;
  const user = CU, epoch = window._accountSessionEpoch || 0;
  await syncFromSupabase(user, {coreOnly: true});
  if (CU?.id === user.id && (window._accountSessionEpoch || 0) === epoch && (currentFreelancerPage === 'home' || currentFreelancerPage === 'browse')) {
    renderF(currentFreelancerPage, true);
  }
}
const axAcceptingProjects = new Set();

function fPage(p, el) {
  document.querySelectorAll('#screen-freelancer .nav-item').forEach(n => n.classList.remove('active'));
  if (el) el.classList.add('active');
  closeSidebar('freelancer');
  currentFreelancerPage = p;
  _pushNav({ view: 'freelancer', page: p });

const _navT = _navTicket();
renderF(p);
if (supaClient && CU) {
  syncFromSupabase(CU).then(() => {
    // a newer nav click landed while this sync was in flight - drop the repaint
    if (_navStale(_navT) || currentFreelancerPage !== p) return;
    if (p === 'chat') {
      const el = document.getElementById('chat-msgs-el');
if (el && currentChatUserId) {
  const key = [CU.id, currentChatUserId].sort().join('_');
  const msgHtml = renderMsgs(DB.messages()[key] || [], CU.id);
  // only touch the thread when a message actually arrived, otherwise
  // this rewrite flashed the whole conversation on every sync
  if (_paintChanged('f:msgs:' + key, msgHtml)) {
    el.innerHTML = msgHtml;
    el.scrollTop = el.scrollHeight;
  }
}
        updateChatSidebarPreviews();
} else {
  renderF(p, true);
}
    });
  }
}

function fPageMobile(p, el) {
  document.querySelectorAll('#f-bottom-nav .bn-item').forEach(n => n.classList.remove('active'));
  if (el) el.classList.add('active');
  document.querySelectorAll('#f-sidebar .nav-item').forEach(n => { n.classList.toggle('active', n.dataset.page === p); });
  currentFreelancerPage = p;
  _pushNav({ view: 'freelancer', page: p });

const _navT = _navTicket();
renderF(p);
if (supaClient && CU) {
  syncFromSupabase(CU).then(() => {
    // a newer nav click landed while this sync was in flight - drop the repaint
    if (_navStale(_navT) || currentFreelancerPage !== p) return;
    if (p === 'chat') {
      const el = document.getElementById('chat-msgs-el');
if (el && currentChatUserId) {
  const key = [CU.id, currentChatUserId].sort().join('_');
  const msgHtml = renderMsgs(DB.messages()[key] || [], CU.id);
  // only touch the thread when a message actually arrived, otherwise
  // this rewrite flashed the whole conversation on every sync
  if (_paintChanged('f:msgs:' + key, msgHtml)) {
    el.innerHTML = msgHtml;
    el.scrollTop = el.scrollHeight;
  }
}
        updateChatSidebarPreviews();
} else {
  renderF(p, true);
}
    });
  }
}

// Read-only financial display, never a withdrawal authorization or persisted balance.
let axEarningsState=null;
function axEarningsKey(){return CU?.id&&CU.role==='freelancer'?JSON.stringify([CU.id,window._accountSessionEpoch||0]):null;}
function axEarningsSnapshot(){const key=axEarningsKey();return key&&axEarningsState?.key===key?axEarningsState:null;}
function axEarningsNormalize(rows){
  if(!Array.isArray(rows)||rows.length>=1000)throw Error('Incomplete earnings response');
  const entries=new Map();let received=0,pending=0,unresolved=0;
  for(const r of rows){
    const status=r?.earning_status,net=r?.net_rupees;
    if(typeof r?.project_id!=='string'||!r.project_id||entries.has(r.project_id)||
       !['received','pending_payout','held','reconcile','awaiting_payment','cancelled'].includes(status))throw Error('Invalid earnings response');
    if(status==='received'||status==='pending_payout'){
      if(!Number.isSafeInteger(net)||net<0)throw Error('Invalid net earnings');
      if(status==='received')received+=net;else pending+=net;
    }else{
      if(net!==null)throw Error('Unexpected earnings amount');
      if(status==='held'||status==='reconcile')unresolved++;
    }
    entries.set(r.project_id,{status,net});
  }
  if(!Number.isSafeInteger(received+pending))throw Error('Invalid earnings total');
  return {entries,received,pending,unresolved};
}
async function axRefreshEarnings(){
  const key=axEarningsKey();if(!key)return;
  if(axEarningsSnapshot()?.loading)return;
  const state={key,loading:true,data:null,error:false};axEarningsState=state;
  const owns=()=>axEarningsKey()===key&&axEarningsState===state;
  try{
    if(!supaClient)throw Error('Offline');
    const owner=CU.id;
    const {data:auth,error:ae}=await supaClient.auth.getSession();
    if(!owns())return;
    if(ae||auth?.session?.user?.id!==owner)throw Error('Session changed');
    const {data,error,count}=await supaClient.rpc('ax_my_project_earnings',{}, {count:'exact'});
    if(!owns())return;
    if(error||!Array.isArray(data)||count!==data.length)throw Error('Earnings unavailable or incomplete');
    state.data=axEarningsNormalize(data);
  }catch(_){if(owns())state.error=true;}
  finally{
    if(owns()){
      state.loading=false;
      if(currentFreelancerPage==='home'||currentFreelancerPage==='earnings')renderF(currentFreelancerPage,true);
    }
  }
}
function axEarningsAmount(value){return value==null?'—':'₹'+escapeHtml(fmt(value));}
function axEarningsEntry(id){return axEarningsSnapshot()?.data?.entries.get(id)||null;}
function axEarningsLabel(entry){
  return ({received:'Received',pending_payout:'Pending payout',held:'Payment held',reconcile:'Reconciliation required',awaiting_payment:'Awaiting client payment',cancelled:'Cancelled'})[entry?.status]||'Unavailable';
}
function axEarningsNotice(){
  const snap=axEarningsSnapshot();
  if(!snap||snap.loading)return '<div class="alert alert-i">Loading recorded earnings…</div>';
  if(!snap.data)return '<div class="alert alert-i">Earnings unavailable. Refresh to try again.</div>';
  return snap.data.unresolved?'<div class="alert alert-i">'+escapeHtml(snap.data.unresolved)+' project(s) require reconciliation or are held. Their amounts are excluded from the totals.</div>':'';
}

function renderF(p, quiet) {
  const m = document.getElementById('f-main');
  if (!m) return;
  if((p==='home'||p==='earnings')&&!quiet)void axRefreshEarnings();

  let html = null;
  if      (p === 'home')     html = fHome();
  else if (p === 'browse')   html = fBrowse();
  else if (p === 'ongoing')  html = fOngoing();
  else if (p === 'chat') {
    const myProjects = DB.projects().filter(p => (p.creatorId === CU.id || p.freelancerId === CU.id) && p.status !== 'open');
    const relatedUserIds = [...new Set(myProjects.map(p => p.creatorId === CU.id ? p.freelancerId : p.creatorId).filter(id => id))];

    let defaultOther = currentChatUserId;
    if (!defaultOther || !relatedUserIds.includes(defaultOther)) {
      defaultOther = relatedUserIds[0] || '';
    }
    currentChatUserId = defaultOther;

    setTimeout(async () => {
      if (defaultOther && supaClient) {
        const convId = await getOrCreateConversation(CU.id, defaultOther);
        if (convId) await subscribeToConversation(convId, defaultOther);
      }
    });

      html = `<div class="page-head"><h2>Messages</h2></div>${buildChat(CU.id, defaultOther)}`;
}
  else if (p === 'negotiate') html = fNegotiate();
  else if (p === 'upload')    html = fUpload();
  else if (p === 'earnings')  html = fEarnings();
  else if (p === 'profile')   html = fProfile();
  if (html === null) return;

// quiet = background repaint after a sync finished. Identical markup means the
// data did not change, so skip the write and avoid the flash.
const changed = _paintChanged('f:' + p, html);
if (quiet && !changed) return;

m.innerHTML = html;

  // Only a click-driven render animates. A background repaint must NOT restart
  // fadeIn - that restart from opacity:0 was the one-second blink after clicks.
  if (p !== 'chat' && !quiet) {
    m.classList.remove('fade-in'); void m.offsetWidth; m.classList.add('fade-in');
  }
}

function fHome() {
  const projs    = DB.projects().filter(p => p.freelancerId === CU.id);
  const money=axEarningsSnapshot()?.data;
  const earned=money?money.received+money.pending:null;
  const openProjs = DB.projects().filter(axIsFreelancerRequest);
  return `
  <div class="page-head"><h2>Dashboard</h2><p>Your freelancing overview</p></div>
  <div class="cards-grid">
    <div class="mc a"><div class="label">Ongoing</div><div class="value">${escapeHtml(projs.filter(p => p.status === 'ongoing').length)}</div></div>
    <div class="mc g"><div class="label">Recorded Net Earnings</div><div class="value">${axEarningsAmount(earned)}</div></div>
    <div class="mc p"><div class="label">Completed</div><div class="value">${escapeHtml(projs.filter(p => p.status === 'completed').length)}</div></div>
    <div class="mc b"><div class="label">Requests</div><div class="value">${escapeHtml(openProjs.length)}</div></div>
  </div>
  ${axEarningsNotice()}
  <div class="section-title">Your Ongoing Projects</div>
  <div class="project-list">
    ${projs.filter(p => p.status === 'ongoing').map(p => { const c = DB.users().find(u => u.id === p.creatorId); return `<div class="pc" style="cursor:pointer;" data-app-click="${appEvent("fViewProject", [String(p.id ?? '')])}"><div class="pico">${contentIconSvg(p.contentType)}</div><div class="pinfo"><div class="ptitle">${escapeHtml(p.title)}</div><div class="pmeta">From ${escapeHtml(c?.name || 'Creator')} &#183; &#8377;${escapeHtml(fmt(p.budget))}</div></div><div class="pstatus ${escapeHtml(statusClass(p.status))}">${escapeHtml(statusLabel(p.status))}</div></div>`; }).join('')
      || '<div style="color:var(--text-3);font-size:.85rem;padding:16px 0;">No ongoing projects. <a style="color:var(--accent);cursor:pointer;" onclick="fPage(\'browse\',null)">Browse open projects &rarr;</a></div>'}
  </div>
  <div style="margin-top:18px;display:flex;gap:10px;flex-wrap:wrap;">
    <button class="btn btn-purple" onclick="fPage('browse',null)">Browse Requests</button>
    <button class="btn btn-ghost"  onclick="fPage('ongoing',null)">Manage Ongoing &rarr;</button>
  </div>`;
}
function fOpenChatWith(otherId) {
  if (!otherId) { showToast('Chat unavailable for this project', 'err', ''); return; }
  closeModal();
  currentChatUserId = otherId;
  const chatNav = document.querySelector('#screen-freelancer .nav-item[data-page="chat"]');
  fPage('chat', chatNav);
}

function fViewProject(id) {
  const p = DB.projects().find(x => x.id === id);
  if (!p) return;
  const c = DB.users().find(u => u.id === p.creatorId);
  const bodyHtml = `
    <div style="display:flex;flex-direction:column;gap:2px;">
      <div class="info-row"><span class="key">Client</span><span>${escapeHtml(c?.name || 'Creator')}</span></div>
      <div class="info-row"><span class="key">Budget</span><span>&#8377;${escapeHtml(fmt(p.budget))}</span></div>
      <div class="info-row"><span class="key">Type</span><span>${escapeHtml(p.contentType)}</span></div>
      <div class="info-row"><span class="key">Deadline</span><span>${escapeHtml(fmtDate(p.deadline))}</span></div>
      <div class="info-row"><span class="key">Priority</span><span>${escapeHtml(p.priority || 'Normal')}</span></div>
      <div class="info-row"><span class="key">Status</span><span>${escapeHtml(statusLabel(p.status))}</span></div>
      ${p.description ? `<div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--glass-border);font-size:.85rem;color:var(--text-2);line-height:1.6;">${escapeHtml(p.description)}</div>` : ''}
    </div>`;
  showModal(p.title, bodyHtml, () => { fOpenChatWith(p.creatorId); });
  document.getElementById('modal-confirm').textContent = 'Chat with Creator';
}

function fBrowse() {
  const open = DB.projects().filter(axIsFreelancerRequest).sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
  return `
  <div class="page-head"><h2>Project Requests</h2><p>Private invitations and Open Market opportunities · ${escapeHtml(open.length)} available</p></div>
  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:14px;">
    <div class="ax-market-feed-label">${escapeHtml(open.filter(p=>p.openMarket).length)} Open Market · ${escapeHtml(open.filter(p=>!p.openMarket).length)} private invitations</div>
    <button class="btn btn-ghost btn-sm" onclick="axRefreshOpenMarketRequests()">Refresh Requests</button>
  </div>
  <div class="project-list">
    ${open.length
      ? open.map(p => { const c = DB.users().find(u => u.id === p.creatorId); return `
        <div class="pc ${p.openMarket ? 'ax-market-request' : ''}">
  <div class="pico">${contentIconSvg(p.contentType)}</div>
  <div class="pinfo">
    <div class="ptitle">${escapeHtml(p.title)}</div>
              <div class="pmeta">By ${escapeHtml(c?.name || 'Creator')} · <strong style="color:var(--accent)">₹${escapeHtml(fmt(p.budget))}</strong> · Due ${escapeHtml(fmtDate(p.deadline))}</div>
              <div style="margin-top:5px;display:flex;gap:5px;flex-wrap:wrap;">
                ${p.openMarket ? '<span class="ax-market-tag">Open Market · First come, first served</span>' : '<span class="tag">Private invitation</span>'}
                <span class="tag">${escapeHtml(p.contentType)}</span><span class="tag b">${escapeHtml(p.priority)}</span>
              </div>
            </div>
            <div style="display:flex;flex-direction:column;gap:6px;flex-shrink:0;">
              <button class="btn btn-primary btn-sm" data-app-click="${appEvent("acceptProject", [String(p.id ?? '')])}">${p.openMarket ? 'Accept Project' : 'Accept First'}</button>
              <button class="btn btn-ghost btn-sm"   data-app-click="${appEvent("viewProject", [String(p.id ?? '')])}">View Details</button>
            </div>
          </div>`; }).join('')
      : '<div class="alert alert-i">No requests right now. New Open Market projects and private invitations will appear here.</div>'}
  </div>`;
}

async function acceptProject(id) {
  const projectId = String(id ?? '');
  if (!projectId || !supaClient || !CU?.id || CU.role !== 'freelancer') {
    showToast('Sign in as a freelancer to accept projects.', 'err', ''); return;
  }
  const account = CU.id, epoch = window._accountSessionEpoch || 0;
  const current = () => CU?.id === account && CU.role === 'freelancer' && (window._accountSessionEpoch || 0) === epoch;
  const pendingKey = JSON.stringify([account, epoch, projectId]);
  if (axAcceptingProjects.has(pendingKey)) return;
  axAcceptingProjects.add(pendingKey);
  const local = DB.projects().find(p => String(p.id) === projectId);
  const fields = 'id,creator_id,freelancer_id,status,title,budget,deadline,content_type';
  const read = async () => {
    const { data, error } = await supaClient.from('projects').select(fields).eq('id', projectId).maybeSingle();
    if (error) throw error;
    return data;
  };
  const assignedToMe = row => row && String(row.id) === projectId && row.freelancer_id === account && row.status === 'ongoing';
  const refresh = async () => {
    if (!current()) return;
    try { await axRefreshOpenMarketRequests(); } catch (_) {
      if (current()) showToast('Could not refresh requests. Please retry refresh.', 'info', '');
    }
  };
  let confirmed = false, newlyAccepted = false, row = null, failure = null;
  try {
    const { data: auth, error: authError } = await supaClient.auth.getSession();
    if (!current()) return;
    if (authError || auth?.session?.user?.id !== account) throw Error('Sign in again before accepting a project.');
    if (local && axIsFreelancerRequest(local)) {
      try {
        if (local.openMarket === true) {
          // Keep the server's existing atomic first-accept-wins RPC.
          const { data: claimed, error } = await supaClient.rpc('ax_claim_open_market_project', {p_project_id: projectId});
          if (error) throw error;
          newlyAccepted = claimed === true;
          confirmed = newlyAccepted;
        } else {
          const { data, error } = await supaClient.from('projects')
            .update({ freelancer_id: account, status: 'ongoing' })
            .eq('id', projectId).eq('status', 'open').is('freelancer_id', null)
            .or('open_market.is.null,open_market.eq.false').contains('invited_freelancers', [account])
            .select(fields).maybeSingle();
          if (error) throw error;
          row = data;
          confirmed = newlyAccepted = !!assignedToMe(row);
        }
      } catch (e) { failure = e; }
      if (!current()) return;
    }
    // A request can commit even if the browser loses its response. Read only
    // through existing RLS; do not assume a hidden row was claimed by someone else.
    if (!row || !confirmed) {
      try { row = await read(); } catch (e) { failure = failure || e; }
      if (!current()) return;
      if (row) confirmed = !!assignedToMe(row);
    }
    if (!confirmed) {
      const message = String(failure?.message || '');
      const premium = /premium|managed.editor/i.test(message);
      const denied = failure?.code === '42501' || failure?.status === 403;
      const taken = row && row.freelancer_id && row.freelancer_id !== account;
      showToast(premium ? 'This project requires eligible Premium access.' :
        denied ? 'You are not permitted to accept this project.' :
        taken ? 'This project has already been accepted.' :
        failure ? 'Acceptance could not be confirmed. Refresh requests and try again.' :
        'Project no longer available or your eligibility has changed. Refresh requests.', 'err', '');
      await refresh();
      return;
    }
    if (!current()) return;
    // Only confirmed server results may mutate local assignment. The RPC true
    // response is authoritative even if its follow-up read is unavailable.
    if (row && assignedToMe(row)) {
      DB.saveProjects(DB.projects().map(p => String(p.id) === projectId ? {
        ...p, freelancerId: account, status: row.status, creatorId: row.creator_id,
        title: row.title, budget: row.budget, deadline: row.deadline, contentType: row.content_type
      } : p));
    } else if (newlyAccepted) {
      DB.saveProjects(DB.projects().map(p => String(p.id) === projectId && p.status === 'open' ? {
        ...p, freelancerId: account, status: 'ongoing'
      } : p));
    }
    // Do not send duplicate acceptance emails for read-back recovery.
    if (newlyAccepted && row && assignedToMe(row) && row.creator_id) {
      try { sendAcceptanceNotificationEmail(row.creator_id, row.title, row.budget, row.deadline, row.content_type, projectId); }
      catch (_) { /* confirmed assignment is independent of email delivery */ }
    }
    showToast(newlyAccepted ? 'Project accepted! Open Ongoing to view creator files.' :
      'Project already assigned to you. Open Ongoing to view creator files.', 'ok', '🎉');
    await refresh();
    if (current()) renderF('ongoing');
  } catch (_) {
    if (current()) showToast('Unable to verify project acceptance. Refresh and try again.', 'err', '');
  } finally { axAcceptingProjects.delete(pendingKey); }
}

function viewProject(id) {
  const p = DB.projects().find(x => x.id === id); if (!p) return;
  // Open Market listing details do not expose file names before assignment.
  const atts = p.openMarket && p.freelancerId !== CU?.id ? [] : (DB.attachments() || []).filter(a => a.projectId === id);

  let bodyHtml = `<div style="font-size:0.85rem; color:var(--text-2); margin-bottom:12px;">
     <strong>Budget:</strong> ₹${escapeHtml(fmt(p.budget))}<br/>
     <strong>Type:</strong> ${escapeHtml(p.contentType)}<br/>
     <strong>Deadline:</strong> ${escapeHtml(fmtDate(p.deadline))}<br/><br/>
     ${escapeHtml(p.description || '')}
  </div>`;

  if (atts.length > 0) {
    bodyHtml += `<div style="border-top:1px solid var(--glass-border); padding-top:12px; margin-top:8px;">
          <div style="font-weight:600;font-size:.85rem;margin-bottom:8px;color:var(--text);">Attached Files Included:</div>
          <div style="display:flex;flex-direction:column;gap:6px;">${atts.map(a => {
      let icon = '📄'; if (a.type === 'video') icon = '🎬'; else if (a.type === 'image') icon = '🖼️'; else if (a.type === 'audio') icon = '🎵';
      return `<div style="display:flex;align-items:center;gap:8px;font-size:.8rem;color:var(--text-2); background:var(--bg2); padding:6px 10px; border-radius:6px;">
                       <span>${escapeHtml(icon)}</span>
                       <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1;">${escapeHtml(a.name)}</span>
                       ${a.duration ? `<span style="color:var(--text-3);font-size:.7rem;font-weight:500;">(⏱ ${escapeHtml(a.duration)})</span>` : ''}
                  </div>`;
    }).join('')}
          </div>
      </div>`;
  }

  showModal(p.title, bodyHtml, () => { acceptProject(id); });
  document.getElementById('modal-confirm').textContent = 'Accept Project';
}


async function axListOngoingSourceFiles(projectId) {
  const host=document.getElementById('ax-ongoing-source-files');
  const accountId=CU?.id,epoch=window._accountSessionEpoch||0;
  const valid=()=>CU?.id===accountId&&(window._accountSessionEpoch||0)===epoch;
  const project=DB.projects().find(p=>String(p.id)===String(projectId));
  if(!host||!supaClient||!project||String(project.freelancerId)!==String(accountId)||project.status==='open') {
    if(host)host.textContent='Project files are not available to this account.';
    return;
  }
  try {
    const {data,error}=await supaClient.from('project_attachments')
      .select('id,project_id,file_name,file_url').eq('project_id',projectId);
    if(!valid()||!host.isConnected)return;
    if(error)throw Error('Unable to load source files.');
    const files=(data||[]).filter(a=>a.file_url&&String(a.project_id)===String(projectId));
    if(!files.length){host.textContent='No files attached to this project.';return;}
    host.innerHTML=files.map(a=>'<div style="display:flex;gap:7px;align-items:center;flex-wrap:wrap;margin:6px 0;">'
      +'<span style="flex:1;min-width:140px;overflow-wrap:anywhere;">'+escapeHtml(a.file_name||'Project file')+'</span>'
      +'<button type="button" class="btn btn-ghost btn-xs" data-app-click="'+appEvent('axOpenCreatorSource',[String(projectId),String(a.id),'view'])+'">▶ Open</button>'
      +'<button type="button" class="btn btn-ghost btn-xs" data-app-click="'+appEvent('axOpenCreatorSource',[String(projectId),String(a.id),'download'])+'">⬇ Save</button>'
      +'</div>').join('');
  }catch(e){if(valid()&&host.isConnected)host.textContent=e.message||'Unable to load files.';}
}

// The server validates project membership and creator ownership before signing.
async function axOpenCreatorSource(projectId,attachmentId,mode) {
  if(mode!=='view'&&mode!=='download')return;
  const accountId=CU?.id,epoch=window._accountSessionEpoch||0;
  const valid=()=>CU?.id===accountId&&(window._accountSessionEpoch||0)===epoch;
  const project=DB.projects().find(p=>String(p.id)===String(projectId));
  if(!accountId||!supaClient||!project||project.status==='open'||
     ![project.creatorId,project.freelancerId].some(id=>String(id)===String(accountId))) {
    showToast('Project access denied.','err','');return;
  }
  // Open a blank tab during the click, before asynchronous signing.
  const tab=window.open('about:blank','_blank');
  if(tab){tab.opener=null;tab.document.title='Aalynex source file';tab.document.body.textContent='Preparing secure file…';}
  try {
    const {data:auth,error:authError}=await supaClient.auth.getSession();
    if(authError||!valid()||auth?.session?.user?.id!==accountId)throw Error('Session expired.');
    const {data:att,error:fileError}=await supaClient.from('project_attachments')
      .select('id,project_id,file_name,file_url,file_size').eq('id',attachmentId).eq('project_id',projectId).maybeSingle();
    if(fileError||!att?.file_url||!valid())throw Error('Source file is unavailable.');
    const {data,error}=await supaClient.functions.invoke('project-media-v2',{
      body:{action:'download',projectId,kind:'source',fileKey:att.file_url}
    });
    if(error||!data?.downloadUrl||!valid())throw Error('Secure source access was not authorized.');
    const url=validatedHttpUrl(data.downloadUrl);
    if(!url)throw Error('Invalid secure download URL.');
    if(mode==='download'&&Number(att.file_size)>0&&Number(att.file_size)<=48*1024*1024){
      try{
        const response=await fetch(url,{cache:'no-store'});
        if(!response.ok)throw Error('Storage request failed');
        const blob=await response.blob();
        if(!valid())throw Error('Session changed.');
        const objectUrl=URL.createObjectURL(blob),a=document.createElement('a');
        a.href=objectUrl;a.download=String(att.file_name||'aalynex-source-file').replace(/[\\/:*?"<>|]/g,'_');
        document.body.appendChild(a);a.click();a.remove();
        setTimeout(()=>URL.revokeObjectURL(objectUrl),30000);
        if(tab&&!tab.closed)tab.close();
        return;
      }catch(_){if(!valid())throw Error('Session changed.');}
    }
    if(mode==='download')showToast('Use browser Save As if download does not start automatically.','info','');
    if(tab&&!tab.closed)tab.location.replace(url);
    else {window.open(url,'_blank','noopener,noreferrer');showToast('Allow pop-ups and try again if the file did not open.','info','');}
  }catch(e){
    if(tab&&!tab.closed)tab.close();
    if(valid())showToast(e.message||'Unable to access source file.','err','');
  }
}

function fOngoing() {
  const projs = DB.projects().filter(p => p.freelancerId === CU.id && p.status === 'ongoing');
  return `
  <div class="page-head"><h2>Ongoing Projects</h2><p>${escapeHtml(projs.length)} active project${escapeHtml(projs.length !== 1 ? 's' : '')}</p></div>
  <div class="project-list">
    ${projs.length
      ? projs.map(p => {
        const c    = DB.users().find(u => u.id === p.creatorId);
        const prog = p.editedUploaded ? 100 : 50;
        return `
        <div class="pc" style="cursor:pointer;" data-app-click="${appEvent("fViewOngoing", [String(p.id ?? '')])}">
  <div class="pico">${contentIconSvg(p.contentType)}</div>
  <div class="pinfo">
    <div class="ptitle">${escapeHtml(p.title)}</div>
    <div class="pmeta">${escapeHtml(c?.name || 'Creator')} &#183; &#8377;${escapeHtml(fmt(p.budget))} &#183; ${escapeHtml(prog)}% done</div>
  </div>
          <div class="pstatus s-on" style="flex-shrink:0;">In Progress</div>
        </div>`;
      }).join('')
      : '<div class="alert alert-i">No ongoing projects.</div>'}
  </div>`;
}

function fViewOngoing(id) {
  const p = DB.projects().find(x => x.id === id);
  if (!p) return;
  const c    = DB.users().find(u => u.id === p.creatorId);
  const prog = p.editedUploaded ? 100 : 50;
  const bodyHtml = `
    <div style="display:flex;flex-direction:column;gap:2px;">
      <div class="info-row"><span class="key">Client</span><span>${escapeHtml(c?.name || 'Creator')}</span></div>
      <div class="info-row"><span class="key">Budget</span><span>&#8377;${escapeHtml(fmt(p.budget))}</span></div>
      <div class="info-row"><span class="key">Content Type</span><span>${escapeHtml(p.contentType || '-')}</span></div>
      <div class="info-row"><span class="key">Deadline</span><span>${escapeHtml(p.deadline ? fmtDate(p.deadline) : '-')}</span></div>
      <div class="info-row"><span class="key">Priority</span><span>${escapeHtml(p.priority || 'Normal')}</span></div>
      <div class="info-row"><span class="key">Raw Files</span><span><span class="tag g">Creator uploads</span></span></div>
      <div id="ax-ongoing-source-files" style="padding:10px;border:1px solid var(--glass-border);border-radius:10px;font-size:.82rem;">Loading attached files…</div>
      <div style="margin-top:10px;">
        <div style="display:flex;justify-content:space-between;font-size:.72rem;color:var(--text-3);margin-bottom:4px;"><span>Progress</span><span>${escapeHtml(prog)}%</span></div>
        <div class="pb"><div class="pf" style="width:${escapeHtml(prog)}%;"></div></div>
      </div>
      <div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap;">
        <button class="btn btn-outline-f btn-sm" data-app-click="${appEvent("fOpenChatWith", [p.creatorId])}">Chat</button>
        <button class="btn btn-primary btn-sm"   onclick="closeModal();fPage('upload',null)">Upload Final</button>
        <button class="btn btn-ghost btn-sm"     onclick="closeModal();fPage('negotiate',null)">Negotiate</button>
      </div>
    </div>`;
  showModal(p.title, bodyHtml, () => {});
  document.getElementById('modal-confirm').textContent = 'Close';
  void axListOngoingSourceFiles(id);
}

function fNegotiate() {
  const projs = DB.projects().filter(p => p.freelancerId === CU.id && p.status === 'ongoing');
  return `
  <div class="page-head"><h2>Negotiate Price & Deadline</h2><p>${escapeHtml(projs.length)} project${escapeHtml(projs.length !== 1 ? 's' : '')} open for negotiation</p></div>
  <div class="project-list">
    ${projs.length
      ? projs.map(p => {
        const c = DB.users().find(u => u.id === p.creatorId);
        return `
        <div class="pc" style="cursor:pointer;" data-app-click="${appEvent("fViewNegotiate", [String(p.id ?? '')])}">
  <div class="pico">${contentIconSvg(p.contentType)}</div>
  <div class="pinfo">
    <div class="ptitle">${escapeHtml(p.title)}</div>
    <div class="pmeta">${escapeHtml(c?.name || 'Creator')} &#183; Offer &#8377;${escapeHtml(fmt(p.budget))} &#183; Due ${escapeHtml(fmtDate(p.deadline))}</div>
  </div>
          </div>
          <div class="pstatus s-on" style="flex-shrink:0;">Negotiate</div>
        </div>`;
      }).join('')
      : '<div class="alert alert-i">No projects to negotiate right now.</div>'}
  </div>`;
}

function fViewNegotiate(id) {
  const p = DB.projects().find(x => x.id === id);
  if (!p) return;
  const c = DB.users().find(u => u.id === p.creatorId);
  const bodyHtml = `
    <div style="display:flex;flex-direction:column;gap:2px;">
      <div class="info-row"><span class="key">Client</span><span>${escapeHtml(c?.name || 'Creator')}</span></div>
      <div class="info-row"><span class="key">Client's Offer</span><span style="font-weight:600;">&#8377;${escapeHtml(fmt(p.budget))}</span></div>
      <div class="info-row"><span class="key">Current Deadline</span><span>${escapeHtml(p.deadline ? fmtDate(p.deadline) : '-')}</span></div>
      <div class="two-col" style="margin-top:14px;">
        <div class="fg"><label>Your Counter-Price (&#8377;)</label><input type="number" id="neg-price-${escapeHtml(p.id)}" value="${escapeHtml(Math.round(p.budget * 1.15))}"/></div>
        <div class="fg"><label>Proposed Deadline</label><input type="date" id="neg-date-${escapeHtml(p.id)}" value="${escapeHtml(new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0])}"/></div>
      </div>
      <div class="fg"><label>Message to Client</label><input id="neg-msg-${escapeHtml(p.id)}" placeholder="I can complete this at the revised price..."/></div>
      <button class="btn btn-green-btn btn-sm" style="margin-top:4px;" onclick="closeModal();showToast('Accepted at original terms!','ok','')">Accept Original Terms</button>
    </div>`;
  showModal(p.title, bodyHtml, () => {});
  const confirm = document.getElementById('modal-confirm');
  confirm.textContent = 'Send Counter-Offer';
  // Keep this form open until validated; other modal flows are unchanged.
  let submitting = false;
  const action = async () => {
    if (submitting) return;
    submitting = true;
    const account = CU?.id, epoch = window._accountSessionEpoch || 0;
    try {
      const result = await sendCounter(p.id);
      if (confirm.onclick === action && CU?.id === account &&
          (window._accountSessionEpoch || 0) === epoch && result === true) closeModal();
    } finally { submitting = false; }
  };
  confirm.onclick = action;
}

const axPendingNegotiationMessages = new Set();
async function sendCounter(id) {
  const price = axParseProjectBudget(document.getElementById('neg-price-' + id)?.value);
  const date = document.getElementById('neg-date-' + id)?.value;
  if (price === null || !axValidProjectDeadline(date)) {
    showToast('Enter a positive whole-rupee budget and a valid deadline, today or later.', 'err', ''); return false;
  }
  const proj = DB.projects().find(x => x.id === id);
  if (!supaClient || !CU?.id || CU.role !== 'freelancer' || !proj || proj.freelancerId !== CU.id || proj.status !== 'ongoing' || !proj.creatorId) {
    showToast('This project is not available for negotiation.', 'err', ''); return false;
  }
  const account = CU.id, epoch = window._accountSessionEpoch || 0;
  const current = () => CU?.id === account && (window._accountSessionEpoch || 0) === epoch;
  const key = JSON.stringify([account, epoch, id, 'counter']);
  if (axPendingNegotiationMessages.has(key)) return false;
  axPendingNegotiationMessages.add(key);
  try {
    const note = document.getElementById('neg-msg-' + id)?.value || '';
    const msg = `[NEGOTIATION_REQ]|${proj.id}|${price}|${date}|${note}`;
    const result = await sendMsg(account, proj.creatorId, null, null, msg);
    if (!current()) return false;
    if (result?.ok === true) {
      showToast(`Counter-offer sent: ₹${fmt(price)}`, 'ok', ''); return true;
    }
    if (result?.id) {
      showToast('Offer not confirmed. Open the creator chat and Retry that message instead of sending another.', 'err', '');
      return true; // close form; the existing chat outbox owns retry of this message ID
    }
    showToast('Counter-offer not sent. Please try again.', 'err', '');
    return false;
  } catch (_) {
    if (current()) showToast('Offer could not be confirmed. Check the creator chat before retrying.', 'err', '');
    return false;
  } finally { axPendingNegotiationMessages.delete(key); }
}

// The database owns the offer state and terms; the browser supplies the exact message ID.
async function acceptNegotiation(btn, projectId, newPrice, newDate, otherId, offerId) {
  const budget = axParseProjectBudget(newPrice);
  if (budget === null || !axValidProjectDeadline(newDate)) {
    showToast('This offer has an invalid budget or expired deadline. Request a revised offer.', 'err', ''); return;
  }
  return axRespondNegotiation(btn, projectId, otherId, offerId, 'accept', budget, newDate);
}
async function rejectNegotiation(btn, projectId, otherId, offerId) {
  return axRespondNegotiation(btn, projectId, otherId, offerId, 'reject', null, null);
}
async function axRespondNegotiation(btn, projectId, otherId, offerId, action, budget, deadline) {
  const p = DB.projects().find(x => x.id === projectId);
  if (!supaClient || !CU?.id || !p || !btn || btn.disabled || p.creatorId !== CU.id || p.freelancerId !== otherId) return;
  if (typeof offerId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(offerId)) {
    showToast('Offer cannot be verified. Request a fresh counter-offer.', 'err', ''); return;
  }
  const account = CU.id, epoch = window._accountSessionEpoch || 0;
  const current = () => CU?.id === account && (window._accountSessionEpoch || 0) === epoch;
  const key = JSON.stringify([account,epoch,projectId,offerId,'response']);
  if (axPendingNegotiationMessages.has(key)) return;
  axPendingNegotiationMessages.add(key);
  const sibling = action === 'accept' ? btn.nextElementSibling : btn.previousElementSibling;
  const original = btn.innerText, previousDisplay = sibling?.style.display;
  btn.disabled = true; btn.innerText = 'Processing...';
  if (sibling) sibling.style.display = 'none';
  let saved = false;
  try {
    const {data:auth,error:authError} = await supaClient.auth.getSession();
    if (!current()) return;
    if (authError || auth?.session?.user?.id !== account) throw Error('Sign in again.');
    const {data,error} = await supaClient.rpc('ax_respond_negotiation_offer', {
      p_offer_id:offerId,p_project_id:projectId,p_action:action,p_budget:budget,p_deadline:deadline
    });
    if (!current()) return;
    if (error) throw error;
    const expectedState = action === 'accept' ? 'accepted' : 'rejected';
    if (data?.id !== projectId || data.state !== expectedState ||
        (action === 'accept' && (data.budget !== budget || data.deadline !== deadline))) throw Error('Offer response not confirmed.');
    saved = true;
    if (action === 'accept') DB.saveProjects(DB.projects().map(x => x.id === projectId ? {...x,budget:data.budget,deadline:data.deadline} : x));
    let noticeConfirmed = data.already_responded === true;
    if (!noticeConfirmed) {
      try {
        const message = action === 'accept' ? `✅ Offer Accepted! New budget: ₹${fmt(budget)} by ${fmtDate(deadline)}.` : `❌ Offer Rejected. Let's discuss further.`;
        noticeConfirmed = (await sendMsg(account,otherId,null,null,message))?.ok === true;
      } catch (_) { /* server response is already committed */ }
    }
    if (!current()) return;
    showToast(data.already_responded === true ? 'Offer response already saved.' :
      noticeConfirmed ? (action === 'accept' ? 'Budget & deadline updated!' : 'Offer rejected') :
      'Offer response saved. Chat notification not confirmed; check chat.', noticeConfirmed && action === 'accept' ? 'ok' : 'info');
    if (btn.parentElement) btn.parentElement.innerHTML = action === 'accept' ?
      '<span style="font-size:0.8rem; color:var(--green); font-weight:600;">Offer Accepted</span>' :
      '<span style="font-size:0.8rem; color:var(--red); font-weight:600;">Offer Rejected</span>';
  } catch (e) {
    if (current()) showToast('Offer response not confirmed: ' + (e?.message || 'Retry or request a fresh offer.'), 'err', '');
  } finally {
    axPendingNegotiationMessages.delete(key);
    if (current() && !saved) {
      btn.disabled = false; btn.innerText = original;
      if (sibling) sibling.style.display = previousDisplay;
    }
  }
}

function onFinalFileSelect(input, pid) {
  const zone  = document.getElementById('final-drop-zone-' + pid);
  const label = document.getElementById('final-file-label-' + pid);
  const icon  = document.getElementById('final-upload-icon-' + pid);
  if (input.files && input.files[0]) {
    const f = input.files[0];
    label.textContent = `${f.name}  (${fmtFileSize(f.size)})`;
    icon.innerHTML = '<svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="var(--green)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="15" height="13" rx="2"/><polygon points="22 7 17 10 22 13 22 7"/></svg>';
    zone.classList.add('has-file');
  } else {
    label.textContent = 'Drag & drop your final edited video or click to browse';
    icon.innerHTML = '<svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="rgba(0,0,0,0.25)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 16 12 12 8 16"/><line x1="12" y1="12" x2="12" y2="21"/><path d="M20.39 18.39A5 5 0 0 0 18 9h-1.26A8 8 0 1 0 3 16.3"/></svg>';
    zone.classList.remove('has-file');
  }
}

// V8.2: Project-bound S3 object keys let web and mobile verify the exact job.
// Use a single signed PUT for supported files. Never downgrade to an ambiguous
// legacy file path for final delivery if signing fails.
async function axUploadScopedFinal(file, projectId) {
  if(!supaClient)throw Error('Sign in required.');
  if(file.size>5*1024*1024*1024)throw Error('Files above 5 GB need the verified multipart uploader. Please contact support.');
  const mime=file.type||'video/mp4';
  const writeOnce=AX_PROJECT_WRITE_ONCE;
  const {data,error}=await supaClient.functions.invoke('project-media-v2',{
    body:axProjectUploadRequest({action:'upload',projectId,kind:'final',fileName:file.name,fileType:mime,size:file.size},writeOnce)
  });
  if(error||!data?.uploadUrl||!data?.key)throw Error('Could not create protected S3 upload URL.');
  await axProjectUploadPut(data,file,mime,writeOnce);
  return data.key;
}

// V8.3: short, silent, visibly watermarked PREVIEW is generated in the
// editor's browser and stored as a separate S3 object. This is NOT the final
// original and never contains the complete video. A browser without supported
// codecs fails closed, so creators are never asked to pay without a preview.
async function axMakeSafePreview(file, projectTitle) {
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream ||
      !(MediaRecorder.isTypeSupported('video/webm;codecs=vp8') || MediaRecorder.isTypeSupported('video/webm')))
    throw Error('This browser cannot create a watermarked preview. Use updated desktop Chrome.');
  const player=document.createElement('video');
  player.muted=true;player.playsInline=true;player.preload='metadata';
  const objectURL=URL.createObjectURL(file);
  player.src=objectURL;
  let stream=null,recorder=null,handle=0;
  try {
    await new Promise((ok,fail)=>{const t=setTimeout(()=>fail(Error('Video preview timed out')),16000);
      player.onloadedmetadata=()=>{clearTimeout(t);ok();};
      player.onerror=()=>{clearTimeout(t);fail(Error('Browser cannot decode this video for preview.'));};
    });
    if (!Number.isFinite(player.duration) || player.duration < 1) throw Error('Invalid video duration');
    const canvas=document.createElement('canvas');canvas.width=480;
    canvas.height=Math.max(240,Math.round(480*(player.videoHeight||270)/(player.videoWidth||480)));
    const ctx=canvas.getContext('2d');if(!ctx)throw Error('Canvas unavailable');
    stream=canvas.captureStream(15);
    const mime=MediaRecorder.isTypeSupported('video/webm;codecs=vp8')?'video/webm;codecs=vp8':'video/webm';
    recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:370000});
    const chunks=[];
    const done=new Promise((resolve,reject)=>{
      recorder.ondataavailable=e=>{if(e.data?.size)chunks.push(e.data)};
      recorder.onerror=()=>reject(Error('Preview recording failed'));
      recorder.onstop=()=>resolve(chunks);
    });
    let active=true;
    const paint=()=>{
      if(!active)return;
      ctx.fillStyle='#080b13';ctx.fillRect(0,0,canvas.width,canvas.height);
      if(player.readyState>=2)ctx.drawImage(player,0,0,canvas.width,canvas.height);
      ctx.textAlign='center';ctx.fillStyle='rgba(0,0,0,.42)';ctx.fillRect(0,canvas.height*.42,canvas.width,54);
      ctx.font='bold 25px Arial';ctx.fillStyle='rgba(255,255,255,.85)';
      ctx.fillText('AALYNEX • PREVIEW ONLY',canvas.width/2,canvas.height*.42+34);
      ctx.font='bold 12px Arial';ctx.fillStyle='rgba(255,255,255,.78)';
      ctx.fillText('ORIGINAL UNLOCKS AFTER VERIFIED PAYMENT',canvas.width/2,canvas.height-18);
      handle=requestAnimationFrame(paint);
    };
    paint();recorder.start(500);
    try {
      await player.play();
      await new Promise(resolve=>setTimeout(resolve,Math.min(11000,(player.duration-.25)*1000)));
    } finally {
      active=false;cancelAnimationFrame(handle);player.pause();
      if(recorder.state==='recording')recorder.stop();
    }
    const pieces=await done;
    const output=new Blob(pieces,{type:'video/webm'});
    if(output.size<4096)throw Error('Preview recording was empty. Final delivery not sent.');
    return new File([output],'Aalynex_Watermarked_Preview.webm',{type:'video/webm'});
  } finally {if(handle)cancelAnimationFrame(handle);player.pause();stream?.getTracks().forEach(t=>t.stop());URL.revokeObjectURL(objectURL);}
}
async function axUploadScopedPreview(file, projectId) {
  if (!supaClient)throw Error('Sign in required');
  const writeOnce=AX_PROJECT_WRITE_ONCE;
  const {data,error}=await supaClient.functions.invoke('project-media-v2',{body:axProjectUploadRequest({action:'upload',projectId,kind:'preview',fileName:file.name,fileType:file.type,size:file.size},writeOnce)});
  if(error||!data?.uploadUrl||!data?.key)throw Error('Secure preview upload authorization failed');
  await axProjectUploadPut(data,file,file.type,writeOnce);
  return data.key;
}

// Session-scoped delivery journal. Retries retain the exact file, keys and message IDs.
// Never expose an unconfirmed final as a chat bubble or let chat Retry skip delivery stages.
const axFinalDeliveries = new Map();
function axClearFinalDeliveries() {
  for (const d of axFinalDeliveries.values()) {
    d.cancelled = true;
    d.controller?.abort();
    for(const e of [d.previewMessage,d.finalMessage])if(e){e.cancelled=true;e.controller?.abort();}
  }
  axFinalDeliveries.clear();
}
function axFinalAssert(d) {
  if (d.cancelled || !d.owner.owns() || CU?.role !== 'freelancer') throw Error('Account changed.');
}
async function axFinalCheckProject(d) {
  axFinalAssert(d);
  await axChatSession(d);
  const {data,error}=await axChatWait(d,supaClient.from('projects').select('id,creator_id,freelancer_id,status')
    .eq('id',d.pid).eq('freelancer_id',d.myId).eq('creator_id',d.otherId).maybeSingle());
  axFinalAssert(d);
  if(error || data?.id!==d.pid || data.creator_id!==d.otherId || data.freelancer_id!==d.myId || data.status!=='ongoing')
    throw Error('Project is no longer available for this delivery.');
}
async function axFinalUploadObject(d,file,kind) {
  await axFinalCheckProject(d);
  const mime=file.type||(kind==='final'?'video/mp4':'video/webm');
  const writeOnce=AX_PROJECT_WRITE_ONCE;
  const {data,error}=await axChatWait(d,supaClient.functions.invoke('project-media-v2',{
    body:axProjectUploadRequest({action:'upload',projectId:d.pid,kind,fileName:file.name,fileType:mime,size:file.size},writeOnce)
  }));
  axFinalAssert(d);
  const prefix='users/'+d.myId+'/projects/'+d.pid+'/'+kind+'/';
  if(error||typeof data?.uploadUrl!=='string'||!data.uploadUrl||typeof data?.key!=='string'||
     !data.key.startsWith(prefix)||!/^[A-Za-z0-9._-]{1,175}$/.test(data.key.slice(prefix.length)))
    throw Error('Secure '+kind+' upload authorization failed.');
  await axChatSession(d);
  axFinalAssert(d);
  const controller=new AbortController();d.controller=controller;
  try {
    await axProjectUploadPut(data,file,mime,writeOnce,controller.signal);
    axFinalAssert(d);
    return data.key;
  } finally {if(d.controller===controller)d.controller=null;}
}
function axFinalMessage(d,kind) {
  const preview=kind==='preview';
  const text=preview?'Project Preview: '+d.title:
    (d.note?'Final Delivery: '+d.note:'Final Delivery')+' [AXPV:'+d.previewMessage.id+']';
  return {id:crypto.randomUUID(),myId:d.myId,otherId:d.otherId,owner:d.owner,
    key:[d.myId,d.otherId].sort().join('_'),text,fileUrl:preview?d.previewKey:d.finalKey,
    time:Date.now(),conversationId:null,replyToMessageId:null,cancelled:false,status:'sending'};
}
async function axFinalSend(d,e) {
  await axFinalCheckProject(d);
  if(!e.conversationId)e.conversationId=await axChatConversation(e);
  let row=await axChatLookup(e);
  if(!row){
    await axChatSession(e);axFinalAssert(d);
    const result=await axChatWait(e,supaClient.from('messages').insert({
      id:e.id,conversation_id:e.conversationId,sender_id:e.myId,receiver_id:e.otherId,text:e.text,file_url:e.fileUrl
    }).select('*').single());
    if(result.error){
      if(result.error.code!=='23505')throw result.error;
      row=await axChatLookup(e);
    }else row=result.data;
  }
  axFinalAssert(d);
  if(!axChatSameRow(e,row))throw Error('Delivery message not confirmed.');
  axChatConfirm(e,row);
}
async function axRunFinalDelivery(d,progress) {
  await axFinalCheckProject(d);
  if(!d.previewKey){
    progress('10%');
    const preview=await axMakeSafePreview(d.file,d.title);
    axFinalAssert(d);
    d.previewKey=await axFinalUploadObject(d,preview,'preview');
  }
  progress('35%');
  // Do not publish a new preview before its original has successfully uploaded.
  if(!d.finalKey)d.finalKey=await axFinalUploadObject(d,d.file,'final');
  progress('75%');
  if(!d.previewMessage)d.previewMessage=axFinalMessage(d,'preview');
  await axFinalSend(d,d.previewMessage);
  if(!axDeliveryRevision.validId(d.previewMessage.id))throw Error('Invalid confirmed preview ID.');
  if(!d.finalMessage)d.finalMessage=axFinalMessage(d,'final');
  await axFinalSend(d,d.finalMessage);
  await axFinalCheckProject(d);
  const {data,error}=await axChatWait(d,supaClient.from('projects').update({edited_uploaded:true})
    .eq('id',d.pid).eq('freelancer_id',d.myId).eq('creator_id',d.otherId).eq('status','ongoing')
    .select('id,creator_id,freelancer_id,edited_uploaded').maybeSingle());
  axFinalAssert(d);
  if(error)throw error;
  if(data?.id!==d.pid||data.creator_id!==d.otherId||data.freelancer_id!==d.myId||data.edited_uploaded!==true)
    throw Error('Delivery flag not confirmed. Retry this submission.');
  DB.saveProjects(DB.projects().map(p=>p.id===d.pid?{...p,editedUploaded:true}:p));
  progress('100%');
}
async function uploadFinalVideo(pid) {
  const input=document.getElementById('final-video-input-'+pid);
  const btn=document.getElementById('final-video-btn-'+pid);
  const wrap=document.getElementById('final-progress-wrap-'+pid);
  const fill=document.getElementById('final-progress-fill-'+pid);
  const proj=DB.projects().find(x=>x.id===pid);
  if(!input||!btn||btn.disabled)return;
  if(!supaClient||!CU?.id||CU.role!=='freelancer'||proj?.freelancerId!==CU.id||!proj.creatorId||proj.status!=='ongoing'){
    showToast('Sign in as the assigned editor to deliver this project.','err','');return;
  }
  for(const [key,entry] of axFinalDeliveries)if(!entry.owner.owns())axFinalDeliveries.delete(key);
  const owner=axChatOwner(CU.id);
  const key=JSON.stringify([owner.id,owner.epoch,pid]);
  let d=axFinalDeliveries.get(key);
  const selected=input.files?.[0];
  if(d?.busy)return;
  if(d && selected && selected!==d.file){
    // Before any message attempt there is no published revision to reconcile.
    // Explicitly selecting a different file may start over; never delete old S3 keys.
    if(d.previewMessage||d.finalMessage){
      showToast('A delivery message is pending. Reopen this upload form to resume the original.','err','');return;
    }
    if(!Number.isSafeInteger(selected.size)||selected.size<=0||selected.size>5*1024*1024*1024){
      showToast('Select a non-empty final video up to 5 GB.','err','');return;
    }
    axFinalDeliveries.delete(key);d=null;
  }
  if(!d){
    if(!selected||!Number.isSafeInteger(selected.size)||selected.size<=0||selected.size>5*1024*1024*1024){
      showToast('Select a non-empty final video up to 5 GB.','err','');return;
    }
    if(axFinalDeliveries.size>=10){showToast('Resume pending deliveries before starting more.','err','');return;}
    d={pid,myId:owner.id,otherId:proj.creatorId,owner,file:selected,title:proj.title,
      note:document.getElementById('final-note-'+pid)?.value||'',busy:false,cancelled:false};
    axFinalDeliveries.set(key,d);
  }
  const editing=()=>d.owner.owns()&&!d.cancelled&&document.getElementById('final-video-btn-'+pid)===btn;
  const progress=value=>{if(editing()&&fill)fill.style.width=value;};
  d.busy=true;btn.disabled=true;btn.textContent='Uploading…';btn.classList.add('btn-loading');
  wrap?.classList.add('show');
  let saved=false;
  try{
    await axRunFinalDelivery(d,progress);
    axFinalAssert(d);
    saved=true;axFinalDeliveries.delete(key);
    try{Promise.resolve(sendFinalUploadNotificationEmail(d.otherId,d.title,d.pid)).catch(()=>{});}catch(_){}
    if(editing()){
      closeModal();showToast('Final video uploaded and sent to creator!','ok','');
      fPage('upload',document.querySelector('[data-page="upload"]'));
    }
  }catch(error){
    if(editing())showToast('Delivery not confirmed: '+String(error?.message||'Please retry.')+' Resume this submission; do not upload a different file yet.','err','');
  }finally{
    d.busy=false;
    if(!saved&&editing()){
      btn.disabled=false;btn.textContent='Retry Final Delivery →';btn.classList.remove('btn-loading');
      wrap?.classList.remove('show');
    }
    // Before any confirmed upload/message, allow a fresh selection.
    if(!saved&&!d.previewKey&&!d.finalKey&&!d.previewMessage&&!d.finalMessage)axFinalDeliveries.delete(key);
  }
}

function fUpload() {
  const projs = DB.projects().filter(p => p.freelancerId === CU.id && p.status === 'ongoing');
  return `
  <div class="page-head"><h2>Upload Edited Video</h2><p>${escapeHtml(projs.length)} project${escapeHtml(projs.length !== 1 ? 's' : '')} ready for delivery</p></div>
  <div class="alert alert-i">Upload final video here OR securely inside the Chat menu!</div>
  <div class="project-list">
    ${projs.length
      ? projs.map(p => {
        const c = DB.users().find(u => u.id === p.creatorId);
        return `
        <div class="pc" style="cursor:pointer;" data-app-click="${appEvent("fViewUpload", [String(p.id ?? '')])}">
  <div class="pico">${contentIconSvg(p.contentType)}</div>
  <div class="pinfo">
    <div class="ptitle">${escapeHtml(p.title)}</div>
    <div class="pmeta">${escapeHtml(c?.name || 'Creator')} &#183; &#8377;${escapeHtml(fmt(p.budget))} &#183; ${escapeHtml(p.editedUploaded ? 'Final delivered' : 'Awaiting final upload')}</div>
  </div>
          <div class="pstatus ${escapeHtml(p.editedUploaded ? 's-co' : 's-on')}" style="flex-shrink:0;">${escapeHtml(p.editedUploaded ? 'Delivered' : 'Upload')}</div>
        </div>`;
      }).join('')
      : '<div class="alert alert-i">No projects ready for upload.</div>'}
  </div>`;
}
function fViewUpload(id) {
  const p = DB.projects().find(x => x.id === id);
  if (!p) return;
  const bodyHtml = `
    <label class="upload-area-lg" for="final-video-input-${escapeHtml(p.id)}" id="final-drop-zone-${escapeHtml(p.id)}">
      <div class="upload-icon" id="final-upload-icon-${escapeHtml(p.id)}">
        <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="rgba(0,0,0,0.25)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 16 12 12 8 16"/><line x1="12" y1="12" x2="12" y2="21"/><path d="M20.39 18.39A5 5 0 0 0 18 9h-1.26A8 8 0 1 0 3 16.3"/></svg>
      </div>
      <div class="upload-label" id="final-file-label-${escapeHtml(p.id)}">Drag & drop your final edited video or click to browse</div>
      <div class="upload-sub">MP4, MOV &middot; Up to 5 GB</div>
      <input type="file" id="final-video-input-${escapeHtml(p.id)}" accept="video/*" style="display:none;" data-app-change="${appEvent("onFinalFileSelect", [{ appRef: "element" }, String(p.id ?? '')])}"/>
    </label>
    <div class="upload-progress-wrap" id="final-progress-wrap-${escapeHtml(p.id)}">
      <div class="upload-progress-bar"><div class="upload-progress-fill" id="final-progress-fill-${escapeHtml(p.id)}"></div></div>
    </div>
    <div class="fg"><label>Version Notes</label><input id="final-note-${escapeHtml(p.id)}" placeholder="v1 &#8211; Color graded, audio synced..."/></div>
    <button class="btn btn-primary" style="width:100%;" id="final-video-btn-${escapeHtml(p.id)}" data-app-click="${appEvent("uploadFinalVideo", [String(p.id ?? '')])}">Upload Final Video &#8594;</button>`;
  showModal('Upload for: ' + p.title, bodyHtml, () => {});
  document.getElementById('modal-confirm').textContent = 'Close';
  const pending=axFinalDeliveries.get(JSON.stringify([CU?.id,window._accountSessionEpoch||0,id]));
  if(pending?.owner.owns()&&!pending.cancelled){
    const input=document.getElementById('final-video-input-'+id);
    const label=document.getElementById('final-file-label-'+id);
    const note=document.getElementById('final-note-'+id);
    const button=document.getElementById('final-video-btn-'+id);
    if(input)input.disabled=!!(pending.busy||pending.previewMessage||pending.finalMessage);
    if(label)label.textContent='Pending delivery: '+pending.file.name+(input&&!input.disabled?' — or choose a new file':'');
    if(note){note.value=pending.note;note.disabled=!!(pending.busy||pending.previewMessage||pending.finalMessage);}
    if(button){button.textContent=pending.busy?'Delivery in progress…':'Retry Final Delivery →';}
  }
}

function fEarnings() {
  const projs    = DB.projects().filter(p => p.freelancerId === CU.id);
  const money=axEarningsSnapshot()?.data;
  const received=money?.received,pending=money?.pending;
  return `
  <div class="page-head"><h2>Earnings</h2></div>
  <div class="cards-grid">
    <div class="mc g"><div class="label">Total Received</div><div class="value">${axEarningsAmount(received)}</div></div>
    <div class="mc a"><div class="label">Pending Payout</div><div class="value">${axEarningsAmount(pending)}</div></div>
    <div class="mc"><div class="label">Projects</div><div class="value">${escapeHtml(projs.length)}</div></div>
  </div>
  ${axEarningsNotice()}
  <div class="section-title">Transaction History <button class="btn btn-ghost btn-sm" onclick="axRefreshEarnings();renderF(\'earnings\',true)">Refresh</button></div>
  <div class="project-list">
    ${projs.length
      ? projs.map(p => { const c = DB.users().find(u => u.id === p.creatorId); const entry=axEarningsEntry(p.id); return `
          <div class="pc" style="cursor:pointer;" data-app-click="${appEvent("fViewEarning", [String(p.id ?? '')])}">
            <div class="pico pico-pay"><svg class="pico-icon pico-wallet" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 18v1c0 1.1-.9 2-2 2H5c-1.11 0-2-.9-2-2V5c0-1.1.89-2 2-2h14c1.1 0 2 .9 2 2v1h-9c-1.11 0-2 .9-2 2v8c0 1.1.89 2 2 2h9zm-9-2h10V8H12v8zm4-2.5c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5z"/></svg></div>
            <div class="pinfo"><div class="ptitle">${escapeHtml(p.title)}</div><div class="pmeta">From ${escapeHtml(c?.name || 'Creator')} &#183; ${escapeHtml(fmtDate(p.createdAt))}</div></div>
            <div style="display:flex;align-items:center;gap:8px;">
              <div style="font-weight:600;font-size:.9rem;">${axEarningsAmount(entry?.net)}</div>
              <div class="pstatus ${escapeHtml(entry?.status === 'received' ? 's-co' : 's-pe')}">${escapeHtml(axEarningsLabel(entry))}</div>
            </div>
          </div>`; }).join('')
      : '<div style="color:var(--text-3);font-size:.85rem;padding:20px 0;">No transactions yet.</div>'}
  </div>`;
}

function fViewEarning(id) {
  const p = DB.projects().find(x => x.id === id);
  if (!p || p.freelancerId!==CU?.id) return;
  const c = DB.users().find(u => u.id === p.creatorId);
  const entry=axEarningsEntry(id);
  const paid=entry?.status==='received';
  const statusColor=paid?'var(--green)':'#d97706';
  const statusText=axEarningsLabel(entry);
  const note=paid?'A matching payout is recorded by the platform.':
    entry?.status==='pending_payout'?'Net entitlement recorded; payout has not been released.':
    entry?.status==='awaiting_payment'?'Client payment is not recorded as completed.':
    entry?.status==='cancelled'?'Project cancelled.':
    'Amount unavailable, held or requires reconciliation. Contact support for clarification.';
  const stars = Number.isInteger(p.rating)&&p.rating>=1&&p.rating<=5 ? ('&#9733;'.repeat(p.rating) + '&#9734;'.repeat(5 - p.rating)) : '';
  const bodyHtml = `
    <div style="display:flex;flex-direction:column;gap:2px;">
      <div class="info-row"><span class="key">Payment Status</span><span style="color:${escapeHtml(statusColor)};font-weight:600;">${escapeHtml(statusText)}</span></div>
      <div class="info-row"><span class="key">Net Amount</span><span style="font-weight:600;">${axEarningsAmount(entry?.net)}</span></div>
      <div class="info-row"><span class="key">Client</span><span>${escapeHtml(c?.name || 'Creator')}</span></div>
      <div class="info-row"><span class="key">Content Type</span><span>${escapeHtml(p.contentType || '-')}</span></div>
      <div class="info-row"><span class="key">Project Status</span><span>${escapeHtml(statusLabel(p.status))}</span></div>
      <div class="info-row"><span class="key">Final Video</span><span>${escapeHtml(p.editedUploaded ? 'Delivered' : 'Not delivered')}</span></div>
      <div class="info-row"><span class="key">Deadline</span><span>${escapeHtml(p.deadline ? fmtDate(p.deadline) : '-')}</span></div>
      <div class="info-row"><span class="key">Created</span><span>${escapeHtml(fmtDate(p.createdAt))}</span></div>
      ${stars ? `<div class="info-row"><span class="key">Client Rating</span><span style="color:#f59e0b;">${stars}</span></div>` : ''}
      <div class="alert alert-i" style="margin-top:12px;">${escapeHtml(note)}</div>
    </div>`;
  showModal(p.title,bodyHtml,paid?()=>{}:()=>{currentChatUserId=p.creatorId;fPage('chat',null);});
  document.getElementById('modal-confirm').textContent=paid?'Close':'Chat with Client';
}

function fProfile() {
  const u = CU;
  const skills = u.skills || [];
  const links = u.portfolio_links || {};
  const exp = u.experience || [];

  return `
  <div class="page-head"><h2>My Profile</h2></div>
  <div class="two-col">
    <div>
      <div class="det-card">
        <h4>Personal Info</h4>
        <div class="fg"><label>Full Name</label><input id="fprof-name" value="${escapeHtml(u.name)}"/></div>
        <div class="fg"><label>Email</label><input value="${escapeHtml(u.email)}" disabled style="opacity:.5;"/></div>
        <div class="fg"><label>Phone</label><input id="fprof-phone" value="${escapeHtml(u.phone || '')}"/></div>
        <div class="fg"><label>Profession</label><input id="fprof-profession" value="${escapeHtml(u.profession || '')}"/></div>
        <button class="btn btn-primary" onclick="saveFProfile()">Save Changes</button>
      </div>

      ${u.is_managed_editor ? `
      <div class="det-card" style="border:1px solid var(--accent);background:linear-gradient(180deg,rgba(224,92,42,.05),transparent);">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px;">
          <h4 style="margin:0;">🏆 Managed Editor</h4>
          <span class="tag pu" style="font-size:.65rem;">${escapeHtml(u.managed_id || 'Verified')}</span>
        </div>
        <p style="font-size:.75rem;color:var(--text-3);margin:0 0 12px;">You're a verified Managed Editor. Set your specialization &amp; minimum pricing — creators see this on your card.</p>
        <div class="fg"><label>Specialization</label><input id="me-spec" placeholder="e.g. Long-form documentary edits" value="${escapeHtml(u.specialization || '')}"/></div>
        <div style="display:flex;gap:10px;">
          <div class="fg" style="flex:1;"><label>Min Price — Long-form (₹)</label><input id="me-lf" type="number" min="0" placeholder="5000" value="${escapeHtml(u.min_price_longform != null ? u.min_price_longform : '')}"/></div>
          <div class="fg" style="flex:1;"><label>Min Price — Reel/Short (₹)</label><input id="me-reel" type="number" min="0" placeholder="800" value="${escapeHtml(u.min_price_reel != null ? u.min_price_reel : '')}"/></div>
        </div>
        <button class="btn btn-primary btn-sm" onclick="saveManagedProfile()">Save Managed Profile</button>
      </div>
      ` : `
      <div class="det-card">
        <h4>🏆 Managed Editor Program</h4>
        <p style="font-size:.78rem;color:var(--text-3);margin:0;">Managed Editors are hand-picked, verified pros who get premium visibility &amp; pricing. Keep your ratings high — admins promote top editors.</p>
      </div>
      `}

      <div class="det-card">
        <h4>Account Details</h4>
        <div style="display:flex;align-items:center;gap:12px;margin-bottom:16px;">
          <div class="sb-avatar sb-av-freelancer" style="width:48px;height:48px;font-size:1.2rem;overflow:hidden;">
            ${u.photo_url ? `<img src="${safeMediaUrl(u.photo_url)}" style="width:100%;height:100%;object-fit:cover;">` : escapeHtml(u.avatar)}
          </div>
          <div>
            <div style="font-weight:600;font-size:1rem;color:var(--text);">${escapeHtml(u.name)}</div>
            <span class="tag pu">Freelancer</span>
          </div>
        </div>
        <div class="info-row"><span class="key">Profession</span><span>${escapeHtml(u.profession || 'N/A')}</span></div>
        <div class="info-row"><span class="key">Member Since</span><span>${escapeHtml(new Date(u.createdAt || u.created_at).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }))}</span></div>
      </div>

      <div class="det-card">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <h4>Experience</h4>
          <button class="btn btn-primary btn-xs" onclick="toggleExpForm()">+ Add Experience</button>
        </div>
        <div id="exp-form-container" style="display:none; margin-top:10px; padding:12px; background:var(--bg2); border:1px solid var(--glass-border-strong); border-radius:var(--radius-sm);">
          <div class="fg"><label>Job Title / Role</label><input id="exp-title" placeholder="Senior Video Editor"></div>
          <div class="fg"><label>Company / Client Name</label><input id="exp-company" placeholder="MrBeast / Studio XYZ"></div>
          <div class="fg"><label>Duration</label><input id="exp-duration" placeholder="Jan 2023 - Mar 2024"></div>
          <div class="fg"><label>Description</label><textarea id="exp-desc" placeholder="Edited high retention videos..."></textarea></div>
          <input type="hidden" id="exp-edit-idx" value="-1">
          <div style="display:flex; gap:8px;">
            <button class="btn btn-primary btn-sm" onclick="saveExperience()">Save Entry</button>
            <button class="btn btn-ghost btn-sm" onclick="toggleExpForm()">Cancel</button>
          </div>
        </div>
        <div id="exp-list" style="margin-top:12px; display:flex; flex-direction:column; gap:8px;">
          ${exp.map((e, i) => `
            <div style="background:var(--surface); border:1px solid var(--glass-border); padding:12px; border-radius:var(--radius-sm);">
              <div style="display:flex; justify-content:space-between;">
                <strong style="font-size:0.9rem;color:var(--text);">${escapeHtml(e.title)}</strong>
                <div style="display:flex; gap:6px;">
                  <button class="btn btn-ghost btn-xs" data-app-click="${appEvent("editExperience", [i])}">Edit</button>
                  <button class="btn btn-danger btn-xs" data-app-click="${appEvent("deleteExperience", [i])}">Del</button>
                </div>
              </div>
              <div style="font-size:0.8rem; color:var(--text-2); margin-bottom:4px; font-weight:500;">${escapeHtml(e.company)} | ${escapeHtml(e.duration)}</div>
              ${e.description ? `<div style="font-size:0.75rem; color:var(--text-3); line-height:1.4;">${escapeHtml(e.description)}</div>` : ''}
            </div>
          `).join('') || '<div style="font-size:0.8rem; color:var(--text-3);">No experience added yet.</div>'}
        </div>
      </div>
    </div>

    <div>
      <div class="det-card">
        <h4>Profile Photo</h4>
        <div style="display:flex; flex-direction:column; align-items:center; gap:12px;">
          <div class="sb-avatar sb-av-freelancer" style="width:80px;height:80px;font-size:2rem;overflow:hidden;" id="prof-photo-preview">
            ${u.photo_url ? `<img src="${safeMediaUrl(u.photo_url)}" style="width:100%;height:100%;object-fit:cover;">` : escapeHtml(u.avatar)}
          </div>
          <label class="btn btn-ghost btn-sm" style="cursor:pointer; margin:0;">
            Upload New Photo
            <input type="file" id="bio-photo-upload" accept="image/*" style="display:none;" onchange="uploadProfilePhoto(this)">
          </label>
        </div>
      </div>

      <div class="det-card">
        <h4>My Skills</h4>
        <div style="display:flex; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
          ${skills.map(s => `<span class="tag pu" style="cursor:pointer;" data-app-click="${appEvent("removeSkill", [String(s ?? '')])}">${escapeHtml(s)} ×</span>`).join('')}
        </div>
        <div class="fg" style="display:flex; gap:8px; margin-bottom:12px;">
          <input id="bio-skill-input" placeholder="Add a new skill..." style="flex:1;">
          <button class="btn btn-primary" onclick="addSkill(document.getElementById('bio-skill-input').value)">Add</button>
        </div>
        <div class="divider">Suggested</div>
        <div style="display:flex; flex-wrap:wrap; gap:8px;">
          ${['Video Editing', 'Color Grading', 'Motion Graphics', 'Sound Design', 'Thumbnail Design', 'Premiere Pro', 'After Effects', 'DaVinci Resolve', 'CapCut', 'Alight Motion'].map(s => `<div class="ct-pill" data-app-click="${appEvent("addSkill", [String(s ?? '')])}">${escapeHtml(s)}</div>`).join('')}
        </div>
      </div>

      <div class="det-card">
        <h4>Portfolio &amp; Work Links</h4>
        <div class="fg"><label>Instagram Profile Link</label><input id="bio-ig" placeholder="https://instagram.com/yourhandle" value="${escapeHtml(links.instagram || '')}"></div>
        <div class="fg"><label>YouTube Channel Link</label><input id="bio-yt" placeholder="https://youtube.com/@yourchannel" value="${escapeHtml(links.youtube || '')}"></div>
        <div class="fg"><label>Work Video Link (Best Work)</label><input id="bio-work" placeholder="Paste a link to your best work (YouTube/Drive/Vimeo)" value="${escapeHtml(links.video_link || '')}"></div>
        <button class="btn btn-primary btn-sm" onclick="savePortfolioLinks()">Save Links</button>
      </div>

      <div class="det-card">
        <h4>Resume / CV</h4>
        <p style="font-size:.75rem;color:var(--text-3);margin-bottom:10px;">Choose whether your current CV appears in creator portfolios. Only share a CV you intend creators to see.</p>
        ${u.resume_url ? `
          <div class="alert alert-s" style="align-items:center; display:flex;">
            <span style="flex:1;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">Resume Uploaded</span>
            <button type="button" class="btn btn-ghost btn-xs" style="margin-right:8px;" data-app-click="${appEvent("axOpenResume", [String(u.id)])}">View</button>
            <label class="btn btn-primary btn-xs" style="cursor:pointer; margin:0;">
              Replace
              <input type="file" id="bio-resume-replace" accept="application/pdf" style="display:none;" onchange="uploadResume(this)">
            </label>
          </div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:10px;">
            <span style="font-size:.75rem;color:var(--text-3);">${u.resume_shared_with_creators === true ? "Sharing with creators: On" : "Sharing with creators: Off"}</span>
            <button type="button" class="btn btn-ghost btn-xs" data-app-click="${appEvent("axSaveResumeSharing", [u.resume_shared_with_creators !== true])}">${u.resume_shared_with_creators === true ? "Stop sharing" : "Share with creators"}</button>
          </div>
        ` : `
          <label class="upload-area" style="display:block; cursor:pointer;">
            Upload your Resume (PDF)
            <input type="file" accept="application/pdf" style="display:none;" onchange="uploadResume(this)">
          </label>
        `}
      </div>
    </div>
  </div>

  <div class="det-card" style="margin-top:14px;">
    <h4>Payment Details</h4>
    <div class="fg">
      <label>UPI ID</label>
      <input id="prof-upi" autocomplete="off" spellcheck="false" placeholder="yourname@upi" value="${escapeHtml(u.upiId || '')}"/>
      <div style="font-size:.7rem;color:var(--text-3);margin-top:4px;">Your payment details are private and only used for payouts.</div>
    </div>
    <div class="fg"><label>Account Holder Name</label><input id="prof-bank-name" autocomplete="off" placeholder="Full name as on bank account" value="${escapeHtml(u.bankAccountName || '')}"/></div>
    <div class="fg"><label>Bank Account Number</label><input id="prof-bank-acc" autocomplete="off" inputmode="numeric" placeholder="Enter account number" value="${escapeHtml(u.bankAccountNumber || '')}"/></div>
    <div class="fg"><label>IFSC Code</label><input id="prof-ifsc" autocomplete="off" spellcheck="false" placeholder="e.g. SBIN0001234" maxlength="11" value="${escapeHtml(u.ifscCode || '')}"/></div>
    ${u._payoutLoaded===true?'':'<div class="alert alert-i">Payment details unavailable. Refresh before editing.</div>'}
    <button class="btn btn-primary btn-sm" id="save-payment-btn" onclick="savePaymentDetails()" ${u._payoutLoaded===true?'':'disabled'}>Save Payment Details</button>
  </div>`;
}

function saveFProfile() {
  const name = document.getElementById('fprof-name')?.value?.trim();
  if (!name) { showToast('Name cannot be empty', 'err', ''); return; }
  const phone = document.getElementById('fprof-phone')?.value?.trim();
  const profession = document.getElementById('fprof-profession')?.value?.trim();
  const newAvatar = name.charAt(0).toUpperCase();

  const users = DB.users(), u = users.find(x => x.id === CU.id);
  if (u) { u.name = name; u.phone = phone; u.profession = profession; u.avatar = newAvatar; DB.saveUsers(users); }

  CU = { ...CU, name, phone, profession, avatar: newAvatar };
  DB.setCurrentUser(CU);

  document.getElementById('f-nav-name').textContent  = name.split(' ')[0];
  document.getElementById('f-sb-name').textContent   = name;
  document.getElementById('f-sb-role').textContent   = 'Freelancer · ' + (profession || '');

  updateAvatarsEverywhere();

  if (supaClient && CU.id) {
    supaClient.from('profiles').upsert({
      id: CU.id,
      name: CU.name,
      phone: CU.phone,
      profession: CU.profession,
      avatar: CU.avatar,
      role: CU.role,
      skills: CU.skills || [],
      experience: CU.experience || []
    }, { onConflict: 'id' }).then(({ error }) => {
      if (error) { showToast('Database save failed', 'err', ''); }
      else {
        showToast('Profile updated & saved!', 'ok', '');
        renderF('profile');
      }
    });
  } else {
    showToast('Profile updated locally', 'ok', '');
    renderF('profile');
  }
}

async function saveManagedProfile() {
  const specialization = document.getElementById('me-spec')?.value?.trim() || '';
  const lfRaw = document.getElementById('me-lf')?.value;
  const reelRaw = document.getElementById('me-reel')?.value;
  const min_price_longform = lfRaw ? parseInt(lfRaw, 10) : null;
  const min_price_reel = reelRaw ? parseInt(reelRaw, 10) : null;

  CU.specialization = specialization;
  CU.min_price_longform = min_price_longform;
  CU.min_price_reel = min_price_reel;
  DB.setCurrentUser(CU);

  if (supaClient && CU.id) {
    const { error } = await supaClient.from('profiles')
      .update({ specialization, min_price_longform, min_price_reel })
      .eq('id', CU.id);
    if (error) { showToast('Save failed: ' + error.message, 'err', ''); return; }
    showToast('Managed editor profile saved!', 'ok', '');
    renderF('profile');
  } else {
    showToast('Saved locally', 'ok', '');
    renderF('profile');
  }
}
/* ═══════════════════════════════════
   PROFILE & UPLOAD HANDLERS
═══════════════════════════════════ */
async function loadFreelancerProfile() {
  if (!supaClient || !CU) return;
  const owner=CU.id,epoch=window._accountSessionEpoch||0,role=CU.role;
  const owns=()=>CU?.id===owner&&CU.role===role&&(window._accountSessionEpoch||0)===epoch;
  try {
    const { data, error } = await supaClient.from('profiles').select(AX_PROFILE_PUBLIC_FIELDS).eq('id', owner).single();
    if(!owns())return;
    if (data && !error) {
      CU.skills = data.skills || [];
      CU.portfolio_links = data.portfolio_links || {};
      CU.resume_url = data.resume_url || '';
      CU.resume_shared_with_creators = data.resume_shared_with_creators === true;
      CU.photo_url = data.photo_url || '';
      CU.experience = data.experience || [];
      CU.specialization = data.specialization || '';
      CU.min_price_longform = (data.min_price_longform != null ? data.min_price_longform : null);
      CU.min_price_reel = (data.min_price_reel != null ? data.min_price_reel : null);
      try {
        const { data: me } = await supaClient.from('managed_editors').select('unique_id').eq('freelancer_id', owner).maybeSingle();
        if(!owns())return;
        CU.is_managed_editor = !!me;
        CU.managed_id = me ? me.unique_id : '';
      } catch (e) { /* managed optional */ }
      if(!owns())return;
      if(role==='freelancer'){
        try{
          const {data:pay,error:pe}=await supaClient.from('freelancer_payout').select(AX_PAYOUT_COLUMNS).eq('freelancer_id',owner).maybeSingle();
          if(!owns())return;
          if(pe||(pay&&pay.freelancer_id!==owner))throw Error('Payout details unavailable');
          axSetPayoutDetails(pay);
        }catch(_){if(!owns())return;CU._payoutLoaded=false;}
      }
      DB.setCurrentUser(CU);
      updateAvatarsEverywhere();
    }
  } catch (e) {
    if(owns())console.warn("Unable to load profile");
  }
}

function updateAvatarsEverywhere() {
  if (!CU) return;
  const fAvEl = document.getElementById('f-sb-avatar');
  if (fAvEl) {
    if (CU.photo_url) {
      fAvEl.innerHTML = `<img src="${safeMediaUrl(CU.photo_url)}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;">`;
    } else {
      fAvEl.textContent = CU.avatar || CU.name.charAt(0).toUpperCase();
    }
  }
  const cAvEl = document.getElementById('c-sb-avatar');
  if (cAvEl) {
    if (CU.photo_url) {
      cAvEl.innerHTML = `<img src="${safeMediaUrl(CU.photo_url)}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;">`;
    } else {
      cAvEl.textContent = CU.avatar || CU.name.charAt(0).toUpperCase();
    }
  }
}

// Bind profile asset mutations to the active account and session generation.
const axProfileAssetTasks = new Map();
function axProfileAssetTask(kind) {
  if (!supaClient || !CU?.id || !['creator', 'freelancer'].includes(CU.role)) return null;
  const account = CU.id, role = CU.role, epoch = window._accountSessionEpoch || 0;
  const current = () => CU?.id === account && CU.role === role && (window._accountSessionEpoch || 0) === epoch;
  const previous = axProfileAssetTasks.get(kind);
  if (previous?.current()) return null;
  const task = { account, role, current };
  axProfileAssetTasks.set(kind, task);
  task.finish = () => { if (axProfileAssetTasks.get(kind) === task) axProfileAssetTasks.delete(kind); };
  return task;
}
function axRefreshProfileAsset(field, value) {
  CU[field] = value;
  const users = DB.users();
  const owner = users.find(user => user.id === CU.id);
  if (owner) { owner[field] = value; DB.saveUsers(users); }
  DB.setCurrentUser(CU);
}
async function uploadProfilePhoto(input) {
  const file = input?.files?.[0];
  if (!file) return;
  const task = axProfileAssetTask('photo');
  if (!task) return;
  const { account, role, current } = task;
  try {
    const types = { 'image/jpeg':'jpg', 'image/png':'png', 'image/webp':'webp', 'image/gif':'gif', 'image/avif':'avif' };
    const ext = Object.prototype.hasOwnProperty.call(types, file.type) ? types[file.type] : null;
    if (!ext || !Number.isFinite(file.size) || file.size <= 0 || file.size > 10 * 1024 * 1024) throw Error('Choose a JPG, PNG, WebP, GIF or AVIF image up to 10 MB.');
    showToast('Uploading profile photo...', 'info', '');
    const path = account + '/' + Date.now() + '_' + crypto.randomUUID() + '.' + ext;
    const bucket = supaClient.storage.from('avatars');
    const { error } = await bucket.upload(path, file, { upsert: false, contentType: file.type });
    if (!current()) return;
    if (error) throw Error('Upload failed: ' + error.message);
    const { data: urlData } = bucket.getPublicUrl(path);
    const url = urlData?.publicUrl;
    if (!url || !validatedHttpUrl(url)) throw Error('Photo URL unavailable.');
    const { data, error: saveError } = await supaClient.from('profiles')
      .update({ photo_url: url }).eq('id', account).eq('role', role).select('id,photo_url').single();
    if (!current()) return;
    if (saveError || data?.id !== account || data.photo_url !== url) throw Error('Photo uploaded but profile save was not confirmed. Please retry.');
    axRefreshProfileAsset('photo_url', url);
    updateAvatarsEverywhere();
    showToast('Photo successfully updated!', 'ok', '');
    if (role === 'creator' && currentCreatorPage === 'profile') renderC('profile');
    else if (role === 'freelancer' && currentFreelancerPage === 'profile') renderF('profile');
  } catch (e) { if (current()) showToast(e.message || 'Photo upload failed.', 'err', ''); }
  finally { if (current()) input.value = ''; task.finish(); }
}

// Resume mutations are serialized for the current account.
let axResumeMutation = null;
async function axSaveResumeSharing(shared) {
  if (!supaClient || !CU?.id || CU.role !== 'freelancer' || typeof shared !== 'boolean') return;
  const account = CU.id, epoch = window._accountSessionEpoch || 0, oldUrl = CU.resume_url;
  if (!axResumeObjectPath(oldUrl, account)) return;
  const current = () => CU?.id === account && (window._accountSessionEpoch || 0) === epoch;
  if (axResumeMutation && axResumeMutation.account === account && axResumeMutation.epoch === epoch) return;
  const task = { account, epoch }; axResumeMutation = task;
  try {
    const { data, error } = await supaClient.from('profiles').update({ resume_shared_with_creators: shared })
      .eq('id', account).eq('role', 'freelancer').eq('resume_url', oldUrl)
      .select('id,resume_shared_with_creators').single();
    if (!current()) return;
    if (error || data?.id !== account || data.resume_shared_with_creators !== shared) throw Error('Sharing preference not saved');
    CU.resume_shared_with_creators = shared;
    DB.setCurrentUser(CU);
    showToast(shared ? 'Resume sharing enabled for creators.' : 'Resume sharing disabled.', 'ok', '');
    renderF('profile');
  } catch (_) { if (current()) showToast('Could not save resume sharing. Please retry.', 'err', ''); }
  finally { if (axResumeMutation === task) axResumeMutation = null; }
}

async function uploadResume(input) {
  const file = input.files?.[0];
  if (!file || !supaClient || !CU?.id || CU.role !== 'freelancer') return;
  const account = CU.id, epoch = window._accountSessionEpoch || 0;
  const current = () => CU?.id === account && (window._accountSessionEpoch || 0) === epoch;
  if (axResumeMutation && axResumeMutation.account === account && axResumeMutation.epoch === epoch) return;
  const task = { account, epoch }; axResumeMutation = task;
  try {
    if (Number.isFinite(file.size) && (file.size <= 0 || file.size > 20 * 1024 * 1024)) throw Error('Choose a PDF resume up to 20 MB.');
    if (!/\.pdf$/i.test(file.name) || (file.type && file.type !== 'application/pdf')) throw Error('Choose a PDF resume.');
    if (await file.slice(0, 5).text() !== '%PDF-') throw Error('Choose a valid PDF resume.');
    if (!current()) return;
    showToast('Uploading resume...', 'info', '');
    const path = account + '/' + Date.now() + '_' + crypto.randomUUID() + '.pdf';
    const { error } = await supaClient.storage.from('resumes').upload(path, file, { upsert: false, contentType: 'application/pdf' });
    if (!current()) return;
    if (error) throw Error('Upload failed: ' + error.message);
    const { data, error: saveError } = await supaClient.from('profiles')
      .update({ resume_url: path, resume_shared_with_creators: false }).eq('id', account).eq('role', 'freelancer')
      .select('id,resume_url,resume_shared_with_creators').single();
    if (!current()) return;
    if (saveError || data?.id !== account || data.resume_url !== path || data.resume_shared_with_creators !== false) throw Error('Resume uploaded but profile save failed. Please retry.');
    CU.resume_url = path;
    CU.resume_shared_with_creators = false;
    DB.setCurrentUser(CU);
    showToast('Resume saved. Choose whether to share it with creators.', 'ok', '');
    renderF('profile');
  } catch (e) { if (current()) showToast(e.message || 'Resume upload failed.', 'err', ''); }
  finally { if (axResumeMutation === task) axResumeMutation = null; }
}

async function addSkill(s) {
  s = (s || '').trim();
  if (!s) return;
  CU.skills = CU.skills || [];
  if (!CU.skills.includes(s)) {
    CU.skills.push(s);
    if (supaClient) await supaClient.from('profiles').upsert({ id: CU.id, skills: CU.skills });
    DB.setCurrentUser(CU);
    showToast('Skill added', 'ok', '');
    renderF('profile');
  }
}

async function removeSkill(s) {
  CU.skills = (CU.skills || []).filter(x => x !== s);
  if (supaClient) await supaClient.from('profiles').upsert({ id: CU.id, skills: CU.skills });
  DB.setCurrentUser(CU);
  showToast('Skill removed', 'ok', '');
  renderF('profile');
}

// Payment details are private, session-scoped and saved only after confirmation.
const AX_PAYOUT_COLUMNS='freelancer_id,upi_id,bank_account_name,bank_account_number,ifsc_code,updated_at';
const AX_PAYOUT_FIELDS={upi_id:'upiId',bank_account_name:'bankAccountName',bank_account_number:'bankAccountNumber',ifsc_code:'ifscCode'};
const AX_PAYOUT_INPUTS={upi_id:'prof-upi',bank_account_name:'prof-bank-name',bank_account_number:'prof-bank-acc',ifsc_code:'prof-ifsc'};
const axPayoutSaving=new Set();
function axSetPayoutDetails(row){
  for(const [column,field] of Object.entries(AX_PAYOUT_FIELDS))CU[field]=row?.[column]??null;
  CU._payoutLoaded=true;CU._payoutExists=!!row;CU._payoutUpdatedAt=row?.updated_at??null;
}
function axClearPayoutDetails(){
  if(CU){
    for(const field of Object.values(AX_PAYOUT_FIELDS))delete CU[field];
    delete CU._payoutLoaded;delete CU._payoutExists;delete CU._payoutUpdatedAt;
  }
  for(const id of Object.values(AX_PAYOUT_INPUTS)){
    const el=document.getElementById(id);
    if(el){el.value='';el.removeAttribute('value');}
  }
}
function axPayoutPatch(raw,old){
  const changed={};
  for(const key of Object.keys(AX_PAYOUT_FIELDS)){
    if(raw[key]===String(old[key]??''))continue;
    const val=raw[key].trim();
    changed[key]=key==='ifsc_code'?val.toUpperCase():val;
  }
  const next={...old,...changed};
  if('upi_id' in changed&&next.upi_id&&(next.upi_id.length>255||!/^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+$/.test(next.upi_id)))
    throw Error('Enter a valid UPI ID.');
  if(['bank_account_name','bank_account_number','ifsc_code'].some(k=>k in changed)){
    const name=next.bank_account_name||'',acc=next.bank_account_number||'',ifsc=next.ifsc_code||'';
    if((name||acc||ifsc)&&(!name.trim()||name.length>200||/[\x00-\x1f\x7f]/.test(name)||!/^[0-9]{6,18}$/.test(acc)||!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)))
      throw Error('Enter complete bank details: account holder, 6–18 digit account number and valid IFSC.');
  }
  return {changed,next};
}
async function savePaymentDetails(){
  if(!supaClient||CU?.role!=='freelancer'||CU._payoutLoaded!==true){showToast('Payment details unavailable. Refresh and sign in again.','err','');return;}
  const owner=CU.id,epoch=window._accountSessionEpoch||0,lock=JSON.stringify([owner,epoch]);
  const owns=()=>CU?.id===owner&&CU.role==='freelancer'&&(window._accountSessionEpoch||0)===epoch;
  if(axPayoutSaving.has(lock))return;
  const fields=Object.fromEntries(Object.entries(AX_PAYOUT_INPUTS).map(([k,id])=>[k,document.getElementById(id)]));
  if(Object.values(fields).some(el=>!el))return;
  const raw=Object.fromEntries(Object.entries(fields).map(([k,el])=>[k,el.value]));
  const old=Object.fromEntries(Object.entries(AX_PAYOUT_FIELDS).map(([k,field])=>[k,CU[field]??null]));
  const exists=CU._payoutExists,stamp=CU._payoutUpdatedAt;
  let patch;
  try{patch=axPayoutPatch(raw,old);}catch(e){showToast(e.message,'err','');return;}
  if(!Object.keys(patch.changed).length){showToast('No payment details changed.','info','');return;}
  axPayoutSaving.add(lock);
  const btn=document.getElementById('save-payment-btn');if(btn)btn.disabled=true;
  const matches=r=>r?.freelancer_id===owner&&Object.keys(AX_PAYOUT_FIELDS).every(k=>(r[k]??'')===(patch.next[k]??''));
  try{
    const {data:auth,error:ae}=await supaClient.auth.getSession();
    if(!owns())return;
    if(ae||auth?.session?.user?.id!==owner)throw Error('Session changed. Sign in again.');
    let row;
    try{
      let req;
      if(exists){
        req=supaClient.from('freelancer_payout').update(patch.changed).eq('freelancer_id',owner);
        req=stamp==null?req.is('updated_at',null):req.eq('updated_at',stamp);
      }else{
        req=supaClient.from('freelancer_payout').insert({freelancer_id:owner,...patch.changed});
      }
      const result=await req.select(AX_PAYOUT_COLUMNS).maybeSingle();
      if(!result.error)row=result.data;
    }catch(_){}
    if(!owns())return;
    if(!matches(row)){
      const result=await supaClient.from('freelancer_payout').select(AX_PAYOUT_COLUMNS).eq('freelancer_id',owner).maybeSingle();
      if(!owns())return;
      if(result.error||!matches(result.data))throw Error('Payment details not confirmed. Refresh before retrying.');
      row=result.data;
    }
    axSetPayoutDetails(row);DB.setCurrentUser(CU);
    for(const [k,el] of Object.entries(fields)){
      if(document.getElementById(AX_PAYOUT_INPUTS[k])===el&&el.value===raw[k])el.value=row[k]??'';
    }
    showToast('Payment details saved!','ok','');
  }catch(e){if(owns())showToast('Payment details not confirmed. Refresh before retrying.','err','');}
  finally{axPayoutSaving.delete(lock);if(owns()&&btn&&document.getElementById('save-payment-btn')===btn)btn.disabled=false;}
}

// Feature: profile completion banner
function checkFProfileCompletion() {
  if (!CU || CU.role !== 'freelancer') return;

  const checks = [
    !!(CU.name && CU.name.trim()),
    !!(CU.phone && CU.phone.trim()),
    !!(CU.profession && CU.profession.trim()),
    Array.isArray(CU.skills) && CU.skills.length > 0,
    CU.portfolio_links && Object.values(CU.portfolio_links).some(v => v && v.trim()),
    Array.isArray(CU.experience) && CU.experience.length > 0,
    !!(CU.upiId && CU.upiId.trim()),
    !!(CU.photo_url && CU.photo_url.trim())
  ];

  const filledCount = checks.filter(Boolean).length;
  const total = checks.length;
  const percent = Math.round((filledCount / total) * 100);
  const remaining = total - filledCount;

  const existingBanner = document.getElementById('fprofile-completion-banner');

  if (percent >= 100) {
    if (existingBanner) existingBanner.remove();
    return;
  }

  const bannerHtml = `
    <div id="fprofile-completion-banner" style="background:linear-gradient(90deg,rgba(224,92,42,.09),rgba(124,58,237,.07));padding:9px 20px;display:flex;align-items:center;justify-content:space-between;font-size:0.82rem;width:100%;gap:12px;flex-shrink:0;">
      <span>📝 Complete your profile — <strong>${escapeHtml(percent)}%</strong> done, <strong>${escapeHtml(remaining)}</strong> item(s) remaining</span>
      <button class="btn btn-primary btn-sm" onclick="fPage('profile',null)" style="white-space:nowrap;flex-shrink:0;">Complete Profile →</button>
    </div>`;

  const fMain = document.getElementById('f-main');
  if (!fMain) return;

// outerHTML assignment destroys and recreates the node, which flashes even when
// the percentage did not change - so only rewrite when the markup really differs
if (existingBanner) {
  if (_paintChanged('f:banner', bannerHtml)) existingBanner.outerHTML = bannerHtml;
} else {
  _paintChanged('f:banner', bannerHtml);
  fMain.insertAdjacentHTML('afterbegin', bannerHtml);
}
}

async function savePortfolioLinks() {
  const ig   = document.getElementById('bio-ig')?.value?.trim() || '';
  const yt   = document.getElementById('bio-yt')?.value?.trim() || '';
  const work = document.getElementById('bio-work')?.value?.trim() || '';
  if ([ig, yt, work].some(value => value && !validatedHttpUrl(value))) {
    showToast('Links must be valid http:// or https:// URLs.', 'err');
    return;
  }
  const task = axProfileAssetTask('portfolio');
  if (!task) { if (!supaClient) showToast('Database connection required to save links.', 'err', ''); return; }
  const { account, role, current } = task;
  const portfolio = { instagram: ig, youtube: yt, video_link: work };
  try {
    const { data, error } = await supaClient.from('profiles')
      .update({ portfolio_links: portfolio }).eq('id', account).eq('role', role).select('id,portfolio_links').single();
    if (!current()) return;
    if (error || data?.id !== account || !data.portfolio_links || Object.keys(portfolio).some(key => data.portfolio_links[key] !== portfolio[key])) throw Error('Portfolio save not confirmed. Please retry.');
    axRefreshProfileAsset('portfolio_links', data.portfolio_links);
    showToast('Portfolio links saved!', 'ok', '');
  } catch (e) { if (current()) showToast(e.message || 'Portfolio save failed.', 'err', ''); }
  finally { task.finish(); }
}

function toggleExpForm() {
  const form = document.getElementById('exp-form-container');
  if (!form) return;
  form.style.display = form.style.display === 'none' ? 'block' : 'none';
  if (form.style.display === 'none') {
    document.getElementById('exp-title').value    = '';
    document.getElementById('exp-company').value  = '';
    document.getElementById('exp-duration').value = '';
    document.getElementById('exp-desc').value     = '';
    document.getElementById('exp-edit-idx').value = '-1';
  }
}

async function saveExperience() {
  const title    = document.getElementById('exp-title')?.value?.trim();
  const company  = document.getElementById('exp-company')?.value?.trim();
  const duration = document.getElementById('exp-duration')?.value?.trim();
  const desc     = document.getElementById('exp-desc')?.value?.trim() || '';
  const idx      = parseInt(document.getElementById('exp-edit-idx')?.value || '-1');

  if (!title || !company || !duration) { showToast('Title, Company, and Duration are required', 'err', ''); return; }

  CU.experience = CU.experience || [];
  const newExp = { title, company, duration, description: desc };
  if (idx >= 0) CU.experience[idx] = newExp;
  else CU.experience.push(newExp);

  if (supaClient) {
    const { error } = await supaClient.from('profiles').upsert({ id: CU.id, experience: CU.experience });
    if (error) { showToast('Database error', 'err', ''); return; }
  }
  DB.setCurrentUser(CU);
  showToast('Experience saved!', 'ok', '');
  renderF('profile');
}

function editExperience(idx) {
  const exp = (CU.experience || [])[idx];
  if (!exp) return;
  const form = document.getElementById('exp-form-container');
  if (form) form.style.display = 'block';
  document.getElementById('exp-title').value    = exp.title;
  document.getElementById('exp-company').value  = exp.company;
  document.getElementById('exp-duration').value = exp.duration;
  document.getElementById('exp-desc').value     = exp.description || '';
  document.getElementById('exp-edit-idx').value = idx;
}

async function deleteExperience(idx) {
  if (confirm('Remove this experience entry?')) {
    CU.experience = (CU.experience || []);
    CU.experience.splice(idx, 1);
    if (supaClient) await supaClient.from('profiles').upsert({ id: CU.id, experience: CU.experience });
    DB.setCurrentUser(CU);
    showToast('Experience deleted', 'info', '');
    renderF('profile');
  }
}
