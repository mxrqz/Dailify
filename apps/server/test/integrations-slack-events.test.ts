import { describe, it, expect, vi, beforeEach } from "vitest";

const { sendPush } = vi.hoisted(() => ({
  sendPush: vi.fn<(env: unknown, subscription: unknown, payload: unknown) => Promise<number>>(),
}));
vi.mock("../src/lib/push", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/push")>();
  return { ...actual, sendPush };
});

let userId = "";
vi.mock("../src/auth", () => import("./session"));
import { mockSession, seedUser } from "./session";
mockSession(() => ({ id: userId, plan: "pro" }));

import { env } from "cloudflare:workers";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import app from "../src/index";
import { sealTokens } from "../src/integrations/connection";
import { getConnection, upsertConnection } from "../src/db/integrations";
import { saveSubscription } from "../src/db/push";
import { plainText } from "../src/integrations/slack/events";

const API = "https://slack.com/api";
const SECRET = "test-slack-signing-secret";
const enc = new TextEncoder();

let team = "";
let calls: string[];

beforeEach(async () => {
  userId = `slackev-${crypto.randomUUID()}`;
  // The webhook looks connections up across users by `team:user`: a fresh team per test.
  team = `T${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  calls = [];
  sendPush.mockResolvedValue(201);
  const routes: Record<string, () => Response> = {
    [`${API}/users.info`]: () =>
      Response.json({ ok: true, user: { id: "U2", profile: { display_name: "João" } } }),
    [`${API}/conversations.info`]: () =>
      Response.json({ ok: true, channel: { id: "C1", name: "geral" } }),
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    calls.push(url);
    const route = routes[url.split("?")[0]];
    if (!route) throw new Error(`fetch não mockado: ${url}`);
    return route();
  });
});

async function seed(plan = "pro") {
  await seedUser(env.DB, userId, { plan });
  const tokens = { accessToken: "xoxp-1", expiresAt: Date.now() + 3_600_000, scope: "" };
  await upsertConnection(
    env.DB,
    userId,
    "slack",
    {
      accountId: `${team}:U1`,
      email: "acme.slack.com",
      scopes: "",
      tokens: await sealTokens(env, userId, "slack", tokens),
    },
    Date.now(),
  );
  await saveSubscription(env.DB, userId, {
    endpoint: `https://push.example/${userId}`,
    p256dh: "p",
    auth: "a",
    timezone: "UTC",
  });
}

