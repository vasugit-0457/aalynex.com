// Premium is a server decision. This is a short-lived display cache, never authorization.
window._premiumEpoch = window._premiumEpoch || 0;
window._premiumStatusSeq = window._premiumStatusSeq || 0;
function resetPremiumSession() {
  window._premiumEpoch++;
  window._premiumStatusSeq++;
  window._premiumActive = false;
  window._premiumUserId = null;
  window._premiumCheckedAt = 0;
  window._premiumCheckoutBusy = false;
  window._premiumPlan = null;
  if (typeof _pendingManagedId !== 'undefined') { _pendingManagedId = null; _pendingManagedName = null; }
}
// null means unavailable or superseded, not a verified free account.
async function refreshPremiumStatusResult(user) {
  if (!supaClient || !user || !CU || user.id !== CU.id) return null;
  const epoch = window._premiumEpoch, accountEpoch = window._accountSessionEpoch || 0;
  const userId = user.id, seq = ++window._premiumStatusSeq;
  let active = null;
  try {
    const { data, error } = await supaClient.rpc('has_verified_premium', { p_user_id: userId });
    if (!error && typeof data === 'boolean') active = data;
  } catch (_) {}
  if (!CU || CU.id !== userId || window._premiumEpoch !== epoch ||
      (window._accountSessionEpoch || 0) !== accountEpoch || seq !== window._premiumStatusSeq) return null;
  window._premiumActive = active === true;
  window._premiumUserId = userId;
  window._premiumCheckedAt = active === null ? 0 : Date.now();
  return active;
}
async function refreshPremiumStatus(user) {
  return (await refreshPremiumStatusResult(user)) === true;
}

