import { describe, it, expect, vi, beforeEach } from "vitest";

let userId = "";
vi.mock("../src/auth", () => import("./session"));
import { mockSession } from "./session";
mockSession(() => ({ id: userId, plan: "pro" }));

import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import app from "../src/index";
import { sealTokens } from "../src/integrations/connection";
import { renewChannels, watchCalendar } from "../src/integrations/google-calendar/watch";
import { listOldestSyncs } from "../src/db/calendar-sync";
import { upsertConnection } from "../src/db/integrations";
import { sha256b64url } from "../src/lib/encoding";
import * as google from "./fixtures/google-calendar";

const ORIGIN = "https://mewki.mxrqz.com";
const HOOK = "https://api.mewki.mxrqz.com/webhooks/google-calendar";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

let routes: Record<string, (body: string) => Response>;
let calls: { url: string; body: string }[];

beforeEach(() => {
  userId = `watch-${crypto.randomUUID()}`;
  calls = [];
  routes = {
    "https://oauth2.googleapis.com/token": () => Response.json(google.token),
    "https://oauth2.googleapis.com/revoke": () => new Response(null, { status: 200 }),
    "https://openidconnect.googleapis.com/v1/userinfo": () => Response.json(google.userinfo),
    [google.EVENTS]: () => Response.json({ items: [], nextSyncToken: "tok-1" }),
    [google.WATCH]: (body) =>
      Response.json(google.channel(String(JSON.parse(body).id), Date.now() + 7 * DAY)),
    [google.STOP]: () => new Response(null, { status: 204 }),
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const body = String(init?.body ?? "");
    calls.push({ url, body });
    const route = routes[url.split("?")[0]];
    if (!route) throw new Error(`fetch não mockado: ${url}`);
    return route(body);
  });
});

const callsTo = (url: string) => calls.filter((c) => c.url.split("?")[0] === url);

const row = () =>
  env.DB.prepare(
    `SELECT channel_id, channel_resource, channel_token, channel_expires_at, channel_renew_at
     FROM integration_connections WHERE user_id=? AND provider='google-calendar'`,
  )
    .bind(userId)
    .first<{
      channel_id: string | null;
      channel_resource: string | null;
      channel_token: string | null;
      channel_expires_at: number | null;
      channel_renew_at: number | null;
    }>();

/** A connection with a live channel (secret `token`) unless `renewAt` says otherwise. */
async function seed(channel: { id: string; token: string; renewAt: number; syncedAt?: number }) {
  const tokens = await sealTokens(env, userId, "google-calendar", {
    accessToken: "ya29.ok",
    refreshToken: "1//refresh-1",
    scope: google.token.scope,
    expiresAt: Date.now() + HOUR,
  });
  await upsertConnection(
    env.DB,
    userId,
    "google-calendar",
    { accountId: "1098765", email: "pessoa@gmail.com", scopes: google.token.scope, tokens },
    Date.now(),
  );
  await env.DB.prepare(
    `UPDATE integration_connections SET channel_id=?, channel_resource='res-old', channel_token=?,
       channel_expires_at=?, channel_renew_at=?, synced_at=? WHERE user_id=?`,
  )
    .bind(
      channel.id,
      await sha256b64url(channel.token),
      channel.renewAt + DAY,
      channel.renewAt,
      channel.syncedAt ?? null,
      userId,
    )
    .run();
}

const hook = (headers: Record<string, string>) => {
  const ctx = createExecutionContext();
  const res = app.request("/webhooks/google-calendar", { method: "POST", headers }, env, ctx);
  return { res, ctx };
};

describe("watchCalendar", () => {
  it("opens a channel on connect, after the first import, and stores only the token hash", async () => {
    const connect = await app.request(
      "/integrations/google-calendar/connect",
      { method: "POST", headers: { origin: ORIGIN } },
      env,
    );
    const state = new URL((await connect.json<{ url: string }>()).url).searchParams.get("state");
    const done = await app.request(
      "/integrations/google-calendar/callback",
      {
        method: "POST",
        headers: { origin: ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ code: "4/code", state }),
      },
      env,
    );
    expect(done.status).toBe(200);

    expect(calls.findIndex((c) => c.url.startsWith(`${google.EVENTS}?`))).toBeLessThan(
      calls.findIndex((c) => c.url === google.WATCH),
    );
    const sent = JSON.parse(callsTo(google.WATCH)[0].body);
    expect(sent).toMatchObject({ type: "web_hook", address: HOOK, params: { ttl: "604800" } });
    const saved = await row();
    expect(saved).toMatchObject({ channel_id: sent.id, channel_resource: "ret08u3rv24htgh289g" });
    expect(saved?.channel_token).toBe(await sha256b64url(sent.token));
    expect(saved?.channel_renew_at).toBe((saved?.channel_expires_at ?? 0) - DAY);
    expect(callsTo(google.STOP)).toHaveLength(0);
  });

  it("opens nothing when the API runs on http://localhost", async () => {
    await seed({ id: "ch-dev", token: "t", renewAt: 0 });
    expect(await watchCalendar({ ...env, BETTER_AUTH_URL: "http://localhost:8787" }, userId)).toBe(
      false,
    );
    expect(calls).toHaveLength(0);
  });
});

