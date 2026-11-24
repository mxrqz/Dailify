import type { MewBlock, MewIntent, MewReply, MewSent, Task } from "@dailify/shared";

import { chatKey } from "@/functions/offline";

/** `draft` → `done` → `undone`, or `draft` → `cancelled`. */
export type Step = "draft" | "done" | "cancelled" | "undone";

/** A server confirm box plus what only the device knows: where it is and which rows are unchecked. */
export type ConfirmBlock = Extract<MewBlock, { kind: "confirm" }> & { step: Step; off: string[] };
/** `done` = allowed (the turn was re-sent), `cancelled` = denied. */
export type PermissionBlock = Extract<MewBlock, { kind: "permission" }> & { step: Step };
/**
 * `text`, `subject` and `assign` are the draft as the person edited it; `done` = sent, `sending`
 * while the request is out, then `url`/`ref`/`assigned` of what it made. `failed`: the last try didn't go.
 */
export type SendBlock = Extract<MewBlock, { kind: "send" }> & {
  step: Step;
  sending?: boolean;
  failed?: boolean;
} & MewSent;
export type ItemsBlock = Extract<MewBlock, { kind: "items" }>;
export type Block =
  Extract<MewBlock, { kind: "tasks" }> | ItemsBlock | ConfirmBlock | PermissionBlock | SendBlock;
/** A block the person answers: it has an id and a step. */
export type BoxBlock = Exclude<Block, { kind: "tasks" | "items" }>;

export const isBox = (b: Block): b is BoxBlock => b.kind !== "tasks" && b.kind !== "items";

export type Message =
  | { id: string; from: "me"; text: string; image?: string }
  | {
      id: string;
      from: "mew";
      text: string;
      typing: boolean;
      intent?: MewIntent;
      blocks: Block[];
    };

export type ChatAction =
  | { type: "send"; id: string; text: string; image?: string }
  | { type: "reply"; to: string; reply: MewReply }
  /** Takes back a send the server refused before answering (no consent). */
  | { type: "drop"; id: string }
  /** Replaces the draft with the same id: its inline title or the whole task from the editor. */
  | { type: "edit"; block: string; task: Task }
  | { type: "toggle"; block: string; task: string }
  | { type: "confirm" | "cancel" | "undo"; block: string }
  /** A permission box answered yes; `mew-chat.tsx` re-sends the turn with it. */
  | { type: "allow"; block: string; always: boolean }
  /** The Mew's continuation after an allow: a typing reply with no new message of mine. */
  | { type: "wait"; id: string }
  /** A send box: its edits, the confirmed send, then where it landed or that it didn't go. */
  | { type: "draft"; block: string; text?: string; subject?: string; assign?: boolean }
  | { type: "deliver"; block: string }
  | ({ type: "sent"; block: string } & MewSent)
  | { type: "unsent"; block: string }
  /** An items row turned into a task: items blocks have no id, so the message and its index. */
  | { type: "added"; message: string; index: number; url: string }
  /** Rollback when the writes behind a confirm or undo failed. */
  | { type: "settle"; block: string; step: Step }
  | { type: "clear" };

export const mewId = (sendId: string) => `${sendId}-mew`;

/** What a confirm writes: the checked rows with a title, frozen so undo reverts exactly that. */
export const frozen = (block: ConfirmBlock): ConfirmBlock => ({
  ...block,
  after: block.after.filter((x) => !block.off.includes(x.id) && x.title.trim()),
  off: [],
});

const mapBox = (messages: Message[], id: string, fn: (block: BoxBlock) => BoxBlock): Message[] =>
  messages.map((m) =>
    m.from === "mew"
      ? { ...m, blocks: m.blocks.map((b) => (isBox(b) && b.id === id ? fn(b) : b)) }
      : m,
  );

const mapConfirm = (
  messages: Message[],
  id: string,
  fn: (block: ConfirmBlock) => ConfirmBlock,
): Message[] => mapBox(messages, id, (b) => (b.kind === "confirm" ? fn(b) : b));

const mapSend = (messages: Message[], id: string, fn: (block: SendBlock) => SendBlock): Message[] =>
  mapBox(messages, id, (b) => (b.kind === "send" ? fn(b) : b));

const from = (step: Step, to: Step) => (b: BoxBlock) => (b.step === step ? { ...b, step: to } : b);

