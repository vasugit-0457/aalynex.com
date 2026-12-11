import { test } from 'node:test';
import { readFileSync } from 'node:fs';
const full=readFileSync(new URL('../js/creator.js',import.meta.url),'utf8');
const start=full.indexOf('const axPendingProjectDeletes'),end=full.indexOf('function cProjectEdit(pid)',start);
if(start<0||end<0)throw Error('Missing deletion helper');
const source=full.slice(start,end);

function fixture(opts={}) {
  let projects=[{id:'p1'},{id:'p2'}], attachments=[{projectId:'p1'},{projectId:'p2'}];
  const state={calls:[],filters:[],toasts:[],renders:0,projectWrites:0,attachmentWrites:0};
  const CU={id:'owner',role:opts.role||'creator'};
  const window={_accountSessionEpoch:1};
  const DB={projects:()=>projects,attachments:()=>attachments,saveProjects(v){projects=v;state.projectWrites++},saveAttachments(v){attachments=v;state.attachmentWrites++}};
  let respond=opts.respond||(()=>({data:{id:'p1'},error:null}));
  const query={delete(){state.calls.push('delete');return this},eq(k,v){state.filters.push([k,v]);return this},select(k){state.calls.push('select:'+k);return this},async maybeSingle(){return respond()}};
  const supaClient=opts.offline?null:{auth:{async getSession(){return {data:{session:{user:{id:opts.sessionId||'owner'}}}}}},from(t){state.calls.push(t);return query}};
  const fn=new Function('supaClient','CU','window','DB','showToast','cPage','document','activeManageProjectId',source+'\nreturn deleteProject;')(supaClient,CU,window,DB,(m,t)=>state.toasts.push([m,t]),()=>state.renders++,{querySelector:()=>null},'p1');
  return {fn,state,CU,window,DB};
}
function check(v,msg){if(!v)throw Error(msg);}
const cases=[
 ['success: one parent delete and confirmed local removal',async()=>{const f=fixture();await f.fn('p1');check(JSON.stringify(f.state.calls)==='["projects","delete","select:id"]','wrong delete sequence');check(JSON.stringify(f.state.filters)==='[["id","p1"],["creator_id","owner"]]','missing owner filter');check(f.DB.projects().length===1&&f.DB.projects()[0].id==='p2'&&f.DB.attachments().length===1&&f.DB.attachments()[0].projectId==='p2'&&f.state.renders===1,'local state');}],
 ['database error preserves projects and attachments',async()=>{const f=fixture({respond:()=>({error:{message:'FK conflict'}})});await f.fn('p1');check(f.state.projectWrites===0&&f.state.attachmentWrites===0&&f.state.toasts[0][1]==='err','failure mutates state');}],
 ['zero affected rows do not report success',async()=>{const f=fixture({respond:()=>({data:null,error:null})});await f.fn('p1');check(f.state.projectWrites===0&&f.state.attachmentWrites===0&&f.state.toasts[0][1]==='err','zero rows accepted');}],
 ['unexpected returned id rejected',async()=>{const f=fixture({respond:()=>({data:{id:'p2'}})});await f.fn('p1');check(f.state.projectWrites===0&&f.state.attachmentWrites===0,'wrong id accepted');}],
 ['network failure preserves both records',async()=>{const f=fixture({respond:()=>{throw Error('network')}});await f.fn('p1');check(f.state.projectWrites===0&&f.state.attachmentWrites===0&&f.state.toasts[0][1]==='err','network failure');}],
 ['offline and non-creator cannot delete locally',async()=>{for(const opts of [{offline:true},{role:'freelancer'},{sessionId:'different'}]){const f=fixture(opts);await f.fn('p1');check(f.state.calls.length===0&&f.state.projectWrites===0&&f.state.attachmentWrites===0,'unauthorized request');}}],
 ['account change discards late result',async()=>{let resolve;const f=fixture({respond:()=>new Promise(r=>resolve=r)});const p=f.fn('p1');await Promise.resolve();f.window._accountSessionEpoch++;resolve({data:{id:'p1'}});await p;check(f.state.projectWrites===0&&f.state.attachmentWrites===0&&f.state.toasts.length===0,'stale response');}],
 ['duplicate request suppressed and failed attempt can retry',async()=>{let resolve,n=0;const f=fixture({respond:()=>++n===1?new Promise(r=>resolve=r):({data:{id:'p1'}})});const p=f.fn('p1');await Promise.resolve();await f.fn('p1');check(n===1,'duplicate request');resolve({error:{message:'retry'}});await p;await f.fn('p1');check(n===2&&f.state.projectWrites===1&&f.state.attachmentWrites===1,'retry not allowed');}]
];

for(const [name,fn] of cases)test(name,fn);
