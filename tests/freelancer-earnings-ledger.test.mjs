import {test} from 'node:test';
import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../js/freelancer.js',import.meta.url),'utf8');
const source=s.slice(s.indexOf('// Read-only financial display'),s.indexOf('function renderF(p, quiet)'));

const check=(v,m)=>{if(!v)throw Error(m)};
const row=(id,status,net=null)=>({project_id:id,earning_status:status,net_rupees:net});
const rows=[row('a','received',85),row('b','pending_payout',170),row('c','awaiting_payment'),row('d','held'),row('e','reconcile'),row('f','cancelled')];
function fixture(opts={}){
 const CU={id:'f',role:'freelancer'},window={_accountSessionEpoch:1},state={calls:0,renders:0};
 const client={auth:{getSession:async()=>({data:{session:{user:{id:opts.session||'f'}}}})},rpc:async(name,args,config)=>{
  check(name==='ax_my_project_earnings'&&!Object.keys(args).length&&config.count==='exact','RPC contract');
  state.calls++;if(opts.wait)await opts.wait;
  if(opts.fail)throw Error('offline');
  const data=opts.rows??rows;return {data,count:opts.count??data.length,error:opts.error};
 }};
 const api=new Function('CU','window','supaClient','currentFreelancerPage','renderF','escapeHtml','fmt',source+'\nreturn {axEarningsSnapshot,axRefreshEarnings,axEarningsNormalize,axEarningsEntry,axEarningsAmount,axEarningsLabel,axEarningsNotice};')(CU,window,opts.offline?null:client,'earnings',()=>state.renders++,String,String);
 return {...api,CU,window,state};
}
const cases=[
 ['net totals separate received and pending, exclude unknowns',async()=>{const f=fixture();await f.axRefreshEarnings();const d=f.axEarningsSnapshot().data;check(d.received===85&&d.pending===170&&d.unresolved===2&&d.entries.size===6,'totals');check(f.axEarningsEntry('c').net===null&&f.axEarningsLabel(f.axEarningsEntry('c'))==='Awaiting client payment','unpaid')}],
 ['empty result is known zero, not unavailable',async()=>{const f=fixture({rows:[]});await f.axRefreshEarnings();check(f.axEarningsSnapshot().data.received===0&&f.axEarningsAmount(0)==='₹0','zero')}],
 ['invalid and duplicate amounts reject entire response',async()=>{for(const bad of [[row('a','received',-1)],[row('a','received',1.5)],[row('a','held',10)],[row('a','bad')],[rows[0],rows[0]],[row('a','received','85')]]){const f=fixture({rows:bad});await f.axRefreshEarnings();check(f.axEarningsSnapshot().error&&!f.axEarningsSnapshot().data,'invalid')}}],
 ['truncated response fails closed',async()=>{const f=fixture({count:7});await f.axRefreshEarnings();check(f.axEarningsSnapshot().error&&!f.axEarningsSnapshot().data,'truncated')}],
 ['session mismatch and RPC failure never show guessed totals',async()=>{for(const opts of [{session:'other'},{fail:true},{error:{message:'denied'}},{offline:true}]){const f=fixture(opts);await f.axRefreshEarnings();check(f.axEarningsSnapshot().error&&!f.axEarningsSnapshot().data&&f.axEarningsAmount(null)==='—','unavailable')}}],
 ['stale account response cannot update another account',async()=>{let release;const f=fixture({wait:new Promise(r=>release=r)});const p=f.axRefreshEarnings();await Promise.resolve();f.CU.id='other';f.window._accountSessionEpoch++;release();await p;check(!f.axEarningsSnapshot()&&!f.state.renders,'stale')}],
 ['duplicate refresh shares one active request',async()=>{let release;const f=fixture({wait:new Promise(r=>release=r)});const p=f.axRefreshEarnings();await f.axRefreshEarnings();release();await p;check(f.state.calls===1,'duplicate')}],
 ['unresolved amounts shown as unavailable and status distinct',async()=>{const f=fixture();await f.axRefreshEarnings();check(f.axEarningsNotice().includes('2 project(s)')&&f.axEarningsLabel(f.axEarningsEntry('e'))==='Reconciliation required'&&f.axEarningsAmount(f.axEarningsEntry('e').net)==='—','notice')}]
];
for(const [name,fn] of cases)test(name,fn);
