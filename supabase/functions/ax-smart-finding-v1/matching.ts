/** Aalynex Smart Finding V1: pure, deterministic, evidence-based matching. */
export type ProjectNeed = {title:string;description:string;contentType:string;budget:number;deadline:string;service:'standard'|'managed'};
export type EditorCandidate = {id:string;name?:string|null;profession?:string|null;skills?:string[]|null;specialization?:string|null;experience?:unknown;portfolio_links?:unknown;min_price_reel?:number|null;min_price_longform?:number|null};
export type Analysis = {skills:string[];categories:string[];style:string[]};
export type EditorMatch = {id:string;score:number;label:string;reasons:string[]};

// Controlled, transparent vocabulary; no scraped profile text or guessed skills.
const concepts:Record<string,string[]> = {
 'gaming':['gaming','gameplay','esports','gaming edit','game edit'],
 'youtube':['youtube','longform','long form','vlog','vlogging','youtube video'],
 'reels':['reel','reels','shorts','short form','shortform','tiktok','instagram'],
 'subtitles':['subtitle','subtitles','caption','captions','text overlay'],
 'motion graphics':['motion graphic','motion graphics','animation','after effects','vfx'],
 'cinematic':['cinematic','cinema','film look','color grading','colour grading'],
 'memes':['meme','memes','funny edits','humour','humor'],
 'podcast':['podcast','interview','talk show'],
 'sound design':['sound effect','sound effects','sfx','sound design','audio mix'],
 'documentary':['documentary','documentaries','storytelling'],
 'brand':['brand video','branding','advertisement','commercial','promo'],
 'finance':['finance','financial','stock market','business finance'],
 'education':['education','educational','tutorial','explainer'],
 'transitions':['transition','transitions','smooth cuts'],
 'wedding':['wedding','marriage video'],
 'premiere pro':['premiere pro','adobe premiere'],
 'davinci resolve':['davinci','resolve'],
 'capcut':['capcut'],
 'final cut':['final cut'],
};
export const allowedConcepts=Object.keys(concepts);
const normal=(v:unknown)=>String(v??'').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu,' ').replace(/\s+/g,' ').trim();
function containsPhrase(text:string, phrase:string){return (' '+text+' ').includes(' '+normal(phrase)+' ');}
export function extractTerms(text:string):string[]{
 const haystack=normal(text);
 return allowedConcepts.filter(concept=>concepts[concept].some(term=>containsPhrase(haystack,term)));
}
const cleanStrings=(a:unknown)=>Array.isArray(a)?a.filter(x=>typeof x==='string').map(x=>normal(x).slice(0,45)).filter(Boolean).slice(0,10):[];
export function validateAnalysis(value:unknown):Analysis|null{
 if(!value||typeof value!=='object')return null;
 const o=value as Record<string,unknown>;
 const norm=(v:unknown)=>cleanStrings(v).filter(x=>allowedConcepts.includes(x));
 const out={skills:norm(o.skills),categories:norm(o.categories),style:norm(o.style)};
 return out.skills.length+out.categories.length+out.style.length?out:null;
}
export function fallbackAnalysis(p:ProjectNeed):Analysis{
 const text=`${p.title} ${p.description} ${p.contentType}`;
 const matches=extractTerms(text);
 const fromType=extractTerms(p.contentType);
 return {skills:matches,categories:fromType,style:matches.filter(x=>['cinematic','memes','motion graphics','transitions','sound design'].includes(x))};
}
export function rankEditors(project:ProjectNeed,analysis:Analysis,editors:EditorCandidate[]):EditorMatch[]{
 const extracted=new Set([...analysis.skills,...analysis.categories,...analysis.style,...fallbackAnalysis(project).skills]);
 const expected=[...extracted];
 if(!expected.length)return [];
 const shortForm=/reel|short|instagram/i.test(project.contentType);
 const candidates:EditorMatch[]=[];
 for(const p of editors){
  if(typeof p.id!=='string'||!p.id)continue;
  const skills=Array.isArray(p.skills)?p.skills.filter(x=>typeof x==='string'):[];
  const text=normal([p.profession,p.specialization,...skills].join(' '));
  const proven=new Set(extractTerms(text));
  // Evidence must come from editor-provided skills/profession/specialization.
  // A portfolio URL is never treated as proof of the *content* of a portfolio.
  const matched=expected.filter(term=>proven.has(term));
  if(!matched.length)continue;
  const matchScore=matched.reduce((score,term)=>score+(['gaming','youtube','reels','podcast','brand','documentary'].includes(term)?22:14),0);
  const price=shortForm?p.min_price_reel:p.min_price_longform;
  const priceKnown=typeof price==='number'&&Number.isFinite(price)&&price>0;
  const fitsBudget=priceKnown&&project.budget>0&&price!<=project.budget;
  const pricePenalty=priceKnown&&!fitsBudget?-32:0;
  // Do NOT award unverified price, experience, portfolio-quality or availability points.
  const score=Math.min(100,Math.max(0,matchScore+(fitsBudget?7:0)+pricePenalty));
  if(score<=0)continue;
  const reasons=matched.slice(0,3).map(v=>`Profile lists ${v}`);
  if(fitsBudget)reasons.push('Listed minimum price fits budget');
  const label=matched.length>=3?'Strong skill match':matched.length===2?'Good skill match':'Relevant skill';
  candidates.push({id:p.id,score,label,reasons});
 }
 return candidates.sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id)).slice(0,3);
}
