import {test} from 'node:test';
import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../js/main.js',import.meta.url),'utf8');
const source=s.slice(s.indexOf('async function axRestoreVerifiedSession()'),s.indexOf("window.addEventListener('load', async () => {"));

const check=(v,m)=>{if(!v)throw Error(m)};
const user={id:'synthetic-user',email:'example@example.com',email_confirmed_at:'now',is_anonymous:false};
function fixture(opts={}){
 const window={_accountSessionEpoch:1,sessionStorage:{getItem:()=>opts.resetPending?'1':null}},state={reads:0,profiles:0,logins:[],recoveries:[]};
 const client={auth:{getSession:async()=>({data:{session:opts.noSession?null:{user:{...user,...opts.cached}}},error:opts.sessionError}),getUser:async()=>{state.reads++;if(opts.changeAt===state.reads)window._accountSessionEpoch++;return {data:{user:opts.missingUser?null:{...user,...opts.verified,...(state.reads===2?opts.latest:{})}},error:opts.userError};}},from(table){check(table==='profiles','table');return {select(){return this},eq(k,v){check(k==='id'&&v===user.id,'profile scope');return this},async maybeSingle(){state.profiles++;if(opts.changeProfile)window._accountSessionEpoch++;return {data:opts.missingProfile?null:{id:user.id,name:'Example',role:'creator',...opts.profile},error:opts.profileError};}}}};
 const api=new Function('window','CU','supaClient','AX_PROFILE_PUBLIC_FIELDS','axGetOwnPhone','loginSuccess','showVerifiedSignupRecovery','console',source+'\nreturn axRestoreVerifiedSession;')(window,null,client,'id,role,name',async()=>'',u=>state.logins.push(u),u=>{state.recoveries.push(u);return true},{warn(){}});
 return {run:api,state};
}
const cases=[
 ['pending reset marker prevents automatic dashboard restore',async()=>{const f=fixture({resetPending:true});check(!await f.run()&&!f.state.reads&&!f.state.profiles,'pending reset')}],
 ['verified restored session uses server email and role',async()=>{for(const role of ['creator','freelancer']){const f=fixture({cached:{email:'stale@example.com'},profile:{role}});check(await f.run()&&f.state.logins.length===1&&f.state.logins[0].email===user.email&&f.state.logins[0].role===role&&f.state.reads===2,'verified restore')}}],
 ['no session or session error avoids auth and profile requests',async()=>{for(const opts of [{noSession:true},{sessionError:true}]){const f=fixture(opts);check(!await f.run()&&!f.state.reads&&!f.state.profiles,'session')}}],
 ['unverified anonymous missing or mismatched user fails before profile lookup',async()=>{for(const opts of [{verified:{email_confirmed_at:null}},{verified:{is_anonymous:true}},{verified:{email:''}},{verified:{id:'other'}},{missingUser:true},{userError:true}]){const f=fixture(opts);check(!await f.run()&&!f.state.profiles&&!f.state.logins.length,'unverified')}}],
 ['wrong role or wrong profile owner never restores',async()=>{for(const profile of [{role:'admin'},{role:null},{id:'other'}]){const f=fixture({profile});check(!await f.run()&&!f.state.logins.length,'profile')}}],
 ['profile lookup errors never enter onboarding',async()=>{const f=fixture({profileError:true,missingProfile:true});check(!await f.run()&&!f.state.recoveries.length,'lookup')}],
 ['verified missing profile restores recovery without creation',async()=>{const f=fixture({missingProfile:true});check(await f.run()&&f.state.recoveries.length===1&&!f.state.logins.length,'recovery')}],
 ['changed user or email or verification after profile read fails closed',async()=>{for(const latest of [{id:'other'},{email:'changed@example.com'},{email_confirmed_at:null},{is_anonymous:true}]){const f=fixture({latest});check(!await f.run()&&!f.state.logins.length,'latest')}}],
 ['account epoch change abandons stale restore without landing override',async()=>{for(const opts of [{changeAt:1},{changeAt:2},{changeProfile:true}]){const f=fixture(opts);check(await f.run()&&!f.state.logins.length&&!f.state.recoveries.length,'epoch')}}]
];
for(const [name,fn] of cases)test(name,fn);
