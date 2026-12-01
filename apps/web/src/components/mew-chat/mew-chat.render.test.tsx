/** @vitest-environment jsdom */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { SetStateAction } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  API_ERROR,
  MEW_CONSENT_REQUIRED,
  QUOTA_ERRORS,
  type MewReply,
  type Task,
} from "@dailify/shared";

import { CreditsTray } from "@/components/credits-tray";
import { copy } from "@/components/dashboard/copy";
import { PanelHost } from "@/components/dashboard/side-panel";
import { setCreditsTray } from "@/hooks/useCreditsTray";
import { zonedAt } from "@/functions/zone";
import { closePanel, openPanel } from "@/hooks/usePanel";

import { copy as t } from "./copy";
import { MewChat } from "./mew-chat";

const api = vi.hoisted(() => ({
  mewChat: vi.fn(),
  getSettings: vi.fn(),
  saveSettings: vi.fn(),
  setMewAction: vi.fn(),
  sendMewAction: vi.fn(),
  createTask: vi.fn(),
  updateTask: vi.fn(),
  deleteTask: vi.fn(),
  createCalendarEvent: vi.fn(),
  transcribeMew: vi.fn(),
  createTaskVoice: vi.fn(),
}));
vi.mock("@/functions/api", () => api);
const store = vi.hoisted(() => ({ pullTasks: vi.fn() }));
vi.mock("@/functions/task-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/functions/task-store")>()),
  pullTasks: store.pullTasks,
}));

// The setters apply functional updates, as the real useState setters do.
const ctx = vi.hoisted(() => ({
  tasks: new Array<Task>(),
  undatedTasks: new Array<Task>(),
  loadedMonths: [],
  setTasks: vi.fn((next: SetStateAction<Task[] | undefined>) => {
    ctx.tasks = (typeof next === "function" ? next(ctx.tasks) : next) ?? [];
  }),
  setUndatedTasks: vi.fn((next: SetStateAction<Task[] | undefined>) => {
    ctx.undatedTasks = (typeof next === "function" ? next(ctx.undatedTasks) : next) ?? [];
  }),
  bumpUsage: vi.fn(),
  goToDay: vi.fn(),
  quotas: undefined,
  hour12: false,
}));
vi.mock("@/components/dailifyContext", () => ({ useDailify: () => ctx }));
vi.mock("@/lib/auth", () => ({ useSession: () => ({ data: { user: { id: "u1" } } }) }));

const bread: Task = {
  id: "srv-1",
  title: "Comprar pão",
  date: Date.now(),
  duration: "",
  priority: 0,
  repeat: "Off",
  completed: [],
};
const proposal: MewReply = {
  reply: "Achei 1 tarefa.",
  intent: "propose",
  blocks: [{ kind: "confirm", id: "act-1", action: "create", before: [], after: [bread] }],
};

const asksToRead: MewReply = {
  reply: "Posso olhar o canal?",
  intent: "answer",
  blocks: [
    {
      kind: "permission",
      id: "p1",
      provider: "google-calendar",
      capability: "read",
      target: "C1",
      label: "#geral",
    },
  ],
};
const drafted: MewReply = {
  reply: "Rascunho:",
  intent: "answer",
  blocks: [
    {
      kind: "send",
      id: "d1",
      provider: "google-calendar",
      target: "C1",
      to: "#geral",
      text: "Já vi!",
    },
  ],
};

const mount = () => {
  const onCompose = vi.fn();
  render(
    <MemoryRouter>
      <MewChat onCompose={onCompose} />
      <CreditsTray />
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole("button", { name: t.open }));
  return { onCompose, chat: screen.getByRole("dialog") };
};

const say = (text: string) => {
  fireEvent.change(screen.getByRole("textbox", { name: t.placeholder }), {
    target: { value: text },
  });
  fireEvent.click(screen.getByRole("button", { name: t.send }));
};

