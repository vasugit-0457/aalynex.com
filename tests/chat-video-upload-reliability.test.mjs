import {test} from 'node:test';
import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../js/chat.js',import.meta.url),'utf8');
const uploadHelper=readFileSync(new URL('../js/ax-project-upload.js',import.meta.url),'utf8');
const source=s.slice(s.indexOf('const axChatOutbox='),s.indexOf('// Dedicated UUID-only action'))+'\n'+s.slice(s.indexOf('async function handleChatUpload('),s.indexOf('/* ── REVISION'));

const owner='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',other='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',mid='cccccccc-cccc-4ccc-8ccc-cccccccccccc',cid='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const fileKey='media/projects/p1/chat/video.mp4';
function check(v,m){if(!v)throw Error(m)}
function fixture(opts={}){
 const CU={id:owner},window={_accountSessionEpoch:1}, state={puts:0,signs:0,inserts:0,reads:0,toasts:[],rows:[],writes:0,payloads:[]};
 let messages={},chat=other;
 const DB={projects:()=>opts.projects||[{id:'p1',creatorId:owner,freelancerId:other,status:'ongoing'}],messages:()=>messages,saveMessages:x=>{messages=x;state.writes++}};
 const client=opts.offline?null:{auth:{getSession:async()=>({data:{session:{user:{id:opts.session||owner}}}})},functions:{invoke:async(name,args)=>{state.signs++;check(name==='project-media-v2'&&args.body.kind==='chat'&&args.body.projectId==='p1','wrong signer scope');check(!!args.body.writeOnce===!!opts.writeOnce,'mode');return opts.sign?opts.sign(window):{data:{key:fileKey,uploadUrl:'https://storage.example/upload'+(opts.writeOnce?'?X-Amz-SignedHeaders=host%3Bif-none-match':''),...(opts.writeOnce?{uploadHeaders:{'If-None-Match':'*'}}:{})}}}},from(table){
 let payload;const q={select(){return q},eq(){return q},insert(x){payload=x;state.inserts++;state.payloads.push(x);return q},async maybeSingle(){if(table==='conversations')return {data:{id:cid}};state.reads++;return {data:state.rows.find(r=>r.id===mid)||null}},async single(){if(opts.insert)return opts.insert(payload,state,window);const r={...payload,created_at:'2026-12-11T00:00:00Z'};state.rows.push(r);return {data:r}}};return q;}};
 const doc={getElementById:()=>null};
 const fetch=async(url,options)=>{state.puts++;check(options.method==='PUT'&&options.body.name==='video.mp4','wrong PUT');check((options.headers['If-None-Match']==='*')===!!opts.writeOnce,'conditional header');return opts.put?opts.put(window):{ok:true}};
 const build=new Function('CU','window','DB','supaClient','document','fetch','crypto','renderedMessageIds','showToast','setTimeout','clearTimeout','AbortController','currentChatUserId',(opts.writeOnce?uploadHelper.replace('AX_PROJECT_WRITE_ONCE = false','AX_PROJECT_WRITE_ONCE = true'):uploadHelper)+'\n'+source+'\nreturn {handleChatUpload,retryChatMessage,axChatSameRow,axChatMergeMessages,axChatOutbox,setChat:x=>currentChatUserId=x};');
 const f=build(CU,window,DB,client,doc,fetch,{randomUUID:()=>mid},new Set(),(m,t)=>state.toasts.push([m,t]),()=>1,()=>{},class{constructor(){this.signal={}}abort(){}},chat);
 const input=()=>({files:[{name:'video.mp4',size:100,type:'video/mp4',lastModified:1}],value:'selected'});
 return {...f,CU,window,state,DB,input};
}
const success=f=>f.state.toasts.some(x=>x[1]==='ok');
const cases=[
 ['confirmed video uses exact UUID, key and conversation',async()=>{const f=fixture();await f.handleChatUpload(f.input(),owner,other);check(success(f)&&f.state.puts===1&&f.state.inserts===1&&f.state.writes===1,'confirm');const p=f.state.payloads[0];check(p.id===mid&&p.file_url===fileKey&&p.conversation_id===cid&&p.sender_id===owner&&p.receiver_id===other,'payload');check(Object.values(f.DB.messages())[0][0].file_url===fileKey,'persisted key');}],
 ['failed database insert keeps retryable same key without fake DB message',async()=>{let fail=true;const f=fixture({insert:(p,s)=>{if(fail)return {error:{message:'denied'}};const r={...p,created_at:'2026-12-11T00:00:00Z'};s.rows.push(r);return {data:r}}});await f.handleChatUpload(f.input(),owner,other);check(!success(f)&&f.state.writes===0&&f.axChatOutbox.get(mid).status==='failed','failure');await f.handleChatUpload(f.input(),owner,other);check(f.state.puts===1,'duplicate selection');fail=false;await f.retryChatMessage(mid);check(f.state.puts===1&&f.state.inserts===2&&f.state.payloads.every(p=>p.id===mid&&p.file_url===fileKey)&&f.state.writes===1,'retry');}],
 ['lost acknowledgement recovered without reinsert or upload',async()=>{const f=fixture({insert:(p,s)=>{s.rows.push({...p,created_at:'2026-12-11T00:00:00Z'});throw Error('network')}});await f.handleChatUpload(f.input(),owner,other);check(!success(f)&&f.state.writes===0,'lost ack');const r=await f.retryChatMessage(mid);check(r.ok&&f.state.puts===1&&f.state.inserts===1&&f.state.writes===1,'recovery');}],
 ['wrong storage scope or upload failure never sends a message',async()=>{for(const opts of [{sign:()=>({data:{key:'media/projects/p2/chat/video.mp4',uploadUrl:'x'}})},{put:()=>({ok:false})},{sign:()=>({error:{message:'denied'}})}]){const f=fixture(opts);await f.handleChatUpload(f.input(),owner,other);check(!success(f)&&f.state.inserts===0&&f.state.writes===0&&f.axChatOutbox.size===0,'upload fail');}}],
 ['offline, wrong session and ambiguous project blocked',async()=>{for(const opts of [{offline:true},{session:other},{projects:[]}]){const f=fixture(opts);await f.handleChatUpload(f.input(),owner,other);check(!success(f)&&f.state.signs===0&&f.state.puts===0&&f.state.inserts===0,'auth');}}],
 ['account change during signing or PUT prevents message send',async()=>{for(const opts of [{sign:w=>{w._accountSessionEpoch++;return {data:{key:fileKey,uploadUrl:'x'}}}},{put:w=>{w._accountSessionEpoch++;return {ok:true}}}]){const f=fixture(opts);await f.handleChatUpload(f.input(),owner,other);check(f.state.inserts===0&&f.state.writes===0&&f.axChatOutbox.size===0&&!success(f),'stale');}}],
 ['switching chat preserves original recipient and avoids unrelated toast',async()=>{let f;f=fixture({put:()=>{f.setChat('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee');return {ok:true}}});await f.handleChatUpload(f.input(),owner,other);check(f.state.payloads[0].receiver_id===other&&f.state.writes===1&&!success(f),'chat switched');}],
 ['double upload blocked while first PUT pending',async()=>{let release;const f=fixture({put:()=>new Promise(r=>release=r)});const p=f.handleChatUpload(f.input(),owner,other);for(let i=0;i<30&&!release;i++)await Promise.resolve();check(!!release,'PUT not started');await f.handleChatUpload(f.input(),owner,other);check(f.state.signs===1&&f.state.puts===1&&f.axChatMergeMessages([],owner).length===0,'duplicate or premature bubble');release({ok:true});await p;check(success(f)&&f.state.inserts===1,'confirmed');}],
 ['mismatched file key cannot confirm a message',async()=>{const f=fixture({insert:p=>({data:{...p,file_url:'other-key'}})});await f.handleChatUpload(f.input(),owner,other);check(!success(f)&&f.state.writes===0&&f.axChatOutbox.get(mid).status==='failed','wrong key');}],
 ['text message matching remains strict',()=>{const f=fixture();const e={id:mid,myId:owner,otherId:other,conversationId:cid,text:'hi'};const row={id:mid,sender_id:owner,receiver_id:other,conversation_id:cid,text:'hi',file_url:null};check(f.axChatSameRow(e,row)&&!f.axChatSameRow(e,{...row,file_url:fileKey}),'text matcher');}],
 ['invalid size or wrong selected conversation does not upload',async()=>{const f=fixture();const input=f.input();input.files[0].size=0;await f.handleChatUpload(input,owner,other);f.setChat('different');await f.handleChatUpload(f.input(),owner,other);check(f.state.signs===0&&!success(f),'invalid input');}]
];

cases.push(
 ['enabled write-once chat sends with signed condition',async()=>{const f=fixture({writeOnce:true});await f.handleChatUpload(f.input(),owner,other);check(success(f)&&f.state.puts===1&&f.state.inserts===1,'conditional chat');}],
 ['conditional rejection does not publish or downgrade; manual retry signs again',async()=>{let reject=true;const f=fixture({writeOnce:true,put:()=>({ok:!reject,status:reject?412:200})});await f.handleChatUpload(f.input(),owner,other);check(!success(f)&&f.state.puts===1&&f.state.inserts===0&&f.axChatOutbox.size===0,'reject');reject=false;await f.handleChatUpload(f.input(),owner,other);check(success(f)&&f.state.signs===2&&f.state.puts===2&&f.state.inserts===1,'retry');}]
);
for(const [name,fn] of cases)test(name,fn);
