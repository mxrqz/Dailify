import { describe, it, expect, vi } from "vitest";

const { sendEmail } = vi.hoisted(() => ({
  sendEmail: vi.fn<(env: unknown, mail: { text: string }) => Promise<void>>(async () => {}),
}));
vi.mock("../src/lib/email", () => ({ sendEmail }));

import { env } from "cloudflare:workers";
import app from "../src/index";
import { auth } from "../src/auth";

async function signedIn(email: string) {
  await auth.api.signInMagicLink({ body: { email }, headers: new Headers() });
  const token = /token=([A-Za-z]+)/.exec(sendEmail.mock.calls.at(-1)?.[1].text ?? "")?.[1] ?? "";
  const res = await auth.api.magicLinkVerify({ query: { token }, headers: new Headers() });
  return { id: res.user.id, headers: new Headers({ authorization: `Bearer ${res.token}` }) };
}

const usernameOf = async (id: string) =>
  (
    await env.DB.prepare(`SELECT username FROM "user" WHERE id=?`)
      .bind(id)
      .first<{ username: string | null }>()
  )?.username;

const rejects = (p: Promise<unknown>) => expect(p).rejects.toMatchObject({ status: "BAD_REQUEST" });

describe("username plugin", () => {
  it("stores the username lowercased through update-user", async () => {
    const { id, headers } = await signedIn("ana@test.local");
    await auth.api.updateUser({ body: { username: "Ana.Souza" }, headers });
    expect(await usernameOf(id)).toBe("ana.souza");
  });

  it("refuses reserved, malformed and out-of-range names", async () => {
    const { id, headers } = await signedIn("bad@test.local");
    for (const username of ["mewki", "ana souza", "ab", "a".repeat(31)])
      await rejects(auth.api.updateUser({ body: { username }, headers }));
    expect(await usernameOf(id)).toBeNull();
  });

  it("refuses a name another account holds, in any case", async () => {
    const first = await signedIn("first@test.local");
    await auth.api.updateUser({ body: { username: "taken" }, headers: first.headers });
    const second = await signedIn("second@test.local");
    await rejects(auth.api.updateUser({ body: { username: "TAKEN" }, headers: second.headers }));
  });

  it("answers availability to a signed-in caller only", async () => {
    const { headers } = await signedIn("asks@test.local");
    await auth.api.updateUser({ body: { username: "held" }, headers });
    const ask = (username: string, h?: Headers) =>
      app.request(
        "/auth/is-username-available",
        {
          method: "POST",
          headers: { "content-type": "application/json", ...Object.fromEntries(h ?? []) },
          body: JSON.stringify({ username }),
        },
        env,
      );
    expect(await (await ask("held", headers)).json()).toEqual({ available: false });
    expect(await (await ask("free.name", headers)).json()).toEqual({ available: true });
    expect((await ask("held")).status).toBe(401);
  });

  it("mounts no sign-in by username", async () => {
    const res = await app.request(
      "/auth/sign-in/username",
      {
        method: "POST",
        headers: { "content-type": "application/json", "cf-connecting-ip": crypto.randomUUID() },
        body: JSON.stringify({ username: "ana.souza", password: "correct horse battery" }),
      },
      env,
    );
    expect(res.status).toBe(404);
  });
});
