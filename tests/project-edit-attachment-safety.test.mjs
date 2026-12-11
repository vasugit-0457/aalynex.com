import { test } from 'node:test';
import { readFileSync } from 'node:fs';
const full=readFileSync(new URL('../js/creator.js',import.meta.url),'utf8');
const start=full.indexOf('const axPendingProjectEdits'),end=full.indexOf('function cHome()',start);
if(start<0||end<0)throw Error('Missing project edit helper');
const source=full.slice(start,end);

function fixture(opts={}) {
  let projects=[{id:'p1',creatorId:'owner',title:'old',budget:100,deadline:'2099-01-01'}];
  let attachments=[{id:1,projectId:'p1',name:'old1'},{id:2,projectId:'p1',name:'old2'},{id:3,projectId:'p2'}];
  const CU={id:'owner',role:'creator'}, window={_accountSessionEpoch:1,_editRemoveAtts:[...(opts.remove||[1,2])]};
  const files=(opts.files||[]).map(name=>({name,file:{name},type:'image',size:20,duration:null}));
  const state={calls:[],toasts:[],managed:0,uploaded:[],n:0};
  const btn={disabled:false,textContent:'Save Changes'}, els={'ed-save-btn':btn,'ed-title':{value:'new'},'ed-desc':{value:'desc'},'ed-budget':{value:'150'},'ed-deadline':{value:'2099-02-01'}};
  const DB={projects:()=>projects,attachments:()=>attachments,saveProjects:v=>projects=v,saveAttachments:v=>attachments=v};
  const client=opts.offline?null:{auth:{async getSession(){return {data:{session:{user:{id:opts.session||'owner'}}}}}},from(table){
    let op,payload,filters={};const q={update(v){op='update';payload=v;return q},insert(v){op='insert';payload=v;return q},delete(){op='delete';return q},eq(k,v){filters[k]=v;return q},select(){if(!op)op='lookup';return q},async maybeSingle(){return q.finish()},async single(){return q.finish()},async finish(){const call={table,op,payload,filters};state.calls.push(call);if(opts.respond){const result=await opts.respond(call,state,window,els);if(result!==undefined)return result;}if(op==='update')return {data:{id:'p1',...payload}};if(op==='insert')return {data:{id:10+state.n++,...payload}};if(op==='lookup')return {data:null};return {data:{id:Number(filters.id)}};}};return q;}};
  const upload=async file=>{state.uploaded.push(file.name);if(opts.failUpload===file.name)throw Error('upload failed');return 'key/'+file.name;};
  const build=new Function('DB','supaClient','CU','window','document','showToast','newProjectFiles','s3Upload','renderFileListPreview','renderEditExistingFiles','manageProject',source+'\nreturn {saveProjectEdit, drafts:()=>newProjectFiles};');
  const f=build(DB,client,CU,window,{getElementById:id=>els[id]},(m,t)=>state.toasts.push([m,t]),files,upload,()=>{},()=>{},()=>state.managed++);
  return {...f,DB,state,window,btn,els,CU};
}
function check(v,msg){if(!v)throw Error(msg);}
const ids=f=>f.DB.attachments().map(x=>x.id);
const success=f=>f.state.toasts.some(x=>x[1]==='ok');
const cases=[
 ['confirmed removals scoped to project and owner',async()=>{const f=fixture();await f.saveProjectEdit('p1');check(JSON.stringify(ids(f))==='[3]'&&success(f)&&f.state.managed===1,'remove failed');check(f.state.calls.filter(c=>c.op==='delete').every(c=>c.filters.project_id==='p1'&&c.filters.creator_id==='owner'),'scope missing');}],
 ['first deletion failure preserves both files',async()=>{const f=fixture({respond:c=>c.op==='delete'?{error:{message:'denied'}}:undefined});await f.saveProjectEdit('p1');check(JSON.stringify(ids(f))==='[1,2,3]'&&!success(f)&&!f.btn.disabled&&f.window._editRemoveAtts.length===2,'failure lost file');}],
 ['partial deletion retains only unfinished removal for retry',async()=>{let fail=true;const f=fixture({respond:c=>c.op==='delete'&&c.filters.id==='2'&&fail?{error:{message:'network'}}:undefined});await f.saveProjectEdit('p1');check(JSON.stringify(ids(f))==='[2,3]'&&!success(f)&&f.window._editRemoveAtts.length===1,'partial result');fail=false;await f.saveProjectEdit('p1');check(JSON.stringify(ids(f))==='[3]'&&success(f)&&f.state.calls.filter(c=>c.op==='delete'&&c.filters.id==='1').length===1,'retry repeated delete');}],
 ['zero rows on removal is not success',async()=>{const f=fixture({respond:c=>c.op==='delete'?{data:null}:undefined});await f.saveProjectEdit('p1');check(ids(f).length===3&&!success(f),'zero removal accepted');}],
 ['zero project update prevents attachment changes',async()=>{const f=fixture({files:['new.png'],respond:c=>c.op==='update'?{data:null}:undefined});await f.saveProjectEdit('p1');check(f.state.calls.length===1&&f.state.uploaded.length===0&&ids(f).length===3&&!success(f),'zero project update accepted');}],
 ['new file uses real returned id and key before old removal',async()=>{const f=fixture({files:['new.png']});await f.saveProjectEdit('p1');const row=f.DB.attachments().find(x=>x.id===10);check(row?.file_url==='key/new.png'&&f.state.calls.map(c=>c.op).join(',')==='update,insert,delete,delete'&&f.drafts().length===0&&success(f),'new file not confirmed');}],
 ['failed upload preserves old files and pending draft',async()=>{const f=fixture({files:['bad.png'],failUpload:'bad.png'});await f.saveProjectEdit('p1');check(ids(f).length===3&&f.drafts().length===1&&!success(f)&&f.state.calls.length===1,'upload failure');}],
 ['failed insert preserves old files and pending draft',async()=>{const f=fixture({files:['bad.png'],respond:c=>c.op==='insert'?{error:{message:'insert failed'}}:undefined});await f.saveProjectEdit('p1');check(ids(f).length===3&&f.drafts().length===1&&!success(f)&&f.state.calls.length===2,'insert failure');}],
 ['partial upload retry does not repeat confirmed file',async()=>{let fail=true;const f=fixture({files:['one.png','two.png'],respond:c=>c.op==='insert'&&c.payload.file_name==='two.png'&&fail?{error:{message:'fail'}}:undefined});await f.saveProjectEdit('p1');check(f.drafts().length===1&&ids(f).length===4&&!success(f),'partial upload');fail=false;await f.saveProjectEdit('p1');check(f.state.uploaded.filter(x=>x==='one.png').length===1&&success(f),'repeated confirmed upload');}],
 ['network rejection does not change local attachments',async()=>{const f=fixture({respond:c=>{if(c.op==='delete')throw Error('network')}});await f.saveProjectEdit('p1');check(ids(f).length===3&&!success(f)&&!f.btn.disabled,'network failure');}],
 ['account change discards stale response',async()=>{const f=fixture({respond:(c,s,w)=>{if(c.op==='delete'){w._accountSessionEpoch++;return {data:{id:1}}}}});await f.saveProjectEdit('p1');check(ids(f).length===3&&!success(f)&&f.state.managed===0,'stale result');}],
 ['duplicate saves suppressed; offline or mismatched session blocked',async()=>{let release;const f=fixture({respond:c=>c.op==='update'?new Promise(r=>release=r):undefined});const p=f.saveProjectEdit('p1');await Promise.resolve();await f.saveProjectEdit('p1');check(f.state.calls.length===1,'duplicate');release({data:{id:'p1',title:'new'}});await p;for(const opts of [{offline:true},{session:'other'}]){const x=fixture(opts);await x.saveProjectEdit('p1');check(x.state.calls.length===0&&ids(x).length===3&&!success(x),'unauthorized edit');}}]
];


