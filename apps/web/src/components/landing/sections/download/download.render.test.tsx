/** @vitest-environment jsdom */
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import { fill } from "@/functions/functions";

import { copy } from "./copy";
import { Download } from "./index";

const renderDownload = (signedIn: boolean) =>
  render(
    <MemoryRouter>
      <Download signedIn={signedIn} />
    </MemoryRouter>,
  );

describe("<Download>", () => {
  it("lists every platform", () => {
    renderDownload(false);
    expect(screen.getByRole("heading", { name: copy.android.name })).toBeInTheDocument();
    for (const { name } of Object.values(copy.platforms)) {
      expect(screen.getByText(name)).toBeInTheDocument();
    }
  });

  it("downloads the APK of the latest GitHub release", () => {
    renderDownload(false);
    expect(screen.getByRole("link", { name: copy.android.button })).toHaveAttribute(
      "href",
      "https://github.com/mxrqz/Dailify/releases/latest/download/mewki.apk",
    );
  });

  it("shows iOS, Windows, macOS and Linux as coming soon, disabled", () => {
    renderDownload(false);
    for (const key of ["ios", "windows", "macos", "linux"] as const) {
      const name = fill(copy.soonLabel, { platform: copy.platforms[key].name });
      expect(screen.getByRole("button", { name })).toBeDisabled();
    }
    expect(screen.getByText(copy.android.play)).toBeInTheDocument();
  });

  it("opens the web app at login when signed out", () => {
    renderDownload(false);
    expect(screen.getByRole("link", { name: copy.open })).toHaveAttribute("href", "/login");
  });

  it("opens the agenda when signed in", () => {
    renderDownload(true);
    expect(screen.getByRole("link", { name: copy.open })).toHaveAttribute("href", "/dashboard");
  });
});
