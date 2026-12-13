// ═══════════════════════════════════════════════
//  DB — in-memory database handler + global state
// ═══════════════════════════════════════════════
const MemDB = { users: [], projects: [], freelancerStats: [], msgs: {}, attachments: [], currentUser: null };

// Cache revision counters detect local/realtime changes during an asynchronous read.
const axCacheRevisions = {users:0,projects:0,attachments:0,messages:0};
const DB = {
  revision(kind) { return axCacheRevisions[kind] || 0; },
  users()               { return MemDB.users; },
  saveUsers(data)       { MemDB.users = data; axCacheRevisions.users++; },
  projects()            { return MemDB.projects; },
  saveProjects(data)    { MemDB.projects = data; axCacheRevisions.projects++; },
  freelancerStats()     { return MemDB.freelancerStats; },
  saveFreelancerStats(data) { MemDB.freelancerStats = Array.isArray(data) ? data : []; },
  messages()            { return MemDB.msgs; },
  saveMessages(data)    { MemDB.msgs = data; axCacheRevisions.messages++; },
  attachments()         { return MemDB.attachments; },
  saveAttachments(data) { MemDB.attachments = data; axCacheRevisions.attachments++; },

  currentUser()         { return MemDB.currentUser || null; },
  setCurrentUser(data)  { MemDB.currentUser = data; },
  logout() {
    for (const key of Object.keys(axCacheRevisions)) axCacheRevisions[key]++;
    MemDB.currentUser = null;
    MemDB.users       = [];
    MemDB.projects    = [];
    MemDB.freelancerStats = [];
    MemDB.msgs        = {};
    MemDB.attachments = [];
  }
};

/* ── GLOBAL STATE ── */
let CU = null;
let wfStep = 0, selContent = '', selFreelancerName = null;
let selFreelancerIds = [];
let activeManageProjectId = null;
let newProjectDraft = {};
let newProjectFiles = []; // Track uploaded files before submitting
let currentChatUserId = null;
let onlineUsers = new Set();
let _signupOtpData = {};
let currentChatChannel = null;
let currentConversationId = null;
const renderedMessageIds = new Set();
let isSubscribing = false;
let _wfPosting = false;
let currentCreatorPage = 'home';    // ← realtime/back-router current page tracking
let currentFreelancerPage = 'home';