const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "apikey, content-type, x-device-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function matchesSecret(expected: string, provided: string | null): boolean {
  if (!provided || expected.length !== provided.length) return false;
  let difference = 0;
  for (let i = 0; i < expected.length; i++) {
    difference |= expected.charCodeAt(i) ^ provided.charCodeAt(i);
  }
  return difference === 0;
}

function validNumber(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return jsonResponse({ error: "Use POST para enviar telemetria." }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.replace(/\/+$/, "");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const farmId = Deno.env.get("DEVICE_FARM_ID");
  const deviceId = Deno.env.get("DEVICE_ID");
  const deviceToken = Deno.env.get("DEVICE_TOKEN");
  const readingMode = Deno.env.get("TELEMETRY_MODE") ?? "test";
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  if (!supabaseUrl || !serviceRoleKey || !farmId || !deviceId || !deviceToken) {
    return jsonResponse({ error: "A configuração segura do dispositivo está incompleta." }, 503);
  }
  if (!uuidPattern.test(farmId) || !/^[a-zA-Z0-9_-]{1,64}$/.test(deviceId) || deviceToken.length < 32 || deviceToken.length > 128) {
    return jsonResponse({ error: "A configuração do dispositivo é inválida." }, 503);
  }
  if (readingMode !== "test" && readingMode !== "sensor") {
    return jsonResponse({ error: "TELEMETRY_MODE deve ser test ou sensor." }, 503);
  }
  if (!matchesSecret(deviceToken, request.headers.get("x-device-token"))) {
    return jsonResponse({ error: "Dispositivo não autorizado." }, 401);
  }

  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > 2048) {
    return jsonResponse({ error: "Payload muito grande." }, 413);
  }

  let payload: Record<string, unknown>;
  try {
    const text = await request.text();
    if (text.length > 2048) return jsonResponse({ error: "Payload muito grande." }, 413);
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return jsonResponse({ error: "O payload deve ser um objeto JSON." }, 400);
    }
    payload = parsed as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: "Envie um JSON válido." }, 400);
  }

  if (payload.mode !== readingMode) {
    return jsonResponse({ error: "O modo do payload não corresponde à configuração do servidor." }, 400);
  }
  const fields = [
    ["temperature_c", -40, 80],
    ["humidity_pct", 0, 100],
    ["pressure_hpa", 300, 1100],
    ["water_level_pct", 0, 100],
  ] as const;
  for (const [field, min, max] of fields) {
    if (!validNumber(payload[field], min, max)) {
      return jsonResponse({ error: `Leitura inválida: ${field}.` }, 400);
    }
  }

  const receivedAt = new Date().toISOString();
  let insertResponse: Response;
  try {
    insertResponse = await fetch(`${supabaseUrl}/rest/v1/telemetry_readings`, {
      method: "POST",
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({
        farm_id: farmId,
        device_id: deviceId,
        temperature_c: payload.temperature_c,
        humidity_pct: payload.humidity_pct,
        pressure_hpa: payload.pressure_hpa,
        water_level_pct: payload.water_level_pct,
        reading_mode: readingMode,
        received_at: receivedAt,
      }),
    });
  } catch (error) {
    console.error("Telemetry insert connection failed:", error);
    return jsonResponse({ error: "Falha de conexão ao salvar a telemetria." }, 502);
  }

  if (!insertResponse.ok) {
    console.error("Telemetry insert failed:", insertResponse.status, await insertResponse.text());
    return jsonResponse({ error: "Não foi possível salvar a telemetria." }, 502);
  }

  return jsonResponse({ ok: true, device_id: deviceId, received_at: receivedAt }, 201);
});
