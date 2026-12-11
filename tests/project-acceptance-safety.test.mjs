import {test} from 'node:test';
import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../js/freelancer.js',import.meta.url),'utf8');
const source=s.slice(s.indexOf('function axIsFreelancerRequest'),s.indexOf('let axMarketChannel'))+'\nconst axAcceptingProjects = new Set();\n'+s.slice(s.indexOf('async function acceptProject(id)'),s.indexOf('function viewProject(id)'));

function fixture(opts={}) {
 const CU={id:'editor',role:opts.role||'freelancer'},window={_accountSessionEpoch:1};
 let projects=[{id:'p1',creatorId:'creator',freelancerId:null,status:'open',openMarket:!!opts.market,marketReady:true,invited_freelancers:['editor']}];
 const row={id:'p1',creator_id:'creator',freelancer_id:'editor',status:'ongoing',title:'Title',budget:100,deadline:'2099-01-01',content_type:'Reel'};
 const state={mutations:0,reads:0,emails:0,refreshes:0,renders:[],toasts:[],filters:[],writes:0};
 const DB={projects:()=>projects,saveProjects:v=>{projects=v;state.writes++}};
 const client=opts.offline?null:{auth:{getSession:async()=>({data:{session:{user:{id:opts.session||'editor'}}}})},async rpc(name,args){state.mutations++;check(name==='ax_claim_open_market_project'&&args.p_project_id==='p1','rpc');return opts.mutate?opts.mutate(row,window):{data:true};},from(table){check(table==='projects','table');let update=false;const q={update(v){update=true;check(v.freelancer_id==='editor'&&v.status==='ongoing','assignment');return q},eq(k,v){state.filters.push([k,v]);return q},is(k,v){state.filters.push([k,v]);return q},or(v){state.filters.push(['or',v]);return q},contains(k,v){state.filters.push([k,v]);return q},select(){return q},async maybeSingle(){if(update){state.mutations++;return opts.mutate?opts.mutate(row,window):{data:row}}state.reads++;return opts.read?opts.read(row,window):{data:row}}};return q}};
 const fn=new Function('DB','CU','window','supaClient','showToast','axRefreshOpenMarketRequests','sendAcceptanceNotificationEmail','renderF',source+'\nreturn acceptProject;')(DB,CU,window,client,(m,t)=>state.toasts.push([m,t]),async()=>{state.refreshes++;if(opts.refreshError)throw Error('refresh')},()=>{state.emails++;if(opts.emailError)throw Error('email')},p=>state.renders.push(p));
 return {fn,DB,CU,window,state};
}
function check(v,msg){if(!v)throw Error(msg)}
const ok=f=>f.state.toasts.some(x=>x[1]==='ok');
const cases=[
 ['private invitation confirmed and scoped',async()=>{const f=fixture();await f.fn('p1');check(ok(f)&&f.state.emails===1&&f.DB.projects()[0].freelancerId==='editor'&&f.state.renders.includes('ongoing'),'private');check(f.state.filters.some(x=>x[0]==='invited_freelancers'&&x[1][0]==='editor')&&f.state.filters.some(x=>x[0]==='or'),'scope');}],
 ['market uses atomic RPC then confirmed row',async()=>{const f=fixture({market:true});await f.fn('p1');check(ok(f)&&f.state.mutations===1&&f.state.reads===1&&f.state.emails===1,'market');}],
 ['offline, wrong role and mismatched session blocked',async()=>{for(const opts of [{offline:true},{role:'creator'},{session:'other'}]){const f=fixture(opts);await f.fn('p1');check(!ok(f)&&f.state.mutations===0&&f.state.writes===0,'auth');}}],
 ['lost private or market response recovers without duplicate email',async()=>{for(const market of [false,true]){const f=fixture({market,mutate:()=>{throw Error('network')}});await f.fn('p1');check(ok(f)&&f.state.emails===0&&f.state.mutations===1&&f.state.writes===1,'recover');}}],
 ['zero rows or false claim hidden project is not success or assumed taken',async()=>{for(const market of [false,true]){const f=fixture({market,mutate:()=>({data:market?false:null}),read:()=>({data:null})});await f.fn('p1');check(!ok(f)&&f.state.writes===0&&f.state.emails===0&&f.state.toasts[0][0].includes('eligibility'),'false');}}],
 ['permission and explicit premium failure messages',async()=>{for(const message of ['permission denied','Verified Premium is required']){const f=fixture({mutate:()=>({error:{code:'42501',message}}),read:()=>({data:null})});await f.fn('p1');check(!ok(f)&&f.state.toasts[0][0].includes(message.includes('Premium')?'Premium':'permitted'),'error message');}}],
 ['visible other assignee reports taken without mutation',async()=>{const f=fixture({market:true,mutate:()=>({data:false}),read:row=>({data:{...row,freelancer_id:'other'}})});await f.fn('p1');check(!ok(f)&&f.state.writes===0&&f.state.toasts[0][0].includes('already been accepted'),'taken');}],
 ['network and read failure permits retry',async()=>{let fail=true;const f=fixture({mutate:row=>{if(fail)throw Error('network');return {data:row}},read:()=>{throw Error('network')}});await f.fn('p1');check(!ok(f)&&f.state.writes===0,'first');fail=false;await f.fn('p1');check(ok(f)&&f.state.mutations===2,'retry');}],
 ['confirmed market claim survives read failure',async()=>{const f=fixture({market:true,read:()=>{throw Error('network')}});await f.fn('p1');check(ok(f)&&f.state.writes===1&&f.state.emails===0,'confirmed claim');}],
 ['stale account result ignored',async()=>{const f=fixture({mutate:(row,w)=>{w._accountSessionEpoch++;return {data:row}}});await f.fn('p1');check(!ok(f)&&f.state.writes===0&&f.state.emails===0&&f.state.renders.length===0,'stale');}],
 ['duplicate requests suppressed and already assigned read-only recovery',async()=>{let resolve;const f=fixture({mutate:()=>new Promise(r=>resolve=r)});const pending=f.fn('p1');await Promise.resolve();await f.fn('p1');check(f.state.mutations===1,'duplicate');resolve({data:{id:'p1',creator_id:'creator',freelancer_id:'editor',status:'ongoing'}});await pending;await f.fn('p1');check(f.state.mutations===1&&f.state.emails===1,'already assigned');}],
 ['refresh or notification failure does not undo confirmed claim',async()=>{const f=fixture({refreshError:true,emailError:true});await f.fn('p1');check(ok(f)&&f.state.writes===1&&f.state.renders.includes('ongoing'),'post-confirm failure');}]
];

for(const [name,fn] of cases)test(name,fn);
