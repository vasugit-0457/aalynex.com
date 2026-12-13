import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const checkSvg = `<svg width="48" height="48" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="24" cy="24" r="24" fill="#16A34A"/><path d="M14 25L21 32L34 17" stroke="white" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const filmSvg = `<svg width="48" height="48" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="24" cy="24" r="24" fill="#E05C2A"/><rect x="11" y="15" width="18" height="14" rx="2" stroke="white" stroke-width="2" fill="none"/><path d="M29 19.5L37 16V30L29 26.5V19.5Z" stroke="white" stroke-width="2" stroke-linejoin="round" fill="none"/></svg>`;

const arrowSvg = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" style="vertical-align:middle;margin-left:6px;"><path d="M3 8H13M13 8L9 4M13 8L9 12" stroke="white" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const dividerSvg = `<svg width="100%" height="1" viewBox="0 0 500 1" xmlns="http://www.w3.org/2000/svg"><line x1="0" y1="0" x2="500" y2="0" stroke="#E5E7EB" stroke-width="1"/></svg>`;

function decodeEmailEvent(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const prefixes = [
    ['New project request: ', 'project_request'], ['Your project was accepted: ', 'project_accepted'],
    ['Final video delivered: ', 'final_uploaded'], ['Payment received: ', 'payment_done']
  ];
  let type = input.type, title = input.projectTitle, recipient = input.toUserId;
  if (!type && typeof input.subject === 'string') {
    const match = prefixes.find(([prefix]) => input.subject.startsWith(prefix));
    if (!match) return null;
    type = match[1]; title = input.subject.slice(match[0].length);
  } else if (!type || ['new_project','new_project_request'].includes(type)) type = 'project_request';
  if (!['project_request','project_accepted','final_uploaded','payment_done'].includes(type)) return null;
  recipient = recipient || (['project_accepted','final_uploaded'].includes(type) ? input.creatorId : input.freelancerId);
  const id = input.projectId || input.project_id || null;
  if (id !== null && (typeof id !== 'string' || !id || id.length > 200)) return null;
  if (!id && (typeof title !== 'string' || !title || title.length > 500)) return null;
  if (typeof recipient !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(recipient)) return null;
  return {type,title,recipient,id};
}
function authorizedEmailEvent(event, actor, project) {
  if (!event || !actor || !project || actor === event.recipient) return false;
  if (event.id && project.id !== event.id) return false;
  if (!event.id && project.title !== event.title) return false;
  const creator = project.creator_id, freelancer = project.freelancer_id;
  if (event.type === 'project_request') return creator === actor && project.status === 'open' && !freelancer && !project.open_market && Array.isArray(project.invited_freelancers) && project.invited_freelancers.includes(event.recipient);
  if (event.type === 'project_accepted') return freelancer === actor && creator === event.recipient && project.status === 'ongoing';
  if (event.type === 'final_uploaded') return freelancer === actor && creator === event.recipient && project.status === 'ongoing' && project.edited_uploaded === true && project.paid !== true;
  if (event.type === 'payment_done') return creator === actor && freelancer === event.recipient && project.status === 'completed' && project.paid === true;
  return false;
}
function emailEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function emailSubject(value) { return String(value ?? '').replace(/[\r\n\u0000-\u001f\u007f]/g, ' ').slice(0, 300); }

function reply(status, data) { return new Response(JSON.stringify(data), {status,headers:{...corsHeaders,"Content-Type":"application/json"}}); }
serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    if (req.method !== "POST") return reply(405, {ok:false,error:"Method not allowed"});
    const auth = req.headers.get("Authorization") || "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    if (!token) return reply(401, {ok:false,error:"Sign in required"});
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const {data: identity,error: identityError} = await admin.auth.getUser(token);
    if (identityError || !identity?.user?.id) return reply(401, {ok:false,error:"Sign in required"});
    const actor = identity.user.id;
    const input = await req.json();
    const event = decodeEmailEvent(input);
    if (!event) return reply(400,{ok:false,error:"Invalid notification request"});
    let query = admin.from("projects").select("id,creator_id,freelancer_id,invited_freelancers,title,budget,deadline,content_type,status,edited_uploaded,paid,open_market,rating");
    query = query.eq(["project_accepted","final_uploaded"].includes(event.type) ? "freelancer_id" : "creator_id",actor);
    if (event.id) query = query.eq("id",event.id);
    else query = query.eq("title",event.title);
    if (["project_accepted","final_uploaded"].includes(event.type)) query=query.eq("creator_id",event.recipient);
    else if(event.type==="payment_done") query=query.eq("freelancer_id",event.recipient);
    else query=query.contains("invited_freelancers",[event.recipient]);
    const {data: candidates,error: projectError} = await query.limit(50);
    if (projectError) return reply(503,{ok:false,error:"Notification verification unavailable"});
    const matched=(candidates||[]).filter(project=>authorizedEmailEvent(event,actor,project));
    if(matched.length!==1) return reply(403,{ok:false,error:"Project notification not authorized"});
    const project=matched[0];
    let paymentAmount=project.budget;
    if(event.type==="payment_done"){
      const {data: records,error: paymentError}=await admin.from("payments").select("id,amount,currency").eq("project_id",project.id).eq("creator_id",actor).eq("freelancer_id",event.recipient).eq("status","paid").limit(2);
      if(paymentError || records?.length!==1 || records[0].currency!=="INR" || !Number.isFinite(Number(records[0].amount)) || Number(records[0].amount)<=0) return reply(403,{ok:false,error:"Payment evidence unavailable"});
      paymentAmount=records[0].amount;
    }
    const {data: profile,error: profileError}=await admin.from("profiles").select("name").eq("id",actor).single();
    if(profileError || !profile) return reply(503,{ok:false,error:"Notification verification unavailable"});
    const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([event.type,project.id,event.recipient])));
    const idempotencyKey="aalynex-"+Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
    const body={type:event.type,creatorId:project.creator_id,freelancerId:event.type==="project_request"?event.recipient:project.freelancer_id,
      projectTitle:emailEscape(project.title),budget:project.budget,deadline:project.deadline,contentType:emailEscape(project.content_type),
      freelancerName:emailEscape(profile.name||"Editor"),creatorName:emailEscape(profile.name||"Creator"),amount:paymentAmount,rating:project.rating};

    // ── Project Accepted → Email to Creator ──
    if (body.type === "project_accepted") {
      const { creatorId, projectTitle, budget, deadline, contentType, freelancerName } = body;

      const { data: creatorData } = await admin.auth.admin.getUserById(creatorId);
      const email = creatorData?.user?.email;
      if (!email) throw new Error("Creator email not found");

      const deadlineFormatted = new Date(deadline).toLocaleDateString("en-IN", {
        day: "numeric", month: "long", year: "numeric"
      });

      const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1.0"/>
<title>Project Accepted — Aalynex</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box;}
  body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;background:#F4F4F0;color:#1A1917;}
  .outer{padding:40px 16px;}
  .card{max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 2px 16px rgba(0,0,0,0.07);}
  .header{background:linear-gradient(135deg,#16A34A 0%,#15803D 100%);padding:40px 40px 32px;text-align:center;}
  .header-icon{margin-bottom:18px;}
  .header-title{font-size:22px;font-weight:700;color:#ffffff;letter-spacing:-0.3px;margin-bottom:6px;}
  .header-sub{font-size:14px;color:rgba(255,255,255,0.80);font-weight:400;}
  .body{padding:32px 40px;}
  .greeting{font-size:15px;color:#374151;line-height:1.65;margin-bottom:24px;}
  .greeting strong{color:#111827;font-weight:600;}
  .info-table{width:100%;border-collapse:collapse;border-radius:10px;overflow:hidden;border:1px solid #E5E7EB;margin-bottom:28px;}
  .info-table tr{border-bottom:1px solid #E5E7EB;}
  .info-table tr:last-child{border-bottom:none;}
  .info-table td{padding:11px 16px;font-size:13.5px;}
  .info-table .key{color:#6B7280;font-weight:500;width:38%;background:#F9FAFB;}
  .info-table .val{color:#111827;font-weight:600;}
  .val-green{color:#15803D !important;}
  .cta-wrap{text-align:center;margin:28px 0 8px;}
  .cta-btn{display:inline-block;padding:13px 32px;background:linear-gradient(135deg,#16A34A,#15803D);color:#ffffff;text-decoration:none;border-radius:10px;font-size:14px;font-weight:600;letter-spacing:-0.1px;}
  .divider{margin:24px 0;}
  .footer-note{font-size:12px;color:#9CA3AF;text-align:center;line-height:1.7;padding:0 20px 28px;}
  .logo-text{font-size:13px;font-weight:700;color:rgba(255,255,255,0.9);letter-spacing:0.5px;text-transform:uppercase;margin-bottom:20px;}
</style>
</head>
<body>
<div class="outer">
  <div class="card">
    <div class="header">
      <div class="logo-text">Aalynex</div>
      <div class="header-icon">${checkSvg}</div>
      <div class="header-title">Project Accepted Successfully</div>
      <div class="header-sub">${freelancerName} is ready to start working with you</div>
    </div>
    <div class="body">
      <p class="greeting">
        Your project has been accepted by <strong>${freelancerName}</strong> on Aalynex.
        You can now head to your dashboard, connect via chat, and begin the collaboration.
      </p>
      <table class="info-table">
        <tr><td class="key">Project Title</td><td class="val">${projectTitle}</td></tr>
        <tr><td class="key">Content Type</td><td class="val">${contentType}</td></tr>
        <tr><td class="key">Budget</td><td class="val val-green">₹${Number(budget).toLocaleString("en-IN")}</td></tr>
        <tr><td class="key">Deadline</td><td class="val">${deadlineFormatted}</td></tr>
        <tr><td class="key">Accepted By</td><td class="val">${freelancerName}</td></tr>
      </table>
      <div class="cta-wrap">
        <a class="cta-btn" href="https://aalynex.com">Go to Dashboard${arrowSvg}</a>
      </div>
      <div class="divider">${dividerSvg}</div>
      <p class="footer-note">
        You received this email because a freelancer accepted your project on Aalynex.<br/>
        &copy; ${new Date().getFullYear()} Aalynex. All rights reserved.
      </p>
    </div>
  </div>
</div>
</body>
</html>`;


      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${Deno.env.get("RESEND_API_KEY")}`,
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          from: "Aalynex <noreply@aalynex.com>",
          to: [email],
          subject: emailSubject(`Project Accepted — ${freelancerName} is ready to start on "${projectTitle}"`),
          html,
        }),
      });

      if (!res.ok) return reply(502,{ok:false,error:"Email provider did not accept the notification"});
      return reply(200,{ok:true});
    }
    // ── Final Video Uploaded → Email to Creator ──
if (body.type === "final_uploaded") {
  const { creatorId, projectTitle, freelancerName } = body;

  const { data: creatorData } = await admin.auth.admin.getUserById(creatorId);
  const email = creatorData?.user?.email;
  if (!email) throw new Error("Creator email not found");

  const playCircleSvg = `<svg width="48" height="48" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="24" cy="24" r="24" fill="#7C3AED"/><polygon points="19,15 35,24 19,33" fill="white"/></svg>`;
  const arrowSvg = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" style="vertical-align:middle;margin-left:6px;"><path d="M3 8H13M13 8L9 4M13 8L9 12" stroke="white" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const dividerSvg = `<svg width="100%" height="1" viewBox="0 0 500 1" xmlns="http://www.w3.org/2000/svg"><line x1="0" y1="0" x2="500" y2="0" stroke="#E5E7EB" stroke-width="1"/></svg>`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1.0"/>
<title>Final Video Ready — Aalynex</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box;}
  body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;background:#F4F4F0;color:#1A1917;}
  .outer{padding:40px 16px;}
  .card{max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 2px 16px rgba(0,0,0,0.07);}
  .header{background:linear-gradient(135deg,#7C3AED 0%,#6D28D9 100%);padding:40px 40px 32px;text-align:center;}
  .header-icon{margin-bottom:18px;}
  .header-title{font-size:22px;font-weight:700;color:#ffffff;letter-spacing:-0.3px;margin-bottom:6px;}
  .header-sub{font-size:14px;color:rgba(255,255,255,0.80);font-weight:400;}
  .body{padding:32px 40px;}
  .greeting{font-size:15px;color:#374151;line-height:1.65;margin-bottom:24px;}
  .greeting strong{color:#111827;font-weight:600;}
  .info-table{width:100%;border-collapse:collapse;border-radius:10px;overflow:hidden;border:1px solid #E5E7EB;margin-bottom:28px;}
  .info-table tr{border-bottom:1px solid #E5E7EB;}
  .info-table tr:last-child{border-bottom:none;}
  .info-table td{padding:11px 16px;font-size:13.5px;}
  .info-table .key{color:#6B7280;font-weight:500;width:38%;background:#F9FAFB;}
  .info-table .val{color:#111827;font-weight:600;}
  .steps-box{background:#F5F3FF;border:1px solid #DDD6FE;border-radius:10px;padding:16px 20px;margin-bottom:24px;}
  .steps-title{font-size:13px;font-weight:600;color:#5B21B6;margin-bottom:10px;}
  .step-row{display:flex;align-items:flex-start;gap:10px;margin-bottom:8px;font-size:13px;color:#374151;}
  .step-row:last-child{margin-bottom:0;}
  .step-num{background:#7C3AED;color:#fff;border-radius:50%;width:18px;height:18px;display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;flex-shrink:0;margin-top:1px;}
  .cta-wrap{text-align:center;margin:28px 0 8px;}
  .cta-btn{display:inline-block;padding:13px 32px;background:linear-gradient(135deg,#7C3AED,#6D28D9);color:#ffffff;text-decoration:none;border-radius:10px;font-size:14px;font-weight:600;letter-spacing:-0.1px;}
  .divider{margin:24px 0;}
  .footer-note{font-size:12px;color:#9CA3AF;text-align:center;line-height:1.7;padding:0 20px 28px;}
  .logo-text{font-size:13px;font-weight:700;color:rgba(255,255,255,0.9);letter-spacing:0.5px;text-transform:uppercase;margin-bottom:20px;}
</style>
</head>
<body>
<div class="outer">
  <div class="card">
    <div class="header">
      <div class="logo-text">Aalynex</div>
      <div class="header-icon">${playCircleSvg}</div>
      <div class="header-title">Your Final Video is Ready</div>
      <div class="header-sub">${freelancerName} has delivered the edited video</div>
    </div>
    <div class="body">
      <p class="greeting">
        <strong>${freelancerName}</strong> has uploaded the final edited video for your project
        <strong>"${projectTitle}"</strong>. Please review it and complete the payment to download.
      </p>
      <table class="info-table">
        <tr><td class="key">Project Title</td><td class="val">${projectTitle}</td></tr>
        <tr><td class="key">Delivered By</td><td class="val">${freelancerName}</td></tr>
        <tr><td class="key">Status</td><td class="val" style="color:#7C3AED;">Awaiting Your Review</td></tr>
      </table>
      <div class="steps-box">
        <div class="steps-title">What to do next</div>
        <div class="step-row">
          <div class="step-num">1</div>
          <span>Log in to Aalynex and go to your project dashboard.</span>
        </div>
        <div class="step-row">
          <div class="step-num">2</div>
          <span>Preview the final video in the chat or project workflow.</span>
        </div>
        <div class="step-row">
          <div class="step-num">3</div>
          <span>If satisfied, click <strong>Approve &amp; Pay</strong> to release payment and download the file.</span>
        </div>
      </div>
      <div class="cta-wrap">
        <a class="cta-btn" href="https://aalynex.com">Review &amp; Approve${arrowSvg}</a>
      </div>
      <div class="divider">${dividerSvg}</div>
      <p class="footer-note">
        You received this email because a freelancer delivered work on your Aalynex project.<br/>
        &copy; ${new Date().getFullYear()} Aalynex. All rights reserved.
      </p>
    </div>
  </div>
</div>
</body>
</html>`;

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${Deno.env.get("RESEND_API_KEY")}`,
          "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({
      from: "Aalynex <noreply@aalynex.com>",
      to: [email],
      subject: emailSubject(`Final Video Ready — "${projectTitle}" is waiting for your review`),
      html,
    }),
  });

  if (!res.ok) return reply(502,{ok:false,error:"Email provider did not accept the notification"});
      return reply(200,{ok:true});
}
// ── Payment Done → Email to Freelancer ──
if (body.type === "payment_done") {
  const { freelancerId, projectTitle, amount, rating, creatorName } = body;

  const { data: freelancerData } = await admin.auth.admin.getUserById(freelancerId);
  const email = freelancerData?.user?.email;
  if (!email) throw new Error("Freelancer email not found");

  const stars = Number(rating) || 0;
  const starsFilled = `<svg width="18" height="18" viewBox="0 0 24 24" fill="#F59E0B" xmlns="http://www.w3.org/2000/svg"><polygon points="12,2 15.09,8.26 22,9.27 17,14.14 18.18,21.02 12,17.77 5.82,21.02 7,14.14 2,9.27 8.91,8.26"/></svg>`;
  const starsEmpty = `<svg width="18" height="18" viewBox="0 0 24 24" fill="#E5E7EB" xmlns="http://www.w3.org/2000/svg"><polygon points="12,2 15.09,8.26 22,9.27 17,14.14 18.18,21.02 12,17.77 5.82,21.02 7,14.14 2,9.27 8.91,8.26"/></svg>`;
  const starsHtml = Array.from({length: 5}, (_, i) => i < stars ? starsFilled : starsEmpty).join('');

  const walletSvg = `<svg width="48" height="48" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="24" cy="24" r="24" fill="#16A34A"/><rect x="11" y="16" width="26" height="18" rx="3" stroke="white" stroke-width="2" fill="none"/><path d="M11 21h26" stroke="white" stroke-width="2"/><circle cx="33" cy="27" r="2" fill="white"/></svg>`;
  const arrowSvg = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" style="vertical-align:middle;margin-left:6px;"><path d="M3 8H13M13 8L9 4M13 8L9 12" stroke="white" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const dividerSvg = `<svg width="100%" height="1" viewBox="0 0 500 1" xmlns="http://www.w3.org/2000/svg"><line x1="0" y1="0" x2="500" y2="0" stroke="#E5E7EB" stroke-width="1"/></svg>`;
  const calSvg = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#15803D" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle;margin-right:5px;"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1.0"/>
<title>Payment Received — Aalynex</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box;}
  body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;background:#F4F4F0;color:#1A1917;}
  .outer{padding:40px 16px;}
  .card{max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 2px 16px rgba(0,0,0,0.07);}
  .header{background:linear-gradient(135deg,#16A34A 0%,#15803D 100%);padding:40px 40px 32px;text-align:center;}
  .header-icon{margin-bottom:18px;}
  .header-title{font-size:22px;font-weight:700;color:#ffffff;letter-spacing:-0.3px;margin-bottom:6px;}
  .header-sub{font-size:14px;color:rgba(255,255,255,0.80);font-weight:400;}
  .body{padding:32px 40px;}
  .greeting{font-size:15px;color:#374151;line-height:1.65;margin-bottom:24px;}
  .greeting strong{color:#111827;font-weight:600;}
  .amount-box{background:#F0FDF4;border:1px solid #BBF7D0;border-radius:12px;padding:20px;text-align:center;margin-bottom:24px;}
  .amount-label{font-size:12px;color:#15803D;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;margin-bottom:6px;}
  .amount-value{font-size:32px;font-weight:700;color:#15803D;letter-spacing:-0.5px;}
  .amount-note{font-size:12px;color:#6B7280;margin-top:4px;}
  .info-table{width:100%;border-collapse:collapse;border-radius:10px;overflow:hidden;border:1px solid #E5E7EB;margin-bottom:24px;}
  .info-table tr{border-bottom:1px solid #E5E7EB;}
  .info-table tr:last-child{border-bottom:none;}
  .info-table td{padding:11px 16px;font-size:13.5px;}
  .info-table .key{color:#6B7280;font-weight:500;width:38%;background:#F9FAFB;}
  .info-table .val{color:#111827;font-weight:600;}
  .rating-box{background:#FFFBEB;border:1px solid #FDE68A;border-radius:10px;padding:14px 18px;margin-bottom:24px;display:flex;align-items:center;justify-content:space-between;}
  .rating-label{font-size:13px;color:#92400E;font-weight:500;}
  .rating-stars{display:flex;gap:2px;align-items:center;}
  .payout-box{background:#F0FDF4;border:1px solid #BBF7D0;border-radius:10px;padding:14px 18px;margin-bottom:24px;font-size:13px;color:#166534;line-height:1.6;}
  .payout-box strong{font-weight:600;}
  .cta-wrap{text-align:center;margin:28px 0 8px;}
  .cta-btn{display:inline-block;padding:13px 32px;background:linear-gradient(135deg,#16A34A,#15803D);color:#ffffff;text-decoration:none;border-radius:10px;font-size:14px;font-weight:600;letter-spacing:-0.1px;}
  .thanks-box{text-align:center;padding:20px;background:#F9FAFB;border-radius:10px;margin-bottom:24px;}
  .thanks-title{font-size:16px;font-weight:700;color:#111827;margin-bottom:6px;}
  .thanks-sub{font-size:13px;color:#6B7280;line-height:1.6;}
  .divider{margin:24px 0;}
  .footer-note{font-size:12px;color:#9CA3AF;text-align:center;line-height:1.7;padding:0 20px 28px;}
  .logo-text{font-size:13px;font-weight:700;color:rgba(255,255,255,0.9);letter-spacing:0.5px;text-transform:uppercase;margin-bottom:20px;}
</style>
</head>
<body>
<div class="outer">
  <div class="card">
    <div class="header">
      <div class="logo-text">Aalynex</div>
      <div class="header-icon">${walletSvg}</div>
      <div class="header-title">Payment Received</div>
      <div class="header-sub">${creatorName} has completed the payment for your work</div>
    </div>
    <div class="body">
      <p class="greeting">
        Congratulations! <strong>${creatorName}</strong> has approved your delivered work and completed the payment for the project <strong>"${projectTitle}"</strong>.
      </p>

      <div class="amount-box">
        <div class="amount-label">Client Payment</div>
        <div class="amount-value">₹${Number(amount).toLocaleString("en-IN")}</div>
        <div class="amount-note">Client payment — before platform fee deduction</div>
      </div>

      <table class="info-table">
        <tr><td class="key">Project</td><td class="val">${projectTitle}</td></tr>
        <tr><td class="key">Paid By</td><td class="val">${creatorName}</td></tr>
        <tr><td class="key">Amount</td><td class="val" style="color:#15803D;">₹${Number(amount).toLocaleString("en-IN")}</td></tr>
        <tr><td class="key">Status</td><td class="val" style="color:#15803D;">Payment Confirmed</td></tr>
      </table>

      ${stars > 0 ? `
      <div class="rating-box">
        <div class="rating-label">Your rating from ${creatorName}</div>
        <div class="rating-stars">${starsHtml}<span style="font-size:13px;font-weight:700;color:#92400E;margin-left:6px;">${stars}/5</span></div>
      </div>` : ''}

      <div class="payout-box">
        ${calSvg}
        <strong>Payout Schedule — </strong>Check your earnings dashboard for the actual payout status and any pending settlement. Please ensure your UPI ID or bank account details are up to date.
      </div>

      <div class="thanks-box">
        <div class="thanks-title">Thank you for delivering great work</div>
        <div class="thanks-sub">Your professionalism and quality make Aalynex better for everyone.<br/>We look forward to seeing you grow on the platform.</div>
      </div>

      <div class="cta-wrap">
        <a class="cta-btn" href="https://aalynex.com">View Your Earnings${arrowSvg}</a>
      </div>
      <div class="divider">${dividerSvg}</div>
      <p class="footer-note">
        You received this email because a payment was completed for your project on Aalynex.<br/>
        &copy; ${new Date().getFullYear()} Aalynex. All rights reserved.
      </p>
    </div>
  </div>
</div>
</body>
</html>`;

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${Deno.env.get("RESEND_API_KEY")}`,
          "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({
      from: "Aalynex <noreply@aalynex.com>",
      to: [email],
      subject: emailSubject(`Payment Received — ₹${Number(amount).toLocaleString("en-IN")} for "${projectTitle}"`),
      html,
    }),
  });

  if (!res.ok) return reply(502,{ok:false,error:"Email provider did not accept the notification"});
      return reply(200,{ok:true});
}


    // ── New Project Request → Email to Freelancer ──
    const { freelancerId, projectTitle, budget, deadline, contentType, creatorName } = body;

    const { data: userData } = await admin.auth.admin.getUserById(freelancerId);
    const email = userData?.user?.email;
    if (!email) throw new Error("Freelancer email not found");

    const deadlineFormatted = new Date(deadline).toLocaleDateString("en-IN", {
      day: "numeric", month: "long", year: "numeric"
    });

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1.0"/>
<title>New Project Request — Aalynex</title>
<style>
  *{margin:0;padding:0;box-sizing:border-box;}
  body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;background:#F4F4F0;color:#1A1917;}
  .outer{padding:40px 16px;}
  .card{max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 2px 16px rgba(0,0,0,0.07);}
  .header{background:linear-gradient(135deg,#E05C2A 0%,#F07A45 100%);padding:40px 40px 32px;text-align:center;}
  .header-icon{margin-bottom:18px;}
  .header-title{font-size:22px;font-weight:700;color:#ffffff;letter-spacing:-0.3px;margin-bottom:6px;}
  .header-sub{font-size:14px;color:rgba(255,255,255,0.80);font-weight:400;}
  .body{padding:32px 40px;}
  .greeting{font-size:15px;color:#374151;line-height:1.65;margin-bottom:24px;}
  .greeting strong{color:#111827;font-weight:600;}
  .info-table{width:100%;border-collapse:collapse;border-radius:10px;overflow:hidden;border:1px solid #E5E7EB;margin-bottom:28px;}
  .info-table tr{border-bottom:1px solid #E5E7EB;}
  .info-table tr:last-child{border-bottom:none;}
  .info-table td{padding:11px 16px;font-size:13.5px;}
  .info-table .key{color:#6B7280;font-weight:500;width:38%;background:#F9FAFB;}
  .info-table .val{color:#111827;font-weight:600;}
  .val-orange{color:#C2410C !important;}
  .cta-wrap{text-align:center;margin:28px 0 8px;}
  .cta-btn{display:inline-block;padding:13px 32px;background:linear-gradient(135deg,#E05C2A,#F07A45);color:#ffffff;text-decoration:none;border-radius:10px;font-size:14px;font-weight:600;letter-spacing:-0.1px;}
  .urgency-note{background:#FFF7ED;border:1px solid #FED7AA;border-radius:8px;padding:12px 16px;font-size:13px;color:#92400E;margin-bottom:24px;text-align:center;font-weight:500;}
  .divider{margin:24px 0;}
  .footer-note{font-size:12px;color:#9CA3AF;text-align:center;line-height:1.7;padding:0 20px 28px;}
  .logo-text{font-size:13px;font-weight:700;color:rgba(255,255,255,0.9);letter-spacing:0.5px;text-transform:uppercase;margin-bottom:20px;}
</style>
</head>
<body>
<div class="outer">
  <div class="card">
    <div class="header">
      <div class="logo-text">Aalynex</div>
      <div class="header-icon">${filmSvg}</div>
      <div class="header-title">New Project Request</div>
      <div class="header-sub">${creatorName} wants to work with you</div>
    </div>
    <div class="body">
      <div class="urgency-note">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#92400E" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle;margin-right:5px;"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
        Act quickly — the first freelancer to accept gets the project.
      </div>
      <p class="greeting">
        You have received a new project request from <strong>${creatorName}</strong> on Aalynex.
        Review the details below and log in to accept before someone else does.
      </p>
      <table class="info-table">
        <tr><td class="key">Project Title</td><td class="val">${projectTitle}</td></tr>
        <tr><td class="key">Content Type</td><td class="val">${contentType}</td></tr>
        <tr><td class="key">Budget</td><td class="val val-orange">₹${Number(budget).toLocaleString("en-IN")}</td></tr>
        <tr><td class="key">Deadline</td><td class="val">${deadlineFormatted}</td></tr>
        <tr><td class="key">Posted By</td><td class="val">${creatorName}</td></tr>
      </table>
      <div class="cta-wrap">
        <a class="cta-btn" href="https://aalynex.com">View &amp; Accept Project${arrowSvg}</a>
      </div>
      <div class="divider">${dividerSvg}</div>
      <p class="footer-note">
        You received this email because your profile is listed on Aalynex.<br/>
        &copy; ${new Date().getFullYear()} Aalynex. All rights reserved.
      </p>
    </div>
  </div>
</div>
</body>
</html>`;

    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${Deno.env.get("RESEND_API_KEY")}`,
          "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify({
        from: "Aalynex <noreply@aalynex.com>",
        to: [email],
        subject: emailSubject(`New Project Request — "${projectTitle}" by ${creatorName} · ₹${Number(budget).toLocaleString("en-IN")}`),
        html,
      }),
    });

    if (!res.ok) return reply(502,{ok:false,error:"Email provider did not accept the notification"});
      return reply(200,{ok:true});

  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: "Notification could not be sent" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
