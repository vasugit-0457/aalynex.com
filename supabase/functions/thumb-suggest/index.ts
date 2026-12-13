// ===================================================================
//  AALYNEX - AI THUMBNAIL MAKER (Smart Studio v4)  (Supabase Edge Function)
//  Provider: CLOUDFLARE WORKERS AI (FREE tier, no credit card).
//    * Llama 3.1 8B      -> acts as a CREATIVE DIRECTOR: understands the topic,
//                           classifies it, and writes a TOPIC-SPECIFIC scene.
//    * FLUX.1 [schnell]  -> generates the MrBeast-style background image.
//
//  v4 (topic-aware) changes:
//    1. Local topic classifier (guessCategory) + a visual-vocabulary library
//       (CATEGORY_VOCAB) so every topic gets its OWN concrete objects
//       (Trading -> candlestick charts, Cricket -> stadium, AI -> neural net...).
//    2. The Llama prompt is rebuilt as a Creative Director brief that FORCES the
//       scene to be unmistakably about the exact topic (no more random images).
//    3. buildImagePrompt injects the topic + concrete objects + camera + lighting
//       into the Flux prompt, and bans all text/logos/UI.
//    4. Generates 3 distinct concepts. When a photo is uploaded the scene is
//       people-free (so we never get two faces).
//
//  DEPLOY:  supabase functions deploy thumb-suggest --project-ref sfzbrygqpodjinhpagaz
//  SECRETS: CF_ACCOUNT_ID, CF_API_TOKEN  (free from https://dash.cloudflare.com)
// ===================================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const MONTHLY_LIMIT = 15;
const DESIGNS_PER_CALL = 3;
const TEXT_MODEL = "@cf/meta/llama-3.1-8b-instruct";
const IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell";
const TOOL_KEY = "thumbnail";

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

const TEMPLATES = ["left-text", "right-text", "bottom-bar", "center"];

