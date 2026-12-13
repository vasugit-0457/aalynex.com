// Temporary PROJECT-payment maintenance pause.
// No database writes or Razorpay requests.

const headers = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve((req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers });
  }

  if (req.method !== "POST") {
    return new Response(
      JSON.stringify({ error: "Method not allowed" }),
      { status: 405, headers: { ...headers, Allow: "POST, OPTIONS" } },
    );
  }

  return new Response(
    JSON.stringify({
      code: "PROJECT_PAYMENTS_MAINTENANCE",
      error:
        "Project payments are temporarily paused for maintenance. " +
        "If already charged, do not pay again; contact support for verification.",
    }),
    { status: 503, headers },
  );
});