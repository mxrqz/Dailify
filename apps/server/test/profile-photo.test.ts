import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../src/auth", () => import("./session"));
import { mockSession, seedUser } from "./session";

import { env } from "cloudflare:workers";
import { isRecord } from "@dailify/shared";
import app from "../src/index";
import { setUserImage } from "../src/db/user";

let userId = "";
beforeEach(async () => {
  userId = `pp-${crypto.randomUUID()}`;
  await seedUser(env.DB, userId);
  mockSession(() => ({ id: userId }));
});

const upload = (file: File | string) => {
  const form = new FormData();
  form.append("photo", file);
  return app.request("/profile/photo", { method: "POST", body: form }, env);
};
const jpeg = (bytes = 3) => new File([new Uint8Array(bytes)], "me.jpg", { type: "image/jpeg" });
const imageOf = async (id: string) =>
  (await env.DB.prepare(`SELECT image FROM "user" WHERE id=?`).bind(id).first<{ image: string }>())
    ?.image ?? null;
const keysOf = async (id: string) =>
  (await env.AVATARS.list({ prefix: `avatars/${id}/` })).objects.map((o) => o.key);

async function uploaded(): Promise<string> {
  const body: unknown = await (await upload(jpeg())).json();
  return isRecord(body) && typeof body.image === "string" ? body.image : "";
}

describe("POST /profile/photo", () => {
  it("stores the photo under the user's prefix and points user.image at it", async () => {
    const res = await upload(jpeg());
    expect(res.status).toBe(200);
    const image = await imageOf(userId);
    expect(await res.json()).toEqual({ image });
    expect(image).toMatch(
      new RegExp(`^${env.BETTER_AUTH_URL}/profile/photo/${userId}/[\\w-]+\\.jpg$`),
    );
    expect(await keysOf(userId)).toHaveLength(1);
  });

  it("refuses a missing field, a non-image and a file over 2 MB", async () => {
    expect((await upload("text")).status).toBe(400);
    expect((await upload(new File(["<svg/>"], "x.svg", { type: "image/svg+xml" }))).status).toBe(
      415,
    );
    expect((await upload(jpeg(2 * 1024 * 1024 + 1))).status).toBe(413);
    expect(await keysOf(userId)).toEqual([]);
    expect(await imageOf(userId)).toBeNull();
  });

  it("deletes the previous photo when a new one replaces it", async () => {
    const first = await uploaded();
    const second = await uploaded();
    expect(second).not.toBe(first);
    expect(await keysOf(userId)).toEqual([`avatars/${userId}/${second.split("/").at(-1)}`]);
  });
});

describe("GET /profile/photo/:userId/:file", () => {
  it("serves the photo publicly with its type and a long cache", async () => {
    const path = new URL(await uploaded()).pathname;
    mockSession(() => null);
    const res = await app.request(path, {}, env);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("cache-control")).toContain("immutable");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("finds nothing outside the named user's prefix", async () => {
    const file = (await uploaded()).split("/").at(-1);
    expect((await app.request(`/profile/photo/someone-else/${file}`, {}, env)).status).toBe(404);
    expect((await app.request(`/profile/photo/${userId}/..%2F${file}`, {}, env)).status).toBe(404);
    expect((await app.request(`/profile/photo/${userId}/missing.jpg`, {}, env)).status).toBe(404);
  });
});

describe("DELETE /profile/photo", () => {
  it("removes the stored photo and clears user.image", async () => {
    await uploaded();
    const res = await app.request("/profile/photo", { method: "DELETE" }, env);
    expect(res.status).toBe(204);
    expect(await keysOf(userId)).toEqual([]);
    expect(await imageOf(userId)).toBeNull();
  });

  it("clears a Google avatar without touching the bucket", async () => {
    await setUserImage(env.DB, userId, "https://lh3.googleusercontent.com/a/photo");
    expect((await app.request("/profile/photo", { method: "DELETE" }, env)).status).toBe(204);
    expect(await imageOf(userId)).toBeNull();
  });
});