// ═══════════════════════════════════════════════
//  SYNC — pull profiles, projects, attachments, conversations, messages
// ═══════════════════════════════════════════════
// Separate core and inbox generations: a core-only refresh never supersedes an inbox read.
let axCoreSyncSeq = 0, axInboxSyncSeq = 0;
// Read complete bounded snapshots; never replace a cache with a truncated page.
async function axReadSyncPages(makeQuery, current, pageSize = 500, maxPages = 40) {
  const rows = [], ids = new Set();
  for (let page=0; page<maxPages; page++) {
    if (!current()) return {data:null,error:Error('Snapshot superseded')};
    const {data,error} = await makeQuery().range(page*pageSize,(page+1)*pageSize-1);
    if (!current() || error || !Array.isArray(data)) return {data:null,error:error||Error('Snapshot unavailable')};
    for (const row of data) {
      if (!row?.id || ids.has(row.id)) return {data:null,error:Error('Snapshot changed during pagination')};
      ids.add(row.id); rows.push(row);
    }
    if (data.length < pageSize) return {data:rows,error:null};
  }
  return {data:null,error:Error('Snapshot exceeds safe page limit')};
}
async function syncFromSupabase(u, opts = {}) {
  // opts.coreOnly = true  ->  sirf profiles + projects + attachments (FAST).
  // Heavy conversations/messages + per-message S3 URL signing skip ho jaata hai.
  if (!supaClient || !u || !CU || CU.id !== u.id) return;
  const sessionEpoch = window._accountSessionEpoch || 0;
  const ownsSession = () => CU && CU.id === u.id && (window._accountSessionEpoch || 0) === sessionEpoch;
  const coreSeq = opts.inboxOnly ? null : ++axCoreSyncSeq;
  const inboxSeq = opts.coreOnly ? null : ++axInboxSyncSeq;
  const coreCurrent = () => ownsSession() && coreSeq !== null && coreSeq === axCoreSyncSeq;
  let coreOk = true;
  const inboxCurrent = () => ownsSession() && inboxSeq === axInboxSyncSeq;
  try {
    if (!opts.inboxOnly) {
    const userRevision = DB.revision('users');
    const { data: profiles, error: profileError } = await supaClient.from('profiles').select(AX_PROFILE_PUBLIC_FIELDS);
    if (!ownsSession()) return;
    if (coreCurrent() && DB.revision('users') === userRevision && Array.isArray(profiles) && !profileError) {
      const visibleIds = new Set(profiles.map(p => p.id));
      const localUsers = DB.users().filter(p => visibleIds.has(p.id));
      const localById = new Map(localUsers.map(p => [p.id,p]));
      profiles.forEach(p => {
        const exists = localById.get(p.id);
        const mapped = {
          id: p.id, name: p.name || 'User', email: '',
          phone: p.id === CU.id ? (CU.phone || '') : '',
          role: p.role || 'creator', profession: p.profession || '',
          platform: p.platform || '', avatar: (p.name || 'U').charAt(0).toUpperCase(),
          createdAt: new Date(p.created_at).getTime(),
          skills: p.skills || [],
          portfolio_links: p.portfolio_links || {},
          resume_url: p.resume_url || '',
          resume_shared_with_creators: p.resume_shared_with_creators === true,
          photo_url: p.photo_url || '',
          specialization: p.specialization || '',
          min_price_longform: (p.min_price_longform != null ? p.min_price_longform : null),
          min_price_reel: (p.min_price_reel != null ? p.min_price_reel : null),
          is_managed_editor: exists?.is_managed_editor === true,
          managed_id: exists?.managed_id || ''
        };
        if (!exists) localUsers.push(mapped); else {
          for(const key of ['upi_id','bank_account_name','bank_account_number','ifsc_code','upiId','bankAccountName','bankAccountNumber','ifscCode'])delete exists[key];
          Object.assign(exists,mapped);
        }
      });
      localUsers.sort((a, b) => (a.createdAt - b.createdAt) || String(a.id).localeCompare(String(b.id)));
DB.saveUsers(localUsers);

      // ── Managed Editors (admin-controlled) — mark which freelancers are managed ──
      try {
        const managedRevision = DB.revision('users');
        const { data: managed, error: managedError } = await supaClient.from('managed_editors').select('freelancer_id, unique_id');
        if (!ownsSession()) return;
        if (managedError || !Array.isArray(managed) || !coreCurrent() || DB.revision('users') !== managedRevision) throw Error('Managed editor snapshot unavailable or superseded');
        const mSet = Object.create(null);
        (managed || []).forEach(m => { mSet[m.freelancer_id] = m.unique_id; });
        const usersNow = DB.users();
        usersNow.forEach(x => {
          x.is_managed_editor = !!mSet[x.id];
          x.managed_id = mSet[x.id] || '';
        });
        DB.saveUsers(usersNow);
      } catch (e) { coreOk = false; /* preserve retry on failure */ }
    } else coreOk = false;

    // Skip superseded core work but keep the independent inbox refresh eligible.
    if (coreCurrent()) {
    // Fail closed: read server-verified entitlement, never trust browser-written status.
    if (await refreshPremiumStatusResult(u) === null) coreOk = false;
    if (!ownsSession()) return;

    // ── Premium plan (admin-controlled price → shown live on main site) ──
    try {
      const { data: _plan, error: planError } = await supaClient.from('subscription_plans')
        .select('id, name, price, trial_days, features').eq('plan_key', 'aalynex_premium').eq('is_active', true).maybeSingle();
      if (!ownsSession()) return;
      if (coreCurrent() && !planError && _plan) window._premiumPlan = _plan;
      if (planError) coreOk = false;
    } catch (e) { coreOk = false; }

    // Stats are public aggregated numbers, not raw client/project details.
    const { data: statsRows, error: statsError } = await supaClient.from('public_freelancer_stats')
      .select('freelancer_id,completed_projects,avg_rating,total_reviews,recent_completed_7d,recent_rated_7d');
    if (!ownsSession()) return;
    if (coreCurrent() && !statsError && Array.isArray(statsRows)) DB.saveFreelancerStats(statsRows);
    else { coreOk = false; if (statsError) console.warn('Public freelancer stats unavailable', statsError); }

    // Once RLS is tightened, only owned/assigned/invited projects will be returned.
    const projectRevision = DB.revision('projects');
    const { data: projects, error: projectSyncError } = await supaClient.from('projects').select('*');
    if (!ownsSession()) return;
    if (coreCurrent() && DB.revision('projects') === projectRevision && Array.isArray(projects) && !projectSyncError) {
      const mapped = projects.map(p => ({
        id: p.id, creatorId: p.creator_id, freelancerId: p.freelancer_id || null,
        invited_freelancers: p.invited_freelancers || [],
        openMarket: p.open_market === true, marketReady: p.market_ready === true,
        title: p.title || '', description: p.description || '', budget: p.budget || 0,
        contentType: p.content_type || '', deadline: p.deadline || '', priority: p.priority || 'Normal',
        status: p.status || 'open', rawShared: p.raw_shared || false,
        editedUploaded: p.edited_uploaded || false, paid: p.paid || false,
        rating: p.rating || 0, review: p.review || '', createdAt: new Date(p.created_at).getTime()
      }));
      mapped.sort((a, b) => (a.createdAt - b.createdAt) || String(a.id).localeCompare(String(b.id)));
DB.saveProjects(mapped);
      if (u.role === 'freelancer' && typeof axEnsureOpenMarketRealtime === 'function') axEnsureOpenMarketRealtime(u);
    } else { coreOk = false; if (projectSyncError) console.warn('Project sync failed; leaving existing projects unchanged', projectSyncError); }

    const attachmentRevision = DB.revision('attachments');
    const { data: attachments, error: attachmentError } = await supaClient.from('project_attachments').select('*');
    if (!ownsSession()) return;
    if (coreCurrent() && DB.revision('attachments') === attachmentRevision && Array.isArray(attachments) && !attachmentError) {
      const mappedAtts = attachments.map(a => ({
        id: a.id, projectId: a.project_id, name: a.file_name,
        file_url: a.file_url,   // ← THIS WAS MISSING (preserved fix)
        type: a.file_type, size: a.file_size, duration: a.duration
      }));
      mappedAtts.sort((a, b) => String(a.projectId).localeCompare(String(b.projectId))
  || String(a.id).localeCompare(String(b.id)));
DB.saveAttachments(mappedAtts);
    } else coreOk = false;
    } // core generation
    } // not inbox-only

    // ⚡ FAST PATH: dashboard/non-chat pages ko messages ki zaroorat nahi —
    // yahi block (messages fetch + S3 signing) sabse slow tha.
    if (opts.coreOnly) return coreCurrent() && coreOk;
    if (!inboxCurrent()) return;
    const messageRevision = DB.revision('messages');

    const snapshotCurrent = () => inboxCurrent() && DB.revision('messages') === messageRevision;
    const { data: convos, error: convoError } = await axReadSyncPages(() => supaClient.from('conversations')
      .select('id,user1_id,user2_id')
      .or(`user1_id.eq.${u.id},user2_id.eq.${u.id}`).order('id',{ascending:true}),snapshotCurrent);
    if (!ownsSession()) return;

    if (!inboxCurrent() || convoError || !Array.isArray(convos) || DB.revision('messages') !== messageRevision) return;
    if (convos.length === 0) { DB.saveMessages({}); return; }
    if (convos.length > 0) {
      const convoIds = convos.map(c => c.id), byConversation = new Map(convos.map(c=>[c.id,c]));
      const messages = [];
      let messageError = null;
      // Chunk filters to avoid oversized request URLs for accounts with many chats.
      for (let offset=0; offset<convoIds.length; offset+=100) {
        const batch=convoIds.slice(offset,offset+100);
        const result=await axReadSyncPages(() => supaClient.from('messages')
          .select('id,conversation_id,sender_id,receiver_id,text,file_url,reply_to_message_id,created_at')
          .in('conversation_id',batch).order('created_at',{ascending:true}).order('id',{ascending:true}),snapshotCurrent);
        if (result.error) { messageError=result.error; break; }
        messages.push(...result.data);
      }
      if (!ownsSession()) return;

      if (inboxCurrent() && DB.revision('messages') === messageRevision && !messageError && Array.isArray(messages)) {
        const msgMap = {};
        for (const m of messages) {  // for...of for async/await
          if (typeof axChatObserveRow === 'function') axChatObserveRow(m);
          const c = byConversation.get(m.conversation_id);
          if (c) {
            const otherId = c.user1_id === u.id ? c.user2_id : c.user1_id;
            const key = [u.id, otherId].sort().join('_');
            if (!msgMap[key]) msgMap[key] = [];

            // Never pre-sign full-resolution files while loading the inbox.
            const fileurl = m.file_url || null;

            if (!ownsSession()) return;
            msgMap[key].push({
              id:       m.id,
              from:     m.sender_id,
              text:     m.text,
              file_url: fileurl,
              replyToMessageId: m.reply_to_message_id || null,
              time:     new Date(m.created_at).getTime()
            });
            renderedMessageIds.add(m.id); // prevents realtime re-adding same msg
          }
        }
        DB.saveMessages(msgMap);
        if (window.axChatV2?.enabled) { try { window.axChatV2.onSynced(); } catch (_) {} }
      }
    }
  } catch (e) {
    console.warn('Sync failed, using in-memory data:', e);
    return false;
  }
}