cases.push(
 ['failed insert retry reuses confirmed S3 key',async()=>{let fail=true;const f=fixture({files:['one.png'],respond:c=>c.op==='insert'&&fail?{error:{message:'failed'}}:undefined});await f.saveProjectEdit('p1');check(f.state.uploaded.length===1&&f.drafts().length===1&&!success(f),'first attempt');fail=false;await f.saveProjectEdit('p1');check(f.state.uploaded.length===1&&success(f)&&f.state.calls.filter(c=>c.op==='insert').every(c=>c.payload.file_url==='key/one.png'),'duplicate upload');}],
 ['lost insert response recovers committed row without duplicate insert',async()=>{let row;const f=fixture({files:['one.png'],respond:c=>{if(c.op==='insert'){row={id:77,...c.payload};throw Error('lost response')}if(c.op==='lookup')return {data:row}}});await f.saveProjectEdit('p1');check(!success(f)&&f.drafts().length===1,'lost response');await f.saveProjectEdit('p1');check(f.state.uploaded.length===1&&f.state.calls.filter(c=>c.op==='insert').length===1&&ids(f).includes(77)&&success(f),'recovery failed');const q=f.state.calls.find(c=>c.op==='lookup');check(q.filters.project_id==='p1'&&q.filters.creator_id==='owner'&&q.filters.file_url==='key/one.png','recovery scope');}],
 ['lookup error fails closed and preserves draft and old attachments',async()=>{const f=fixture({files:['one.png'],respond:c=>c.op==='insert'||c.op==='lookup'?{error:{message:'unavailable'}}:undefined});await f.saveProjectEdit('p1');await f.saveProjectEdit('p1');check(f.state.uploaded.length===1&&f.state.calls.filter(c=>c.op==='insert').length===1&&f.drafts().length===1&&ids(f).length===3&&!success(f),'lookup failure');}],
 ['incorrect recovered row is rejected',async()=>{const f=fixture({files:['one.png'],respond:c=>c.op==='insert'?{error:{message:'failed'}}:c.op==='lookup'?{data:{id:77,project_id:'p2',file_url:'key/one.png'}}:undefined});await f.saveProjectEdit('p1');await f.saveProjectEdit('p1');check(f.state.uploaded.length===1&&ids(f).length===3&&!success(f),'invalid recovery');}],
 ['failed upload remains eligible for fresh upload',async()=>{const f=fixture({files:['one.png'],failUpload:'one.png'});await f.saveProjectEdit('p1');await f.saveProjectEdit('p1');check(f.state.uploaded.length===2&&f.state.calls.every(c=>c.op==='update')&&!success(f),'failed upload cached');}]
);

for(const [name,fn] of cases)test(name,fn);
