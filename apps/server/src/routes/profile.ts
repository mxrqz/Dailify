import { Hono } from "hono";
import type { ProfilePhoto } from "@dailify/shared";
import type { AppEnv } from "../index";
import { requireAuth } from "../middleware/auth";
import { rateLimit } from "../middleware/rate-limit";
import { setUserImage } from "../db/user";
import { avatarKey, dropAvatars } from "../lib/avatars";
import { fail } from "../lib/errors";

const profile = new Hono<AppEnv>();

const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
// The allow-list and the stored extension; the web always sends a 512px JPEG.
const PHOTO_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/** The multipart `photo` field, before anything is stored. */
function parsePhoto(
  value: unknown,
): { file: File; ext: string } | { error: string; status: 400 | 413 | 415 } {
  if (!(value instanceof File)) return { error: "No photo", status: 400 };
  if (value.size > MAX_PHOTO_BYTES) return { error: "Photo too large (max 2MB)", status: 413 };
  if (!Object.hasOwn(PHOTO_EXT, value.type))
    return { error: "Unsupported photo type", status: 415 };
  return { file: value, ext: PHOTO_EXT[value.type] };
}

// Public, like any avatar URL: the key is random per upload, so it never changes under a cache.
profile.get("/photo/:userId/:file", async (c) => {
  const { userId, file } = c.req.param();
  // Both params are one path segment each, and these shapes keep the key inside that user's prefix.
  if (!/^[\w-]{1,64}$/.test(userId) || !/^[\w-]{1,64}\.(jpg|png|webp)$/.test(file))
    return fail(c, 404, "Not found");
  const object = await c.env.AVATARS.get(avatarKey(userId, file));
  if (!object) return fail(c, 404, "Not found");
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("etag", object.httpEtag);
  headers.set("cache-control", "public, max-age=31536000, immutable");
  headers.set("x-content-type-options", "nosniff");
  return new Response(object.body, { headers });
});

profile.use("*", requireAuth, rateLimit("API_LIMITER"));

profile.post("/photo", async (c) => {
  const photo = parsePhoto((await c.req.parseBody())["photo"]);
  if ("error" in photo) return fail(c, photo.status, photo.error);
  const userId = c.get("userId");
  const file = `${crypto.randomUUID()}.${photo.ext}`;
  const key = avatarKey(userId, file);
  await c.env.AVATARS.put(key, await photo.file.arrayBuffer(), {
    httpMetadata: { contentType: photo.file.type },
  });
  const image = `${c.env.BETTER_AUTH_URL}/profile/photo/${userId}/${file}`;
  await setUserImage(c.env.DB, userId, image);
  // After the write: a failed update leaves the old photo in place, and this one is dropped next time.
  await dropAvatars(c.env.AVATARS, userId, key);
  return c.json({ image } satisfies ProfilePhoto);
});

profile.delete("/photo", async (c) => {
  const userId = c.get("userId");
  await setUserImage(c.env.DB, userId, null);
  await dropAvatars(c.env.AVATARS, userId);
  return c.body(null, 204);
});

export default profile;
