import { cors, json, ApiError, context, body, brief, uuid, providerReadiness, releaseGate, quota, failure, premiumActive } from '../_shared/content-ai-v6-premium.ts';
export async function handler(req: Request) {
    if (req.method === 'OPTIONS')
        return new Response('ok', { headers: cors });
    if (req.method !== 'POST')
        return json({ error: 'method_not_allowed' }, 405);
    try {
        const { admin, user } = await context(req), input = await body(req), action = input.action || 'bootstrap';
        if (action === 'save_brief') {
            const normalized = brief(input.brief);
            const { error } = await admin.from('axv6_ai_briefs').upsert({ user_id: user.id, brief: normalized, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
            if (error)
                throw new ApiError(503, 'save_failed', 'Brief was not confirmed saved. Your form has been kept.');
            return json({ ok: true, brief: normalized });
        }
        if (action === 'status') {
            const id = uuid(input.requestId);
            const { data: r, error } = await admin.from('axv6_ai_requests').select('id,status,result_id,created_at').eq('id', id).eq('user_id', user.id).maybeSingle();
            if (error)
                throw new ApiError(503, 'status_unavailable', 'Status is unavailable. Do not generate again yet.');
            if (!r)
                throw new ApiError(404, 'not_found', 'Request not found for your account.');
            let result = null;
            if (r.status === 'completed') {
                const response = await admin.from('axv6_ai_results').select('id,suggestions,created_at').eq('id', r.result_id).eq('user_id', user.id).single();
                if (response.error)
                    throw new ApiError(503, 'history_unavailable', 'Saved result is temporarily unavailable.');
                result = response.data;
            }
            return json({ ok: true, requestId: id, status: r.status, result, quota: await quota(admin, user.id) });
        }
        if (!['bootstrap', 'history'].includes(action))
            throw new ApiError(400, 'invalid_input', 'Unsupported action.');
        let query = admin.from('axv6_ai_results').select('id,created_at,inputs,suggestions').eq('user_id', user.id).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(21);
        if (input.cursor) {
            const id = uuid(input.cursor.id);
            const date = new Date(input.cursor.created_at);
            if (!Number.isFinite(date.getTime()))
                throw new ApiError(400, 'invalid_input', 'Invalid history cursor.');
            const when = date.toISOString();
            query = query.or(`created_at.lt.${when},and(created_at.eq.${when},id.lt.${id})`);
        }
        const { data: rows, error } = await query;
        if (error)
            throw new ApiError(503, 'history_unavailable', 'Saved history could not be loaded.');
        const history = (rows || []).slice(0, 20), last = history[history.length - 1];
        const cursor = rows?.length > 20 ? { id: last.id, created_at: last.created_at } : null;
        if (action === 'history')
            return json({ ok: true, history, cursor });
        const response = await admin.from('axv6_ai_briefs').select('brief').eq('user_id', user.id).maybeSingle();
        if (response.error)
            throw new ApiError(503, 'brief_unavailable', 'Saved creator brief could not be loaded.');
        const q = await quota(admin, user.id);
        const premium = await premiumActive(admin, user.id);
        q.premium_active = premium;
        const databaseReady = q.configured === true;
        const provider = providerReadiness();
        const release = releaseGate(user.id);
        // Never reveal secrets. Optional booleans are exposed only if the operator
        // explicitly enables diagnostics in a staging project.
        const stagingDiagnostics = Deno.env.get('AI_DIAGNOSTICS') === 'staging';
        q.setup = {
            code: !premium ? 'premium_required' : !databaseReady ? 'allowance_not_ready' : !provider.ready ? 'provider_not_ready' : release.code,
            ...(stagingDiagnostics ? { checks: {
                database_ready: databaseReady,
                model_supported: provider.model_ok,
                execution_mode_approved: provider.mode_ok,
                groq_key_present: provider.key_present,
                project_ref_matches: provider.project_ok,
                release_mode: release.mode
            } } : {})
        };
        q.configured = premium && databaseReady && provider.ready && release.allowed;
        return json({ ok: true, brief: response.data?.brief || null, history, cursor, quota: q });
    }
    catch (e) {
        return failure(e);
    }
}
Deno.serve(handler);
