import type { BetterAuthOptions } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import type { GenericEndpointContext } from "better-auth";
import {
  bearer,
  captcha,
  emailOTP,
  jwt,
  magicLink,
  oneTimeToken,
  username,
} from "better-auth/plugins";
import { mcp } from "@better-auth/mcp";
import { getAuthenticatorName, passkey } from "@better-auth/passkey";
import { usernameProblem } from "@dailify/shared";
import type { Env } from "./index";
import { allowedOrigins, NATIVE_ORIGINS } from "./lib/origin";
import { bytesToBase64url, sha256b64url } from "./lib/encoding";
import { sendEmail } from "./lib/email";
import {
  accountDeleted,
  resetPassword,
  securityChanged,
  signIn,
  verifyEmail,
} from "./lib/email/templates/emails";
import { mailLater, mfa, rowsFor, security } from "./auth-security";
import { cancelSubscriptionsOf, stripeClient } from "./lib/stripe";
import { revokeAll } from "./integrations/connection";
import { dropAvatars } from "./lib/avatars";
import {
  claimMagicLinkSend,
  deleteUserData,
  dropUsedMagicLinkChallenge,
  forgetEmail,
  getMagicLinkChallenge,
  releaseMagicLinkSend,
  saveMagicLinkChallenge,
} from "./db/user";

const LINK_TTL_S = 600;
export const EMAIL_COOLDOWN_MS = 60_000;
const VERIFY = "/magic-link/verify";
const OTT_VERIFY = "/one-time-token/verify";
const OTT_TTL_MIN = 3;

/** `next` do link web: só path+search, e só se o callbackURL for da própria WEB_URL. */
function nextOf(url: string, web: string): string {
  const callback = new URL(url).searchParams.get("callbackURL");
  if (!callback) return "";
  const target = new URL(callback, web);
  const next = target.pathname + target.search;
  return target.origin === web && next !== "/" ? `&next=${encodeURIComponent(next)}` : "";
}

async function sendMagicLink(
  env: Env,
  codes: ReturnType<typeof emailOTP>,
  data: { email: string; url: string; token: string; metadata?: Record<string, unknown> },
  ctx: GenericEndpointContext | undefined,
): Promise<void> {
  const challenge = data.metadata?.challenge;
  const email = data.email.toLowerCase();
  const sentAt = Date.now();
  if (!(await claimMagicLinkSend(env.DB, email, sentAt, EMAIL_COOLDOWN_MS))) return;

  // O link nunca é o GET de verify: scanner de e-mail (Safe Links) abriria e queimaria o token.
  const web = allowedOrigins(env)[0];
  let url = `${web}/verify#token=${data.token}${nextOf(data.url, web)}`;
  if (typeof challenge === "string") {
    const hash = await sha256b64url(data.token);
    await saveMagicLinkChallenge(env.DB, hash, challenge, sentAt, sentAt + LINK_TTL_S * 1000);
    url = `${web}/auth/app?token=${data.token}`;
  }
  // The same e-mail carries a code for `/sign-in/email-otp`; each send replaces the last one.
  const code = ctx
    ? await codes.endpoints.createVerificationOTP({
        body: { email, type: "sign-in" },
        context: ctx.context,
      })
    : undefined;

  const mail = signIn(url, LINK_TTL_S / 60, code);
  const send = sendEmail(env, { to: data.email, ...mail }).catch(async (err) => {
    await releaseMagicLinkSend(env.DB, email, sentAt);
    throw err;
  });
  await (ctx ? ctx.context.runInBackgroundOrAwait(send) : send);
}

const isChallenge = (v: unknown): v is string => typeof v === "string" && /^[\w-]{43}$/.test(v);

/**
 * Link pedido pelo app só vale com o `verifier` cujo S256 é o `challenge` do pedido — quem só tem
 * o e-mail não entra. Lança antes do endpoint, então o token não é consumido (e challenge
 * malformado no pedido nem chega a criar token). A one-time token always has a challenge, so a
 * crafted `mewki://auth?ott=` can't sign the app into someone else's account.
 */
