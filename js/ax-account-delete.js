(function () {
  'use strict';
  const email = document.getElementById('email');
  const code = document.getElementById('otp');
  const consent = document.getElementById('confirm-deletion');
  const notice = document.getElementById('request-result');
  const send = document.getElementById('send-code');
  const submit = document.getElementById('submit-request');
  const form = document.getElementById('delete-account-form');
  const say = message => { notice.textContent = message; };
  const address = () => email.value.trim().toLowerCase();
  const validEmail = value => /^\S+@\S+\.\S+$/.test(value) && value.length <= 254;
  let busy = false;
  let sentFor = '';
  function lock(value) {
    busy = value;
    for (const control of [email, code, consent, send, submit]) control.disabled = value;
  }
  if (typeof supaClient === 'undefined' || !supaClient) {
    say('The secure request service is currently unavailable. Please contact support@aalynex.com.');
    lock(true);
    return;
  }
  email.addEventListener('input', () => {
    if (sentFor && sentFor !== address()) {
      code.value = '';
      sentFor = '';
      consent.checked = false;
    }
  });
  send.addEventListener('click', async () => {
    if (busy) return;
    const addr = address();
    if (!validEmail(addr)) { say('Enter your registered email address.'); return; }
    lock(true);
    code.value = '';
    consent.checked = false;
    try {
      await supaClient.auth.signInWithOtp({ email: addr, options: { shouldCreateUser: false } });
      sentFor = addr;
      say('If this account exists and the request succeeded, a verification code will arrive. Check your inbox or retry later.');
    } catch (_) {
      sentFor = addr;
      say('If this account exists and the request succeeded, a verification code will arrive. Check your inbox or retry later.');
    } finally { lock(false); }
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    const addr = address(), token = code.value.trim();
    if (!validEmail(addr) || !/^\d{6,8}$/.test(token)) { say('Enter your registered email and verification code.'); return; }
    if (!consent.checked) { say('Confirm that you want to submit an account deletion request.'); return; }
    lock(true);
    let verified = false;
    try {
      const auth = await supaClient.auth.verifyOtp({ email: addr, token, type: 'email' });
      const user = auth.data?.user, session = auth.data?.session;
      verified = !!session;
      if (auth.error || !user?.id || !session?.access_token || session.user?.id !== user.id ||
          String(user.email || '').trim().toLowerCase() !== addr ||
          String(session.user.email || '').trim().toLowerCase() !== addr) {
        throw Error('Email verification failed');
      }
      const userId = user.id;
      const check = await supaClient.from('axv10_account_deletion_requests')
        .select('id').eq('requester_id', userId).in('status', ['requested', 'verifying', 'processing']).limit(1);
      if (check.error) throw Error('Request lookup failed');
      if (check.data?.length) {
        say('Your deletion request is already in review. Contact support@aalynex.com for status.');
        return;
      }
      const res = await supaClient.from('axv10_account_deletion_requests')
        .insert({ requester_id: userId }).select('id,requester_id,status').single();
      if (res.error?.code === '23505') { say('Your request is already pending.'); return; }
      if (res.error || !res.data?.id || res.data.requester_id !== userId || res.data.status !== 'requested') {
        throw Error('Request was not confirmed');
      }
      say('Deletion request received. The Aalynex team will review outstanding obligations and process your associated data.');
    } catch (_) {
      say('Request not confirmed. Request a new verification code and retry, or contact support@aalynex.com.');
    } finally {
      // Revoke only this temporary OTP session, not the user's other dashboard sessions.
      if (verified) {
        try { await supaClient.auth.signOut({ scope: 'local' }); } catch (_) {}
      }
      code.value = '';
      consent.checked = false;
      lock(false);
    }
  });
})();
