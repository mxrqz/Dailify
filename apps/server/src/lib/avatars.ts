// Profile photos in the `AVATARS` R2 bucket, one prefix per user: `avatars/<userId>/<random>.<ext>`.

export const avatarKey = (userId: string, file: string) => `avatars/${userId}/${file}`;

/** Every photo of the user but `keep` (the one just stored); all of them without it. */
export async function dropAvatars(bucket: R2Bucket, userId: string, keep?: string): Promise<void> {
  // ponytail: one list page (1000 keys); each upload drops the rest, so a user holds one or two.
  const { objects } = await bucket.list({ prefix: avatarKey(userId, "") });
  const keys = objects.map((o) => o.key).filter((k) => k !== keep);
  if (keys.length) await bucket.delete(keys);
}
