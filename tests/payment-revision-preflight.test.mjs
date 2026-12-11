import {test} from 'node:test';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../js/'+p,import.meta.url),'utf8');
const p=read('payments.js'),cjs=read('chat.js');
const source=read('ax-delivery-revisions.js')+'\n'+p.slice(0,p.indexOf('// Deep link'))+'\n'+cjs.slice(cjs.indexOf('async function axPayInChat('),cjs.indexOf('function triggerApproveAndPay('));

const creator='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',editor='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',pid='p_1';
const id=n=>String(n).padStart(8,'0')+'-1111-4111-8111-111111111111';
const msg=(n,kind,preview)=>({id:id(n),sender_id:editor,receiver_id:creator,text:kind==='preview'?'Project Preview: Title':'Final Delivery [AXPV:'+preview+']',file_url:'users/'+editor+'/projects/'+pid+'/'+kind+'/'+n+'.webm',created_at:new Date(1700000000000+n*1000).toISOString()});
const a=msg(1,'preview'),b=msg(2,'final',a.id),c=msg(3,'preview'),d=msg(4,'final',c.id);
const local=r=>({id:r.id,from:r.sender_id,text:r.text,file_url:r.file_url,time:Date.parse(r.created_at)});
function check(v,m){if(!v)throw Error(m)}
function fixture(opts={}){
 const p={id:pid,creatorId:creator,freelancerId:editor,status:'ongoing',editedUploaded:true,title:'Title'};
 const CU={id:creator,role:'creator'},state={calls:[],queries:[],opened:0,toasts:[],synced:0,orders:0,reads:0};
 let rows=opts.rows||[a,b];
 const DB={projects:()=>[p],messages:()=>({[[creator,editor].sort().join('_')]:[a,b].map(local)})};
 const window={_accountSessionEpoch:1,Razorpay:function(config){state.checkout=config;this.on=()=>{};this.open=()=>state.opened++}};
 const server={id:pid,creator_id:creator,freelancer_id:editor,status:'ongoing',edited_uploaded:true,paid:false,...opts.project};
 const supaClient={auth:{getSession:async()=>({data:{session:{user:{id:creator}}}})},from(table){
  const filters={};const q={select(){return q},eq(k,v){filters[k]=v;return q},like(k,v){filters[k]=v;return q},order(){return q},
   async maybeSingle(){check(table==='projects'&&filters.creator_id===creator&&filters.id===pid,'project scope');return {data:server}},
   async range(start,end){state.reads++;state.queries.push({filters,start,end});if(opts.readError)return {error:{message:'network'}};
    if(opts.switchDuringRead)window._accountSessionEpoch++;
    return {data:rows.slice(start,end+1)}}};return q;
 },functions:{invoke:async(name,{body})=>{state.calls.push(name);check(body.projectId===pid,'wrong checkout project');if(name==='project-media-v2')return {data:{projectId:pid,paid:!!opts.paid,verified:!!opts.paid,downloadUnlocked:!!opts.paid}};
 if(name==='project-recover-v2')return {data:{project_id:pid,status:opts.recovery||'no_managed_checkout'}};
 if(name==='project-billing-readiness-v1')return {data:{projectId:pid,canStartCheckout:true}};
 if(name==='project-order-v2'){state.orders++;check(body.revision?.finalId===b.id&&body.revision?.previewId===a.id&&body.revision?.finalKey===b.file_url&&body.revision?.previewKey===a.file_url,'exact request');if(opts.newDuringOrder)rows=[a,b,c,d];return {data:{project_id:pid,id:'order_test',key_id:'rzp_live_mock',amount:10300,currency:'INR',revision:opts.noBinding?null:opts.wrongBinding?{...body.revision,finalKey:'different'}:body.revision}};}
 throw Error('Unexpected provider call');}}};
 const document={querySelectorAll:()=>[],querySelector:()=>null};
 const args=['CU','DB','window','document','supaClient','activeManageProjectId','showToast','syncFromSupabase','renderC','wfStep','currentChatUserId','axCheckVerifiedChatPayment','axBillingReady','axBillingKey','axRefreshBillingStatus'];
 const api=new Function(...args,source+'\nreturn {completePayment,axPayInChat,axCheckoutRevisionSnapshot,axVerifyCheckoutRevision,snapshot:()=>axCheckoutRevisionSnapshot(axDeliveryRevision.latest([a,b].map(local),DB.projects()[0]))};'.replace("snapshot:()=>axCheckoutRevisionSnapshot(axDeliveryRevision.latest([a,b].map(local),DB.projects()[0]))","snapshot:()=>axCheckoutRevisionSnapshot(axDeliveryRevision.latest(Object.values(DB.messages())[0],DB.projects()[0]))"))(CU,DB,window,document,supaClient,pid,(m,t)=>state.toasts.push([m,t]),async()=>state.synced++,()=>{},0,editor,async()=>{if(opts.switchBeforeCheckout)window._accountSessionEpoch++;return {paid:false,verified:false,unlocked:false}},new Map([[pid,{canStartCheckout:true}]]),x=>x,async()=>{});
 return {...api,state,p,window};
}
const cases=[
 ['matching current pair allows exactly one checkout',async()=>{const f=fixture();await f.completePayment();check(f.state.orders===1&&f.state.opened===1&&f.state.reads===2,'checkout');check(f.state.queries.every(x=>x.filters.sender_id===editor&&x.filters.receiver_id===creator&&x.filters.file_url.includes('p\\_1/')),'scope');}],
 ['stale local revision blocks provider order',async()=>{const f=fixture({rows:[a,b,c,d]});await f.completePayment();check(f.state.orders===0&&f.state.opened===0,'stale');}],
 ['new pending preview blocks checkout',async()=>{const f=fixture({rows:[a,b,c]});await f.completePayment();check(f.state.orders===0,'pending');}],
 ['changed file key blocks same-ID revision',async()=>{const f=fixture({rows:[a,{...b,file_url:b.file_url.replace('2.webm','changed.webm')}]});await f.completePayment();check(!f.state.orders,'key changed');}],
 ['new revision during order preparation prevents opening',async()=>{const f=fixture({newDuringOrder:true});await f.completePayment();check(f.state.orders===1&&f.state.opened===0,'second check');}],
 ['network failure and stale account prevent order',async()=>{for(const opts of [{readError:true},{switchDuringRead:true}]){const f=fixture(opts);await f.completePayment();check(!f.state.orders&&!f.state.opened,'fail closed');}}],
 ['unconfirmed or reassigned project cannot start payment',async()=>{for(const project of [{edited_uploaded:false},{freelancer_id:creator},{status:'cancelled'}]){const f=fixture({project});await f.completePayment();check(!f.state.orders,'project state');}}],
 ['existing paid project remains available without matching history',async()=>{const f=fixture({paid:true,rows:[]});await f.completePayment();check(!f.state.orders&&!f.state.reads&&f.state.toasts.some(x=>x[0].includes('already verified')),'paid recovery');}],
 ['verified recovery runs before revision preflight',async()=>{const f=fixture({recovery:'verified',rows:[]});await f.completePayment();check(f.state.synced===1&&!f.state.orders&&!f.state.reads,'recovered payment');}],
 ['chat click preserves exact revision and rejects stale card',async()=>{const f=fixture();await f.axPayInChat(pid,b.id);check(f.state.opened===1,'chat');const x=fixture();await x.axPayInChat(pid,id(99));check(!x.state.orders,'old click');}],
 ['account switch during chat proof stops checkout',async()=>{const f=fixture({switchBeforeCheckout:true});await f.axPayInChat(pid,b.id);check(!f.state.calls.length&&!f.state.orders,'switch');}],
 ['bounded history refuses a saturated response',async()=>{const many=Array.from({length:2000},(_,i)=>({...a,id:id(i+100),file_url:a.file_url.replace('/preview/','/chat/')}));const f=fixture({rows:many});await f.completePayment();check(f.state.reads===10&&!f.state.orders,'bounded');}]
];

cases.push(['missing or mismatched server binding blocks Razorpay',async()=>{for(const opts of [{noBinding:true},{wrongBinding:true}]){const f=fixture(opts);await f.completePayment();check(f.state.orders===1&&!f.state.opened,'server mismatch');}}]);
for(const [name,fn] of cases)test(name,fn);
