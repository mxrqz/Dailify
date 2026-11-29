import { canUseIntegration, isRecord } from "@dailify/shared";
import { claimSlackEvent, listSlackRecipients } from "../../db/integrations";
import { deleteSubscriptionByEndpoint, subscriptionsFor } from "../../db/push";
import type { Env } from "../../index";
import { sendPush } from "../../lib/push";
import { loadCtx } from "../connection";
import { call, str } from "./index";

// Slack's replay window for a signed request.
const SKEW_S = 5 * 60;
const BODY_MAX = 140;
const encoder = new TextEncoder();

/** `X-Slack-Signature` v0: HMAC-SHA256 of `v0:{timestamp}:{raw body}`, compared by WebCrypto. */
export async function verifySlack(
  secret: string,
  timestamp: string,
  signature: string,
  body: string,
  now: number,
): Promise<boolean> {
  const ts = Number(timestamp);
  if (!/^\d+$/.test(timestamp) || Math.abs(now / 1000 - ts) > SKEW_S) return false;
  const hex = /^v0=([0-9a-f]{64})$/.exec(signature)?.[1];
  if (!hex) return false;
  const mac = Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  return crypto.subtle.verify("HMAC", key, mac, encoder.encode(`v0:${timestamp}:${body}`));
}

export interface SlackNotice {
  /** `team:user`, the connection's `account_id`. */
  accountId: string;
  /** The recipient's Slack id. */
  me: string;
  sender: string;
  channel: string;
  dm: boolean;
  text: string;
  ts: string;
  thread?: string;
}

/**
 * Who an `event_callback` should ping: a DM to, or a message tagging, one of its authorizations,
 * sent by someone else. Bots and every subtype (edits, joins, deletions, thread broadcasts) skip.
 */
export function noticesOf(body: unknown): SlackNotice[] {
  if (!isRecord(body) || body.type !== "event_callback" || !str(body.event_id)) return [];
  const e = isRecord(body.event) ? body.event : {};
  const sender = str(e.user);
  const channel = str(e.channel);
  const ts = str(e.ts);
  if (e.type !== "message" || e.subtype !== undefined || e.bot_id || !sender || !channel || !ts)
    return [];
  const text = str(e.text);
  const dm = e.channel_type === "im";
  const thread = str(e.thread_ts);
  // ponytail: Slack lists one authorization per event even when several connected users see it
  // (a mention of A that B also sees may name only B); apps.event.authorizations.list lifts it.
  const auths = Array.isArray(body.authorizations) ? body.authorizations.filter(isRecord) : [];
  return auths.flatMap((a) => {
    const me = str(a.user_id);
    const team = str(a.team_id) || str(body.team_id);
    if (!me || !team || a.is_bot === true || me === sender) return [];
    if (!dm && !text.includes(`<@${me}>`) && !text.includes(`<@${me}|`)) return [];
    return [
      {
        accountId: `${team}:${me}`,
        me,
        sender,
        channel,
        dm,
        text,
        ts,
        ...(thread && thread !== ts && { thread }),
      },
    ];
  });
}

/** Slack mrkdwn to the notification's plain line: tags resolved without any lookup, capped. */
export function plainText(text: string, me: string, sender: string, senderName: string): string {
  const plain = text
    .replace(/<([^>]*)>/g, (_, inner: string) => {
      const [ref, label] = inner.split("|");
      if (ref.startsWith("@")) {
        const id = ref.slice(1);
        if (id === me) return "@você";
        if (id === sender) return `@${senderName}`;
        return label ? `@${label}` : "@alguém";
      }
      if (ref.startsWith("#")) return label ? `#${label}` : "#canal";
      if (ref.startsWith("!subteam")) return label ?? "@grupo";
      if (ref.startsWith("!")) return `@${ref.slice(1)}`;
      return label ?? ref;
    })
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > BODY_MAX ? `${plain.slice(0, BODY_MAX - 1).trimEnd()}…` : plain;
}

/** The message in Slack; `host` is the workspace host `identify` stored. */
export function permalink(host: string | null, n: SlackNotice): string | undefined {
  if (!host) return undefined;
  const url = new URL(`https://${host}/archives/${n.channel}/p${n.ts.replace(".", "")}`);
  if (n.thread) url.searchParams.set("thread_ts", n.thread);
  return url.href;
}

/**
 * The webhook's background half: dedupe by `event_id`, then one push per recipient device. Each
 * recipient is isolated; nothing about the message is stored or logged.
 */
export async function notifySlack(env: Env, body: unknown, now = Date.now()): Promise<void> {
  const notices = noticesOf(body);
  if (!notices.length || !isRecord(body) || !env.VAPID_PUBLIC_KEY) return;
  if (!(await claimSlackEvent(env.DB, str(body.event_id), now))) return;
  const recipients = (
    await listSlackRecipients(
      env.DB,
      notices.map((n) => n.accountId),
    )
  ).filter((r) => canUseIntegration(r.plan, "slack"));
  if (!recipients.length) return;
  const devices = await subscriptionsFor(env.DB, [...new Set(recipients.map((r) => r.userId))]);
  for (const r of recipients) {
    const n = notices.find((x) => x.accountId === r.accountId);
    const subscriptions = devices.get(r.userId) ?? [];
    if (!n || !subscriptions.length) continue;
    try {
      const payload = await pushOf(env, r.userId, r.host, n);
      for (const subscription of subscriptions) {
        const status = await sendPush(env, subscription, payload);
        if (status === 404 || status === 410)
          await deleteSubscriptionByEndpoint(env.DB, subscription.endpoint);
      }
    } catch (err) {
      console.error("slack push failed", r.userId, err);
    }
  }
}

async function pushOf(env: Env, userId: string, host: string | null, n: SlackNotice) {
  const ctx = await loadCtx(env, userId, "slack");
  // Names are best-effort: a failed lookup still sends the push.
  const [user, room] = await Promise.all([
    ctx ? call(ctx, "users.info", { user: n.sender }).catch(() => null) : null,
    ctx && !n.dm ? call(ctx, "conversations.info", { channel: n.channel }).catch(() => null) : null,
  ]);
  const member = user && isRecord(user.user) ? user.user : {};
  const profile = isRecord(member.profile) ? member.profile : {};
  const name = str(profile.display_name) || str(member.real_name) || str(member.name) || "Alguém";
  const channel = room && isRecord(room.channel) ? str(room.channel.name) : "";
  const title = n.dm
    ? `${name} no Slack`
    : channel
      ? `${name} te marcou em #${channel}`
      : `${name} te marcou no Slack`;
  return {
    title,
    body: plainText(n.text, n.me, n.sender, name),
    url: permalink(host, n),
    tag: `slack:${n.channel}:${n.ts}`,
  };
}