const requireVerifier = (db: D1Database) =>
  createAuthMiddleware(async (ctx) => {
    const challenge: unknown = ctx.body?.metadata?.challenge;
    // Codes only go out inside the magic-link e-mail: the plugin's other routes send or burn one.
    if (ctx.path.startsWith("/email-otp/") || ctx.path === "/forget-password/email-otp")
      throw new APIError("NOT_FOUND");
    // A username is a handle, not a first factor: its sign-in would bypass captcha and `FIRST_FACTOR`.
    if (ctx.path === "/sign-in/username") throw new APIError("NOT_FOUND");
    if (ctx.path === "/sign-in/magic-link" && challenge !== undefined && !isChallenge(challenge))
      throw new APIError("BAD_REQUEST", { message: "invalid challenge" });
    if (ctx.path === "/one-time-token/generate" && !isChallenge(ctx.query?.challenge))
      throw new APIError("BAD_REQUEST", { message: "invalid challenge" });
    const token: unknown =
      ctx.path === VERIFY ? ctx.query?.token : ctx.path === OTT_VERIFY ? ctx.body?.token : null;
    if (typeof token !== "string") return;
    const stored = await getMagicLinkChallenge(db, await sha256b64url(token));
    if (!stored && ctx.path === VERIFY) return;
    const verifier = ctx.headers?.get("x-mewki-verifier");
    if (!stored || !verifier || (await sha256b64url(verifier)) !== stored)
      throw new APIError("FORBIDDEN", { message: "invalid verifier" });
  });

const dropChallenge = (db: D1Database) =>
  createAuthMiddleware(async (ctx) => {
    const token: unknown =
      ctx.path === VERIFY ? ctx.query?.token : ctx.path === OTT_VERIFY ? ctx.body?.token : null;
    if (typeof token !== "string") return;
    await dropUsedMagicLinkChallenge(db, await sha256b64url(token));
  });

/** The audience of every MCP access token, served at `POST /mcp`. */
export const mcpResource = (env: Env) => `${env.BETTER_AUTH_URL}/mcp`;