function hex(v: unknown, f: string): string {
  return (typeof v === "string" && /^#[0-9A-Fa-f]{6}$/.test(v.trim())) ? v.trim() : f;
}

// -------------------------------------------------------------------
//  TOPIC CLASSIFIER + VISUAL VOCABULARY
//  This is what makes thumbnails TOPIC-AWARE instead of random images.
//  Every category maps to the concrete real-world objects/environment that
//  MUST appear in the image for that kind of video.
// -------------------------------------------------------------------
const CATEGORY_VOCAB: Record<string, string> = {
  trading: "TradingView-style candlestick chart with green and red japanese candles, glowing stock-market line graphs surging upward, multiple financial monitors, rupee and dollar symbols, bull and bear icons, premium trading desk, neon data glow",
  crypto: "glowing bitcoin and ethereum coins, neon crypto candlestick charts, blockchain network nodes, digital wallet, futuristic gold and green finance background",
  finance: "stacks of cash and gold coins, upward rising graphs, calculator and documents, bank building, rupee and dollar symbols, wealthy luxury glow",
  business: "modern corporate skyline, glass boardroom, rising bar charts and green growth arrows, briefcase, premium office ambience",
  startup: "modern startup office, laptops and sticky notes on a glass wall, rocket-launch metaphor, growth chart, energetic tech vibe",
  ai: "futuristic glowing neural network, a digital human brain made of light, blue and cyan holograms, circuit-board patterns, humanoid robot, server room, sci-fi technology background",
  coding: "lines of colourful code on dark screens, multiple monitors, terminal windows, glowing mechanical keyboard, developer workstation, tech ambience",
  technology: "sleek futuristic gadgets, glowing devices, holographic UI panels, circuit patterns, cool blue tech lighting",
  gadgets: "latest smartphones and gadgets on a clean desk, glowing screens, premium product photography, studio lighting",
  science: "science laboratory, glowing beakers and molecules, floating equations, microscope, clean bright discovery mood",
  space: "deep-space vista, planets and swirling galaxies, astronaut, glowing nebula, cosmic scale, sci-fi realism",
  cricket: "cricket stadium under bright floodlights, cricket bat and ball in mid-action, green pitch, packed roaring crowd in the stands, giant scoreboard, dust and motion energy",
  football: "football stadium under floodlights, soccer ball on a green pitch, packed cheering crowd, dramatic sports action, motion energy",
  sports: "packed stadium under floodlights, dramatic sports action, roaring crowd, motion-blur energy",
  gaming: "epic video-game battle scene, neon game controller, glowing HUD elements, dramatic esports arena, RGB lighting",
  upsc: "stacks of thick books and handwritten notes, study desk with a lamp, library shelves, Indian flag, exam papers, focused determined study mood",
  education: "study desk with stacked books and notes, classroom or library, chalkboard with diagrams, bright hopeful lighting",
  fitness: "gym interior with dumbbells and barbells, muscular physique, sweat and dramatic rim lighting, intense workout energy, power pose",
  cooking: "sizzling pan with flames in a kitchen, fresh chopped ingredients, knife and cutting board, warm inviting kitchen lighting",
  food: "a delicious gourmet dish beautifully plated, steam rising, fresh ingredients around, warm appetising close-up, macro food photography",
  travel: "breathtaking travel landscape, mountains or a tropical beach, aerial drone view, backpack and passport, golden-hour wanderlust glow",
  cars: "sleek glossy supercar, dramatic reflections, motion speed blur, premium automotive studio or night-street lighting",
  bikes: "powerful sport motorcycle, dramatic lighting, speed motion blur, rugged premium detail",
  movies: "cinematic film-poster scene, dramatic movie lighting, epic theatrical composition, moody atmosphere",
  anime: "vibrant anime art-style scene, dynamic action pose, saturated colours, dramatic manga energy, speed lines",
  music: "concert stage with glowing lights, microphone, silhouetted cheering crowd, vibrant music energy",
  podcast: "professional podcast studio, microphone and headphones, warm moody lighting, cosy premium setup",
  motivation: "epic sunrise over a mountain summit, a lone silhouette reaching the top, dramatic god rays, powerful inspiring mood",
  luxury: "opulent mansion and luxury car, gold accents, champagne, rich elegant premium lifestyle lighting",
  fashion: "high-fashion runway, stylish outfit, editorial studio lighting, bold trendy colours",
  beauty: "beauty and skincare products, soft glam lighting, cosmetics, elegant clean aesthetic",
  news: "breaking-news backdrop, serious urgent tone, city or event scene, dramatic red accent",
  history: "ancient monuments and ruins, old parchment maps, warm sepia dramatic tone, epic historical era",
  health: "clean medical or wellness scene, stethoscope, calm clinical bright lighting, care and health mood",
  comedy: "bright playful exaggerated scene, bold pop colours, comic over-the-top energy",
  horror: "dark eerie foggy scene, flickering shadows, red and teal horror lighting, suspense and dread",
  crime: "dark noir investigation scene, moody dramatic shadows, mysterious tense atmosphere",
  realestate: "luxury modern house exterior and interior, big windows, premium architecture, warm inviting light",
  kids: "colourful playful cartoon-bright scene, fun energetic vibe, cheerful primary colours",
};

function guessCategory(topic: string): string {
  const clean = String(topic || "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  const words = clean.split(" ");
  const w = (x: string) => words.indexOf(x) >= 0;
  const p = (x: string) => clean.indexOf(x) >= 0;
  const rules: Array<[boolean, string]> = [
    [p("crypto") || w("bitcoin") || w("btc") || w("ethereum") || w("eth") || p("blockchain") || w("nft") || w("dogecoin") || w("altcoin"), "crypto"],
    [w("trading") || w("trade") || w("trader") || w("stock") || w("stocks") || w("nifty") || w("sensex") || w("forex") || w("intraday") || w("candlestick") || p("stock market") || p("share market") || p("market crash") || w("investing") || w("investment") || w("invest"), "trading"],
    [w("startup") || w("startups") || w("founder") || w("entrepreneur") || w("entrepreneurship"), "startup"],
    [w("business") || w("company") || w("corporate") || w("profit") || w("revenue") || w("sales") || w("marketing"), "business"],
    [w("finance") || w("money") || w("wealth") || w("rich") || w("salary") || w("loan") || w("emi") || w("tax") || w("bank") || w("banking") || w("saving") || w("savings") || w("income"), "finance"],
    [p("machine learning") || p("deep learning") || p("artificial intelligence") || w("chatgpt") || w("openai") || w("gpt") || w("llm") || w("neural") || w("ai") || w("ml") || w("robot") || w("robots"), "ai"],
    [w("coding") || w("code") || w("programming") || w("programmer") || w("developer") || w("javascript") || w("python") || w("java") || w("html") || w("css") || w("react"), "coding"],
    [w("gadget") || w("gadgets") || w("iphone") || w("android") || w("smartphone") || w("laptop") || w("unboxing"), "gadgets"],
    [w("tech") || w("technology"), "technology"],
    [w("space") || w("nasa") || w("galaxy") || w("universe") || w("planet") || w("mars") || w("astronaut") || w("rocket"), "space"],
    [w("science") || w("physics") || w("chemistry") || w("biology") || w("experiment"), "science"],
    [w("cricket") || w("ipl") || w("batsman") || w("bowler") || w("wicket") || w("virat") || w("rohit"), "cricket"],
    [w("football") || w("soccer") || w("messi") || w("ronaldo") || w("fifa") || w("goal"), "football"],
    [w("sport") || w("sports") || w("match") || w("tournament") || w("olympics"), "sports"],
    [w("gaming") || w("game") || w("gamer") || w("minecraft") || w("bgmi") || w("pubg") || w("valorant") || p("free fire") || w("gta") || w("fortnite") || w("roblox"), "gaming"],
    [w("upsc") || w("ias") || w("ips") || w("jee") || w("neet") || w("ssc") || w("gate") || w("exam") || p("government job") || w("sarkari"), "upsc"],
    [w("study") || w("student") || w("education") || w("school") || w("college") || w("learn") || w("learning") || w("course"), "education"],
    [w("fitness") || w("gym") || w("workout") || w("bodybuilding") || w("muscle") || p("weight loss") || w("fatloss") || w("abs") || w("fit"), "fitness"],
    [w("cooking") || w("cook") || w("recipe") || w("chef") || w("kitchen"), "cooking"],
    [w("food") || w("foodie") || w("restaurant") || p("street food") || w("eating") || w("dish") || w("snack"), "food"],
    [w("travel") || w("trip") || w("tour") || w("vlog") || w("journey") || w("trek") || w("trekking") || w("vacation"), "travel"],
    [w("car") || w("cars") || w("supercar") || w("bmw") || w("audi") || w("ferrari") || w("lamborghini"), "cars"],
    [w("bike") || w("bikes") || w("motorcycle") || w("scooter") || p("royal enfield"), "bikes"],
    [w("movie") || w("movies") || w("film") || w("netflix") || w("bollywood") || w("hollywood") || w("trailer"), "movies"],
    [w("anime") || w("manga") || w("naruto") || w("otaku"), "anime"],
    [w("music") || w("song") || w("songs") || w("concert") || w("rap") || w("singer") || w("dj"), "music"],
    [w("podcast") || w("interview"), "podcast"],
    [w("motivation") || w("motivational") || w("success") || w("mindset") || w("discipline") || w("inspire") || w("inspiration"), "motivation"],
    [w("luxury") || w("billionaire") || w("mansion") || w("expensive") || w("crore") || w("crorepati"), "luxury"],
    [w("fashion") || w("outfit") || w("style") || w("clothing") || w("dress"), "fashion"],
    [w("beauty") || w("makeup") || w("skincare") || w("cosmetic") || w("cosmetics"), "beauty"],
    [w("news") || w("breaking"), "news"],
    [w("history") || w("historical") || w("ancient") || w("empire") || w("king") || w("war"), "history"],
    [w("health") || w("medical") || w("doctor") || w("disease") || w("hospital") || w("medicine"), "health"],
    [w("comedy") || w("funny") || w("prank") || w("joke") || w("meme"), "comedy"],
    [w("horror") || w("ghost") || w("scary") || w("haunted") || w("paranormal"), "horror"],
    [w("crime") || w("murder") || w("mystery") || w("detective"), "crime"],
    [p("real estate") || w("property") || w("house") || w("apartment") || w("flat") || w("realestate"), "realestate"],
    [w("kids") || w("kid") || w("cartoon") || w("nursery") || w("toy") || w("toys"), "kids"],
  ];
  for (let i = 0; i < rules.length; i++) {
    if (rules[i][0]) return rules[i][1];
  }
  return "";
}

function vocabFor(cat: string, topic: string): string {
  return CATEGORY_VOCAB[cat] || ("concrete real-world objects and setting that clearly and specifically represent \"" + topic + "\"");
}

async function cfRun(account: string, tokenKey: string, model: string, payload: unknown): Promise<Response> {
  const endpoint = "https://api.cloudflare.com/client/v4/accounts/" + account + "/ai/run/" + model;
  return await fetch(endpoint, {
    method: "POST",
    headers: { "Authorization": "Bearer " + tokenKey, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

function safeJson(txt: string): any {
  if (!txt) return null;
  let t = String(txt).trim();
  t = t.replace(/```json/gi, "").replace(/```/g, "").trim();
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  if (a >= 0 && b > a) t = t.slice(a, b + 1);
  try { return JSON.parse(t); } catch { return null; }
}

function normConcept(d: any, i: number): any {
  d = d || {};
  const pal = d.palette || {};
  return {
    style: String(d.style || "Design").slice(0, 28),
    template: TEMPLATES.indexOf(d.template) >= 0 ? d.template : TEMPLATES[i % TEMPLATES.length],
    headline: String(d.headline || "").toUpperCase().slice(0, 42),
    subText: String(d.subText || "").slice(0, 48),
    badge: String(d.badge || "").toUpperCase().slice(0, 10),
    emoji: String(d.emoji || "").slice(0, 4),
    scene: String(d.scene || "").slice(0, 700),
    objects: String(d.objects || "").slice(0, 300),
    subject: String(d.subject || "").slice(0, 200),
    camera: String(d.camera || "").slice(0, 160),
    lighting: String(d.lighting || "").slice(0, 160),
    emotion: String(d.emotion || "").slice(0, 60),
    palette: {
      bg1: hex(pal.bg1, "#111827"),
      bg2: hex(pal.bg2, "#B91C1C"),
      text: hex(pal.text, "#FFFFFF"),
      accent: hex(pal.accent, "#FACC15"),
    },
  };
}

function fallbackConcepts(inp: any): any[] {
  const cat = inp.category || "";
  const vocab = CATEGORY_VOCAB[cat] || ("a scene that is clearly and specifically about " + (inp.topic || "the video"));
  const money = (cat === "trading" || cat === "finance" || cat === "crypto" || cat === "business" || cat === "luxury");
  return [
    normConcept({ style: "Bold Impact", template: "left-text", headline: inp.forceText || "", objects: vocab, subject: inp.topic, camera: "low-angle wide shot, 24mm", lighting: "dramatic warm rim lighting", emotion: "shock", scene: vocab, palette: money ? { bg1: "#04160C", bg2: "#0B7A38", text: "#FFFFFF", accent: "#FACC15" } : { bg1: "#1A0A00", bg2: "#B91C1C", text: "#FFFFFF", accent: "#FF7A00" } }, 0),
    normConcept({ style: "Premium", template: "right-text", headline: inp.forceText || "", objects: vocab, subject: inp.topic, camera: "cinematic medium shot, 50mm", lighting: "cool cinematic glow", emotion: "curiosity", scene: vocab, palette: { bg1: "#0B0A1F", bg2: "#4C1D95", text: "#FFFFFF", accent: "#A855F7" } }, 1),
    normConcept({ style: "High Energy", template: "bottom-bar", headline: inp.forceText || "", objects: vocab, subject: inp.topic, camera: "dynamic low angle, 35mm", lighting: "high-contrast neon rim light", emotion: "excitement", scene: vocab, palette: { bg1: "#001220", bg2: "#0A5DB8", text: "#FFFFFF", accent: "#38BDF8" } }, 2),
  ];
}

function buildImagePrompt(c: any, inp: any): string {
  const cat = inp.category || "";
  const vocab = CATEGORY_VOCAB[cat] || "";
  const topicLine = "YouTube thumbnail about: " + (inp.topic || "video") + ". ";
  const sceneTxt = c.scene || (inp.topic + " scene");
  const objs = c.objects ? (" Must clearly show: " + c.objects + ".") : "";
  const vocabTxt = vocab ? (" Key visual elements: " + vocab + ".") : "";
  const cam = c.camera || "dynamic angle, rule-of-thirds composition";
  const light = c.lighting || "dramatic cinematic lighting, bold colour grading";
  const quality =
    "Professional high-CTR YouTube thumbnail, MrBeast style. " + cam + ". " + light + ". " +
    "Ultra-vivid hyper-saturated colours, extreme contrast, strong depth of field, bokeh, 8k, hyper-detailed, razor-sharp focus, high dynamic range, photorealistic, eye-catching. ";
  const noText =
    "Absolutely NO text, NO words, NO letters, NO numbers, NO captions, NO logos, NO watermark, NO UI, NO screenshot borders anywhere in the image.";
  if (inp.hasPhoto) {
    return (
      topicLine +
      "Background ENVIRONMENT only, unmistakably about the topic. Scene: " + sceneTxt + "." + objs + vocabTxt + " " +
      "Absolutely NO people, NO person, NO face, NO human, NO crowd, NO hands. " +
      "Keep one side of the frame cleaner as open space (a real person photo is composited on top later). " +
      quality + noText
    ).slice(0, 2048);
  }
  return (
    topicLine +
    "Scene: " + sceneTxt + "." + objs + vocabTxt + " " +
    "Feature exactly ONE person with an extreme, exaggerated shocked/excited expression, upper body, positioned to one side, looking straight at the camera, clearly interacting with the topic scene. " +
    "Leave the opposite side less busy for a bold title. " +
    quality + noText
  ).slice(0, 2048);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  let reservation: {admin: any; uid: string; id: string} | null = null;
  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const CF_ACCOUNT_ID = Deno.env.get("CF_ACCOUNT_ID");
    const CF_API_TOKEN = Deno.env.get("CF_API_TOKEN");
    if (!CF_ACCOUNT_ID || !CF_API_TOKEN) {
      return json({ error: "AI not configured (missing CF_ACCOUNT_ID / CF_API_TOKEN)" }, 500);
    }

    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "Not logged in" }, 401);

    const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: userData, error: userErr } = await admin.auth.getUser(token);
    if (userErr || !userData?.user) return json({ error: "Invalid session" }, 401);
    const uid = userData.user.id;

    // Paid Razorpay and audited complimentary grants use the same entitlement authority.
    const { data: premiumActive, error: premiumError } = await admin.rpc(
      "has_verified_premium", { p_user_id: uid },
    );
    if (premiumError || typeof premiumActive !== "boolean")
      return json({ error: "entitlement_unavailable", message: "Premium could not be verified. No thumbnail credit was used." }, 503);
    if (!premiumActive) {
      return json({ error: "premium_required", message: "Aalynex Premium is required for the AI Thumbnail Maker." }, 402);
    }

    const rawBody = await req.text();
    if (rawBody.length > 16384) return json({error:"Request too large"},413);
    let b: any;
    try { b=JSON.parse(rawBody); } catch { return json({error:"Invalid request"},400); }
    if (!b || typeof b !== "object" || Array.isArray(b)) return json({error:"Invalid request"},400);
    const inp: any = {
      topic: String(b.topic || "").slice(0, 200),
      vibe: String(b.vibe || "Bold / High Energy").slice(0, 60),
      language: String(b.language || "Hinglish").slice(0, 40),
      forceText: String(b.forceText || "").slice(0, 60),
      hasPhoto: b.hasPhoto === true,
      category: "",
    };
    if (!inp.topic) return json({ error: "Video topic is required." }, 400);
    const {data: slot,error: slotError}=await admin.rpc("ax_legacy_ai_reserve",{p_user:uid,p_tool:TOOL_KEY});
    if(slotError || !slot || typeof slot.ok !== "boolean") return json({error:"AI allowance unavailable. Please retry."},503);
    if(!slot.ok) return json({...slot,message:slot.error==="request_pending"?"An earlier generation is still processing.":slot.error==="rate_limited"?"Please wait before generating again.":"AI allowance unavailable or exhausted."},slot.error==="premium_required"?402:429);
    if(typeof slot.id !== "string" || !Number.isInteger(slot.used)) return json({error:"AI allowance unavailable"},503);
    reservation={admin,uid,id:slot.id};
    const used=slot.used;

    // ---- STEP 1+2: classify the topic and load its visual vocabulary ----
    inp.category = guessCategory(inp.topic);
    const vocab = vocabFor(inp.category, inp.topic);

    const forceRule = inp.forceText
      ? (" The headline of EVERY concept MUST be exactly: \"" + inp.forceText + "\".")
      : "";
    const sceneRule = inp.hasPhoto
      ? "- scene: describe ONLY the BACKGROUND ENVIRONMENT for THIS exact topic, built around the concrete objects above. The creator pastes THEIR OWN photo on top, so the scene MUST contain NO people, NO faces, NO humans, NO crowd."
      : "- scene: a vivid ENGLISH description of a background that is UNMISTAKABLY about this topic (built around the concrete objects above), featuring ONE person with an extreme excited/shocked expression interacting with the scene.";
    const sysT = "You are Aalynex Thumbnail AI, a senior YouTube thumbnail creative director, art director and Flux prompt engineer. You FIRST deeply understand the exact video topic, then design thumbnails whose imagery is UNMISTAKABLY about that topic (never a generic pretty image). You reply with ONLY valid minified JSON, no markdown, no commentary.";
    const userT = [
      "Design " + DESIGNS_PER_CALL + " DISTINCT, high-CTR, professional YouTube thumbnail concepts that are 100% RELEVANT to the exact video topic.",
      "VIDEO TOPIC: " + inp.topic,
      "DETECTED CATEGORY: " + (inp.category || "general"),
      "MUST-SHOW VISUAL ELEMENTS (build every scene around THESE real objects, do NOT make a generic image): " + vocab,
      "VIBE: " + inp.vibe,
      "ON-IMAGE TEXT LANGUAGE: " + inp.language,
      "CREATOR UPLOADED THEIR OWN PHOTO: " + (inp.hasPhoto ? "YES" : "NO"),
      "",
      "RULES:",
      "- Every scene MUST visually scream the topic \"" + inp.topic + "\". A stranger must guess the topic in 1 second just by looking at the image.",
      "- The " + DESIGNS_PER_CALL + " concepts must each use a DIFFERENT composition, camera angle, emotion and colour palette.",
      "- NEVER put any text, letters, numbers, logos or watermarks INSIDE the generated image (the app adds the text later).",
      "",
      "For each concept return these fields:",
      "- style: 2-3 word concept name.",
      "- template: one of left-text, right-text, bottom-bar, center (vary it across concepts).",
      "- headline: SHORT punchy on-image text, 2 to 4 words, MAX 22 chars, UPPERCASE, high curiosity/shock, in " + inp.language + "." + forceRule,
      "- subText: optional smaller line, MAX 24 chars (can be empty).",
      "- badge: optional tiny corner tag like NEW / 2026 / EP 1, MAX 9 chars (can be empty).",
      "- emoji: ONE relevant emoji (can be empty).",
      "- objects: comma-separated concrete objects that MUST appear in the image for this exact topic.",
      "- subject: the single main focal element (the hero object, or the person when no photo).",
      "- camera: camera angle + lens, e.g. 'low-angle wide shot, 24mm' or 'close-up, 85mm'.",
      "- lighting: lighting + colour-grading style.",
      "- emotion: the click-psychology emotion (shock, curiosity, greed, fear, awe, hope...).",
      sceneRule,
      "- palette: { bg1 (dark base), bg2 (vivid), text (usually #FFFFFF), accent (bright pop) } all as #RRGGBB hex, high-contrast and punchy.",
      "",
      'Return ONLY: {"designs":[{"style":"","template":"","headline":"","subText":"","badge":"","emoji":"","objects":"","subject":"","camera":"","lighting":"","emotion":"","scene":"","palette":{"bg1":"#RRGGBB","bg2":"#RRGGBB","text":"#RRGGBB","accent":"#RRGGBB"}}]}',
      "The designs array must have exactly " + DESIGNS_PER_CALL + " items.",
    ].join("\n");

    let concepts: any[] = [];
    try {
      const tRes = await cfRun(CF_ACCOUNT_ID, CF_API_TOKEN, TEXT_MODEL, {
        messages: [{ role: "system", content: sysT }, { role: "user", content: userT }],
        max_tokens: 1400,
        temperature: 0.7,
      });
      if (tRes.ok) {
        const tData = await tRes.json();
        const rawTxt = tData?.result?.response || "";
        const parsed = safeJson(rawTxt);
        const arr = parsed && Array.isArray(parsed.designs)
          ? parsed.designs
          : (Array.isArray(parsed) ? parsed : []);
        concepts = arr.map((d: any, i: number) => normConcept(d, i));
      } else {
        console.error("CF text error:", tRes.status, await tRes.text());
      }
    } catch (e) {
      console.error("CF text exception:", String(e));
    }

    if (!concepts.length) concepts = fallbackConcepts(inp);
    concepts = concepts.slice(0, DESIGNS_PER_CALL);
    while (concepts.length < DESIGNS_PER_CALL) {
      const fbs = fallbackConcepts(inp);
      concepts.push(fbs[concepts.length % fbs.length]);
    }
    concepts = concepts.map((c: any, i: number) => {
      if (inp.forceText) c.headline = inp.forceText.toUpperCase().slice(0, 42);
      if (!c.headline) c.headline = (inp.topic || "WATCH THIS").toUpperCase().slice(0, 22);
      c.template = TEMPLATES.indexOf(c.template) >= 0 ? c.template : TEMPLATES[i % TEMPLATES.length];
      return c;
    });

    const designs: any[] = [];
    for (const c of concepts) {
      let imageDataUrl = "";
      try {
        const iRes = await cfRun(CF_ACCOUNT_ID, CF_API_TOKEN, IMAGE_MODEL, {
          prompt: buildImagePrompt(c, inp),
          steps: 8,
          // CF REST model schema currently accepts prompt and steps; no seed.
        });
        if (iRes.ok) {
          const iData = await iRes.json();
          const b64 = iData?.result?.image || "";
          if (b64) imageDataUrl = "data:image/jpeg;base64," + b64;
        } else {
          console.error("CF image error:", iRes.status, await iRes.text());
        }
      } catch (e) {
        console.error("CF image exception:", String(e));
      }
      designs.push({
        style: c.style,
        template: c.template,
        headline: c.headline,
        subText: c.subText,
        badge: c.badge,
        emoji: c.emoji,
        palette: c.palette,
        imageDataUrl,
      });
    }

    if (!designs.some((d) => d.imageDataUrl)) {
      return json({ error: "AI image generation failed. Please try again in a moment.", detail: "no_image" }, 502);
    }

    const {data: committed,error: commitError}=await admin.rpc("ax_legacy_ai_finish",{p_user:uid,p_tool:TOOL_KEY,p_id:reservation.id,p_success:true,p_meta:{ provider: "cloudflare", textModel: TEXT_MODEL, imageModel: IMAGE_MODEL, topic: inp.topic, category: inp.category, vibe: inp.vibe, hasPhoto: inp.hasPhoto, count: designs.length }});
    if(commitError || committed!==true) return json({error:"AI usage could not be confirmed. Please retry later."},503);
    reservation=null;

    return json({
      designs,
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