beforeEach(() => {
  setCreditsTray(false);
  localStorage.clear();
  ctx.tasks = [];
  ctx.undatedTasks = [];
  api.getSettings.mockResolvedValue({ settings: { mewConsent: true } });
  api.saveSettings.mockResolvedValue({ settings: { mewConsent: true } });
  api.createTask.mockResolvedValue({ task: bread });
  api.deleteTask.mockResolvedValue({});
  api.setMewAction.mockResolvedValue(undefined);
});

describe("MewChat", () => {
  it("asks the server, confirms the box into the agenda and undoes it", async () => {
    api.mewChat.mockResolvedValue({ reply: proposal });
    const { chat } = mount();
    say("comprar pão amanhã");

    const create = await within(chat).findByRole("button", { name: "Criar 1" });
    expect(api.mewChat).toHaveBeenCalledWith(
      expect.objectContaining({ text: "comprar pão amanhã", history: [] }),
    );
    expect(ctx.bumpUsage).toHaveBeenCalledWith("ai");

    fireEvent.click(create);
    await waitFor(() => expect(api.setMewAction).toHaveBeenCalledWith("act-1", "done"));
    expect(api.createTask).toHaveBeenCalledWith(expect.objectContaining({ id: "srv-1" }));
    expect(ctx.tasks).toEqual([expect.objectContaining({ id: "srv-1" })]);

    fireEvent.click(await within(chat).findByRole("button", { name: t.box.undo }));
    await waitFor(() => expect(api.setMewAction).toHaveBeenCalledWith("act-1", "undone"));
    expect(api.deleteTask).toHaveBeenCalledWith("srv-1");
    expect(await within(chat).findByText(t.box.undone)).toBeInTheDocument();
  });

  it("shows each new task's reminder in the create and event boxes", async () => {
    const date = +zonedAt(2030, 0, 10, 15);
    const dentist = { ...bread, id: "srv-2", date, alert: date - 25 * 60_000 };
    const meeting = { ...bread, id: "srv-3", date, alert: date - 10 * 60_000 };
    api.mewChat.mockResolvedValue({
      reply: {
        reply: "Proponho:",
        intent: "propose",
        blocks: [
          { kind: "confirm", id: "c1", action: "create", before: [], after: [dentist] },
          {
            kind: "confirm",
            id: "e1",
            action: "event",
            before: [],
            after: [meeting],
            targets: [{ provider: "google-calendar" }],
          },
        ],
      } satisfies MewReply,
    });
    const { chat } = mount();
    say("dentista e reunião");

    expect(await within(chat).findByText(/Lembrete 25 min antes/)).toBeInTheDocument();
    expect(within(chat).getByText(/Lembrete 10 min antes/)).toBeInTheDocument();
  });

  it("takes several lines: Shift+Enter breaks one, Enter sends", async () => {
    api.mewChat.mockResolvedValue({ reply: proposal });
    mount();
    const field = screen.getByRole("textbox", { name: t.placeholder });
    fireEvent.change(field, { target: { value: "pão\nleite" } });
    fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
    expect(api.mewChat).not.toHaveBeenCalled();

    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() =>
      expect(api.mewChat).toHaveBeenCalledWith(expect.objectContaining({ text: "pão\nleite" })),
    );
  });

  it("editing one draft in the task sheet writes nothing until the box is confirmed", async () => {
    api.mewChat.mockResolvedValue({ reply: proposal });
    const { chat } = mount();
    say("comprar pão");

    fireEvent.click(
      await within(chat).findByRole("button", { name: new RegExp(`^Editar ${bread.title}`) }),
    );
    const sheet = await screen.findByRole("dialog", { name: copy.form.editTitle });
    fireEvent.change(within(sheet).getByRole("combobox", { name: copy.form.priority }), {
      target: { value: "2" },
    });
    fireEvent.click(within(sheet).getByRole("button", { name: copy.form.save }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: copy.form.editTitle })).toBeNull(),
    );
    expect(api.createTask).not.toHaveBeenCalled();
    expect(chat).toBeInTheDocument();

    fireEvent.click(within(chat).getByRole("button", { name: "Criar 1" }));
    await waitFor(() =>
      expect(api.createTask).toHaveBeenCalledWith(
        expect.objectContaining({ id: "srv-1", title: bread.title, priority: 2 }),
      ),
    );
  });

  it("a refused write puts the box back to draft", async () => {
    api.mewChat.mockResolvedValue({ reply: proposal });
    api.createTask.mockResolvedValue({ error: { message: "nope", offline: false, status: 500 } });
    const { chat } = mount();
    say("comprar pão");
    fireEvent.click(await within(chat).findByRole("button", { name: "Criar 1" }));
    expect(await within(chat).findByRole("button", { name: "Criar 1" })).toBeInTheDocument();
    expect(api.setMewAction).not.toHaveBeenCalled();
  });

  it("without consent shows the LGPD card, and accepting resends the message", async () => {
    api.getSettings.mockResolvedValue({ settings: { mewConsent: false } });
    api.mewChat
      .mockResolvedValueOnce({
        error: {
          message: MEW_CONSENT_REQUIRED,
          offline: false,
          status: 403,
          code: API_ERROR.mewConsentRequired,
        },
      })
      .mockResolvedValueOnce({ reply: { reply: "Oi!", intent: "answer", blocks: [] } });
    const { chat } = mount();
    expect(await within(chat).findByText(t.consentTitle)).toBeInTheDocument();
    say("oi");

    fireEvent.click(await within(chat).findByRole("button", { name: t.consentAccept }));
    await waitFor(() => expect(api.saveSettings).toHaveBeenCalledWith({ mewConsent: true }));
    expect(await within(chat).findByText("Oi!")).toBeInTheDocument();
    expect(api.mewChat).toHaveBeenCalledTimes(2);
    expect(within(chat).queryByText(t.consentTitle)).toBeNull();
  });

  it("out of credits, the Mew says so, the upgrade tray rises and no credit is counted", async () => {
    api.mewChat.mockResolvedValue({
      error: { message: QUOTA_ERRORS.ai, offline: false, status: 429, code: API_ERROR.aiExhausted },
    });
    const { chat } = mount();
    say("oi");
    expect(await within(chat).findByText(/esgotados/)).toBeInTheDocument();
    expect(screen.getByRole("alertdialog", { name: copy.quota.trayTitle })).toBeInTheDocument();
    expect(ctx.bumpUsage).not.toHaveBeenCalled();
  });

  it.each([
    [t.readBox.once, false],
    [t.readBox.always, true],
  ])("%s re-sends the same turn with the permission and shows her answer", async (name, always) => {
    api.mewChat
      .mockResolvedValueOnce({ reply: asksToRead })
      // One word: the reply renders a span per word.
      .mockResolvedValueOnce({ reply: { reply: "Respondeu.", intent: "answer", blocks: [] } });
    const { chat } = mount();
    say("o João respondeu?");
    fireEvent.click(await within(chat).findByRole("button", { name }));

    expect(await within(chat).findByText("Respondeu.")).toBeInTheDocument();
    expect(api.mewChat).toHaveBeenLastCalledWith(
      expect.objectContaining({
        text: "o João respondeu?",
        history: [],
        permission: { id: "p1", always },
      }),
    );
    expect(within(chat).getByText("Permitido: #geral")).toBeInTheDocument();
    // One credit for the whole turn.
    expect(ctx.bumpUsage).toHaveBeenCalledTimes(1);
  });

  it("Não permitir cancels without asking the server again", async () => {
    api.mewChat.mockResolvedValue({ reply: asksToRead });
    const { chat } = mount();
    say("o João respondeu?");
    fireEvent.click(await within(chat).findByRole("button", { name: t.readBox.deny }));
    expect(await within(chat).findByText("Tudo bem, não vou ler #geral.")).toBeInTheDocument();
    expect(api.setMewAction).toHaveBeenCalledWith("p1", "cancelled");
    expect(api.mewChat).toHaveBeenCalledTimes(1);
  });

  it("a send box sends the draft, or the edited text, only on Enviar", async () => {
    api.mewChat.mockResolvedValue({ reply: drafted });
    api.sendMewAction.mockResolvedValue({ sent: { url: "https://acme.slack.com/archives/C1/p1" } });
    const { chat } = mount();
    say("responde o João");
    fireEvent.click(await within(chat).findByRole("button", { name: t.sendBox.edit }));
    fireEvent.change(within(chat).getByRole("textbox", { name: t.sendBox.text }), {
      target: { value: "Revisado!" },
    });
    expect(api.sendMewAction).not.toHaveBeenCalled();
    fireEvent.click(within(chat).getByRole("button", { name: t.sendBox.send }));
    await waitFor(() =>
      expect(api.sendMewAction).toHaveBeenCalledWith("d1", { text: "Revisado!" }),
    );
    expect(await within(chat).findByText("Enviado pra #geral")).toBeInTheDocument();
    expect(store.pullTasks).not.toHaveBeenCalled();
  });

  it("a refused send keeps the draft with a warning line, and Enviar retries", async () => {
    api.mewChat.mockResolvedValue({ reply: drafted });
    api.sendMewAction.mockResolvedValue({ error: { message: "x", offline: false, status: 502 } });
    const { chat } = mount();
    say("responde o João");
    fireEvent.click(await within(chat).findByRole("button", { name: t.sendBox.send }));
    await waitFor(() => expect(api.sendMewAction).toHaveBeenCalledWith("d1", { text: "Já vi!" }));
    expect(await within(chat).findByRole("alert")).toHaveTextContent(t.sendBox.failed);
    api.sendMewAction.mockResolvedValue({ sent: {} });
    fireEvent.click(within(chat).getByRole("button", { name: t.sendBox.send }));
    expect(await within(chat).findByText("Enviado pra #geral")).toBeInTheDocument();
    expect(api.sendMewAction).toHaveBeenCalledTimes(2);
  });

  it("an issue assigned to me sends its fields and pulls the imported task", async () => {
    const issue: MewReply = {
      ...drafted,
      blocks: [
        {
          kind: "send",
          id: "d3",
          provider: "github",
          target: "acme/app",
          to: "acme/app",
          text: "Passos",
          subject: "Crash",
          labels: ["bug"],
          assign: true,
        },
      ],
    };
    api.mewChat.mockResolvedValue({ reply: issue });
    api.sendMewAction.mockResolvedValue({
      sent: { url: "https://github.com/acme/app/issues/3", ref: "acme/app#3", assigned: true },
    });
    const { chat } = mount();
    say("abre uma issue");
    fireEvent.click(await within(chat).findByRole("button", { name: t.sendBox.create }));
    await waitFor(() =>
      expect(api.sendMewAction).toHaveBeenCalledWith("d3", {
        text: "Passos",
        subject: "Crash",
        labels: ["bug"],
        assign: true,
      }),
    );
    expect(await within(chat).findByText("Issue #3 criada")).toBeInTheDocument();
    expect(store.pullTasks).toHaveBeenCalled();
  });

  it("an open send draft keeps the chat's round button neutral", async () => {
    api.mewChat.mockResolvedValue({ reply: drafted });
    const { chat } = mount();
    say("responde o João");
    await within(chat).findByRole("button", { name: t.sendBox.send });
    const input = screen.getByRole("textbox", { name: t.placeholder });
    fireEvent.change(input, { target: { value: "oi" } });
    const form = input.closest("form");
    if (!form) throw new Error("no form");
    const round = within(form).getByRole("button", { name: t.send });
    expect(round).toHaveClass("bg-fill");
    expect(round).not.toHaveClass("bg-brand");
  });

  it("Cancelar on a send box sends nothing", async () => {
    api.mewChat.mockResolvedValue({ reply: drafted });
    const { chat } = mount();
    say("responde o João");
    fireEvent.click(await within(chat).findByRole("button", { name: t.sendBox.cancel }));
    expect(await within(chat).findByText(t.sendBox.cancelled)).toBeInTheDocument();
    expect(api.setMewAction).toHaveBeenCalledWith("d1", "cancelled");
    expect(api.sendMewAction).not.toHaveBeenCalled();
  });

  it("the empty state's Nova tarefa opens the classic composer", () => {
    const { chat, onCompose } = mount();
    fireEvent.click(within(chat).getByRole("button", { name: copy.composer.open }));
    expect(onCompose).toHaveBeenCalled();
  });
});

