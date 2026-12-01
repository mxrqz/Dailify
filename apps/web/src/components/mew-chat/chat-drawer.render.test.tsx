/** @vitest-environment jsdom */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ChatDrawer, ChatLog } from "./chat-drawer";
import type { Message } from "./thread";

vi.mock("@/components/mew/mew", () => ({
  Mew: ({ paused }: { paused?: boolean }) => <i data-testid="mew" data-paused={String(paused)} />,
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

describe("<ChatDrawer>", () => {
  it("pauses the header Mew while the panel moves", () => {
    render(
      <ChatDrawer
        open
        onOpenChange={noop}
        busy={false}
        credits={null}
        messages={messages}
        {...base}
      />,
    );
    const mew = screen.getByTestId("mew");
    expect(mew).toHaveAttribute("data-paused", "false");
    // jsdom has no AnimationEvent, so React listens to the webkit-prefixed names.
    const panel = screen.getByRole("dialog");
    act(() => void panel.dispatchEvent(new Event("webkitAnimationStart", { bubbles: true })));
    expect(mew).toHaveAttribute("data-paused", "true");
    act(() => void panel.dispatchEvent(new Event("webkitAnimationEnd", { bubbles: true })));
    expect(mew).toHaveAttribute("data-paused", "false");
  });
});
