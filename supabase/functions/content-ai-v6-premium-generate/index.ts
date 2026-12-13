import { cors, json, ApiError, body, context, releaseGate, providerConfig, brief, uuid, hash, suggestions, prompt, groqResponseFormat, scriptSource, scriptPrompt, scriptResponseFormat, validateScript, failure, quota, requirePremium } from '../_shared/content-ai-v6-premium.ts';
export async function handler(req: Request) {
    if (req.method === 'OPTIONS')
        return new Response('ok', { headers: cors });
    if (req.method !== 'POST')
        return json({ error: 'method_not_allowed' }, 405);
    let admin: any, userId: string | undefined, requestId: string | undefined, fresh = false, providerStarted = false, providerFinished = false;
    try {
        const ctx = await context(req);
        admin = ctx.admin;
        userId = ctx.user.id;
        const input = await body(req);
        requestId = uuid(input.requestId);
        // Payment entitlement checked on the server BEFORE any quota reservation or Groq call.
        await requirePremium(admin, userId);
        const release = releaseGate(userId);
        if (!release.allowed) throw new ApiError(403, release.code, 'Content AI is not enabled for this account. No credits used.');
        const mode = input.mode || 'ideas';
        if (!['ideas','script'].includes(mode)) throw new ApiError(400,'invalid_input','Unsupported generation type.');
        let normalized: any, source: any = null, scriptMeta: any = null;
        if (mode === 'script') {
            const sourceId = uuid(input.sourceResultId);
            const { data: owned, error: lookupError } = await admin.from('axv6_ai_results')
                .select('id,inputs,suggestions').eq('id',sourceId).eq('user_id',userId).maybeSingle();
            if (lookupError) throw new ApiError(503,'history_unavailable','Saved idea is temporarily unavailable.');
            if (!owned) throw new ApiError(404,'not_found','Saved idea not found in your account.');
            source = scriptSource(owned,input.ideaIndex);
            normalized = source.savedBrief;
            scriptMeta = { mode:'script', sourceResultId:sourceId, ideaIndex:input.ideaIndex };
        } else normalized = brief(input.brief);
        const provider = providerConfig();
        const { data: r, error: reserveError } = await admin.rpc('axv6_ai_reserve_v1', { p_user: userId, p_request: requestId, p_hash: await hash({ brief: normalized, ...(scriptMeta || { mode:'ideas' }) }), p_feature: 'content_suggestion' });
        if (reserveError || !r)
            throw new ApiError(503, 'service_unavailable', 'Allowance could not be reserved. No provider request started.');
        if (!r.ok) {
            const code = r.code || 'service_unavailable';
            const messages: Record<string, string> = { not_configured: 'AI setup and approved allowance are not enabled yet.', request_pending: 'An earlier request is still pending. Check status before generating again.', quota_exceeded: 'Your available monthly credits are exhausted.', daily_capacity: 'Platform AI capacity is reached for today. Please try later.', rate_limited: 'Too many attempts. Wait a minute before trying again.', request_conflict: 'This request reference belongs to another brief. Refresh status before retrying.' };
            return json({ error: code, message: messages[code] || 'Generation unavailable.', quota: r.quota }, ['quota_exceeded', 'daily_capacity', 'rate_limited'].includes(code) ? 429 : 409);
        }
        if (!r.fresh) {
            if (r.request.status === 'completed') {
                const { data: saved, error } = await admin.from('axv6_ai_results').select('id,suggestions,created_at').eq('id', r.request.result_id).eq('user_id', userId).single();
                if (error || !saved)
                    throw new ApiError(503, 'service_unavailable', 'Saved result could not be loaded. Do not generate again yet.');
                return json({ ok: true, already: true, requestId, status: 'completed', result: saved, quota: await quota(admin, userId!) });
            }
            return json({ ok: true, requestId, status: r.request.status, quota: r.quota }, r.request.status === 'failed' ? 200 : 202);
        }
        fresh = true;
        const { data: history, error: historyError } = await admin.from('axv6_ai_results').select('suggestions').eq('user_id', userId).order('created_at', { ascending: false }).limit(8);
        if (historyError)
            throw new ApiError(503, 'history_unavailable', 'History could not be checked. No provider request started.');
        const recent = (history || []).flatMap((r: any) => Array.isArray(r.suggestions) ? r.suggestions.map((s: any) => typeof s.topic === 'string' ? s.topic.slice(0, 240) : '') : []).filter(Boolean).slice(0, 35);
        const p = mode === 'script' ? scriptPrompt(source) : prompt(normalized, recent);
        providerStarted = true;
        const response = await fetch('https://api.groq.com/openai/v1/chat/completions', { method: 'POST', headers: { Authorization: `Bearer ${provider.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: provider.model, max_completion_tokens: mode === 'script' ? 4800 : 5200, reasoning_effort: 'low', response_format: mode === 'script' ? scriptResponseFormat : groqResponseFormat, messages: [{ role: 'system', content: p.system }, { role: 'user', content: p.user }] }), signal: AbortSignal.timeout(45000) });
        if (!response.ok) {
            providerFinished = response.status >= 400 && response.status < 500;
            throw new ApiError(response.status === 429 ? 429 : 502, 'provider_unavailable', response.status === 429 ? 'AI provider capacity is temporarily exhausted. No automatic paid fallback was used.' : 'AI provider could not complete this request.');
        }
        const raw = await response.text();
        providerFinished = true;
        if (raw.length > 180000)
            throw new ApiError(502, 'invalid_output', 'AI returned an oversized response.');
        let completion: any, parsed: any;
        try {
            completion = JSON.parse(raw);
            parsed = JSON.parse(completion.choices?.[0]?.message?.content);
        }
        catch {
            throw new ApiError(502, 'invalid_output', 'AI returned an unreadable response.');
        }
        if (completion.choices?.[0]?.finish_reason !== 'stop')
            throw new ApiError(502, 'invalid_output', 'AI output was incomplete. No completed-result credits charged.');
        let ideas: any;
        try {
            ideas = mode === 'script' ? [validateScript(parsed,source.idea.topic)] : suggestions(parsed, recent);
        }
        catch (e) {
            if (e instanceof ApiError)
                throw new ApiError(502, e.code, e.message);
            throw e;
        }
        const usage = completion.usage ? { prompt_tokens: completion.usage.prompt_tokens, completion_tokens: completion.usage.completion_tokens, total_tokens: completion.usage.total_tokens } : {};
        const { data: done, error: saveError } = await admin.rpc('axv6_ai_complete_v1', { p_user: userId, p_request: requestId, p_inputs: mode === 'script' ? { ...normalized, __contentAiMode:'script', __sourceResultId:scriptMeta.sourceResultId, __sourceIdeaIndex:scriptMeta.ideaIndex } : normalized, p_suggestions: ideas, p_model: provider.model, p_provider_usage: usage });
        if (saveError || !done?.ok) {
            providerFinished = false;
            throw new ApiError(503, 'confirmation_pending', 'Generation returned, but saving could not be confirmed. Check status/history; do not submit another generation.');
        }
        fresh = false; // completed-result persistence is authoritative, even if the quota read fails.
        let q = null;
        try {
            q = await quota(admin, userId!);
        }
        catch { }
        return json({ ok: true, requestId, status: 'completed', result: { id: done.result_id, suggestions: ideas, created_at: new Date().toISOString() }, quota: q });
    }
    catch (e) {
        if (fresh && admin && userId && requestId) {
            const uncertain = providerStarted && !providerFinished;
            let closeFailed = false;
            try {
                const { error } = await admin.rpc('axv6_ai_close_v1', { p_user: userId, p_request: requestId, p_reason: e instanceof ApiError ? e.code : 'request_interrupted', p_uncertain: uncertain });
                closeFailed = !!error;
            }
            catch {
                closeFailed = true;
            }
            if (closeFailed || uncertain)
                return json({ error: 'confirmation_pending', message: 'This generation needs confirmation. Check saved history/status before generating again. No new provider request will be started automatically.', requestId, status: 'pending' }, 202);
        }
        return failure(e);
    }
}
Deno.serve(handler);
