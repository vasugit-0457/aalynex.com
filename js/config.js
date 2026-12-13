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

async function s3Upload(file, folder) {
  // ✅ FIX: Session token lo, anon key nahi
  const { data: { session } } = await supaClient.auth.getSession();
  if (!session) throw new Error('User not logged in');

  const safeName = file.name.replace(/[^a-zA-Z0-9.-]/g, '_');
  const fileName = `${folder}/${CU.id}_${Date.now()}_${safeName}`;

  // Step 1: Edge Function se presigned upload URL lo
  const res = await fetch(S3_EDGE_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${session.access_token}`
    },
    body: JSON.stringify({ action: 'upload', fileName, fileType: file.type })
  });
  if (!res.ok) throw new Error(`S3 URL Error: ${res.status}`);
  const { uploadUrl, key } = await res.json();

  // Step 2: Directly PUT to S3
  const uploadRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': file.type },
    body: file
  });
  if (!uploadRes.ok) throw new Error(`S3 Upload Error: ${uploadRes.status}`);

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

  const res = await fetch(S3_EDGE_URL, {
    method: 'POST',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${session.access_token}`
    },
    body: JSON.stringify({ action: 'download', fileKey })
  });
  if (!stillCurrent()) return null;
  if (!res.ok) { console.error('[S3] get-s3-url DOWNLOAD failed — HTTP ' + res.status + ' (check Edge Function CORS / origin allowlist for this domain)'); return null; }
  const { downloadUrl } = await res.json();
  if (!stillCurrent() || typeof downloadUrl !== 'string' || !downloadUrl) return null;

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
  console.warn("Supabase init failed:", e);
  supaClient = null;
}