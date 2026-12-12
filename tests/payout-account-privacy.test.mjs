import {test} from 'node:test';
import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../js/freelancer.js',import.meta.url),'utf8');
const source=s.slice(s.indexOf('async function loadFreelancerProfile()'),s.indexOf('function updateAvatarsEverywhere()'))+'\n'+s.slice(s.indexOf('const AX_PAYOUT_COLUMNS='),s.indexOf('// Feature: profile completion banner'));

const check=(v,m)=>{if(!v)throw Error(m)};
const owner='synthetic-freelancer', other='synthetic-other';
const initial={freelancer_id:owner,upi_id:'old@upi',bank_account_name:'Example',bank_account_number:'000123456789',ifsc_code:'ABCD0123456',updated_at:'version-1'};
function fixture(opts={}){
 let row=opts.noRow?null:{...initial,...opts.row};
 const CU={id:owner,role:'freelancer'},window={_accountSessionEpoch:1},state={writes:0,reads:0,local:0,toast:[],filters:[]};
 const fields={};for(const [id,v] of Object.entries({'prof-upi':'old@upi','prof-bank-name':'Example','prof-bank-acc':'000123456789','prof-ifsc':'ABCD0123456','save-payment-btn':''}))fields[id]={value:v,disabled:false,removeAttribute(){this.cleared=true}};
 const document={getElementById:id=>fields[id]||null};
 const DB={setCurrentUser:()=>state.local++};
 const supaClient={auth:{getSession:async()=>({data:{session:{user:{id:opts.session||owner}}}})},from(table){
  let mode='read',values,filters={};const q={select(){return q},eq(k,v){filters[k]=v;return q},is(k,v){filters[k]=v;return q},update(v){mode='update';values=v;return q},insert(v){mode='insert';values=v;return q},async single(){return {data:{id:owner,skills:[]}}},async maybeSingle(){
   if(table==='managed_editors')return {data:null};
   check(table==='freelancer_payout','table');
   if(mode==='read'){state.reads++;if(opts.readWait)await opts.readWait;if(opts.switchRead)window._accountSessionEpoch++;return opts.readFail?{error:{message:'private'}}:{data:row};}
   state.writes++;state.filters.push(filters);
   if(opts.writeWait)await opts.writeWait;
   if(opts.switchWrite)window._accountSessionEpoch++;
   if(opts.denied)return {error:{message:'private'}};
   if(opts.conflict)return {data:null};
   if(mode==='update'){check(filters.freelancer_id===owner&&filters.updated_at==='version-1','optimistic update');row={...row,...values,updated_at:'version-2'};}
   else {check(values.freelancer_id===owner,'insert owner');row={freelancer_id:owner,upi_id:'',bank_account_name:'',bank_account_number:'',ifsc_code:'',...values,updated_at:'version-2'};}
   if(opts.lost)throw Error('network');
   return {data:opts.wrong?{...row,freelancer_id:other}:row};
  }};return q;}};
 const api=new Function('CU','window','document','DB','supaClient','AX_PROFILE_PUBLIC_FIELDS','showToast','updateAvatarsEverywhere','console',source+'\nreturn {axSetPayoutDetails,axClearPayoutDetails,axPayoutPatch,savePaymentDetails,loadFreelancerProfile};')(CU,window,document,DB,supaClient,'id,skills',(m,t)=>state.toast.push([m,t]),()=>{}, {warn(){}});
 if(!opts.unloaded){api.axSetPayoutDetails(row);for(const [id,key] of Object.entries({'prof-upi':'upiId','prof-bank-name':'bankAccountName','prof-bank-acc':'bankAccountNumber','prof-ifsc':'ifscCode'}))fields[id].value=CU[key]??'';}
 return {...api,CU,window,state,fields};
}
const success=f=>f.state.toast.some(x=>x[1]==='ok');
const save=f=>{f.fields['prof-upi'].value='new@upi';return f.savePaymentDetails()};
const cases=[
 ['confirmed save updates local details and preserves leading zero',async()=>{const f=fixture();await save(f);check(success(f)&&f.CU.upiId==='new@upi'&&f.CU.bankAccountNumber==='000123456789'&&f.state.writes===1,'save')}],
 ['new row uses owner insert',async()=>{const f=fixture({noRow:true});await save(f);check(success(f)&&f.CU._payoutExists&&f.state.writes===1,'insert')}],
 ['failed save or concurrent stale update does not change local values',async()=>{for(const o of [{denied:true},{conflict:true}]){const f=fixture(o);await save(f);check(!success(f)&&f.CU.upiId==='old@upi'&&f.state.local===0,'failure')}}],
 ['lost response recovered by exact readback',async()=>{const f=fixture({lost:true});await save(f);check(success(f)&&f.state.reads===1&&f.CU.upiId==='new@upi','recover')}],
 ['wrong owner return requires exact readback',async()=>{const f=fixture({wrong:true});await save(f);check(success(f)&&f.state.reads===1,'wrong row')}],
 ['invalid UPI and incomplete bank group rejected before write',async()=>{for(const [id,v] of [['prof-upi','invalid'],['prof-bank-acc','12x'],['prof-ifsc','BAD'],['prof-bank-name','']]){const f=fixture();f.fields[id].value=v;await f.savePaymentDetails();check(!success(f)&&!f.state.writes,'format')}}],
 ['legacy untouched invalid bank values survive UPI update',async()=>{const f=fixture({row:{ifsc_code:'OLD'}});await save(f);check(success(f)&&f.CU.ifscCode==='OLD','legacy')}],
 ['unloaded data or mismatched session cannot save',async()=>{for(const o of [{unloaded:true},{session:other}]){const f=fixture(o);await save(f);check(!success(f)&&!f.state.writes,'unloaded')} }],
 ['account change during write does not mutate current state',async()=>{const f=fixture({switchWrite:true});await save(f);check(!success(f)&&f.CU.upiId==='old@upi'&&f.state.local===0,'stale')}],
 ['duplicate click creates one request',async()=>{let release;const f=fixture({writeWait:new Promise(r=>release=r)});const p=save(f);await save(f);release();await p;check(f.state.writes===1,'duplicate')}],
 ['logout cleanup clears DOM attributes and memory',async()=>{const f=fixture();f.axClearPayoutDetails();check(!('upiId' in f.CU)&&!('_payoutLoaded' in f.CU)&&f.fields['prof-bank-acc'].value===''&&f.fields['prof-bank-acc'].cleared,'cleanup')}],
 ['payout load rejects stale account or failed query',async()=>{for(const o of [{switchRead:true},{readFail:true}]){const f=fixture({...o,unloaded:true});await f.loadFreelancerProfile();check(!f.CU._payoutLoaded&&!f.CU.upiId,'read isolation')}}],
 ['creator profile load does not query payout table',async()=>{const f=fixture({unloaded:true});f.CU.role='creator';await f.loadFreelancerProfile();check(!f.state.reads&&!f.CU._payoutLoaded,'creator')}]
];
for(const [name,fn] of cases)test(name,fn);