describe("MewChat on desktop", () => {
  afterEach(() => act(() => closePanel()));

  it("sending from the agenda dock opens the side panel, which then holds the only input", async () => {
    api.mewChat.mockResolvedValue({ reply: { reply: "Oi!", intent: "answer", blocks: [] } });
    render(
      <MemoryRouter>
        <MewChat panel onCompose={vi.fn()} />
        <PanelHost onCreateOn={vi.fn()} onOpenDay={vi.fn()} />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("complementary")).toBeNull();

    fireEvent.change(screen.getByRole("textbox", { name: t.open }), { target: { value: "oi" } });
    fireEvent.click(screen.getByRole("button", { name: t.send }));

    const side = await screen.findByRole("complementary", { name: copy.panel.mew });
    expect(await within(side).findByText("Oi!")).toBeInTheDocument();
    expect(api.mewChat).toHaveBeenCalledWith(expect.objectContaining({ text: "oi" }));
    expect(screen.queryByRole("textbox", { name: t.open })).toBeNull();
    expect(within(side).getByRole("textbox", { name: t.placeholder })).toHaveFocus();

    // Closed and reopened, the thread is still there.
    fireEvent.click(within(side).getByRole("button", { name: copy.panel.close }));
    expect(screen.getByRole("textbox", { name: t.open })).toBeInTheDocument();
    act(() => openPanel({ kind: "mew" }));
    expect(await within(screen.getByRole("complementary")).findByText("Oi!")).toBeInTheDocument();
  });
});

