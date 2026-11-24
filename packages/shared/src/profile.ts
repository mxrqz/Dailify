import { USERNAME_LIMITS } from "./limits";

/** Why a username can't be taken, before asking the server whether it is free. */
export type UsernameProblem = "short" | "long" | "invalid" | "reserved";

// Names that would pass for the product or its staff.
const RESERVED: ReadonlySet<string> = new Set([
  "admin",
  "administrator",
  "api",
  "dailify",
  "help",
  "mew",
  "mewki",
  "moderator",
  "official",
  "root",
  "staff",
  "support",
  "system",
  "www",
]);

/** The server's rule (the Better Auth `username` plugin's validator) and the form's live check. */
export function usernameProblem(username: string): UsernameProblem | null {
  if (username.length < USERNAME_LIMITS.min) return "short";
  if (username.length > USERNAME_LIMITS.max) return "long";
  if (!/^[a-z0-9_.]+$/.test(username)) return "invalid";
  return RESERVED.has(username) ? "reserved" : null;
}

/** `POST /profile/photo`: the new `user.image`, served by `GET /profile/photo/:userId/:file`. */
export interface ProfilePhoto {
  image: string;
}
