import {test} from 'node:test';
import {readFileSync} from 'node:fs';
const c=readFileSync(new URL('../js/chat.js',import.meta.url),'utf8');
const s=readFileSync(new URL('../js/freelancer.js',import.meta.url),'utf8');
const uploadHelper=readFileSync(new URL('../js/ax-project-upload.js',import.meta.url),'utf8');
const source=c.slice(c.indexOf('const axChatOutbox='),c.indexOf('// Dedicated UUID-only action'))+'\n'+s.slice(s.indexOf('const axFinalDeliveries'),s.indexOf('function fUpload()'));

const editor='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',creator='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',cid='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
function check(v,m){if(!v)throw Error(m);}
function fixture(opts={}){
 const CU={id:editor,role:'freelancer'},window={_accountSessionEpoch:1};
 const state={signs:[],puts:[],inserts:[],rows:[],updates:0,previews:0,toasts:[],emails:0,closed:0,renders:0,progress:[],reads:0};
 const file={name:'original.mp4',size:100,type:'video/mp4'};
 let p={id:'p1',creatorId:creator,freelancerId:editor,status:'ongoing',title:'Title',editedUploaded:false};
 let messages={};
 const DB={projects:()=>[p],saveProjects:rows=>{p=rows[0]},messages:()=>messages,saveMessages:v=>{messages=v}};
 const row=()=>({id:p.id,creator_id:p.creatorId,freelancer_id:p.freelancerId,status:p.status,edited_uploaded:!!state.serverFlag});
 const btn={disabled:false,textContent:'Upload',classList:{add(){},remove(){}}};
 const els={'final-video-input-p1':{files:[file]},'final-video-btn-p1':btn,'final-progress-wrap-p1':{classList:{add(){},remove(){}}},'final-progress-fill-p1':{style:{}},'final-note-p1':{value:'v1'}};
 const doc={getElementById:id=>els[id]||null,querySelector:()=>null};
 let seq=0;
 const client={auth:{getSession:async()=>({data:{session:{user:{id:opts.session||editor}}}})},functions:{invoke:async(name,args)=>{const kind=args.body.kind;state.signs.push(kind);check(!!args.body.writeOnce===!!opts.writeOnce,'mode');if(opts.sign){const x=opts.sign(kind,state,window);if(x!==undefined)return x;}return {data:{uploadUrl:'https://storage.example/'+kind+(opts.writeOnce?'?X-Amz-SignedHeaders=host%3Bif-none-match':''),key:'users/'+editor+'/projects/p1/'+kind+'/'+kind+'.mp4',...(opts.writeOnce?{uploadHeaders:{'If-None-Match':'*'}}:{})}};}},from(table){
  let payload,mode='read',filters={};
  const q={select(){return q},eq(k,v){filters[k]=v;return q},update(v){mode='update';payload=v;return q},insert(v){mode='insert';payload=v;return q},async maybeSingle(){
   if(table==='projects'){if(mode==='update'){state.updates++;check(filters.freelancer_id===editor&&filters.creator_id===creator&&filters.status==='ongoing'&&payload.edited_uploaded===true,'update scope');if(opts.update){const x=opts.update(state,window);if(x!==undefined)return x;}state.serverFlag=true;return {data:row()};}state.reads++;return {data:row()};}
   if(table==='conversations')return {data:{id:cid}};
   return {data:state.rows.find(r=>r.id===filters.id)||null};
  },async single(){
   check(table==='messages'&&mode==='insert','unexpected insert');
   state.inserts.push(payload);
   if(opts.insert){const x=opts.insert(payload,state,window);if(x!==undefined)return x;}
   const r={...payload,created_at:'2026-12-11T00:00:00Z'};state.rows.push(r);return {data:r};
  }};return q;}};
 const fetch=async(url,req)=>{const kind=url.split('?')[0].split('/').pop();state.puts.push(kind);check(req.method==='PUT','put method');check((req.headers['If-None-Match']==='*')===!!opts.writeOnce,'conditional header');return opts.put?opts.put(kind,state,window):{ok:true}};
 const build=new Function('CU','window','DB','supaClient','document','fetch','crypto','renderedMessageIds','showToast','setTimeout','clearTimeout','AbortController','currentChatUserId','axMakeSafePreview','axDeliveryRevision','sendFinalUploadNotificationEmail','closeModal','fPage',(opts.writeOnce?uploadHelper.replace('AX_PROJECT_WRITE_ONCE = false','AX_PROJECT_WRITE_ONCE = true'):uploadHelper)+'\n'+source+'\nreturn {uploadFinalVideo,axClearFinalDeliveries,axFinalDeliveries};');
 const f=build(CU,window,DB,client,doc,fetch,{randomUUID:()=> 'dddddddd-dddd-4ddd-8ddd-'+String(++seq).padStart(12,'0')},new Set(),(m,t)=>state.toasts.push([m,t]),()=>1,()=>{},class{constructor(){this.signal={}}abort(){}},creator,async()=>{state.previews++;return {name:'preview.webm',size:20,type:'video/webm'}},{validId:x=>/^[0-9a-f-]{36}$/.test(x)},()=>{state.emails++;if(opts.emailError)throw Error('email');},()=>state.closed++,()=>state.renders++);
 return {...f,CU,window,state,DB,els,btn,file};
}
const ok=f=>f.state.toasts.some(x=>x[1]==='ok');
const run=f=>f.uploadFinalVideo('p1');
const cases=[
 ['complete delivery confirms both keys, linked message IDs and flag',async()=>{const f=fixture();await run(f);check(ok(f)&&f.DB.projects()[0].editedUploaded&&f.state.emails===1&&f.state.closed===1,'complete');check(f.state.puts.join(',')==='preview,final'&&f.state.inserts.length===2,'stages');check(f.state.inserts[1].text.endsWith('[AXPV:'+f.state.inserts[0].id+']')&&f.state.inserts[0].file_url.includes('/preview/')&&f.state.inserts[1].file_url.includes('/final/'),'binding');}],
 ['failed original upload never publishes preview and reuses confirmed preview object',async()=>{let fail=true;const f=fixture({put:k=>({ok:k!=='final'||!fail})});await run(f);check(!ok(f)&&f.state.inserts.length===0&&f.state.updates===0&&f.axFinalDeliveries.size===1,'partial upload');fail=false;await run(f);check(ok(f)&&f.state.puts.join(',')==='preview,final,final'&&f.state.previews===1,'resume');}],
 ['failed preview insert resumes same ID without uploading again',async()=>{let fail=true;const f=fixture({insert:p=>fail?{error:{message:'denied'}}:undefined});await run(f);check(!ok(f)&&f.state.updates===0&&Object.keys(f.DB.messages()).length===0,'failed preview');fail=false;await run(f);check(ok(f)&&f.state.puts.length===2&&f.state.inserts[0].id===f.state.inserts[1].id,'same preview ID');}],
 ['lost final acknowledgement recovered by exact row lookup',async()=>{let lost=true;const f=fixture({insert:(p,s)=>{if(p.text.startsWith('Final Delivery')&&lost){lost=false;s.rows.push({...p,created_at:'2026-12-11T00:00:00Z'});throw Error('network');}}});await run(f);check(!ok(f)&&f.state.updates===0&&f.state.inserts.length===2,'lost ack');await run(f);check(ok(f)&&f.state.inserts.length===2&&f.state.puts.length===2&&f.state.emails===1,'recovered');}],
 ['zero-row project update cannot show delivered; retry only reuses confirmed messages',async()=>{let zero=true;const f=fixture({update:()=>zero?{data:null}:undefined});await run(f);check(!ok(f)&&!f.DB.projects()[0].editedUploaded&&f.state.emails===0,'false delivery');zero=false;await run(f);check(ok(f)&&f.state.puts.length===2&&f.state.inserts.length===2&&f.state.updates===2,'resume flag');}],
 ['wrong key scope fails before PUT or message',async()=>{const f=fixture({sign:()=>({data:{uploadUrl:'https://storage.example/preview',key:'users/'+editor+'/projects/p2/preview/x.webm'}})});await run(f);check(!ok(f)&&f.state.puts.length===0&&f.state.inserts.length===0,'scope');}],
 ['account change during final PUT prevents all message and flag writes',async()=>{const f=fixture({put:(k,s,w)=>{if(k==='final')w._accountSessionEpoch++;return {ok:true}}});await run(f);check(!ok(f)&&f.state.inserts.length===0&&f.state.updates===0,'stale');}],
 ['double submission blocked while PUT pending',async()=>{let release;const f=fixture({put:k=>k==='preview'?new Promise(r=>release=r):{ok:true}});const pending=run(f);for(let i=0;i<100&&!release;i++)await Promise.resolve();check(!!release,'put not started');await run(f);check(f.state.puts.length===1,'duplicate');release({ok:true});await pending;check(ok(f)&&f.state.inserts.length===2,'complete');}],
 ['different file cannot replace attempted message; reopen resumes original',async()=>{let fail=true;const f=fixture({insert:()=>fail?{error:{message:'denied'}}:undefined});await run(f);f.els['final-video-input-p1'].files=[{name:'different.mp4',size:200,type:'video/mp4'}];fail=false;await run(f);check(!ok(f)&&f.state.puts.length===2&&f.state.inserts.length===1,'different file');f.els['final-video-input-p1'].files=[];await run(f);check(ok(f)&&f.state.puts.length===2&&f.state.inserts[0].id===f.state.inserts[1].id,'resume original');}],
 ['new selection can replace an unpublished failed upload',async()=>{let fail=true;const f=fixture({put:k=>({ok:k!=='final'||!fail})});await run(f);check(f.state.inserts.length===0,'published too early');f.els['final-video-input-p1'].files=[{name:'different.mp4',size:200,type:'video/mp4'}];fail=false;await run(f);check(ok(f)&&f.state.puts.join(',')==='preview,final,preview,final'&&f.state.previews===2,'new selection');}],
 ['cleanup cancels pending submission and prevents subsequent writes',async()=>{let release;const f=fixture({put:k=>k==='preview'?new Promise(r=>release=r):{ok:true}});const pending=run(f);for(let i=0;i<100&&!release;i++)await Promise.resolve();check(!!release,'put not started');f.axClearFinalDeliveries();release({ok:true});await pending;check(!ok(f)&&f.state.inserts.length===0&&f.axFinalDeliveries.size===0,'cleanup');}],
 ['notification failure does not invalidate confirmed delivery',async()=>{const f=fixture({emailError:true});await run(f);check(ok(f)&&f.DB.projects()[0].editedUploaded&&f.state.emails===1,'email failure');}],
 ['wrong session cannot sign or write',async()=>{const f=fixture({session:creator});await run(f);check(!ok(f)&&f.state.signs.length===0&&f.state.inserts.length===0,'session');}],
 ['mismatched returned message key cannot confirm delivery',async()=>{const f=fixture({insert:p=>({data:{...p,file_url:'wrong'}})});await run(f);check(!ok(f)&&f.state.updates===0&&Object.keys(f.DB.messages()).length===0,'mismatch');}]
];

cases.push(
 ['enabled write-once delivery confirms preview and original',async()=>{const f=fixture({writeOnce:true});await run(f);check(ok(f)&&f.state.puts.join(',')==='preview,final'&&f.state.inserts.length===2,'conditional delivery');}],
 ['expired or conflicting original requires fresh signing without republishing preview',async()=>{for(const status of [403,409,412]){let reject=true;const f=fixture({writeOnce:true,put:k=>({ok:k==='preview'||!reject,status})});await run(f);check(!ok(f)&&f.state.inserts.length===0&&f.state.signs.join(',')==='preview,final','reject');reject=false;await run(f);check(ok(f)&&f.state.signs.join(',')==='preview,final,final'&&f.state.inserts.length===2,'retry');}}]
);
for(const [name,fn] of cases)test(name,fn);
