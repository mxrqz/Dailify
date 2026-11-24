import { describe, it, expect, vi, beforeEach } from "vitest";

let userId = "";
let plan: "free" | "pro" = "pro";
vi.mock("../src/auth", () => import("./session"));
import { mockSession, seedUser } from "./session";
mockSession(() => ({ id: userId, plan }));

import { env } from "cloudflare:workers";
import app from "../src/index";
import { github, pollGithub, syncGithub } from "../src/integrations/github";
import { openTokens, sealTokens } from "../src/integrations/connection";
import { getConnection, listProviderLinks, upsertConnection } from "../src/db/integrations";
import { getTask } from "../src/db/tasks";

const API = "https://api.github.com";
const ORIGIN = "https://mewki.mxrqz.com";
const SCOPE = "repo,read:user";
const CLOSED_AT = "2026-11-20T15:00:00Z";

const issue = (repo: string, number: number, extra: object = {}) => ({
  number,
  title: `Item ${number}`,
  state: "open",
  html_url: `https://github.com/${repo}/issues/${number}`,
  repository_url: `${API}/repos/${repo}`,
  ...extra,
});
const ISSUE = issue("acme/app", 1);
const PR = issue("acme/app", 2, {
  html_url: "https://github.com/acme/app/pull/2",
  pull_request: { url: `${API}/repos/acme/app/pulls/2` },
});

let routes: Record<string, (init?: RequestInit) => Response>;
let calls: { url: string; method: string; headers: Headers; body: string }[];

beforeEach(() => {
  userId = `github-${crypto.randomUUID()}`;
  plan = "pro";
  calls = [];
  routes = {
    "https://github.com/login/oauth/access_token": () =>
      Response.json({ access_token: "gho_1", token_type: "bearer", scope: SCOPE }),
    [`${API}/user`]: () => Response.json({ id: 42, login: "octo" }),
    [`${API}/issues`]: () => Response.json([ISSUE, PR], { headers: { etag: 'W/"v1"' } }),
    [`${API}/user/repos`]: () =>
      Response.json([{ full_name: "acme/app" }, { full_name: "octo/x" }]),
    [`${API}/applications/test-github-client/grant`]: () => new Response(null, { status: 204 }),
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    calls.push({
      url,
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: String(init?.body ?? ""),
    });
    const route = routes[url.split("?")[0]];
    if (!route) throw new Error(`fetch não mockado: ${url}`);
    return route(init);
  });
});

const callsTo = (path: string) => calls.filter((c) => c.url.split("?")[0] === path);
const request = (path: string, init: RequestInit = {}) =>
  app.request(path, { ...init, headers: { origin: ORIGIN, ...init.headers } }, env);

async function seed() {
  const tokens = { accessToken: "gho_1", expiresAt: Date.now() + 3_600_000, scope: SCOPE };
  await upsertConnection(
    env.DB,
    userId,
    "github",
    {
      accountId: "42",
      email: "octo",
      scopes: SCOPE,
      tokens: await sealTokens(env, userId, "github", tokens),
    },
    Date.now(),
  );
}

const tasksOf = async () => {
  const links = await listProviderLinks(env.DB, userId, "github");
  return Promise.all(
    links.map(async (l) => ({ ref: l.externalId, task: await getTask(env.DB, userId, l.taskId) })),
  );
};

