import {test} from 'node:test';
import {readFileSync} from 'node:fs';
const c=readFileSync(new URL('../js/creator.js',import.meta.url),'utf8');
const f=readFileSync(new URL('../js/freelancer.js',import.meta.url),'utf8');
const helpers=c.slice(c.indexOf('function axParseProjectBudget'),c.indexOf('// Retain only confirmed upload keys'));
const negotiation=f.slice(f.indexOf('async function acceptNegotiation'),f.indexOf('function onFinalFileSelect'));

const v=new Function(helpers+'\nreturn {axParseProjectBudget,axProjectToday,axValidProjectDeadline};')();
const cases=[
 ['positive integer amounts',()=>{for(const [x,y] of [['1',1],[' 150 ',150],[2147483647,2147483647]])if(v.axParseProjectBudget(x)!==y)throw Error('valid amount');}],
 ['reject invalid amounts',()=>{for(const x of [0,-5,'','1.5','1e3','10x',Infinity,NaN,null,2147483648])if(v.axParseProjectBudget(x)!==null)throw Error('invalid amount '+x);}],
 ['India midnight boundary',()=>{if(v.axProjectToday(new Date('2026-12-10T18:30:00Z'))!=='2026-12-11'||v.axProjectToday(new Date('2026-12-10T18:29:59Z'))!=='2026-12-10')throw Error('timezone');}],
 ['valid date and leap year',()=>{for(const d of ['2028-02-29','2026-12-11','2027-01-01'])if(!v.axValidProjectDeadline(d,null,'2026-12-11'))throw Error('valid date');}],
 ['invalid and expired dates',()=>{for(const d of ['2027-02-29','2026-02-30','2026-12-10','2027-13-01','','0000-01-01','2027-1-01'])if(v.axValidProjectDeadline(d,null,'2026-12-11'))throw Error('bad date '+d);}],
 ['unchanged historical deadline allowed',()=>{if(!v.axValidProjectDeadline('2026-01-01','2026-01-01','2026-12-11')||v.axValidProjectDeadline('2026-01-02','2026-01-01','2026-12-11'))throw Error('historical deadline');}]
];

const offerId='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
function fixture(mode) {
 const deadline='2099-01-01',CU={id:'owner'},window={_accountSessionEpoch:1},state={updates:0,messages:0,toasts:[]};let projects=[{id:'p',creatorId:'owner',freelancerId:'editor',budget:100,deadline}];
 const btn={disabled:false,innerText:'Accept',nextElementSibling:{style:{display:''}},parentElement:{innerHTML:''}};
 const DB={projects:()=>projects,saveProjects:x=>projects=x};
 const supaClient={auth:{getSession:async()=>({data:{session:{user:{id:'owner'}}}})},async rpc(name,args){
  if(name!=='ax_respond_negotiation_offer'||args.p_offer_id!==offerId||args.p_project_id!=='p'||args.p_action!=='accept')throw Error('rpc scope');
  state.updates++;if(mode==='switch')window._accountSessionEpoch++;if(mode==='error')return {error:{message:'denied'}};if(mode==='zero')return {data:null};
  return {data:{id:'p',budget:args.p_budget,deadline:args.p_deadline,state:'accepted',already_responded:mode==='replay'}};
 }};
 const fn=new Function('DB','CU','window','supaClient','showToast','sendMsg','fmt','fmtDate',helpers+'const axPendingNegotiationMessages=new Set();\n'+negotiation+'\nreturn acceptNegotiation;')(DB,CU,window,supaClient,(m,t)=>state.toasts.push([m,t]),async()=>{state.messages++;return {ok:mode!=='notice-failed'}},String,String);
 return {fn,btn,state,DB,deadline};
}
cases.push(
 ['valid offer confirms before local state and message',async()=>{const f=fixture();await f.fn(f.btn,'p','150',f.deadline,'editor',offerId);if(f.DB.projects()[0].budget!==150||f.state.messages!==1||f.state.updates!==1)throw Error('accept');}],
 ['invalid offer never reaches database',async()=>{const f=fixture();await f.fn(f.btn,'p','0',f.deadline,'editor',offerId);if(f.state.updates||f.state.messages||f.DB.projects()[0].budget!==100)throw Error('invalid accepted');}],
 ['failed or zero-row offer does not announce acceptance',async()=>{for(const mode of ['error','zero']){const f=fixture(mode);await f.fn(f.btn,'p','150',f.deadline,'editor',offerId);if(f.state.messages||f.DB.projects()[0].budget!==100||f.btn.disabled)throw Error('failure');}}],
 ['stale account response ignored',async()=>{const f=fixture('switch');await f.fn(f.btn,'p','150',f.deadline,'editor',offerId);if(f.state.messages||f.DB.projects()[0].budget!==100)throw Error('stale result');}],
 ['accepted terms retained when notification not confirmed',async()=>{const f=fixture('notice-failed');await f.fn(f.btn,'p','150',f.deadline,'editor',offerId);if(f.DB.projects()[0].budget!==150||!f.state.toasts.some(x=>x[0].includes('not confirmed')&&x[1]==='info')||f.state.toasts.some(x=>x[1]==='ok'))throw Error('notice acknowledgement');}],
 ['missing message id and wrong sender blocked',async()=>{for(const [sender,id] of [['editor',''],['other',offerId]]){const f=fixture();await f.fn(f.btn,'p','150',f.deadline,sender,id);if(f.state.updates||f.state.messages)throw Error('unverified offer');}}],
 ['recovered response skips duplicate notification',async()=>{const f=fixture('replay');await f.fn(f.btn,'p','150',f.deadline,'editor',offerId);if(f.state.messages||f.DB.projects()[0].budget!==150)throw Error('replay');}]
);
for(const [name,fn] of cases)test(name,fn);
