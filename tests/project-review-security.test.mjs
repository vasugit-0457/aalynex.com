import {test} from 'node:test';
import {readFileSync} from 'node:fs';
const src=readFileSync(new URL('../js/creator.js',import.meta.url),'utf8');
const source=src.slice(src.indexOf('const axReviewInFlight'),src.indexOf('function cRate()'))+'\n'+src.slice(src.indexOf('async function saveRating(pid)'),src.indexOf('function cProfile()'));

const creator='creator',editor='editor',pid='project';
const check=(v,m)=>{if(!v)throw Error(m)};
function fixture(opts={}){
 const CU={id:creator,role:'creator'},window={_accountSessionEpoch:1},state={writes:0,reads:0,proofs:0,localWrites:0,toasts:[],renders:[],filters:[]};
 let projects=[{id:pid,creatorId:creator,freelancerId:editor,status:'completed',paid:true,rating:0,review:'',...opts.project}];
 let row={id:pid,creator_id:creator,freelancer_id:editor,status:'completed',paid:true,rating:0,review:''};
 const DB={projects:()=>projects,saveProjects:v=>{projects=v;state.localWrites++}};
 const fields={'review-text':{value:'Great'},'rev-project':{value:'Great'},'sr-project':{querySelectorAll:()=>Array(5).fill({})}};
 const document={getElementById:id=>fields[id]||null,querySelectorAll:()=>Array(5).fill({})};
 const client={auth:{getSession:async()=>({data:{session:{user:{id:opts.session||creator}}}})},functions:{invoke:async(name,{body})=>{state.proofs++;check(name==='project-media-v2'&&body.projectId===pid,'proof scope');if(opts.proofWait)await opts.proofWait;if(opts.switchAtProof)window._accountSessionEpoch++;return {data:{projectId:pid,paid:true,verified:true,paymentHeld:false,...opts.proof}}}},from(table){
  let values,filters={};const q={update(v){values=v;return q},eq(k,v){filters[k]=v;return q},select(){return q},async maybeSingle(){
   check(table==='projects'&&filters.id===pid&&filters.creator_id===creator&&filters.freelancer_id===editor,'scoped query');
   if(!values){state.reads++;return {data:row};}
   state.writes++;state.filters.push(filters);check(filters.status==='completed'&&filters.paid===true,'write eligibility');
   if(opts.switchAtWrite)window._accountSessionEpoch++;
   if(opts.denied)return {error:{message:'denied'}};
   if(opts.zero)return {data:null};
   if(opts.wrong)return {data:{...row,rating:values.rating,review:'wrong'}};
   row={...row,...values};
   if(opts.lost)throw Error('network');
   return {data:row};
  }};return q;}};
 const api=new Function('CU','window','DB','document','supaClient','showToast','activeManageProjectId','currentCreatorPage','wfStep','renderC',source+'\nreturn {axSubmitProjectReview,submitReview,saveRating};')(CU,window,DB,document,opts.offline?null:client,(m,t)=>state.toasts.push([m,t]),pid,'rate',7,x=>state.renders.push(x));
 return {...api,state,DB,CU,window,fields};
}
const success=f=>f.state.toasts.some(x=>x[1]==='ok');
const run=f=>f.axSubmitProjectReview(pid,5,'Great');
const cases=[
 ['confirmed review saves exact returned values',async()=>{const f=fixture();check(await run(f)&&success(f)&&f.state.writes===1&&f.state.localWrites===1&&f.DB.projects()[0].rating===5,'confirmed')}],
 ['both legacy and ratings page use shared confirmed submission',async()=>{for(const method of ['submitReview','saveRating']){const f=fixture();await f[method](pid);check(success(f)&&f.state.proofs===1&&f.state.writes===1&&f.state.renders.length===1,'wrapper '+method)}}],
 ['invalid rating blocked before network',async()=>{const f=fixture();for(const value of [0,-1,6,1.5,NaN])check(!await f.axSubmitProjectReview(pid,value,'Great'),'invalid');check(!f.state.proofs&&!f.state.writes,'network')}],
 ['unpaid unassigned other owner or incomplete blocked',async()=>{for(const project of [{paid:false},{freelancerId:null},{creatorId:editor},{status:'ongoing'}]){const f=fixture({project});check(!await run(f)&&!f.state.proofs&&!f.state.localWrites,'eligibility')}}],
 ['wrong session and offline blocked',async()=>{for(const opts of [{session:editor},{offline:true}]){const f=fixture(opts);check(!await run(f)&&!f.state.writes&&!f.state.localWrites,'session')}}],
 ['invalid held or wrong project proof blocks write',async()=>{for(const proof of [{verified:false},{paid:false},{paymentHeld:true},{projectId:'other'}]){const f=fixture({proof});check(!await run(f)&&!f.state.writes&&!f.state.localWrites,'proof')}}],
 ['zero rows denial and wrong returned row never report success',async()=>{for(const opts of [{zero:true},{denied:true},{wrong:true}]){const f=fixture(opts);check(!await run(f)&&!success(f)&&f.state.reads===1&&!f.state.localWrites&&f.DB.projects()[0].rating===0,'failure')}}],
 ['lost response recovered by exact server read-back',async()=>{const f=fixture({lost:true});check(await run(f)&&f.state.writes===1&&f.state.reads===1&&f.state.localWrites===1,'recovery')}],
 ['account switch before or after write prevents local mutation',async()=>{for(const opts of [{switchAtProof:true},{switchAtWrite:true}]){const f=fixture(opts);check(!await run(f)&&!success(f)&&!f.state.localWrites,'switch')}}],
 ['double submission prevented while proof pending',async()=>{let release;const proofWait=new Promise(r=>release=r);const f=fixture({proofWait});const first=run(f);check(!await run(f),'duplicate');release();check(await first&&f.state.proofs===1&&f.state.writes===1,'single write')}],
 ['navigation away avoids rerendering stale review form',async()=>{let release;const f=fixture({proofWait:new Promise(r=>release=r)});const pending=f.saveRating(pid);delete f.fields['rev-project'];release();await pending;check(success(f)&&!f.state.renders.length,'stale form')}]
];
for(const [name,fn] of cases)test(name,fn);
