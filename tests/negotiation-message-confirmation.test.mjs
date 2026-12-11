import {test} from 'node:test';
import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../js/freelancer.js',import.meta.url),'utf8');
const source=s.slice(s.indexOf('const axPendingNegotiationMessages'),s.indexOf('function onFinalFileSelect'));

const offerId='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
function fixture(opts={}) {
 const CU={id:opts.creator?'creator':'editor',role:opts.creator?'creator':'freelancer'},window={_accountSessionEpoch:1},state={calls:0,toasts:[],messages:[],rpc:0};
 const p={id:'p',creatorId:'creator',freelancerId:'editor',status:'ongoing'};
 const DB={projects:()=>opts.missing?[]:[p]};
 const fields={'neg-price-p':{value:opts.price??'150'},'neg-date-p':{value:'2099-01-01'},'neg-msg-p':{value:'note'}};
 const btn={disabled:false,innerText:'Reject',previousElementSibling:{style:{display:''}},parentElement:{innerHTML:''}};
 const send=async(...args)=>{state.calls++;state.messages.push(args);return opts.respond?opts.respond(window):{ok:true,id:'m'}};
 const build=new Function('CU','window','DB','supaClient','document','showToast','sendMsg','fmt','axParseProjectBudget','axValidProjectDeadline',source+'\nreturn {sendCounter,rejectNegotiation};');
 const f=build(CU,window,DB,opts.offline?null:{auth:{getSession:async()=>({data:{session:{user:{id:CU.id}}}})},async rpc(name,args){state.rpc++;if(name!=='ax_respond_negotiation_offer'||args.p_action!=='reject'||args.p_offer_id!==offerId)throw Error('rpc scope');return opts.rpc?opts.rpc(window):{data:{id:'p',state:'rejected'}}}},{getElementById:id=>fields[id]},(m,t)=>state.toasts.push([m,t]),send,String,x=>/^\d+$/.test(x)&&Number(x)>0?Number(x):null,()=>true);
 return {...f,CU,state,btn,window};
}
function check(v,m){if(!v)throw Error(m)}
const cases=[
 ['counter waits for confirmed message',async()=>{let resolve;const f=fixture({respond:()=>new Promise(r=>resolve=r)});const pending=f.sendCounter('p');check(f.state.toasts.length===0,'early success');await f.sendCounter('p');check(f.state.calls===1,'duplicate');resolve({ok:true,id:'m'});check(await pending===true&&f.state.toasts[0][1]==='ok','confirmation');}],
 ['failed counter with outbox id directs existing retry',async()=>{const f=fixture({respond:()=>({ok:false,id:'m'})});check(await f.sendCounter('p')===true&&f.state.toasts[0][1]==='err'&&f.state.toasts[0][0].includes('Retry'),'failed outbox');}],
 ['unconfirmed counter without id keeps form open',async()=>{const f=fixture({respond:()=>({ok:false})});check(await f.sendCounter('p')===false&&f.state.toasts[0][1]==='err','failure');}],
 ['missing project, invalid budget and offline block counter',async()=>{for(const opts of [{missing:true},{price:'0'},{offline:true}]){const f=fixture(opts);check(await f.sendCounter('p')===false&&f.state.calls===0,'invalid');}}],
 ['stale counter response ignored',async()=>{const f=fixture({respond:w=>{w._accountSessionEpoch++;return {ok:true}}});check(await f.sendCounter('p')===false&&f.state.toasts.length===0,'stale');}],

 ['confirmed rejection updates card only after server response',async()=>{let resolve;const f=fixture({creator:true,rpc:()=>new Promise(r=>resolve=r)});const pending=f.rejectNegotiation(f.btn,'p','editor',offerId);await Promise.resolve();check(!f.btn.parentElement.innerHTML&&f.btn.disabled&&f.state.calls===0,'early reject');resolve({data:{id:'p',state:'rejected'}});await pending;check(f.btn.parentElement.innerHTML.includes('Offer Rejected')&&f.state.calls===1,'rejection');}],
 ['failed rejection restores controls',async()=>{const f=fixture({creator:true,rpc:()=>({error:{message:'denied'}})});await f.rejectNegotiation(f.btn,'p','editor',offerId);check(!f.btn.disabled&&f.btn.previousElementSibling.style.display===''&&!f.btn.parentElement.innerHTML&&f.state.calls===0,'restore');}],
 ['saved rejection with failed notice reports partial success',async()=>{const f=fixture({creator:true,respond:()=>({ok:false,id:'m'})});await f.rejectNegotiation(f.btn,'p','editor',offerId);check(f.btn.parentElement.innerHTML.includes('Offer Rejected')&&f.state.toasts[0][0].includes('not confirmed'),'failed notice');}],
 ['wrong recipient, non-creator and stale reject blocked',async()=>{for(const [creator,recipient] of [[true,'other'],[false,'creator']]){const f=fixture({creator});await f.rejectNegotiation(f.btn,'p',recipient,offerId);check(f.state.rpc===0,'recipient');}const x=fixture({creator:true,rpc:w=>{w._accountSessionEpoch++;return {data:{id:'p',state:'rejected'}}}});await x.rejectNegotiation(x.btn,'p','editor',offerId);check(!x.btn.parentElement.innerHTML&&x.state.toasts.length===0&&x.state.calls===0,'stale');}]
];
for(const [name,fn] of cases)test(name,fn);