async function sign(body: string, ts: number) {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`v0:${ts}:${body}`)));
  return `v0=${[...mac].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

async function post(payload: object, opts: { ts?: number; signature?: string } = {}) {
  const body = JSON.stringify(payload);
  const ts = opts.ts ?? Math.floor(Date.now() / 1000);
  const ctx = createExecutionContext();
  const res = await app.request(
    "/webhooks/slack",
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-slack-request-timestamp": String(ts),
        "x-slack-signature": opts.signature ?? (await sign(body, ts)),
      },
      body,
    },
    env,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

const event = (e: object, over: object = {}) => ({
  type: "event_callback",
  team_id: team,
  event_id: `Ev${crypto.randomUUID()}`,
  event: { type: "message", user: "U2", ts: "1763737200.000100", ...e },
  authorizations: [{ team_id: team, user_id: "U1", is_bot: false }],
  ...over,
});
const dm = (over: object = {}) =>
  event({ channel: "D1", channel_type: "im", text: "oi, tem um minuto?", ...over });
const payloads = () => sendPush.mock.calls.map((c) => c[2]);

describe("POST /webhooks/slack — signature", () => {
  it("answers the url_verification challenge when signed", async () => {
    const res = await post({ type: "url_verification", challenge: "abc" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ challenge: "abc" });
  });

  it("rejects a bad signature and a stale timestamp", async () => {
    await seed();
    expect((await post(dm(), { signature: `v0=${"0".repeat(64)}` })).status).toBe(401);
    const old = Math.floor(Date.now() / 1000) - 6 * 60;
    expect((await post(dm(), { ts: old })).status).toBe(401);
    expect(sendPush).not.toHaveBeenCalled();
  });

  it("answers 503 without the signing secret", async () => {
    const res = await app.request(
      "/webhooks/slack",
      { method: "POST", body: "{}" },
      { ...env, SLACK_SIGNING_SECRET: "" },
      createExecutionContext(),
    );
    expect(res.status).toBe(503);
  });
});

describe("POST /webhooks/slack — notices", () => {
  it("a DM pushes the sender's name, the text and the permalink", async () => {
    await seed();
    expect((await post(dm())).status).toBe(200);
    expect(payloads()).toEqual([
      {
        title: "João no Slack",
        body: "oi, tem um minuto?",
        url: "https://acme.slack.com/archives/D1/p1763737200000100",
        tag: "slack:D1:1763737200.000100",
      },
    ]);
  });

  it("a mention in a channel names the channel and resolves the tag", async () => {
    await seed();
    await post(event({ channel: "C1", channel_type: "channel", text: "<@U1> revisa o PR?" }));
    expect(payloads()).toEqual([
      expect.objectContaining({ title: "João te marcou em #geral", body: "@você revisa o PR?" }),
    ]);
  });

  it("skips own messages, bots, subtypes and channel messages without a mention", async () => {
    await seed();
    await post(dm({ user: "U1" }));
    await post(dm({ bot_id: "B1" }));
    await post(dm({ subtype: "message_changed" }));
    await post(dm({ subtype: "thread_broadcast" }));
    await post(event({ channel: "C1", channel_type: "channel", text: "bom dia" }));
    expect(sendPush).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("a retried event_id notifies once", async () => {
    await seed();
    const once = dm();
    await post(once);
    await post(once);
    expect(sendPush).toHaveBeenCalledOnce();
  });

  it("ignores an authorization no connection has", async () => {
    await seed();
    await post({ ...dm(), authorizations: [{ team_id: team, user_id: "U9" }] });
    expect(sendPush).not.toHaveBeenCalled();
  });

  it("the switch off skips, and PATCH /integrations/slack/notify flips it", async () => {
    await seed();
    const off = await app.request(
      "/integrations/slack/notify",
      { method: "PATCH", body: JSON.stringify({ enabled: false }) },
      env,
    );
    expect(off.status).toBe(204);
    expect((await getConnection(env.DB, userId, "slack"))?.notify).toBe(0);
    await post(dm());
    expect(sendPush).not.toHaveBeenCalled();

    const bad = await app.request(
      "/integrations/slack/notify",
      { method: "PATCH", body: JSON.stringify({ enabled: "no" }) },
      env,
    );
    expect(bad.status).toBe(400);
    const list = await app.request("/integrations", {}, env);
    const slack = (await list.json<{ provider: string; notify?: boolean }[]>()).find(
      (s) => s.provider === "slack",
    );
    expect(slack?.notify).toBe(false);
  });

  it("a plan without Slack gets no push", async () => {
    await seed("free");
    await post(dm());
    expect(sendPush).not.toHaveBeenCalled();
  });

  it("PATCH /integrations/slack/notify is 404 without a connection", async () => {
    const res = await app.request(
      "/integrations/slack/notify",
      { method: "PATCH", body: JSON.stringify({ enabled: true }) },
      env,
    );
    expect(res.status).toBe(404);
  });
});

describe("plainText", () => {
  it("resolves tags without lookups, unescapes and caps at 140", () => {
    expect(
      plainText(
        "<@U1> e <@U3>, veja <#C1|geral> e <https://x.dev|o link> &amp; <!here>",
        "U1",
        "U2",
        "João",
      ),
    ).toBe("@você e @alguém, veja #geral e o link & @here");
    expect(plainText("a".repeat(200), "U1", "U2", "João")).toHaveLength(140);
  });
});
