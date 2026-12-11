import {test} from 'node:test';
import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../js/freelancer.js',import.meta.url),'utf8');
const source=s.slice(s.indexOf('const axPendingNegotiationMessages'),s.indexOf('function onFinalFileSelect'));

function fixture(opts={}) {
 const CU={id:'editor',role:'freelancer'},window={_accountSessionEpoch:1},state={calls:0,toasts:[],messages:[]};
 const p={id:'p',creatorId:'creator',freelancerId:'editor',status:'ongoing'};
 const DB={projects:()=>opts.missing?[]:[p]};
 const fields={'neg-price-p':{value:opts.price??'150'},'neg-date-p':{value:'2099-01-01'},'neg-msg-p':{value:'note'}};
 const btn={disabled:false,innerText:'Reject',previousElementSibling:{style:{display:''}},parentElement:{innerHTML:''}};
 const send=async(...args)=>{state.calls++;state.messages.push(args);return opts.respond?opts.respond(window):{ok:true,id:'m'}};
 const build=new Function('CU','window','DB','supaClient','document','showToast','sendMsg','fmt','axParseProjectBudget','axValidProjectDeadline',source+'\nreturn {sendCounter,rejectNegotiation};');
 const f=build(CU,window,DB,opts.offline?null:{},{getElementById:id=>fields[id]},(m,t)=>state.toasts.push([m,t]),send,String,x=>/^\d+$/.test(x)&&Number(x)>0?Number(x):null,()=>true);
 return {...f,CU,state,btn,window};
}
function check(v,m){if(!v)throw Error(m)}
const cases=[
 ['counter waits for confirmed message',async()=>{let resolve;const f=fixture({respond:()=>new Promise(r=>resolve=r)});const pending=f.sendCounter('p');check(f.state.toasts.length===0,'early success');await f.sendCounter('p');check(f.state.calls===1,'duplicate');resolve({ok:true,id:'m'});check(await pending===true&&f.state.toasts[0][1]==='ok','confirmation');}],
 ['failed counter with outbox id directs existing retry',async()=>{const f=fixture({respond:()=>({ok:false,id:'m'})});check(await f.sendCounter('p')===true&&f.state.toasts[0][1]==='err'&&f.state.toasts[0][0].includes('Retry'),'failed outbox');}],
 ['unconfirmed counter without id keeps form open',async()=>{const f=fixture({respond:()=>({ok:false})});check(await f.sendCounter('p')===false&&f.state.toasts[0][1]==='err','failure');}],
 ['missing project, invalid budget and offline block counter',async()=>{for(const opts of [{missing:true},{price:'0'},{offline:true}]){const f=fixture(opts);check(await f.sendCounter('p')===false&&f.state.calls===0,'invalid');}}],
 ['stale counter response ignored',async()=>{const f=fixture({respond:w=>{w._accountSessionEpoch++;return {ok:true}}});check(await f.sendCounter('p')===false&&f.state.toasts.length===0,'stale');}],
 ['confirmed rejection updates card only after acknowledgement',async()=>{let resolve;const f=fixture({respond:()=>new Promise(r=>resolve=r)});const pending=f.rejectNegotiation(f.btn,'p','creator');check(!f.btn.parentElement.innerHTML&&f.btn.disabled,'early reject');resolve({ok:true});await pending;check(f.btn.parentElement.innerHTML.includes('Offer Rejected'),'rejection');}],
 ['failed rejection without outbox restores controls',async()=>{const f=fixture({respond:()=>({ok:false})});await f.rejectNegotiation(f.btn,'p','creator');check(!f.btn.disabled&&f.btn.previousElementSibling.style.display===''&&!f.btn.parentElement.innerHTML,'restore');}],
 ['failed rejection with outbox does not claim success',async()=>{const f=fixture({respond:()=>({ok:false,id:'m'})});await f.rejectNegotiation(f.btn,'p','creator');check(f.btn.innerText.includes('Retry')&&!f.btn.parentElement.innerHTML&&f.state.toasts[0][1]==='err','failed reject');}],
 ['wrong recipient and stale reject are blocked',async()=>{const f=fixture();await f.rejectNegotiation(f.btn,'p','other');check(f.state.calls===0,'recipient');const x=fixture({respond:w=>{w._accountSessionEpoch++;return {ok:true}}});await x.rejectNegotiation(x.btn,'p','creator');check(!x.btn.parentElement.innerHTML&&x.state.toasts.length===0,'stale');}]
];

for(const [name,fn] of cases)test(name,fn);
