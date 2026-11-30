import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { CRON, tick } from "../ops/cloudflare-home-market-clock.mjs";

test("private cron sends exactly one bounded signal to the fixed repository", async () => {
  const clock = {cron:CRON, scheduledTime: Date.parse("2026-12-01T06:12:00Z")};
  const calls = [];
  await tick(clock, {HS_HOME_CLOCK_TOKEN:"fixture-only"}, clock.scheduledTime+1500,
    async (url, opts) => { calls.push([url, opts]); return {status:204}; });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "https://api.github.com/repos/wl03049329-blip/-hs-invest/dispatches");
  assert.equal(calls[0][1].redirect, "error");
  assert.equal(JSON.parse(calls[0][1].body).client_payload.producer, "CLOUDFLARE_PRIMARY");
  assert.equal(worker.fetch, undefined);
});

test("late, invalid and rejected calls cannot silently retrigger", async () => {
  const clock = {cron:CRON, scheduledTime:Date.parse("2026-12-01T06:12:00Z")};
  const env = {HS_HOME_CLOCK_TOKEN:"fixture-only"};
  let count=0; const send=async()=>{count++;return {status:503};};
  await assert.rejects(tick(clock, env, clock.scheduledTime+16*60_000, send), /INVALID_CLOUDFLARE_CLOCK_SLOT/);
  await assert.rejects(tick(clock, {}, clock.scheduledTime, send), /CLOCK_CREDENTIAL_MISSING/);
  assert.equal(count,0);
  await assert.rejects(tick(clock,env,clock.scheduledTime,send), /CLOCK_DISPATCH_REJECTED/);
  assert.equal(count,1);
});
