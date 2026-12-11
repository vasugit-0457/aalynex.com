import {test} from 'node:test';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../supabase/functions/'+p,import.meta.url),'utf8');
const strip=s=>s.replace(/^import .*;\r?\n/gm,"").replace(/:(?:unknown|string|Request|any)(?=[),;=])/g,"").replace(/\(e as any\)/g,"(e)");
const ps=read('project-media-v2/policy.mjs').replace(/^export /gm,''),ws=strip(read('project-media-v2/index.ts')),ms=strip(read('mobile-project-media-v1/index.ts'));

const c='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',f='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',other='cccccccc-cccc-4ccc-8ccc-cccccccccccc',mid='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const pid='p1',key=(kind,name='a.mp4')=>'users/'+f+'/projects/'+pid+'/'+kind+'/'+name;
const check=(v,m)=>{if(!v)throw Error(m)};
function fixture(endpoint,opts={}){
 let handler;
 const state={signs:[],rpc:[],reads:[]};
 const user={id:opts.actor||c};
 const project={id:pid,creator_id:c,freelancer_id:f,status:'ongoing',paid:true,rating:5,edited_uploaded:true,...opts.project};
 const fileKey=opts.key||key('final'),kind=opts.kind||'final';
 const message={id:mid,sender_id:f,receiver_id:c,text:'Final Delivery',file_url:fileKey,...opts.message};
 const admin={auth:{getUser:async()=>({data:{user}})},from(table){
  const filters={};let n=0;
  const q={select(){return q},eq(k,v){filters[k]=v;return q},neq(){return q},not(){return q},in(){return q},or(){return q},like(){return q},
   limit(v){n=v;return q},then(resolve){return Promise.resolve(result()).then(resolve)},maybeSingle:async()=>result(true)};
  function result(single=false){state.reads.push(table);
   if(table==='projects')return {data:single?project:[project]};
   if(table==='messages')return {data:single?message:[message]};
   if(table==='ax_project_payment_proofs')return {data:opts.noProof?[]:[{id:'proof'}]};
   if(table==='ax_project_order_intents'){
 if(opts.action==='upload'){check(filters.project_id===pid,'lock query scope');return opts.lockError?{error:{message:'network'}}:{data:opts.bound?[{id:'intent'}]:[]};}
 return {data:single?{id:'intent'}:[{id:'intent'}]};
 }
   if(table==='ax_project_payment_holds')return {data:single?(opts.held?{intent_id:'intent'}:null):(opts.held?[{intent_id:'intent'}]:[])};
   if(table==='ax_legacy_delivery_links')return {data:null};
   if(table==='project_attachments')return {data:[{id:'source'}]};
   throw Error('unexpected table '+table);
  }return q;
 },rpc:async(name,args)=>{state.rpc.push({name,args});return opts.rpcError?{error:{message:'network'}}:{data:opts.decision||'allowed'}}};
 const Deno={env:{get:()=> 'mock'},serve:fn=>handler=fn};
 class Response{constructor(body,init={}){this.status=init.status||200;this.data=body?JSON.parse(body):null}}
 class Command{constructor(x){this.input=x}}
 const getSignedUrl=async(client,cmd,options)=>{state.signs.push({input:cmd.input,options});return opts.unsigned?'https://example.invalid/put':'https://example.invalid/put?X-Amz-SignedHeaders=host%3Bif-none-match'};
 const console={error:()=>{}};
 new Function('Deno','createClient','S3Client','PutObjectCommand','GetObjectCommand','getSignedUrl','Response','crypto','console',endpoint==='web'?ps+'\n'+ws:ms)(Deno,()=>admin,class{},Command,Command,getSignedUrl,Response,{randomUUID:()=>mid},console);
 return {state,run:()=>handler({method:'POST',headers:{get:()=> 'Bearer token'},text:async()=>JSON.stringify({action:opts.action||'download',projectId:pid,fileKey,kind,messageId:mid,fileName:'test.mp4',mimeType:'video/mp4',size:100,writeOnce:opts.writeOnce})})};
}
const cases=[
 ['exact paid revision signs only after RPC on web and mobile',async()=>{for(const endpoint of ['web','mobile']){const x=fixture(endpoint);const r=await x.run();check(r.status===200&&x.state.signs.length===1&&x.state.rpc.length===1,'allowed '+endpoint);const a=x.state.rpc[0];check(a.name==='ax_authorize_paid_revision_download'&&a.args.p_project_id===pid&&a.args.p_creator===c&&a.args.p_message_id===mid&&a.args.p_file_key===key('final'),'scope')}}],
 ['wrong revision is denied without signing',async()=>{for(const endpoint of ['web','mobile']){const x=fixture(endpoint,{decision:'paid_revision_mismatch'});const r=await x.run();check(r.status===403&&r.data.error==='paid_revision_mismatch'&&!x.state.signs.length,'mismatch '+endpoint)}}],
 ['RPC failure or unexpected decision fails closed',async()=>{for(const endpoint of ['web','mobile'])for(const opts of [{rpcError:true},{decision:'unexpected'}]){const x=fixture(endpoint,opts);const r=await x.run();check(r.status===503&&!x.state.signs.length,'RPC failure '+endpoint)}}],
 ['unverified or held payment never signs',async()=>{for(const endpoint of ['web','mobile'])for(const opts of [{noProof:true,decision:'payment_required'},{held:true,decision:'payment_held'}]){const x=fixture(endpoint,opts);const r=await x.run();check(r.status===403&&!x.state.signs.length,'payment '+endpoint)}}],
 ['editor may download own final without creator payment gate',async()=>{for(const endpoint of ['web','mobile']){const x=fixture(endpoint,{actor:f,noProof:true});const r=await x.run();check(r.status===200&&x.state.signs.length===1&&!x.state.rpc.length,'editor '+endpoint)}}],
 ['outsider and mismatched owner cannot sign',async()=>{for(const endpoint of ['web','mobile'])for(const opts of [{actor:other},{message:{sender_id:c,receiver_id:f}}]){const x=fixture(endpoint,opts);const r=await x.run();check(r.status===403&&!x.state.signs.length,'owner '+endpoint)}}],
 ['web preview still accessible without payment and without final pin',async()=>{const x=fixture('web',{key:key('preview','a.webm'),kind:'preview',message:{text:'Project Preview: title'},noProof:true});const r=await x.run();check(r.status===200&&x.state.signs.length===1&&!x.state.rpc.length,'preview')}],
 ['mobile legacy preview gate stays payment based and respects hold',async()=>{for(const held of [false,true]){const x=fixture('mobile',{key:key('preview','a.webm'),kind:'chat',message:{text:'Project Preview: title'},held});const r=await x.run();check(r.status===(held?403:200)&&x.state.signs.length===(held?0:1)&&!x.state.rpc.length,'mobile preview')}}],
 ['ordinary non-video chat attachment unchanged',async()=>{for(const endpoint of ['web','mobile']){const x=fixture(endpoint,{key:key('chat','a.pdf'),kind:'chat',message:{text:'Document'},noProof:true});const r=await x.run();check(r.status===200&&x.state.signs.length===1&&!x.state.rpc.length,'chat '+endpoint)}}],
 ['final disguised as chat cannot bypass paid revision check',async()=>{for(const endpoint of ['web','mobile']){const x=fixture(endpoint,{kind:'chat',decision:'paid_revision_mismatch'});const r=await x.run();check(r.status===403&&!x.state.signs.length,'disguise '+endpoint)}}],
 ['legacy final still allowed by existing proof-based server decision',async()=>{for(const endpoint of ['web','mobile']){const x=fixture(endpoint,{key:'users/'+f+'/old.mp4'});const r=await x.run();check(r.status===200&&x.state.signs.length===1&&x.state.rpc.length===1,'legacy '+endpoint)}}],
 ['source attachment path does not enter final authorization',async()=>{for(const endpoint of ['web','mobile']){const x=fixture(endpoint,{key:'users/'+c+'/projects/'+pid+'/source/a.mp4',kind:'source',noProof:true});const r=await x.run();check(r.status===200&&x.state.signs.length===1&&!x.state.rpc.length,'source '+endpoint)}}]
];

