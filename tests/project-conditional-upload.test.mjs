import {test} from 'node:test';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../js/ax-project-upload.js',import.meta.url),'utf8');

const data={uploadUrl:'https://storage.example/put?X-Amz-SignedHeaders=host%3Bif-none-match',uploadHeaders:{'If-None-Match':'*'}};
const check=(v,m)=>{if(!v)throw Error(m)};
const fixture=(result={ok:true},networkError=null)=>{
 const calls=[];const file={name:'video.mp4'},signal={};
 const api=new Function('fetch','URL',source+'\nreturn {axProjectUploadRequest,axProjectUploadHeaders,axProjectUploadPut,AX_PROJECT_WRITE_ONCE};')(async(url,opts)=>{calls.push({url,opts});if(networkError)throw networkError;return result;},URL);
 return {...api,calls,file,signal};
};
async function rejects(fn,pattern){let err;try{await fn()}catch(e){err=e}check(err&&pattern.test(err.message),'expected rejection '+pattern)}
const cases=[
 ['default rollout preserves legacy request and PUT headers',async()=>{const f=fixture();const body={action:'upload'};check(f.AX_PROJECT_WRITE_ONCE===false&&f.axProjectUploadRequest(body,false)===body,'default');await f.axProjectUploadPut({uploadUrl:'https://storage.example/put'},f.file,'video/mp4',false);check(Object.keys(f.calls[0].opts.headers).length===1,'legacy header')}],
 ['conditional request and exact signed header with original body and abort signal',async()=>{const f=fixture();check(f.axProjectUploadRequest({action:'upload'},true).writeOnce===true,'request');await f.axProjectUploadPut(data,f.file,'video/mp4',true,f.signal);const x=f.calls[0].opts;check(x.headers['If-None-Match']==='*'&&x.headers['Content-Type']==='video/mp4'&&x.body===f.file&&x.signal===f.signal,'PUT contract')}],
 ['missing, invalid, unsigned or insecure condition fails before PUT',async()=>{for(const d of [{...data,uploadHeaders:{}},{...data,uploadHeaders:{'If-None-Match':'abc'}},{...data,uploadUrl:'https://storage.example/put?X-Amz-SignedHeaders=host'},{...data,uploadUrl:'http://storage.example/put?X-Amz-SignedHeaders=if-none-match'},{...data,uploadUrl:'invalid'}]){const f=fixture();await rejects(()=>f.axProjectUploadPut(d,f.file,'video/mp4',true),/authorization|condition/);check(!f.calls.length,'unexpected PUT')}}],
 ['HTTP rejection never retries same URL or downgrades',async()=>{for(const [status,pattern] of [[412,/already exists/],[409,/conflict/],[403,/expired or was denied/],[500,/not confirmed/]]){const f=fixture({ok:false,status});await rejects(()=>f.axProjectUploadPut(data,f.file,'video/mp4',true),pattern);check(f.calls.length===1&&f.calls[0].opts.headers['If-None-Match']==='*','retry')}}],
 ['ambiguous network failure reports uncertainty without repeating PUT',async()=>{const f=fixture(null,Error('network'));await rejects(()=>f.axProjectUploadPut(data,f.file,'video/mp4',true),/may have reached storage/);check(f.calls.length===1,'ambiguous retry')}],
 ['abort propagates without retry',async()=>{const e=Error('cancelled');e.name='AbortError';const f=fixture(null,e);await rejects(()=>f.axProjectUploadPut(data,f.file,'video/mp4',true),/cancelled/);check(f.calls.length===1,'abort retry')}]
];
for(const [name,fn] of cases)test(name,fn);
