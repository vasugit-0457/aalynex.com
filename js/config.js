// ═══════════════════════════════════════════════
//  CONFIG — Supabase init + AWS S3 helpers
//  Load AFTER supabase-js CDN, BEFORE all other app scripts.
// ═══════════════════════════════════════════════

/* ── SUPABASE INIT ── */
const SUPABASE_URL = "https://sfzbrygqpodjinhpagaz.supabase.co";
const SUPABASE_KEY = "sb_publishable_h1rmGWdbBlMWPhkKugtOQw_6tP5ArtI";

// Public profile link detect karo
const __profileParam = new URLSearchParams(location.search).get('profile');
window.isPublicProfileView = !!__profileParam;

/* ── AWS S3 HELPERS ── */
const S3_EDGE_URL = 'https://sfzbrygqpodjinhpagaz.supabase.co/functions/v1/get-s3-url';
// Never cache bearer URLs across authorization checks.
let s3DownloadAuthEpoch = 0;
let s3DownloadAuthUser;
function s3TrackDownloadAuth(event, session) {
  const userId = session?.user?.id ?? null;
  if (event === 'SIGNED_OUT' ||
      (s3DownloadAuthUser !== undefined && s3DownloadAuthUser !== userId)) {
    ++s3DownloadAuthEpoch;
  }
  s3DownloadAuthUser = userId;
}

// Local diagnostic events contain only fixed codes, never customer data or raw errors.
// Keep repeated console messages bounded; no telemetry upload or persistent storage.
const axDiagnosticCodes = new Set(['supabase_init','api_timeout','api_response_invalid','api_network_failure','s3_download_failed','stats_sync_failed','project_sync_failed','sync_failed','phone_lookup_failed','login_failed','chat_create_failed','chat_subscribe_failed','chat_send_failed','ai_generate_failed','ai_history_failed']);
const axDiagnosticLast = new Map();
function axDiagnostic(code) {
  if (!axDiagnosticCodes.has(code)) return;
  const now = Date.now(), last = axDiagnosticLast.get(code);
  if (last !== undefined && now-last < 30000 && now>=last) return;
  axDiagnosticLast.set(code,now);
  console.warn('[Aalynex] '+code);
}

// A timeout does not prove the server operation failed. Never auto-retry a mutation.
async function axApiJson(url, options, timeoutMs = 30000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {...options, cache:'no-store', signal:controller.signal});
    let data;
    try { data = await response.json(); } catch (_) { axDiagnostic('api_response_invalid'); throw Error('Invalid or unavailable service response.'); }
    if (!data || typeof data !== 'object' || Array.isArray(data)) { axDiagnostic('api_response_invalid'); throw Error('Invalid service response.'); }
    return {response,data};
  } catch (error) {
    if (controller.signal.aborted) { axDiagnostic('api_timeout'); throw Error('Request timed out. Check the operation status before retrying.'); }
    throw error;
  } finally { clearTimeout(timer); }
}
function axIsS3SignedUrl(value) {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password &&
      !url.port && /^(?:[a-z0-9.-]+\.)?s3(?:[.-][a-z0-9-]+)*\.amazonaws\.com(?:\.cn)?$/i.test(url.hostname) &&
      !!url.searchParams.get('X-Amz-Signature');
  } catch (_) { return false; }
}
async function s3Upload(file, folder) {
  // ✅ FIX: Session token lo, anon key nahi
  const owner = CU?.id, epoch = window._accountSessionEpoch || 0, authEpoch = s3DownloadAuthEpoch;
  const current = () => !!owner && CU?.id === owner && (window._accountSessionEpoch || 0) === epoch && s3DownloadAuthEpoch === authEpoch;
  const { data, error } = await supaClient.auth.getSession();
  const session = data?.session;
  if (error || !current() || session?.user?.id !== owner || !session.access_token) throw Error('Sign in required.');

  const safeName = file.name.replace(/[^a-zA-Z0-9.-]/g, '_');
  const fileName = `${folder}/${owner}_${Date.now()}_${safeName}`;

  // Step 1: Edge Function se presigned upload URL lo
  const {response:res,data:sign} = await axApiJson(S3_EDGE_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${session.access_token}`
    },
    body: JSON.stringify({ action: 'upload', fileName, fileType: file.type })
  });
  if (!res.ok) throw new Error(`S3 URL Error: ${res.status}`);
  const { uploadUrl, key } = sign;
  if (!current() || !axIsS3SignedUrl(uploadUrl) || typeof key !== 'string' ||
      !key.startsWith('users/'+owner+'/') || key.includes('..') || key.includes('/projects/')) throw Error('Invalid or expired upload authorization.');

  // Step 2: Directly PUT to S3
  const uploadRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': file.type },
    body: file
  });
  if (!uploadRes.ok) throw new Error(`S3 Upload Error: ${uploadRes.status}`);
  if (!current()) throw Error('Account changed; upload was not attached.');

  return key; // ← Yeh DB mein store hoga
}

async function s3GetUrl(fileKey) {
  if (!fileKey) return null;
  if (/\/projects\/[A-Za-z0-9_-]+\/(preview|final|chat|source)\//.test(String(fileKey))) {
    throw Error('Project media must use the project-scoped verified signer.');
  }
  const authEpoch = s3DownloadAuthEpoch;
  const accountEpoch = window._accountSessionEpoch || 0;
  const stillCurrent = () => authEpoch === s3DownloadAuthEpoch &&
    accountEpoch === (window._accountSessionEpoch || 0);
  const { data, error } = await supaClient.auth.getSession();
  const session = data?.session;
  if (error || !session?.user?.id || !session.access_token || !stillCurrent()) return null;

  const {response:res,data:sign} = await axApiJson(S3_EDGE_URL, {
    method: 'POST',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${session.access_token}`
    },
    body: JSON.stringify({ action: 'download', fileKey })
  });
  if (!stillCurrent()) return null;
  if (!res.ok) { axDiagnostic('s3_download_failed'); return null; }
  const { downloadUrl } = sign;
  if (!stillCurrent() || !axIsS3SignedUrl(downloadUrl)) return null;

  // A response issued to an earlier session must never reach the new account.
  const latest = await supaClient.auth.getSession();
  if (latest.error || !stillCurrent() ||
      latest.data?.session?.user?.id !== session.user.id ||
      latest.data?.session?.access_token !== session.access_token) return null;
  return downloadUrl;
}

// S3 key detect karo (http URL nahi hai to key hai)
function isS3Key(str) {
  return str && !str.startsWith('http') && !str.startsWith('blob:');
}

let supaClient;
try {
  if (document.getElementById('delete-account-form')) {
    // The public deletion form must never replace or persist the dashboard session.
    supaClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { storageKey: 'aalynex-deletion-request-auth', persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });
  } else if (!window.supabaseClient) {
    supaClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
    window.supabaseClient = supaClient;
  } else {
    supaClient = window.supabaseClient;
  }
  // Synchronous callback; do not call Auth APIs from inside this listener.
  supaClient.auth.onAuthStateChange(s3TrackDownloadAuth);
  console.log("✅ Supabase client initialized");
} catch (e) {
  axDiagnostic('supabase_init');
  supaClient = null;
}