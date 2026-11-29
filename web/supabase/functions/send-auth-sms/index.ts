// Retired by BeBoss: Supabase Auth must deliver OTPs through its configured
// native Phone provider. Disable the legacy Auth Send SMS hook in the Supabase
// dashboard after configuring that provider; this endpoint intentionally sends
// no messages and contains no third-party SMS credentials.
Deno.serve((req: Request) => {
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: { http_code: 405, message: "Method not allowed" } }), {
      status: 405,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  }

  console.warn("[BeBoss Auth SMS] Retired legacy SMS hook invoked. Disable this Auth hook and use the Supabase Phone provider.");
  return new Response(JSON.stringify({
    error: {
      http_code: 410,
      message: "The legacy BeBoss SMS hook is retired. Disable the Send SMS Auth hook and configure a supported native Supabase Auth Phone provider.",
    },
  }), {
    status: 410,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
});
