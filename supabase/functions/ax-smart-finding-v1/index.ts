/** Aalynex Smart Finding — isolated read-only recommendations; does not touch projects/payments. */
import { createClient } from 'npm:@supabase/supabase-js@2.58.0';
import {allowedConcepts,fallbackAnalysis,rankEditors,validateAnalysis,type ProjectNeed,type Analysis,type EditorCandidate} from './matching.ts';
const CORS={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS'};
const respond=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8',...CORS}});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const toString=(v:unknown,max:number)=>typeof v==='string'?v.trim().slice(0,max):'';
function validProject(v:unknown):ProjectNeed|null{
 if(!v||typeof v!=='object')return null;
 const x=v as Record<string,unknown>;
 const title=toString(x.title,140),description=toString(x.description,2500),contentType=toString(x.contentType,80),deadline=toString(x.deadline,20),budget=Number(x.budget);
 if(title.length<3||!['standard','managed'].includes(String(x.service))||!Number.isFinite(budget)||budget<1||budget>100000000||!contentType)return null;
 return {title,description,contentType,deadline,budget,service:x.service as ProjectNeed['service']};
}
async function fingerprint(input:ProjectNeed){
 const serial=JSON.stringify({version:2,title:input.title.toLowerCase(),description:input.description.toLowerCase(),contentType:input.contentType.toLowerCase(),budget:input.budget,deadline:input.deadline,service:input.service});
 const dig=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(serial));return [...new Uint8Array(dig)].map(v=>v.toString(16).padStart(2,'0')).join('');
}
async function geminiAnalyze(project:ProjectNeed):Promise<Analysis|null>{
 const key=Deno.env.get('GEMINI_API_KEY')?.trim();if(!key)return null;
 const model=Deno.env.get('SMART_FINDING_MODEL')?.trim()||'gemini-3.5-flash-lite';
 if(!/^gemini-[a-z0-9.\-]+$/.test(model))return null;
 const prompt=`You extract editing skills for a video-editor recommendation feature. Return ONLY concepts from this allowed list: ${allowedConcepts.join(', ')}. Don't guess unmentioned skills. Extract skills, categories and style arrays. Project title: ${project.title}\nProject type: ${project.contentType}\nDescription: ${project.description}`;
 try {
  const r=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,{
   method:'POST',headers:{'content-type':'application/json','x-goog-api-key':key},signal:AbortSignal.timeout(9000),
   body:JSON.stringify({contents:[{role:'user',parts:[{text:prompt}]}],generationConfig:{responseMimeType:'application/json',maxOutputTokens:350,responseSchema:{type:'OBJECT',properties:{skills:{type:'ARRAY',items:{type:'STRING'}},categories:{type:'ARRAY',items:{type:'STRING'}},style:{type:'ARRAY',items:{type:'STRING'}}},required:['skills','categories','style']}}})
  });
  if(!r.ok)return null;
  const data=await r.json();const text=data?.candidates?.[0]?.content?.parts?.map((p:{text?:string})=>p.text||'').join('')||'';
  return validateAnalysis(JSON.parse(text));
 }catch{return null;}
}
Deno.serve(async(req:Request)=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:CORS});
 if(req.method!=='POST')return respond({error:'Method not allowed'},405);
 // sb_publishable_ keys cannot pass legacy JWT gateway checks; verify the user token here.
 const auth=req.headers.get('authorization')||'';const token=auth.startsWith('Bearer ')?auth.slice(7):'';
 if(!token||token.length>5000)return respond({error:'Sign in to use Smart Finding'},401);
 const url=Deno.env.get('SUPABASE_URL')||'', key=Deno.env.get('SUPABASE_ANON_KEY')||'';
 if(!url||!key)return respond({error:'Server configuration unavailable'},503);
 const db=createClient(url,key,{global:{headers:{Authorization:auth}},auth:{persistSession:false,autoRefreshToken:false}});
 const {data:{user},error:userError}=await db.auth.getUser(token);
 if(userError||!user)return respond({error:'Session expired; sign in again'},401);
 let body:unknown;
 try{const raw=await req.text();if(raw.length>32768)return respond({error:'Request too large'},413);body=JSON.parse(raw);}catch{return respond({error:'Invalid request body'},400);}
 const reqObj=body&&typeof body==='object'?body as Record<string,unknown>:{};
 const project=validProject(reqObj.project);
 const ids=Array.isArray(reqObj.editorIds)?[...new Set(reqObj.editorIds.filter((id:unknown)=>typeof id==='string'&&uuid.test(id)))].slice(0,150):[];
 if(!project||ids.length===0)return respond({error:'Project details and eligible editor IDs are required'},400);
 const {data:me,error:profileError}=await db.from('profiles').select('role').eq('id',user.id).maybeSingle();
 if(profileError||me?.role!=='creator')return respond({error:'Creator account required'},403);
 const serviceKey=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'';
 if(!serviceKey)return respond({error:'Editor eligibility unavailable'},503);
 const server=createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
 const [managed,profiles,blocks,incomingBlocks]=await Promise.all([
  db.from('managed_editors').select('freelancer_id').in('freelancer_id',ids),
  db.from('profiles').select('id,profession,skills,specialization,min_price_reel,min_price_longform').eq('role','freelancer').in('id',ids).limit(150),
  db.from('axv10_user_blocks').select('blocked_id').eq('blocker_id',user.id).in('blocked_id',ids),
  server.from('axv10_user_blocks').select('blocker_id').eq('blocked_id',user.id).in('blocker_id',ids),
 ]);
 if(managed.error||profiles.error||blocks.error||incomingBlocks.error)return respond({error:'Editor eligibility could not be verified. Use the regular editor list.'},503);
 const managedIds=new Set((managed.data||[]).map(x=>String(x.freelancer_id)));
 const excluded=new Set([user.id,...(blocks.data||[]).map(x=>String(x.blocked_id)),...(incomingBlocks.data||[]).map(x=>String(x.blocker_id))]);
 const eligible=(profiles.data||[]).filter(p=>!excluded.has(p.id)&&(project.service==='managed'?managedIds.has(p.id):!managedIds.has(p.id))) as EditorCandidate[];
 if(!eligible.length)return respond({matches:[],mode:'rules',message:'No eligible editor profiles available'});
 let analysis=fallbackAnalysis(project),mode:'gemini'|'rules'='rules';
 const hash=await fingerprint(project);
 // A small authenticated per-user cache reduces wasted Gemini calls; no PII or raw brief stored.
 const cached=await server.from('ax_smart_finding_cache_v1').select('analysis,created_at').eq('user_id',user.id).eq('fingerprint',hash).maybeSingle();
 if(!cached.error){
  const fresh=cached.data&&Date.now()-Date.parse(cached.data.created_at)<12*60*60*1000;
  const saved=fresh?validateAnalysis(cached.data?.analysis):null;
  if(saved){analysis=saved;mode='gemini';}
  else if(Deno.env.get('GEMINI_API_KEY')){
   const {data:reserved,error:reserveError}=await server.rpc('ax_smart_finding_reserve_v2',{p_user:user.id});
   if(!reserveError&&reserved===true){
    const ai=await geminiAnalyze(project);
    if(ai){analysis=ai;mode='gemini';
     // Store only normalized tags, not project description or provider secrets.
     await server.from('ax_smart_finding_cache_v1').upsert({user_id:user.id,fingerprint:hash,analysis:ai,created_at:new Date().toISOString()},{onConflict:'user_id,fingerprint'});
    }
   }
  }
 }
 return respond({matches:rankEditors(project,analysis,eligible),mode,message:mode==='gemini'?'AI-assisted matching':'Skills-based suggestions'});
});
