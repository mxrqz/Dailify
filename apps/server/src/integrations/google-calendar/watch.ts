import type { Env } from "../../index";
import {
  channelById,
  deferChannel,
  getChannel,
  listChannelRenewals,
  saveChannel,
  type Channel,
} from "../../db/calendar-sync";
import { bytesToBase64url, sha256b64url } from "../../lib/encoding";
import { loadCtx } from "../connection";
import type { Ctx } from "../types";
import { EVENTS_API, field, json } from "./api";

const P = "google-calendar";
const HOUR = 3_600_000;
// Google's default channel ttl (events.watch).
const TTL_S = 7 * 24 * 3600;
const RENEW_AHEAD = 24 * HOUR;
const RETRY = 6 * HOUR;
// A handful per tick: each is a watch plus a stop, beside the sync passes' subrequests.
const RENEW_PER_TICK = 5;
const STOP_API = "https://www.googleapis.com/calendar/v3/channels/stop";

/** Google posts only to a public https host, so a dev API on http://localhost opens no channel. */
export function webhookUrl(env: Env): string | null {
  const url = new URL(env.BETTER_AUTH_URL);
  return url.protocol === "https:" && url.hostname !== "localhost"
    ? `${url.origin}/webhooks/google-calendar`
    : null;
}

async function stop(ctx: Ctx, ch: Channel): Promise<void> {
  const res = await ctx.api(STOP_API, json("POST", { id: ch.id, resourceId: ch.resourceId }));
  // 404: already expired or stopped.
  if (!res.ok && res.status !== 404) throw new Error(`Google channels.stop ${res.status}`);
}

/**
 * A new channel on the primary calendar, then the old one stopped (both live for a moment, which
 * Google expects). `false` = no channel possible (dev host, no connection); errors throw.
 */
export async function watchCalendar(env: Env, userId: string): Promise<boolean> {
  const address = webhookUrl(env);
  if (!address) return false;
  const ctx = await loadCtx(env, userId, P);
  if (!ctx) return false;
  const old = await getChannel(env.DB, userId);
  const id = crypto.randomUUID();
  const token = bytesToBase64url(crypto.getRandomValues(new Uint8Array(32)));
  const now = Date.now();
  const res = await ctx.api(
    `${EVENTS_API}/watch`,
    json("POST", { id, type: "web_hook", address, token, params: { ttl: String(TTL_S) } }),
  );
  if (!res.ok) throw new Error(`Google events.watch ${res.status}`);
  const body: unknown = await res.json();
  const resourceId = field(body, "resourceId");
  if (typeof resourceId !== "string") throw new Error("Google events.watch: no resourceId");
  // int64 comes as a JSON string.
  const expiresAt = Number(field(body, "expiration")) || now + TTL_S * 1000;
  await saveChannel(
    env.DB,
    userId,
    { id, resourceId, tokenHash: await sha256b64url(token), expiresAt },
    expiresAt - RENEW_AHEAD,
  );
  if (old)
    await stop(ctx, old).catch((err: unknown) =>
      console.error(`Google channel stop failed for ${userId}`, err),
    );
  return true;
}

/** Disconnect: best-effort, the channel expires on its own anyway. */
export async function stopCalendarWatch(env: Env, userId: string): Promise<void> {
  try {
    const ch = await getChannel(env.DB, userId);
    const ctx = ch && (await loadCtx(env, userId, P));
    if (ch && ctx) await stop(ctx, ch);
  } catch (err) {
    console.error(`Google channel stop failed for ${userId}`, err);
  }
}

/** The webhook's owner: the channel's user when the token matches, compared in constant time. */
export async function channelOwner(
  env: Env,
  channelId: string,
  token: string,
): Promise<string | null> {
  const row = channelId && token ? await channelById(env.DB, channelId) : null;
  if (!row) return null;
  const enc = new TextEncoder();
  const [a, b] = [enc.encode(await sha256b64url(token)), enc.encode(row.channel.tokenHash)];
  return a.byteLength === b.byteLength && crypto.subtle.timingSafeEqual(a, b) ? row.userId : null;
}

/** The cron: channels missing, expiring within a day or due a retry; each user isolated. */
export async function renewChannels(env: Env): Promise<void> {
  if (!webhookUrl(env)) return;
  const now = Date.now();
  for (const userId of await listChannelRenewals(env.DB, now, RENEW_PER_TICK)) {
    let ok = false;
    try {
      ok = await watchCalendar(env, userId);
    } catch (err) {
      console.error(`Google watch failed for ${userId}`, err);
    }
    // Without this a failing connection would hold the head of the queue every tick.
    if (!ok) await deferChannel(env.DB, userId, now + RETRY);
  }
}