describe("MewChat voice", () => {
  // A recorder that hands over one chunk on stop, as the browser does.
  class FakeRecorder {
    mimeType = "audio/webm";
    ondataavailable?: (event: { data: Blob }) => void;
    onstop?: () => void;
    start() {}
    stop() {
      this.ondataavailable?.({ data: new Blob(["a"]) });
      this.onstop?.();
    }
    static isTypeSupported = () => true;
  }

  beforeEach(() => {
    vi.stubGlobal("MediaRecorder", FakeRecorder);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [] })) },
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(navigator, "mediaDevices");
  });

  it("the mic records, then sends the transcript as my message", async () => {
    api.transcribeMew.mockResolvedValue({ text: "o que tenho hoje?" });
    api.mewChat.mockResolvedValue({ reply: { reply: "Nada.", intent: "answer", blocks: [] } });
    const { chat } = mount();

    fireEvent.click(screen.getByRole("button", { name: t.mic }));
    fireEvent.click(await screen.findByRole("button", { name: t.micStop }));

    expect(await within(chat).findByText("o que tenho hoje?")).toBeInTheDocument();
    expect(api.transcribeMew).toHaveBeenCalledWith(expect.any(FormData));
    expect(api.mewChat).toHaveBeenCalledWith(
      expect.objectContaining({ text: "o que tenho hoje?" }),
    );
    expect(await within(chat).findByText("Nada.")).toBeInTheDocument();
  });

  it("a failed transcription says so in the chat and sends no turn", async () => {
    api.transcribeMew.mockResolvedValue({
      error: { message: "AI request failed", offline: false, status: 502 },
    });
    const { chat } = mount();

    fireEvent.click(screen.getByRole("button", { name: t.mic }));
    fireEvent.click(await screen.findByRole("button", { name: t.micStop }));

    expect(await within(chat).findByText(/ouvir/)).toBeInTheDocument();
    expect(api.mewChat).not.toHaveBeenCalled();
  });

  it("the listen signal (?mew=voice) opens the chat already recording", async () => {
    render(
      <MemoryRouter>
        <MewChat onCompose={vi.fn()} listenSignal={1} />
      </MemoryRouter>,
    );
    expect(await screen.findByRole("button", { name: t.micStop })).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
