import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { S3Client, PutObjectCommand, GetObjectCommand } from "https://esm.sh/@aws-sdk/client-s3@3";
import { getSignedUrl } from "https://esm.sh/@aws-sdk/s3-request-presigner@3";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {status, headers:{...corsHeaders,"Content-Type":"application/json"}});
}
function parseRequest(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const b = raw as Record<string, unknown>;
  if (b.action === "upload") {
    if (typeof b.fileName !== "string" || b.fileName.length > 512 || !b.fileName.trim() ||
        typeof b.fileType !== "string" || b.fileType.length > 200 ||
        /[\u0000-\u001f\u007f]/.test(b.fileName + b.fileType)) return null;
    const safeName = b.fileName.replace(/[^a-zA-Z0-9.\-_]/g, "");
    if (!safeName || safeName.includes("..")) return null;
    if (b.fileType && !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(b.fileType)) return null;
    return {action:"upload",safeName,fileType:b.fileType,fileKey:""};
  }
  if (b.action === "download" && typeof b.fileKey === "string" && b.fileKey.length <= 700)
    return {action:"download",safeName:"",fileType:"",fileKey:b.fileKey};
  return null;
}
serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") return json({error:"Method not allowed"},405);
  const authorization = req.headers.get("Authorization") || "";
  if (!/^Bearer [^\s]+$/i.test(authorization)) return json({error:"Unauthorized"},401);
  try {
    const s3 = new S3Client({
      region: Deno.env.get("AWS_REGION")!,
      credentials: {
        accessKeyId: Deno.env.get("AWS_ACCESS_KEY_ID")!,
        secretAccessKey: Deno.env.get("AWS_SECRET_ACCESS_KEY")!,
      },
    });

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authorization } } }
    );

    const { data: { user }, error } = await supabase.auth.getUser();
    if (error || !user) {
      return json({error:"Unauthorized"},401);
    }

    const length = Number(req.headers.get("content-length") || 0);
    if (length > 8192) return json({error:"Request too large"},413);
    const raw = await req.text();
    if (raw.length > 8192) return json({error:"Request too large"},413);
    let decoded: unknown;
    try { decoded=JSON.parse(raw); } catch (_) { return json({error:"Invalid JSON"},400); }
    const input=parseRequest(decoded);
    if (!input) return json({error:"Invalid request"},400);
    const {action,safeName,fileType,fileKey}=input;
    const BUCKET = Deno.env.get("S3_BUCKET_NAME")!;

    if (action === "upload") {
      const key = `users/${user.id}/${Date.now()}-${safeName}`;
      const command = new PutObjectCommand({
        Bucket: BUCKET,
        Key: key,
        ContentType: fileType,
      });
      const uploadUrl = await getSignedUrl(s3, command, { expiresIn: 60 });
      return new Response(JSON.stringify({ uploadUrl, key }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (action === "download") {
      // Legacy signer: only an authenticated uploader may download their
      // own unscoped legacy object. For cross-user, preview, and final files,
      // use the project-scoped signer that checks server payment proof.
      const candidate = typeof fileKey === "string" ? fileKey : "";
      const ownerPrefix = "users/" + user.id + "/";
      const safeKey = candidate.length > ownerPrefix.length &&
        candidate.length <= 700 &&
        candidate.startsWith(ownerPrefix) &&
        /^users\/[0-9a-f-]{36}\/[A-Za-z0-9._/-]+$/i.test(candidate) &&
        !candidate.includes("..") &&
        !candidate.includes("//") &&
        !candidate.includes("/projects/") &&
        !candidate.includes("\\");
      if (!safeKey) {
        return new Response(JSON.stringify({error:"secure_project_media_required"}), {
          status:403,
          headers:{...corsHeaders,"Content-Type":"application/json","Cache-Control":"no-store"}
        });
      }
      const command = new GetObjectCommand({ Bucket: BUCKET, Key: candidate });
      const downloadUrl = await getSignedUrl(s3, command, { expiresIn: 900 });
      return new Response(JSON.stringify({ downloadUrl }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ error: "Invalid action" }), {
      status: 400, headers: corsHeaders,
    });

  } catch (err) {
    return json({error:"Media service unavailable. Please retry."},500);
  }
});