export function chatReducer(messages: Message[], action: ChatAction): Message[] {
  switch (action.type) {
    case "send":
      return [
        ...messages,
        { id: action.id, from: "me", text: action.text, image: action.image },
        { id: mewId(action.id), from: "mew", text: "", typing: true, blocks: [] },
      ];
    case "reply":
      return messages.map((m) =>
        m.id === action.to && m.from === "mew"
          ? {
              ...m,
              typing: false,
              text: action.reply.reply,
              intent: action.reply.intent,
              blocks: action.reply.blocks.map((b): Block =>
                b.kind === "confirm"
                  ? { ...b, step: "draft", off: [] }
                  : b.kind === "tasks" || b.kind === "items"
                    ? b
                    : { ...b, step: "draft" },
              ),
            }
          : m,
      );
    case "drop":
      return messages.filter((m) => m.id !== action.id && m.id !== mewId(action.id));
    case "edit":
      return mapConfirm(messages, action.block, (b) => ({
        ...b,
        after: b.after.map((x) => (x.id === action.task.id ? action.task : x)),
      }));
    case "toggle":
      return mapConfirm(messages, action.block, (b) => ({
        ...b,
        off: b.off.includes(action.task)
          ? b.off.filter((id) => id !== action.task)
          : [...b.off, action.task],
      }));
    case "confirm":
      return mapConfirm(messages, action.block, (b) =>
        b.step === "draft" ? { ...frozen(b), step: "done" } : b,
      );
    case "cancel":
      return mapBox(messages, action.block, from("draft", "cancelled"));
    case "undo":
      return mapConfirm(messages, action.block, (b) =>
        b.step === "done" ? { ...b, step: "undone" } : b,
      );
    case "allow":
      return mapBox(messages, action.block, from("draft", "done"));
    case "deliver":
      return mapSend(messages, action.block, (b) =>
        b.step === "draft" ? { ...b, step: "done", sending: true, failed: false } : b,
      );
    case "sent":
      return mapSend(messages, action.block, (b) => ({
        ...b,
        sending: false,
        ...(action.url && { url: action.url }),
        ...(action.ref && { ref: action.ref }),
        ...(action.assigned !== undefined && { assigned: action.assigned }),
      }));
    case "unsent":
      return mapSend(messages, action.block, (b) => ({
        ...b,
        step: "draft",
        sending: false,
        failed: true,
      }));
    case "added":
      return messages.map((m) =>
        m.id === action.message && m.from === "mew"
          ? {
              ...m,
              blocks: m.blocks.map((b, i) =>
                i === action.index && b.kind === "items"
                  ? {
                      ...b,
                      items: b.items.map((x) =>
                        x.url === action.url ? { ...x, linked: true } : x,
                      ),
                    }
                  : b,
              ),
            }
          : m,
      );
    case "wait":
      return [
        ...messages,
        { id: mewId(action.id), from: "mew", text: "", typing: true, blocks: [] },
      ];
    case "draft":
      return mapSend(messages, action.block, (b) => ({
        ...b,
        ...(action.text !== undefined && { text: action.text }),
        ...(action.subject !== undefined && { subject: action.subject }),
        ...(action.assign !== undefined && { assign: action.assign }),
      }));
    case "settle":
      return mapBox(messages, action.block, (b) => ({ ...b, step: action.step }));
    case "clear":
      return [];
  }
}

const KEEP = 50;

const isMessages = (value: unknown): value is Message[] => Array.isArray(value);

/** A send still out when the page went away: the server may have sent it, so it stays sent. */
const landed = (m: Message): Message =>
  m.from === "mew"
    ? { ...m, blocks: m.blocks.map((b) => (b.kind === "send" ? { ...b, sending: false } : b)) }
    : m;

/** A reload mid-request leaves a reply typing forever: drop it. */
export function loadChat(userId: string | undefined): Message[] {
  if (!userId) return [];
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(chatKey(userId)) ?? "null");
    return isMessages(raw) ? raw.filter((m) => !(m.from === "mew" && m.typing)).map(landed) : [];
  } catch {
    return [];
  }
}

export function saveChat(userId: string, messages: Message[]): void {
  try {
    localStorage.setItem(chatKey(userId), JSON.stringify(messages.slice(-KEEP)));
  } catch {
    // Quota or private mode: the chat just stops remembering.
  }
}
