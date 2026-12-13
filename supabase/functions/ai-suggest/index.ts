import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const MONTHLY_LIMIT = 30;
const IDEAS_PER_CALL = 5;
const GROQ_MODEL = "openai/gpt-oss-120b";
const TOOL_KEY = "content_suggestion";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  let reservation: {admin: any; uid: string; id: string} | null = null;
  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const GROQ_API_KEY = Deno.env.get("GROQ_API_KEY");
    if (!GROQ_API_KEY) return json({ error: "AI not configured (missing GROQ_API_KEY)" }, 500);

    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "Not logged in" }, 401);

    const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: userData, error: userErr } = await admin.auth.getUser(token);
    if (userErr || !userData?.user) return json({ error: "Invalid session" }, 401);
    const uid = userData.user.id;

    // Use the same verified entitlement source as Managed Editing and V6 AI.
    const { data: premiumActive, error: premiumError } = await admin.rpc(
      "has_verified_premium", { p_user_id: uid },
    );
    if (premiumError || typeof premiumActive !== "boolean")
      return json({ error: "entitlement_unavailable", message: "Premium access could not be verified. No credit was used." }, 503);
    if (!premiumActive) {
      return json({ error: "premium_required", message: "Aalynex Premium is required for AI Content Suggestions." }, 402);
    }

    const rawBody = await req.text();
    if (rawBody.length > 16384) return json({error:"Request too large"},413);
    let b: any;
    try { b=JSON.parse(rawBody); } catch { return json({error:"Invalid request"},400); }
    if (!b || typeof b !== "object" || Array.isArray(b)) return json({error:"Invalid request"},400);
    const inp = {
      category: String(b.category || "").slice(0, 120),
      subCategory: String(b.subCategory || "").slice(0, 120),
      language: String(b.language || "Hinglish").slice(0, 40),
      country: String(b.country || "India").slice(0, 60),
      audienceAge: String(b.audienceAge || "18-24").slice(0, 40),
      platform: String(b.platform || "YouTube").slice(0, 40),
      experience: String(b.experience || "Growing").slice(0, 40),
      goal: String(b.goal || "Views").slice(0, 40),
      channelUrl: String(b.channelUrl || "").slice(0, 300),
      extraContext: String(b.extraContext || "").slice(0, 500),
    };
    if (!inp.category) return json({ error: "Content niche is required." }, 400);
    const {data: slot,error: slotError}=await admin.rpc("ax_legacy_ai_reserve",{p_user:uid,p_tool:TOOL_KEY});
    if(slotError || !slot || typeof slot.ok !== "boolean") return json({error:"AI allowance unavailable. Please retry."},503);
    if(!slot.ok) return json({...slot,message:slot.error==="request_pending"?"An earlier generation is still processing.":slot.error==="rate_limited"?"Please wait before generating again.":"AI allowance unavailable or exhausted."},slot.error==="premium_required"?402:429);
    if(typeof slot.id !== "string" || !Number.isInteger(slot.used)) return json({error:"AI allowance unavailable"},503);
    reservation={admin,uid,id:slot.id};
    const used=slot.used;

    const prompt = `You are Aalynex Creator Growth AI — a senior short-form and YouTube content strategist who has helped channels go from zero to millions of views. You think like a data-driven growth expert, not a generic idea generator.

Generate ${IDEAS_PER_CALL} PREMIUM, well-researched, non-obvious content ideas that a paying creator would find genuinely worth money.

CREATOR CONTEXT:
- Content niche: ${inp.category}
- Sub-niche: ${inp.subCategory || "(not specified)"}
- Platform: ${inp.platform}
- Output language for titles/hooks/captions: ${inp.language}
- Target country: ${inp.country}
- Target audience age: ${inp.audienceAge}
- Creator experience level: ${inp.experience}
- Primary goal: ${inp.goal}
${inp.channelUrl ? `- Creator's channel (tailor ideas to this creator's style): ${inp.channelUrl}` : ""}
- Extra notes: ${inp.extraContext || "(none)"}

QUALITY BAR (very important):
- Every idea must be SPECIFIC and fresh — never obvious topics anyone could guess in five seconds.
- Match current formats, angles and search demand for ${inp.platform} in ${inp.country} (2025-2026 creator landscape).
- Across the ${IDEAS_PER_CALL} ideas, mix the types: (1) trend-jacking, (2) evergreen/SEO, (3) contrarian or myth-busting, (4) listicle or how-to, (5) one high-curiosity "big swing".
- viralScore must be realistic and SPREAD OUT across the set (do not make them all 85+).
- Hooks must stop the scroll in the first 3 seconds and open a curiosity loop.
- Titles must be click-worthy but honest (no false promises).
- thumbnailIdea = one concrete visual: subject + emotion + short on-image text.
- Tie every idea to the creator's goal (${inp.goal}).

FORMAT RULES:
- viralScore is an integer 0-100.
- difficulty is one of: Easy, Medium, Hard.
- estViews is a human range string like "10K-100K".
- Exactly 5 titles, 8 hashtags, 6 keywords per idea.
- Titles, hooks, caption and cta written in ${inp.language}.

Return ONLY a JSON object (no markdown, no commentary) with this exact shape:
{
  "suggestions": [
    {
      "topic": "string", "why": "string", "viralScore": 0,
      "difficulty": "Easy|Medium|Hard", "estViews": "string",
      "audience": "string", "contentType": "string", "trend": "string",
      "hook": "string", "thumbnailIdea": "string",
      "titles": ["5 strings"], "hashtags": ["8 strings"], "keywords": ["6 strings"],
      "cta": "string"
    }
  ]
}
The "suggestions" array must have exactly ${IDEAS_PER_CALL} items.`;

    const gRes = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${GROQ_API_KEY}`,
      },
      body: JSON.stringify({
        model: GROQ_MODEL,
        temperature: 0.9,
        max_tokens: 4096,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: "You are Aalynex Creator Growth AI. Always reply with ONLY valid JSON matching the requested shape." },
          { role: "user", content: prompt },
        ],
      }),
    });

    if (!gRes.ok) {
      const errTxt = await gRes.text();
      console.error("Groq error:", gRes.status, errTxt);
      let gErr: any = null;
      try { gErr = JSON.parse(errTxt); } catch { gErr = null; }
      const gMsg = gErr?.error?.message || errTxt.slice(0, 400) || "Unknown Groq error";
      return json({ error: "AI provider error" }, 502);
    }

    const gData = await gRes.json();
    const raw = gData?.choices?.[0]?.message?.content || "{}";
    let parsed: any = {};
    try { parsed = JSON.parse(raw); } catch { parsed = {}; }
    const suggestions = Array.isArray(parsed.suggestions) ? parsed.suggestions : [];
    if (!suggestions.length) return json({ error: "The AI returned no suggestions. Please try again." }, 502);

    const {data: committed,error: commitError}=await admin.rpc("ax_legacy_ai_finish",{p_user:uid,p_tool:TOOL_KEY,p_id:reservation.id,p_success:true,p_meta:{ provider: "groq", model: GROQ_MODEL, category: inp.category, platform: inp.platform, goal: inp.goal, count: suggestions.length }});
    if(commitError || committed!==true) return json({error:"AI usage could not be confirmed. Please retry later."},503);
    reservation=null;

    try {
      await admin.from("ai_suggestions").insert({ user_id: uid, inputs: inp, suggestions });
    } catch (histErr) {
      console.error("history insert failed:", histErr);
    }

    return json({
      suggestions,
      used: used + 1,
      limit: MONTHLY_LIMIT,
      remaining: Math.max(0, MONTHLY_LIMIT - (used + 1)),
    });
  } catch (e) {
    console.error(e);
    return json({ error: "Server error" }, 500);
  } finally {
    if (reservation) {
      try { await reservation.admin.rpc("ax_legacy_ai_finish",{p_user:reservation.uid,p_tool:TOOL_KEY,p_id:reservation.id,p_success:false,p_meta:{}}); } catch (_) {}
    }
  }
});