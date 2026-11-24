/** @vitest-environment jsdom */
import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HelmetProvider } from "react-helmet-async";

const { useSession, refetch, isUsernameAvailable, updateUser, api } = vi.hoisted(() => ({
  useSession: vi.fn(),
  refetch: vi.fn(async () => {}),
  isUsernameAvailable: vi.fn(),
  updateUser: vi.fn(),
  api: { uploadProfilePhoto: vi.fn(), removeProfilePhoto: vi.fn() },
}));
vi.mock("@/lib/auth", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/auth")>();
  return { ...real, useSession, authClient: { isUsernameAvailable, updateUser } };
});
vi.mock("@/lib/native-auth", () => ({ signOutAndReload: vi.fn() }));
vi.mock("@/components/delete-account", () => ({ DeleteAccount: () => null }));
vi.mock("@/functions/api", () => api);

import ProfilePage from "./profile";
import { copy } from "@/components/dashboard/copy";

function mount(user: { username?: string | null; image?: string | null } = {}) {
  useSession.mockReturnValue({
    data: { user: { id: "u1", name: "Ana", email: "ana@test.local", ...user } },
    refetch,
  });
  render(
    <HelmetProvider>
      <ProfilePage />
    </HelmetProvider>,
  );
}

describe("<ProfilePage>", () => {
  it("shows @username, or the call to set one", () => {
    mount({ username: "ana.souza" });
    expect(screen.getByRole("button", { name: /@ana\.souza/ })).toBeInTheDocument();
  });

  it("validates live and says when a name is taken", async () => {
    isUsernameAvailable.mockResolvedValue({ data: { available: false }, error: null });
    mount();
    await userEvent.click(
      screen.getByRole("button", { name: new RegExp(copy.profile.usernameSet) }),
    );
    const input = screen.getByRole("textbox", { name: copy.profile.username });

    await userEvent.type(input, "ab");
    expect(screen.getByText(copy.profile.usernameProblem.short)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: copy.form.save })).toBeDisabled();

    await userEvent.type(input, "c");
    expect(await screen.findByText(copy.profile.usernameTaken)).toBeInTheDocument();
    expect(isUsernameAvailable).toHaveBeenLastCalledWith({ username: "abc" });
    expect(screen.getByRole("button", { name: copy.form.save })).toBeDisabled();
  });

  it("saves a free name lowercased and closes", async () => {
    isUsernameAvailable.mockResolvedValue({ data: { available: true }, error: null });
    updateUser.mockResolvedValue({ data: {}, error: null });
    mount();
    await userEvent.click(
      screen.getByRole("button", { name: new RegExp(copy.profile.usernameSet) }),
    );
    await userEvent.type(screen.getByRole("textbox", { name: copy.profile.username }), "Ana");
    expect(await screen.findByText(copy.profile.usernameAvailable)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: copy.form.save }));
    expect(updateUser).toHaveBeenCalledWith({ username: "ana" });
    expect(screen.queryByRole("textbox", { name: copy.profile.username })).toBeNull();
  });

  it("offers removing the photo only when there is one", async () => {
    mount();
    await userEvent.click(screen.getByRole("button", { name: copy.profile.photoChange }));
    const sheet = screen.getByRole("alertdialog");
    expect(within(sheet).getByRole("button", { name: copy.profile.photoChoose })).toBeVisible();
    expect(within(sheet).queryByRole("button", { name: copy.profile.photoRemove })).toBeNull();
  });

  it("removes the photo and refetches the session past the cookie cache", async () => {
    api.removeProfilePhoto.mockResolvedValue({});
    mount({ image: "https://api.mewki.mxrqz.com/profile/photo/u1/a.jpg" });
    await userEvent.click(screen.getByRole("button", { name: copy.profile.photoChange }));
    await userEvent.click(screen.getByRole("button", { name: copy.profile.photoRemove }));

    expect(api.removeProfilePhoto).toHaveBeenCalledOnce();
    await vi.waitFor(() =>
      expect(refetch).toHaveBeenCalledWith({ query: { disableCookieCache: true } }),
    );
  });
});