/** Pura (sem `cloudflare:workers`): a CLI do schema e os testes montam a instância a partir dela. */
export function authOptions(env: Env, background?: (promise: Promise<unknown>) => void) {
  const codes = emailOTP({
    expiresIn: LINK_TTL_S,
    storeOTP: "hashed",
    allowedAttempts: 3,
    sendVerificationOTP: () => Promise.reject(new Error("codes are sent by sendMagicLink")),
  });
  return {
    basePath: "/auth",
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: env.DB,
    trustedOrigins: [...allowedOrigins(env), ...NATIVE_ORIGINS],
    socialProviders: {
      google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET },
    },
    account: { accountLinking: { trustedProviders: ["google"] } },
    // Hashing is Better Auth's scrypt (N=16384, r=16, p=1), native in workerd via nodejs_compat.
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
      // Same rule as the magic link: the e-mail opens the web, never Better Auth's GET.
      sendResetPassword: async ({ user, token }, request) => {
        const rows = await rowsFor(env, user.id, request?.headers.get("user-agent"));
        const url = `${allowedOrigins(env)[0]}/reset-password#token=${token}`;
        await sendEmail(env, { to: user.email, ...resetPassword(url, rows) });
      },
      onPasswordReset: ({ user }, request) =>
        mailLater(
          undefined,
          async () => ({
            to: user.email,
            mail: securityChanged(
              "password",
              await rowsFor(env, user.id, request?.headers.get("user-agent")),
            ),
          }),
          env,
        ),
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url, token }) => {
        const web = allowedOrigins(env)[0];
        const link = `${web}/verify#token=${token}&type=email${nextOf(url, web)}`;
        await sendEmail(env, { to: user.email, ...verifyEmail(link) });
      },
    },
    user: {
      additionalFields: {
        plan: { type: "string", required: false, input: false },
        stripeCustomerId: { type: "string", required: false, input: false, returned: false },
      },
      deleteUser: {
        enabled: true,
        beforeDelete: async (user) => {
          // A cobrança some junto com a conta: o cartão não pode seguir sendo debitado.
          if (env.STRIPE_SECRET_KEY) {
            try {
              await cancelSubscriptionsOf(stripeClient(env), user.id);
            } catch (err) {
              // Não segura a exclusão (a /privacidade promete); assinatura órfã fica no log.
              console.error(`Falha ao cancelar assinatura de ${user.id}`, err);
            }
          }
          // Antes do wipe: depois dele não sobra token pra revogar. Best-effort (não lança).
          await revokeAll(env, user.id);
        },
        afterDelete: async (user) => {
          await deleteUserData(env.DB, user.id);
          await forgetEmail(env.DB, user.email);
          // The row is gone already: a failed R2 call is logged, never a failed deletion.
          await dropAvatars(env.AVATARS, user.id).catch((err: unknown) =>
            console.error(`Avatar cleanup failed for ${user.id}`, err),
          );
          const bye = sendEmail(env, { to: user.email, ...accountDeleted() }).catch(
            (err: unknown) => console.error("Account deletion e-mail failed", err),
          );
          await (background ? background(bye) : bye);
        },
      },
    },
    session: { cookieCache: { enabled: true, maxAge: 5 * 60 } },
    // O embutido guarda em memória por isolate, inútil no Worker: o limite é o `AUTH_LIMITER`.
    rateLimit: { enabled: false },
    advanced: {
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      database: { validateSchema: false },
      ...(background && { backgroundTasks: { handler: background } }),
    },
    hooks: { before: requireVerifier(env.DB), after: dropChallenge(env.DB) },
    plugins: [
      // Before `bearer`: its after hook then sees the session the gate held back as expired.
      mfa(env),
      bearer(),
      magicLink({
        expiresIn: LINK_TTL_S,
        storeToken: "hashed",
        sendMagicLink: (data, ctx) => sendMagicLink(env, codes, data, ctx),
      }),
      codes,
      captcha({
        provider: "cloudflare-turnstile",
        secretKey: env.TURNSTILE_SECRET_KEY,
        endpoints: [
          "/sign-in/magic-link",
          "/sign-in/email",
          "/sign-up/email",
          "/request-password-reset",
        ],
      }),
      // Google in the app: the web hands its session over as a token bound to the app's challenge.
      // ponytail: the app shares the browser's session; mint its own in the verify hook if needed.
      oneTimeToken({
        expiresIn: OTT_TTL_MIN,
        storeToken: "hashed",
        generateToken: async (_session, ctx) => {
          // Checked by `requireVerifier` already; this narrows it.
          const challenge: unknown = ctx.query?.challenge;
          if (!isChallenge(challenge))
            throw new APIError("BAD_REQUEST", { message: "invalid challenge" });
          const token = bytesToBase64url(crypto.getRandomValues(new Uint8Array(32)));
          const now = Date.now();
          const expiresAt = now + OTT_TTL_MIN * 60_000;
          await saveMagicLinkChallenge(
            env.DB,
            await sha256b64url(token),
            challenge,
            now,
            expiresAt,
          );
          return token;
        },
      }),
      // The RP is the web's host (WEB_URL): browsers refuse the legacy host, and the web hides it there.
      passkey({
        rpID: new URL(allowedOrigins(env)[0]).hostname,
        rpName: "Mewki",
        origin: allowedOrigins(env)[0],
        // Discoverable and user-verified: a passkey sign-in counts as both factors (`security`).
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        // "Google Password Manager" etc. until renamed; Apple's zeroed AAGUID stays unnamed.
        registration: {
          afterVerification: ({ verification }) => ({
            name: getAuthenticatorName(verification.registrationInfo?.aaguid),
          }),
        },
      }),
      // Lowercased before the check, so "Ana" is stored as "ana"; no display copy kept.
      username({
        displayUsername: false,
        validationOrder: { username: "post-normalization" },
        usernameValidator: (name) => usernameProblem(name) === null,
      }),
      // Signs the MCP access tokens; the header would hand every session a JWT it never uses.
      jwt({ disableSettingJwtHeader: true }),
      mcp({
        resource: mcpResource(env),
        loginPage: `${allowedOrigins(env)[0]}/login`,
        consentPage: `${allowedOrigins(env)[0]}/oauth/consent`,
        // Open DCR: Gemini needs a registration_endpoint, and consent is always asked.
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
      }),
      // Last: its after hook reads what the `twoFactor` gate decided.
      security(env),
    ],
  } satisfies BetterAuthOptions;
}
