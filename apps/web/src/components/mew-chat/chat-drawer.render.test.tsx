/** @vitest-environment jsdom */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { forwardRef, useImperativeHandle, useRef } from "react";
import { describe, expect, it, vi } from "vitest";

import { ChatDrawer, ChatLog } from "./chat-drawer";
import { INPUT_ID } from "./chat-input";
import type { Message } from "./thread";

vi.mock("@/components/mew/mew", () => ({
  Mew: forwardRef<{ pause(on: boolean): void }>(function Mew(_, ref) {
    const el = useRef<HTMLElement>(null);
    useImperativeHandle(ref, () => ({
      pause: (on) => el.current?.setAttribute("data-paused", String(on)),
    }));
    return <i ref={el} data-testid="mew" data-paused="false" />;
  }),
}));

const noop = () => {};
const base = {
  dispatch: noop,
  consent: true,
  onConsent: noop,
  onSend: noop,
  onPhoto: noop,
  onCompose: noop,
  onOpenTask: noop,
};
const messages: Message[] = [{ id: "1", from: "me", text: "Oi" }];

describe("<ChatLog>", () => {
  it("stays pinned to the newest message when the log itself shrinks, unless scrolled up", () => {
    const observed: Element[] = [];
    let onResize = noop;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          onResize = callback;
        }
        observe(el: Element) {
          observed.push(el);
        }
        disconnect() {}
      },
    );
    render(<ChatLog messages={messages} {...base} />);
    const log = screen.getByRole("log");
    Object.defineProperties(log, {
      scrollHeight: { value: 1000 },
      clientHeight: { value: 400, configurable: true },
      scrollTop: { value: 600, writable: true },
    });
    // The keyboard opens: the log loses height, its content doesn't change.
    expect(observed).toContain(log);
    Object.defineProperty(log, "clientHeight", { value: 200 });
    onResize();
    expect(log.scrollTop).toBe(1000);

    log.scrollTop = 100;
    fireEvent.scroll(log);
    onResize();
    expect(log.scrollTop).toBe(100);
  });
});

describe("<ChatLog> on a long thread", () => {
  const thread: Message[] = Array.from({ length: 30 }, (_, i) => ({
    id: String(i),
    from: "me",
    text: `m${i}`,
  }));

  it("mounts only the newest messages, and the older ones once scrolled near the top", () => {
    render(<ChatLog messages={thread} {...base} />);
    expect(screen.queryByText("m17")).toBeNull();
    expect(screen.getByText("m18")).toBeInTheDocument();
    expect(screen.getByText("m29")).toBeInTheDocument();

    const log = screen.getByRole("log");
    Object.defineProperties(log, {
      clientHeight: { value: 400 },
      scrollTop: { value: 100, writable: true },
    });
    fireEvent.scroll(log);
    expect(screen.getByText("m0")).toBeInTheDocument();
  });

  it("renders a reply that was already there as plain text, with no per-word spans", () => {
    const reply: Message = {
      id: "r",
      from: "mew",
      text: "Tudo certo hoje",
      typing: false,
      blocks: [],
    };
    render(<ChatLog messages={[reply]} {...base} />);
    const text = screen.getByText("Tudo certo hoje");
    expect(text.tagName).toBe("P");
    expect(text.querySelector("span")).toBeNull();
  });
});

describe("<ChatDrawer>", () => {
  it("is a solid panel that pauses the header Mew while it moves, then focuses the input", () => {
    render(
      <>
        <input id={INPUT_ID} aria-label="mew" />
        <ChatDrawer
          open
          onOpenChange={noop}
          busy={false}
          credits={null}
          messages={messages}
          {...base}
        />
      </>,
    );
    const mew = screen.getByTestId("mew");
    expect(mew).toHaveAttribute("data-paused", "false");
    // jsdom has no AnimationEvent, so React listens to the webkit-prefixed names.
    const panel = screen.getByRole("dialog");
    expect(panel).toHaveAttribute("data-solid");
    act(() => void panel.dispatchEvent(new Event("webkitAnimationStart", { bubbles: true })));
    expect(mew).toHaveAttribute("data-paused", "true");
    expect(screen.getByLabelText("mew")).not.toHaveFocus();
    act(() => void panel.dispatchEvent(new Event("webkitAnimationEnd", { bubbles: true })));
    expect(mew).toHaveAttribute("data-paused", "false");
    expect(screen.getByLabelText("mew")).toHaveFocus();
  });
});
