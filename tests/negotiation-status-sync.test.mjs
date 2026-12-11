import {test} from 'node:test';
import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../js/chat.js',import.meta.url),'utf8');
const source=s.slice(s.indexOf('let axOfferStatusTimer'),s.indexOf('function renderMsgs(msgs, myId)'));

function check(v,m){if(!v)throw Error(m)}
const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
function fixture(opts={}) {
 const CU={id:'owner'},window={_accountSessionEpoch:1};
 const state={calls:[],timers:[],paints:0};
 function node(id,account='owner',epoch='1',allow=true) {
  const target={dataset:{axOfferStatus:''},children:[],busy:false,querySelector(){return this.busy?{}:null},replaceChildren(){this.children=[];state.paints++},appendChild(x){this.children.push(x)}};
  return {dataset:{axOfferId:id,axOfferAccount:account,axOfferEpoch:epoch,axOfferAction:String(allow)},target,querySelector(k){return k==='template'?{content:{cloneNode:()=>({actions:true})}}:target}};
 }
 const nodes=opts.nodes?opts.nodes(node):[node(id)];
 let box={querySelectorAll:()=>nodes,querySelector:()=>nodes[0],contains:n=>nodes.includes(n)};
 const document={hidden:!!opts.hidden,getElementById:()=>box,createElement:()=>({style:{}})};
 const supaClient={auth:{getSession:async()=>({data:{session:{user:{id:opts.session||'owner'}}}})},rpc:async(name,args)=>{state.calls.push({name,args});return opts.respond?opts.respond(window,args):{data:args.p_offer_ids.map(offer_id=>({offer_id,state:'pending',can_respond:true}))}}};
 const build=new Function('CU','window','document','supaClient','axChatUUID','setTimeout','clearTimeout','AbortController',source+'\nreturn {axOfferStatusView,axPaintOfferStatus,axRefreshOfferStatuses};');
 const f=build(CU,window,document,supaClient,/^[a-f0-9-]{36}$/i,(fn,ms)=>{state.timers.push(ms);return state.timers.length},()=>{},class{abort(){}});
 return {...f,CU,window,state,nodes,replaceBox(){box={querySelectorAll:()=>[],querySelector:()=>null,contains:()=>false}}};
}
const cases=[
 ['only pending creator can get response actions',()=>{const f=fixture();for(const s of ['accepted','rejected','outdated','expired','unavailable','payment_locked'])check(!f.axOfferStatusView({state:s,can_respond:true},true).actions,s);check(f.axOfferStatusView({state:'pending',can_respond:true},true).actions,'creator');check(!f.axOfferStatusView({state:'pending',can_respond:false},true).actions&&!f.axOfferStatusView({state:'pending',can_respond:true},false).actions,'freelancer');}],
 ['unverified or network error hides actions',()=>{const f=fixture();check(f.axOfferStatusView(null,true).key==='unverified'&&!f.axOfferStatusView({state:'pending',can_respond:true},true,true).actions,'fail closed');}],
 ['fresh verified pending card receives actions',async()=>{const f=fixture();await f.axRefreshOfferStatuses();check(f.nodes[0].target.dataset.axOfferStatus==='pending:actions'&&f.nodes[0].target.children[1].actions&&f.state.calls[0].name==='ax_negotiation_offer_statuses','pending');}],
 ['accepted and outdated cards sync independently',async()=>{const other='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';const f=fixture({nodes:n=>[n(id),n(other)],respond:()=>({data:[{offer_id:id,state:'accepted',can_respond:false},{offer_id:other,state:'outdated',can_respond:false}]})});await f.axRefreshOfferStatuses();check(f.nodes[0].target.dataset.axOfferStatus==='accepted'&&f.nodes[1].target.dataset.axOfferStatus==='outdated','independent');}],
 ['network error removes previously displayed actions',async()=>{let error=false;const f=fixture({respond:()=>error?{error:{message:'offline'}}:{data:[{offer_id:id,state:'pending',can_respond:true}]}});await f.axRefreshOfferStatuses();error=true;await f.axRefreshOfferStatuses();check(f.nodes[0].target.dataset.axOfferStatus==='error'&&f.nodes[0].target.children.length===1,'stale controls');}],
 ['missing row does not infer response from chat text',async()=>{const f=fixture({respond:()=>({data:[]})});await f.axRefreshOfferStatuses();check(f.nodes[0].target.dataset.axOfferStatus==='unverified','missing');}],
 ['account change or replaced chat discards late result',async()=>{for(const mode of ['account','box']){let f;f=fixture({respond:w=>{if(mode==='account')w._accountSessionEpoch++;else f.replaceBox();return {data:[{offer_id:id,state:'accepted'}]}}});await f.axRefreshOfferStatuses();check(f.state.paints===0,'stale');}}],
 ['wrong session or stale node cannot expose actions',async()=>{const f=fixture({session:'other'});await f.axRefreshOfferStatuses();check(f.state.calls.length===0&&f.nodes[0].target.dataset.axOfferStatus==='error','session');const x=fixture({nodes:n=>[n(id,'other')]});await x.axRefreshOfferStatuses();check(x.state.calls.length===0,'node');}],
 ['in-flight button is not replaced and unchanged state does not repaint',async()=>{const f=fixture();await f.axRefreshOfferStatuses();const before=f.state.paints;await f.axRefreshOfferStatuses();check(f.state.paints===before,'repaint');f.nodes[0].target.busy=true;f.axPaintOfferStatus(f.nodes[0],f.axOfferStatusView({state:'accepted'},true));check(f.state.paints===before,'in flight');}],
 ['hidden document defers polling',async()=>{const f=fixture({hidden:true});await f.axRefreshOfferStatuses();check(!f.state.calls.length&&f.state.timers.includes(6000),'hidden');}],
 ['batch size bounded and each exact id requested',async()=>{const f=fixture({nodes:n=>Array.from({length:101},(_,i)=>n('aaaaaaaa-aaaa-4aaa-8aaa-'+String(i).padStart(12,'0')))});await f.axRefreshOfferStatuses();check(f.state.calls.length===2&&f.state.calls[0].args.p_offer_ids.length===100&&f.state.calls[1].args.p_offer_ids.length===1,'batch');}]
];

for(const [name,fn] of cases)test(name,fn);