describe("POST /webhooks/google-calendar", () => {
  it("an unknown channel or a wrong token is a 404 that syncs nothing", async () => {
    await seed({ id: "ch-1", token: "secret", renewAt: Date.now() + DAY });
    const bad: Record<string, string>[] = [
      { "x-goog-channel-id": "ch-x", "x-goog-channel-token": "secret" },
      { "x-goog-channel-id": "ch-1", "x-goog-channel-token": "wrong" },
      { "x-goog-channel-id": "ch-1" },
    ];
    for (const headers of bad) {
      const { res, ctx } = hook({ ...headers, "x-goog-resource-state": "exists" });
      expect((await res).status).toBe(404);
      await waitOnExecutionContext(ctx);
    }
    expect(calls).toHaveLength(0);
  });

  it("the sync message is acknowledged and ignored", async () => {
    await seed({ id: "ch-2", token: "secret", renewAt: Date.now() + DAY });
    const { res, ctx } = hook({
      "x-goog-channel-id": "ch-2",
      "x-goog-channel-token": "secret",
      "x-goog-resource-state": "sync",
    });
    expect((await res).status).toBe(204);
    await waitOnExecutionContext(ctx);
    expect(calls).toHaveLength(0);
  });

  it("a change answers 204 and syncs the calendar in the background", async () => {
    await seed({ id: "ch-3", token: "secret", renewAt: Date.now() + DAY });
    const { res, ctx } = hook({
      "x-goog-channel-id": "ch-3",
      "x-goog-channel-token": "secret",
      "x-goog-resource-state": "exists",
    });
    expect((await res).status).toBe(204);
    await waitOnExecutionContext(ctx);
    expect(callsTo(google.EVENTS)).toHaveLength(1);
  });
});

describe("renewChannels", () => {
  it("replaces a channel that expires within a day, then stops the old one", async () => {
    // Every other connection in this file renews later or not at all, so this one is first.
    await seed({ id: "ch-old", token: "t", renewAt: 1 });
    await env.DB.prepare(
      `UPDATE integration_connections SET channel_renew_at=? WHERE channel_renew_at=0`,
    )
      .bind(Date.now() + DAY)
      .run();
    await renewChannels(env);

    const saved = await row();
    expect(saved?.channel_id).not.toBe("ch-old");
    expect(saved?.channel_renew_at).toBeGreaterThan(Date.now() + 5 * DAY);
    const stop = callsTo(google.STOP).map((c) => JSON.parse(c.body));
    expect(stop).toContainEqual({ id: "ch-old", resourceId: "res-old" });
  });

  it("a failed watch is retried hours later, keeping the old channel", async () => {
    await seed({ id: "ch-fail", token: "t", renewAt: 1 });
    routes[google.WATCH] = () => new Response(null, { status: 403 });
    await renewChannels(env);
    const saved = await row();
    expect(saved?.channel_id).toBe("ch-fail");
    expect(saved?.channel_renew_at).toBeGreaterThan(Date.now() + HOUR);
  });
});

describe("listOldestSyncs", () => {
  it("skips a pushed connection that synced within the gap, not one past it", async () => {
    const now = Date.now();
    await seed({ id: "ch-fresh", token: "t", renewAt: now + DAY, syncedAt: now - 60_000 });
    const fresh = userId;
    const oldest = await listOldestSyncs(env.DB, 1000, now, "google-calendar", HOUR);
    expect(oldest).not.toContain(fresh);
    expect(await listOldestSyncs(env.DB, 1000, now, "google-calendar", 30_000)).toContain(fresh);
  });
});

describe("DELETE /integrations/google-calendar", () => {
  it("stops the channel before the revoke", async () => {
    await seed({ id: "ch-bye", token: "t", renewAt: Date.now() + DAY });
    const res = await app.request(
      "/integrations/google-calendar",
      { method: "DELETE", headers: { origin: ORIGIN } },
      env,
    );
    expect(res.status).toBe(204);
    expect(JSON.parse(callsTo(google.STOP)[0].body)).toEqual({
      id: "ch-bye",
      resourceId: "res-old",
    });
    expect(calls.findIndex((c) => c.url === google.STOP)).toBeLessThan(
      calls.findIndex((c) => c.url.startsWith("https://oauth2.googleapis.com/revoke")),
    );
  });
});
