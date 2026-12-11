import {test} from 'node:test';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../supabase/functions/project-order-v2/index.ts',import.meta.url),'utf8').replace(/^import .*;\r?\n/gm,'').replace('(req:Request)','(req)').replace('let h:Headers|undefined;','let h;');

const rev={previewId:'preview-id',finalId:'final-id',previewKey:'preview-key',finalKey:'final-key'};
const assert=(v,m)=>{if(!v)throw Error(m)};
function fixture(opts={}){
 let handler;const trace=[];
 const user={id:'creator'};
 const i={id:'intent',project_id:'project',creator_id:'creator',is_new:!opts.reuse,state:'ready',provider_order_id:'order_existing',amount_paise:10000,currency:'INR',receipt:'receipt',ax_preview_message_id:rev.previewId,ax_final_message_id:rev.finalId,ax_preview_file_key:rev.previewKey,ax_final_file_key:rev.finalKey};
 const admin={from(table){const q={select(){return q},eq(){return q},async maybeSingle(){return table==='projects'?{data:{id:'project',creator_id:opts.other?'other':user.id}}:{data:{enabled:true,review_reference:opts.demo?'test-only':'live'}}}};return q;},async rpc(name,args){trace.push([name,args]);if(name==='ax_prepare_reviewed_project_order')return opts.mismatch?{error:{code:'22023'}}:{data:{...i}};if(name==='ax_attach_project_order')return {};throw Error('unexpected RPC')}};
 const Deno={env:{get:k=>k==='PROJECT_PAYMENTS_ENABLED'?'true':k==='PROJECT_PAYMENT_MODE'?(opts.testMode?'test':'live'):null},serve:f=>handler=f};
 const razorpay=async(...args)=>{trace.push(['provider',args]);return {id:args[0]==='orders'?'order_new':'order_existing',status:'created',amount_paid:0}};
 new Function('Deno','requestJson','cors','reply','context','env','razorpay','providerKeys','failure','assertOrder','recoverIntent',source)(Deno,async()=>({projectId:'project',revision:rev}),()=>({}),(h,data,status=200)=>({data,status}),async()=>({user,admin}),()=>{},razorpay,()=>({id:'rzp_live_mock'}),(h,e)=>({status:503,error:e.message}),()=>{},async()=>{trace.push(['recover']);return {status:opts.recovery||'unpaid'}});
 return {trace,run:()=>handler({method:'POST'})};
}
const cases=[
 ['matching revision uses reviewed RPC before provider and returns snapshot',async()=>{const f=fixture();const r=await f.run();assert(r.status===200&&r.data.id==='order_new'&&JSON.stringify(r.data.revision)===JSON.stringify(rev),'response');assert(f.trace[0][0]==='ax_prepare_reviewed_project_order'&&f.trace[0][1].p_revision===rev&&f.trace[1][0]==='provider'&&f.trace[2][0]==='ax_attach_project_order','ordering')}],
 ['revision mismatch creates no provider order or binding',async()=>{const f=fixture({mismatch:true});const r=await f.run();assert(r.status===422&&f.trace.length===1,'mismatch')}],
 ['matching existing order is reconciled before reuse',async()=>{const f=fixture({reuse:true});const r=await f.run();assert(r.status===200&&r.data.id==='order_existing'&&f.trace[1][0]==='recover'&&f.trace[2][1][0]==='orders/order_existing','reuse')}],
 ['existing order needing review never starts a provider order',async()=>{const f=fixture({reuse:true,recovery:'held'});const r=await f.run();assert(r.status===409&&!f.trace.some(x=>x[0]==='provider'),'review')}],
 ['live mode, creator ownership and test-only guards remain active',async()=>{for(const opts of [{testMode:true},{other:true},{demo:true}]){const f=fixture(opts);const r=await f.run();assert(r.status!==200&&!f.trace.length,'guard')}}]
];

for(const [name,fn] of cases)test(name,fn);