cases.push(
 ['bound payment prevents new final signing in both handlers',async()=>{for(const endpoint of ['web','mobile']){const x=fixture(endpoint,{action:'upload',actor:f,bound:true});const r=await x.run();check(r.status===403&&r.data.error==='delivery_revision_locked'&&!x.state.signs.length,'bound '+endpoint)}}],
 ['bound payment prevents web preview signing',async()=>{const x=fixture('web',{action:'upload',actor:f,kind:'preview',bound:true});const r=await x.run();check(r.status===403&&!x.state.signs.length,'preview lock')}],
 ['lock query failure fails closed',async()=>{for(const endpoint of ['web','mobile']){const x=fixture(endpoint,{action:'upload',actor:f,lockError:true});const r=await x.run();check(r.status===503&&!x.state.signs.length,'lookup '+endpoint)}}],
 ['unbound final upload retains old signing contract',async()=>{for(const endpoint of ['web','mobile']){const x=fixture(endpoint,{action:'upload',actor:f});const r=await x.run();check(r.status===200&&x.state.signs.length===1&&r.data.key.startsWith('users/'+f+'/projects/'+pid+'/final/')&&!r.data.uploadHeaders&&!x.state.signs[0].input.IfNoneMatch,'old client '+endpoint)}}],
 ['write-once opt-in signs mandatory condition and returns header',async()=>{for(const endpoint of ['web','mobile']){const x=fixture(endpoint,{action:'upload',actor:f,writeOnce:true});const r=await x.run();check(r.status===200&&r.data.uploadHeaders['If-None-Match']==='*'&&x.state.signs[0].input.IfNoneMatch==='*'&&x.state.signs[0].options.signableHeaders.has('if-none-match')&&r.data.expiresIn===(endpoint==='web'?60:90),'conditional '+endpoint)}}],
 ['unsigned condition never returns a URL',async()=>{for(const endpoint of ['web','mobile']){const x=fixture(endpoint,{action:'upload',actor:f,writeOnce:true,unsigned:true});const r=await x.run();check(r.status===503&&!r.data.uploadUrl,'unsigned '+endpoint)}}],
 ['bound project ordinary chat and creator source uploads unchanged',async()=>{for(const endpoint of ['web','mobile'])for(const [kind,actor] of [['chat',f],['source',c]]){const x=fixture(endpoint,{action:'upload',actor,kind,bound:true});const r=await x.run();check(r.status===200&&x.state.signs.length===1&&!x.state.reads.includes('ax_project_order_intents'),'ordinary '+endpoint)}}],
 ['unauthorized final upload never signs',async()=>{for(const endpoint of ['web','mobile'])for(const actor of [c,other]){const x=fixture(endpoint,{action:'upload',actor});const r=await x.run();check(r.status===403&&!x.state.signs.length,'actor '+endpoint)}}]
);
for(const [name,fn] of cases)test(name,fn);
