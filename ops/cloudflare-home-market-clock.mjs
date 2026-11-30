// Cron-only: no public fetch handler, KV, external status body or paid bindings.
const ENDPOINT = "https://api.github.com/repos/wl03049329-blip/-hs-invest/dispatches";
export const CRON = "12,42 6-21 * * 1-5";

export async function tick(controller, env, now = Date.now(), send = fetch) {
  const slot = new Date(controller.scheduledTime);
  if (controller.cron !== CRON || !Number.isFinite(+slot) ||
      ![12, 42].includes(slot.getUTCMinutes()) || slot.getUTCSeconds() || slot.getUTCMilliseconds() ||
      slot.getUTCHours() < 6 || slot.getUTCHours() > 21 || ![1, 2, 3, 4, 5].includes(slot.getUTCDay()) ||
      now < +slot || now - +slot > 15 * 60_000) throw Error("INVALID_CLOUDFLARE_CLOCK_SLOT");
  if (!env.HS_HOME_CLOCK_TOKEN) throw Error("CLOCK_CREDENTIAL_MISSING");
  let result;
  try {
    result = await send(ENDPOINT, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(12_000),
      headers: {Authorization: "Bearer " + env.HS_HOME_CLOCK_TOKEN, "Content-Type": "application/json",
        "X-GitHub-Api-Version": "2026-03-10", Accept: "application/vnd.github+json", "User-Agent": "HS-Home-Clock/1.0"},
      body: JSON.stringify({event_type:"hs_home_market_tick_v1",
        client_payload:{producer:"CLOUDFLARE_PRIMARY",slot:slot.toISOString(),triggered_at:new Date(now).toISOString()}}),
    });
  } catch {
    throw Error("CLOCK_DISPATCH_TRANSPORT_FAILED");
  }
  if (result.status !== 204) {
    await result.body?.cancel();
    throw Error("CLOCK_DISPATCH_REJECTED");
  }
}

export default {scheduled(controller, env, ctx) { ctx.waitUntil(tick(controller, env)); }};