describe("GitHub connect and callback", () => {
  it("asks for repo and read:user, stores the sealed token and imports on connect", async () => {
    const res = await request("/integrations/github/connect", { method: "POST" });
    const url = new URL((await res.json<{ url: string }>()).url);
    expect(url.origin + url.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(url.searchParams.get("scope")).toBe("repo read:user");
    expect(url.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/integrations/github/callback`);

    const done = await request("/integrations/github/callback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: "c", state: url.searchParams.get("state") }),
    });
    expect(done.status).toBe(200);
    expect(await done.json()).toMatchObject({ connected: true, account: "octo", imported: 2 });
    const user = callsTo(`${API}/user`)[0].headers;
    expect(user.get("authorization")).toBe("Bearer gho_1");
    expect(user.get("user-agent")).toBe("Mewki");
    expect(user.get("x-github-api-version")).toBe("2022-11-28");

    const row = await getConnection(env.DB, userId, "github");
    expect(row?.tokens).not.toContain("gho_");
    expect(await openTokens(env, userId, "github", row?.tokens ?? "")).toMatchObject({
      accessToken: "gho_1",
      scope: SCOPE,
    });
  });

  it("is Pro and up: Free gets 403 on connect", async () => {
    plan = "free";
    expect((await request("/integrations/github/connect", { method: "POST" })).status).toBe(403);
  });
});

describe("GitHub import", () => {
  beforeEach(seed);

  it("assigned issues and PRs become undated tasks linked by owner/repo#n", async () => {
    expect(await syncGithub(env, userId, 0)).toEqual({ imported: 2 });
    expect(new URL(callsTo(`${API}/issues`)[0].url).searchParams.get("filter")).toBe("assigned");
    const got = await tasksOf();
    expect(got.map((g) => g.ref).sort()).toEqual(["acme/app#1", "acme/app#2"]);
    expect(got.find((g) => g.ref === "acme/app#2")?.task).toMatchObject({
      title: "Item 2",
      undated: true,
      links: ["https://github.com/acme/app/pull/2"],
      completed: [],
    });
    // A second pass imports nothing twice.
    expect(await syncGithub(env, userId, 0)).toEqual({ imported: 0 });
  });

  it("sends the stored ETag and a 304 changes nothing", async () => {
    await syncGithub(env, userId, 0);
    routes[`${API}/issues`] = () => new Response(null, { status: 304 });
    expect(await syncGithub(env, userId, 0)).toEqual({ imported: 0 });
    expect(callsTo(`${API}/issues`)[1].headers.get("if-none-match")).toBe('W/"v1"');
    expect(await tasksOf()).toHaveLength(2);
  });

  it("throttles a pass within five minutes", async () => {
    await syncGithub(env, userId, 0);
    await syncGithub(env, userId);
    expect(callsTo(`${API}/issues`)).toHaveLength(1);
  });

  it("closed completes the task at closed_at; unassigned keeps the task and drops the link", async () => {
    await syncGithub(env, userId, 0);
    routes[`${API}/issues`] = () => Response.json([], { headers: { etag: 'W/"v2"' } });
    routes[`${API}/repos/acme/app/issues/1`] = () =>
      Response.json({ ...ISSUE, state: "closed", closed_at: CLOSED_AT });
    routes[`${API}/repos/acme/app/issues/2`] = () => Response.json(PR);
    const before = await tasksOf();
    await syncGithub(env, userId, 0);

    const after = await tasksOf();
    expect(after.map((g) => g.ref)).toEqual(["acme/app#1"]);
    expect(after[0].task?.completed).toEqual([Date.parse(CLOSED_AT)]);
    const unassigned = before.find((g) => g.ref === "acme/app#2")?.task;
    expect(await getTask(env.DB, userId, unassigned?.id ?? "")).toMatchObject({ title: "Item 2" });

    // Done in Mewki: never checked again.
    routes[`${API}/issues`] = () => Response.json([], { headers: { etag: 'W/"v3"' } });
    await syncGithub(env, userId, 0);
    expect(callsTo(`${API}/repos/acme/app/issues/1`)).toHaveLength(1);
  });

  it("a 401 marks the connection revoked", async () => {
    routes[`${API}/issues`] = () => new Response("", { status: 401 });
    await expect(syncGithub(env, userId, 0)).rejects.toThrow(/revoked/);
    expect((await getConnection(env.DB, userId, "github"))?.status).toBe("revoked");
  });
});

describe("GitHub poll (pollGithub)", () => {
  const MODIFIED = "Thu, 19 Nov 2026 12:00:00 GMT";
  const NOTIFICATIONS = `${API}/notifications`;

  beforeEach(async () => {
    await seed();
    await seedUser(env.DB, userId, { plan: "pro" });
  });

  /** A full pass at `fullAgo`, the poll throttle released `polledAgo` back. */
  const state = (fullAgo: number, polledAgo = 6 * 60_000, gap: number | null = null) =>
    env.DB.prepare(
      `UPDATE integration_connections SET full_synced_at=?, synced_at=?, poll_modified=?,
         poll_gap=? WHERE user_id=? AND provider='github'`,
    )
      .bind(Date.now() - fullAgo, Date.now() - polledAgo, MODIFIED, gap, userId)
      .run();

  it("a 304 from /notifications costs no /issues call", async () => {
    await state(60_000);
    routes[NOTIFICATIONS] = () => new Response(null, { status: 304 });
    await pollGithub(env, userId);
    const sent = callsTo(NOTIFICATIONS);
    expect(sent).toHaveLength(1);
    expect(sent[0].headers.get("if-modified-since")).toBe(MODIFIED);
    expect(new URL(sent[0].url).searchParams.get("participating")).toBe("true");
    expect(callsTo(`${API}/issues`)).toHaveLength(0);
  });

  it("a new assign thread runs the full pass and stores Last-Modified", async () => {
    await state(60_000);
    const next = "Thu, 19 Nov 2026 13:00:00 GMT";
    routes[NOTIFICATIONS] = () =>
      Response.json(
        [
          { reason: "mention", updated_at: "2026-11-19T12:30:00Z" },
          { reason: "assign", updated_at: "2026-11-19T12:50:00Z" },
        ],
        { headers: { "last-modified": next, "x-poll-interval": "60" } },
      );
    await pollGithub(env, userId);
    expect(callsTo(`${API}/issues`)).toHaveLength(1);
    expect(await tasksOf()).toHaveLength(2);
    const row = await env.DB.prepare(
      `SELECT poll_modified, poll_gap FROM integration_connections WHERE user_id=?`,
    )
      .bind(userId)
      .first();
    expect(row).toEqual({ poll_modified: next, poll_gap: 60_000 });
  });

  it("threads that aren't a new assignment don't import", async () => {
    await state(60_000);
    routes[NOTIFICATIONS] = () =>
      Response.json([
        { reason: "review_requested", updated_at: "2026-11-19T12:50:00Z" },
        { reason: "assign", updated_at: "2026-11-19T11:00:00Z" },
      ]);
    await pollGithub(env, userId);
    expect(callsTo(`${API}/issues`)).toHaveLength(0);
  });

  it("past six hours since the last full pass, /issues runs anyway", async () => {
    await state(7 * 3_600_000);
    await pollGithub(env, userId);
    expect(callsTo(NOTIFICATIONS)).toHaveLength(0);
    expect(callsTo(`${API}/issues`)).toHaveLength(1);
  });

  it("an X-Poll-Interval wider than the throttle holds the next poll", async () => {
    await state(60_000, 6 * 60_000, 10 * 60_000);
    routes[NOTIFICATIONS] = () => new Response(null, { status: 304 });
    await pollGithub(env, userId);
    expect(calls).toHaveLength(0);
    await state(60_000, 11 * 60_000, 10 * 60_000);
    await pollGithub(env, userId);
    expect(callsTo(NOTIFICATIONS)).toHaveLength(1);
  });

  it("a token refused by /notifications falls back to the /issues poll", async () => {
    await state(60_000);
    routes[NOTIFICATIONS] = () => new Response("", { status: 403 });
    await pollGithub(env, userId);
    expect(callsTo(`${API}/issues`)).toHaveLength(1);
  });
});

describe("GitHub read", () => {
  beforeEach(seed);

  it("*: open assigned items, review requests and the repos, last pushed first", async () => {
    routes[`${API}/search/issues`] = () =>
      Response.json({ items: [issue("acme/api", 7, { pull_request: {}, title: "Bump" })] });
    const { text } = (await github.read?.(env, userId, "*")) ?? {};
    expect(new URL(callsTo(`${API}/search/issues`)[0].url).searchParams.get("q")).toBe(
      "is:open is:pr review-requested:@me",
    );
    expect(text).toBe(
      [
        "Assigned to the user, open:\n- acme/app#1: Item 1\n- acme/app#2 (PR): Item 2",
        "Pull requests waiting for the user's review:\n- acme/api#7 (PR): Bump",
        "The user's repositories, last pushed first: acme/app, octo/x",
      ].join("\n\n"),
    );
    expect(new URL(callsTo(`${API}/user/repos`)[0].url).searchParams.get("sort")).toBe("pushed");
  });

  it("*: imports first, then a card of assigned and review rows, deduped and linked", async () => {
    routes[`${API}/issues`] = () =>
      Response.json([
        { ...ISSUE, updated_at: "2026-11-21T10:00:00Z", labels: [{ name: "bug" }] },
        PR,
      ]);
    routes[`${API}/search/issues`] = () =>
      Response.json({ items: [PR, issue("acme/api", 7, { pull_request: {}, title: "Bump" })] });
    const card = (await github.read?.(env, userId, "*"))?.card;
    // The sync ran before the card: both assigned items are tasks now.
    expect(await tasksOf()).toHaveLength(2);
    expect(card).toEqual({
      provider: "github",
      source: "GitHub",
      url: "https://github.com/issues/assigned",
      total: 3,
      items: [
        {
          title: "Item 1",
          url: ISSUE.html_url,
          icon: "issue",
          where: "acme/app #1",
          at: Date.parse("2026-11-21T10:00:00Z"),
          labels: ["bug"],
          linked: true,
        },
        { title: "Item 2", url: PR.html_url, icon: "pr", where: "acme/app #2", linked: true },
        {
          title: "Bump",
          url: "https://github.com/acme/api/issues/7",
          icon: "pr",
          where: "acme/api #7",
          review: true,
          linked: false,
        },
      ],
    });
  });

  it("*: a failed import still reads the card", async () => {
    let n = 0;
    routes[`${API}/issues`] = () =>
      n++ ? Response.json([ISSUE]) : new Response("", { status: 500 });
    routes[`${API}/search/issues`] = () => Response.json({ items: [] });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const card = (await github.read?.(env, userId, "*"))?.card;
    expect(card?.items).toEqual([expect.objectContaining({ title: "Item 1", linked: false })]);
  });

  it("owner/repo#n: the item, its body and the last page of comments", async () => {
    routes[`${API}/repos/acme/app/issues/1`] = () =>
      Response.json({ ...ISSUE, body: "Steps to reproduce", user: { login: "ana" }, comments: 12 });
    routes[`${API}/repos/acme/app/issues/1/comments`] = () =>
      Response.json([
        { user: { login: "bia" }, created_at: "2026-11-21T10:00:00Z", body: "Same here" },
      ]);
    const { text, card } = (await github.read?.(env, userId, "acme/app#1")) ?? {};
    expect(
      new URL(callsTo(`${API}/repos/acme/app/issues/1/comments`)[0].url).searchParams.get("page"),
    ).toBe("2");
    expect(text).toContain("acme/app#1 [open]: Item 1");
    expect(text).toContain("Steps to reproduce");
    expect(text).toContain("@bia (2026-11-21): Same here");
    expect(card).toMatchObject({
      source: "acme/app #1",
      url: ISSUE.html_url,
      total: 1,
      items: [{ title: "Item 1", icon: "issue", linked: false }],
      detail: {
        state: "open",
        author: "ana",
        comments: 12,
        body: "Steps to reproduce",
        recent: [{ author: "bia", at: Date.parse("2026-11-21T10:00:00Z"), text: "Same here" }],
      },
    });
  });

  it("an unknown item reads back as a note", async () => {
    routes[`${API}/repos/acme/app/issues/9`] = () => new Response("", { status: 404 });
    expect(await github.read?.(env, userId, "https://github.com/acme/app/pull/9")).toEqual({
      text: expect.stringMatching(/Nothing on GitHub/),
    });
  });
});

describe("GitHub send (create an issue)", () => {
  const CREATE = `${API}/repos/acme/app/issues`;
  const draft = { subject: "Crash on save", text: "Steps", labels: ["bug", "nope"] };
  const created = issue("acme/app", 3, { title: "Crash on save" });

  beforeEach(async () => {
    await seed();
    routes[CREATE] = () => Response.json(created, { status: 201 });
  });

  it("posts title, body and labels, unassigned, and answers the issue's url and ref", async () => {
    const sent = await github.send?.(env, userId, " acme/app ", { ...draft, assign: false });
    const post = callsTo(CREATE)[0];
    expect(post.method).toBe("POST");
    expect(post.headers.get("user-agent")).toBe("Mewki");
    expect(JSON.parse(post.body)).toEqual({
      title: "Crash on save",
      body: "Steps",
      labels: ["bug", "nope"],
      assignees: [],
    });
    expect(sent).toEqual({ url: created.html_url, ref: "acme/app#3" });
    expect(callsTo(`${API}/user`)).toHaveLength(0);
    expect(callsTo(`${API}/issues`)).toHaveLength(0);
  });

  it("assigned to the user's login, it answers assigned and imports the issue at once", async () => {
    const mine = { ...created, assignees: [{ login: "octo" }] };
    routes[CREATE] = () => Response.json(mine, { status: 201 });
    routes[`${API}/issues`] = () => Response.json([mine]);
    const sent = await github.send?.(env, userId, "acme/app", { ...draft, assign: true });
    expect(JSON.parse(callsTo(CREATE)[0].body).assignees).toEqual(["octo"]);
    expect(sent).toMatchObject({ assigned: true });
    expect((await tasksOf()).map((g) => g.ref)).toEqual(["acme/app#3"]);
  });

  it("an assignee GitHub dropped (no push access) answers assigned false and imports nothing", async () => {
    routes[CREATE] = () => Response.json({ ...created, assignees: [] }, { status: 201 });
    const sent = await github.send?.(env, userId, "acme/app", { ...draft, assign: true });
    expect(JSON.parse(callsTo(CREATE)[0].body).assignees).toEqual(["octo"]);
    expect(sent).toEqual({ url: created.html_url, ref: "acme/app#3", assigned: false });
    expect(callsTo(`${API}/issues`)).toHaveLength(0);
  });

  it("a 422 on labels retries once without them", async () => {
    let n = 0;
    routes[CREATE] = () =>
      n++ ? Response.json(created, { status: 201 }) : new Response("{}", { status: 422 });
    expect(await github.send?.(env, userId, "acme/app", draft)).toMatchObject({
      ref: "acme/app#3",
    });
    expect(callsTo(CREATE).map((c) => JSON.parse(c.body).labels)).toEqual([["bug", "nope"], []]);
  });

  it("a repo out of reach is a clear 404, sent once", async () => {
    routes[CREATE] = () => new Response("", { status: 404 });
    await expect(github.send?.(env, userId, "acme/app", draft)).rejects.toMatchObject({
      status: 404,
      message: expect.stringMatching(/can't open issues in acme\/app/),
    });
    expect(callsTo(CREATE)).toHaveLength(1);
  });

  it.each(["acme", "acme/app#3", "../..", "acme/..", "a/b/c"])(
    "refuses the target %j",
    async (target) => {
      await expect(github.send?.(env, userId, target, draft)).rejects.toMatchObject({
        status: 400,
      });
      expect(calls).toHaveLength(0);
    },
  );

  it("refuses a draft without a title", async () => {
    await expect(github.send?.(env, userId, "acme/app", { text: "x" })).rejects.toMatchObject({
      status: 400,
    });
  });
});

describe("GitHub disconnect", () => {
  beforeEach(seed);

  it("deletes the grant with basic auth and the row", async () => {
    expect((await request("/integrations/github", { method: "DELETE" })).status).toBe(204);
    const revoke = callsTo(`${API}/applications/test-github-client/grant`)[0];
    expect(revoke.method).toBe("DELETE");
    expect(revoke.headers.get("authorization")).toBe(
      `Basic ${btoa("test-github-client:test-github-secret")}`,
    );
    expect(JSON.parse(revoke.body)).toEqual({ access_token: "gho_1" });
    expect(await getConnection(env.DB, userId, "github")).toBeNull();
  });
});
