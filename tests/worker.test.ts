import { beforeAll, afterAll, beforeEach, describe, it, expect, vi } from "vitest";
import {
  Miniflare,
  Response as MockResponse,
  type MiniflareOptions,
} from "miniflare";
import { readFile } from "node:fs/promises";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { encryptSecret } from "../worker/security";
import { cleanup } from "../worker/cleanup";
import {
  durationSeconds,
  selectRecentUploads,
  YouTubeClient,
} from "../worker/youtube";
import type { SyncIssue } from "../shared/sync";
import { restoreState } from "../src/model";

const origin = "https://app.example.net";
const sub = "123456789012345678901";
const channelA = `UC${"a".repeat(22)}`;
const channelB = `UC${"b".repeat(22)}`;
const videoIds = ["aqz-KE-bpKQ", "eRsGyueVLvQ", "R6MlUcmOul8"];
const youtubeScope = "https://www.googleapis.com/auth/youtube.readonly";
const writeScope = "https://www.googleapis.com/auth/youtube.force-ssl";
let codeScope = "";
let codeRefresh = true;
let refreshedScope: string | undefined;
let invalidGrant = false;
let holdRating: (() => Promise<void>) | undefined;
let holdRefresh: (() => Promise<void>) | undefined;
let actionChannel = channelA;
let rating: "like" | "none" | "dislike" = "none";
let ratingFailure = false;
let commentFailure: "disabled" | "unknown" | null = null;
let commentMissing = false;
let sparseComment = false;
let commentWrites = 0;
let comment: { id: string; snippet: { videoId: string; authorChannelId: { value: string }; textOriginal: string } } | null = null;
const key = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString(
  "base64",
);
let mf: Miniflare;
let db: Awaited<ReturnType<Miniflare["getD1Database"]>>;
let pair: Awaited<ReturnType<typeof generateKeyPair>>;
let jwk: Awaited<ReturnType<typeof exportJWK>>;
let idToken = "";
let quotaFailure = false;
let seen: string[] = [];
let sessionCookie = "";
let csrf = "";
let corruptSignature = false;
let uploadFailure: {
  playlist: string;
  status: number;
  reason: string;
  page?: string;
} | null = null;
let extraUploadPage = false;

const seconds = () => Math.floor(Date.now() / 1000);

describe("クラウド同期API", () => {
  const queue = { id: "12345678-1234-4123-8123-123456789abc", name: "保存キュー", videoIds: ["aqz-KE-bpKQ"] };
  async function change(key: string, value: unknown, base: number) {
    const response = await post("/api/cloud/state", { changes: [{ key, value: JSON.stringify(value), base }] });
    expect(response.status, await response.clone().text()).toBe(200);
    return (await response.json<{ entries: { value: string; revision: number }[] }>()).entries[0];
  }
  it("認証・CSRFを要求し、同じIDを重複保存せず削除済みIDを復活させない", async () => {
    expect((await mf.dispatchFetch(`${origin}/api/cloud/state`)).status).toBe(401);
    await authenticated();
    expect((await post("/api/cloud/state", { changes: [] }, { "X-CSRF-Token": "invalid" })).status).toBe(403);
    const key = `queue/${queue.id}`;
    expect((await change(key, queue, 0)).revision).toBe(1);
    expect((await change(key, queue, 0)).revision).toBe(1);
    expect((await change(key, null, 1)).revision).toBe(2);
    expect((await change(key, queue, 0)).value).toBe("null");
    expect((await change(key, queue, 2)).value).toBe("null");
  });
  it("再生位置の巻き戻しを保存し、古い版からの上書きを拒否する", async () => {
    await authenticated();
    const key = "position/aqz-KE-bpKQ";
    expect((await change(key, 120, 0)).revision).toBe(1);
    expect((await change(key, 30, 1)).value).toBe("30");
    expect((await change(key, 150, 1)).value).toBe("30");
    expect((await change(key, 0, 2)).value).toBe("0");
    const invalid = await post("/api/cloud/state", { changes: [{ key, value: "-1", base: 3 }] });
    expect(invalid.status).toBe(400);
  });
  it("再生位置は新しい記録時刻を採用し、版番号と到着順を逆転しても維持する", async () => {
    await authenticated();
    const key = "position/aqz-KE-bpKQ";
    expect((await change(key, 80, 0)).revision).toBe(1);
    async function send(seconds: number, recordedAt: number, base: number) {
      const response = await post("/api/cloud/state?positionTimes=1", {
        changes: [{ key, value: JSON.stringify({ seconds, recordedAt }), base }],
      });
      expect(response.status, await response.clone().text()).toBe(200);
      const result = await response.json<{ entries: { value: string; revision: number }[] }>();
      return result.entries[0];
    }
    expect((await send(90, 2000, 0)).revision).toBe(2);
    expect(JSON.parse((await send(120, 1000, 2)).value)).toEqual({ seconds: 90, recordedAt: 2000 });
    const rewind = await send(30, 3000, 0);
    expect(JSON.parse(rewind.value)).toEqual({ seconds: 30, recordedAt: 3000 });
    expect((await send(40, 3000, rewind.revision)).value).toBe(rewind.value);
    expect((await change(key, 40, rewind.revision)).value).toBe("30");
    const oldRead = await mf.dispatchFetch(`${origin}/api/cloud/state`, { headers: { Cookie: sessionCookie } });
    const oldValues = await oldRead.json<{ entries: { key: string; value: string }[] }>();
    expect(oldValues.entries.find((entry) => entry.key === key)?.value).toBe("30");
  });
  it("チャンネルごとに新しい視聴時刻を採用し、未対応版には新しい項目を返さない", async () => {
    await authenticated();
    const key = `channel-watch/${channelA}`;
    const settingKey = "setting/markWatchedPercent";
    const path = "/api/cloud/state?positionTimes=1&watchState=1";
    async function send(time: number, base: number) {
      const response = await post(path, { changes: [{ key, value: String(time), base }] });
      expect(response.status, await response.clone().text()).toBe(200);
      return (await response.json<{ entries: { value: string; revision: number }[] }>()).entries[0];
    }
    expect(await send(2000, 0)).toMatchObject({ value: "2000", revision: 1 });
    expect(await send(1000, 1)).toMatchObject({ value: "2000", revision: 1 });
    expect(await send(3000, 0)).toMatchObject({ value: "3000", revision: 2 });
    expect(await send(3000, 0)).toMatchObject({ value: "3000", revision: 2 });
    expect((await post(path, { changes: [{ key, value: "null", base: 2 }] })).status).toBe(400);
    expect((await post(path, { changes: [{ key: settingKey, value: "85", base: 0 }] })).status).toBe(200);

    const cookie = { headers: { Cookie: sessionCookie } };
    const current = await (await mf.dispatchFetch(`${origin}${path}`, cookie))
      .json<{ entries: { key: string; value: string }[] }>();
    expect(current.entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ key, value: "3000" }),
      expect.objectContaining({ key: settingKey, value: "85" }),
    ]));
    const older = await (await mf.dispatchFetch(`${origin}/api/cloud/state?positionTimes=1`, cookie))
      .json<{ entries: { key: string }[] }>();
    expect(older.entries.map((entry) => entry.key)).not.toContain(key);
    expect(older.entries.map((entry) => entry.key)).not.toContain(settingKey);
  });
  it("バックアップを再送しても増やさず、削除前の内容を復元用に返す", async () => {
    await authenticated();
    const snapshot = restoreState(JSON.stringify({ savedQueues: [queue] }));
    const body = { device: queue.id, event: queue.id, state: snapshot };
    expect((await post("/api/cloud/backups", body)).status).toBe(200);
    expect((await post("/api/cloud/backups", body)).status).toBe(200);
    const response = await mf.dispatchFetch(`${origin}/api/cloud/backups`, { headers: { Cookie: sessionCookie } });
    const data = await response.json<{ backups: { id: string }[] }>();
    expect(data.backups).toHaveLength(1);
    const restored = await mf.dispatchFetch(`${origin}/api/cloud/backups?id=${data.backups[0].id}`, { headers: { Cookie: sessionCookie } });
    expect((await restored.json<{ state: unknown }>()).state).toEqual(snapshot);
  });
});
const published = (ago: number) =>
  new Date((seconds() - ago) * 1000).toISOString();
const json = (value: unknown, status = 200) =>
  new MockResponse(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });

// 外向き通信はこのハンドラーだけへ流す。Googleの実アカウントやネットワークを使わない。
async function upstream(request: Request) {
  const url = new URL(request.url);
  seen.push(`${url.pathname}${url.search}`);
  if (url.pathname === "/oauth2/v3/certs") return json({ keys: [jwk] });
  if (url.hostname === "oauth2.googleapis.com" && url.pathname === "/token") {
    const form = new URLSearchParams(await request.text());
    if (form.get("grant_type") === "authorization_code") {
      expect(form.get("code_verifier")).toBeTruthy();
      expect(form.get("redirect_uri")).toBe(`${origin}/auth/callback`);
      return json({
        access_token: "test-access",
        ...(codeRefresh && { refresh_token: "test-refresh" }),
        id_token: corruptSignature
          ? `${idToken.slice(0, idToken.lastIndexOf(".") + 1)}invalid-signature`
          : idToken,
        token_type: "Bearer",
        expires_in: 3600,
        scope: codeScope || `openid email ${youtubeScope}`,
      });
    }
    const reject = invalidGrant;
    if (holdRefresh) {
      const wait = holdRefresh;
      holdRefresh = undefined;
      await wait();
    }
    if (reject) return json({ error: "invalid_grant" }, 400);
    return json({
      scope: refreshedScope,
      access_token: "test-access",
      token_type: "Bearer",
      expires_in: 3600,
    });
  }
  if (url.pathname === "/revoke") return new MockResponse("", { status: 200 });
  if (quotaFailure)
    return json({ error: { errors: [{ reason: "quotaExceeded" }] } }, 403);
  expect(request.headers.get("Authorization")).toBe("Bearer test-access");
  if (url.pathname === "/youtube/v3/subscriptions") {
    const id = url.searchParams.get("pageToken") ? channelB : channelA;
    return json({
      ...(id === channelA ? { nextPageToken: "subscriptions-2" } : {}),
      items: [
        {
          snippet: {
            title: id === channelA ? "チャンネルA" : "チャンネルB",
            resourceId: { channelId: id },
            thumbnails: { default: { url: "https://example.net/icon.png" } },
          },
        },
      ],
    });
  }
  if (url.pathname === "/youtube/v3/channels" && url.searchParams.get("mine")) {
    return json({ items: actionChannel ? [{ id: actionChannel, snippet: { title: "本人チャンネル" } }] : [] });
  }
  if (url.pathname === "/youtube/v3/videos/getRating") {
    if (ratingFailure) return json({ error: {} }, 503);
    const snapshot = rating;
    if (holdRating) {
      const wait = holdRating;
      holdRating = undefined;
      await wait();
    }
    return json({ items: [{ videoId: url.searchParams.get("id"), rating: snapshot }] });
  }
  if (url.pathname === "/youtube/v3/videos/rate") {
    expect(request.method).toBe("POST");
    rating = url.searchParams.get("rating") === "like" ? "like" : "none";
    return new MockResponse(null, { status: 204 });
  }
  if (url.pathname === "/youtube/v3/commentThreads") {
    expect(request.method).toBe("POST");
    commentWrites++;
    if (commentFailure === "disabled") return json({ error: { errors: [{ reason: "commentsDisabled" }] } }, 403);
    if (commentFailure === "unknown") return json({ error: {} }, 503);
    const data = await request.json() as { snippet: { channelId: string; videoId: string; topLevelComment: { snippet: { textOriginal: string } } } };
    expect(data.snippet.channelId).toBe(channelA);
    comment = { id: "top-comment", snippet: {
      videoId: data.snippet.videoId, authorChannelId: { value: actionChannel },
      textOriginal: data.snippet.topLevelComment.snippet.textOriginal,
    } };
    return json({ id: "thread-id", snippet: { videoId: data.snippet.videoId,
      topLevelComment: sparseComment ? { id: comment.id } : comment } });
  }
  if (url.pathname === "/youtube/v3/comments") {
    if (request.method === "PUT") {
      const data = await request.json() as { id: string; snippet: { textOriginal: string } };
      expect(data.id).toBe(comment?.id);
      comment!.snippet.textOriginal = data.snippet.textOriginal;
      return json(comment);
    }
    expect(url.searchParams.get("id")).toBe("top-comment");
    if (request.method === "DELETE") {
      comment = null;
      return new MockResponse(null, { status: 204 });
    }
    if (commentMissing) return json({ error: { errors: [{ reason: "commentNotFound" }] } }, 404);
    if (comment && sparseComment) return json({ items: [{ id: comment.id,
      snippet: { textOriginal: comment.snippet.textOriginal } }] });
    return json({ items: comment ? [comment] : [] });
  }
  if (url.pathname === "/youtube/v3/channels")
    return json({
      items: [channelA, channelB].map((id) => ({
        id,
        snippet: { title: id === channelA ? "チャンネルA" : "チャンネルB" },
        contentDetails: {
          relatedPlaylists: {
            uploads: id === channelA ? "uploads-A" : "uploads-B",
          },
        },
      })),
    });
  if (url.pathname === "/youtube/v3/playlistItems") {
    if (
      uploadFailure &&
      url.searchParams.get("playlistId") === uploadFailure.playlist &&
      (!uploadFailure.page ||
        url.searchParams.get("pageToken") === uploadFailure.page)
    )
      return json(
        {
          error: {
            message: "非表示にする上流の生メッセージ",
            errors: [{ reason: uploadFailure.reason }],
          },
        },
        uploadFailure.status,
      );
    if (url.searchParams.get("playlistId") === "uploads-B")
      return json({ items: [] });
    if (url.searchParams.get("pageToken"))
      return json({
        ...(extraUploadPage && url.searchParams.get("pageToken") === "uploads-2"
          ? { nextPageToken: "uploads-3" }
          : {}),
        items: [
          {
            contentDetails: {
              videoId: videoIds[2],
              videoPublishedAt: published(86400 * 7),
            },
          },
        ],
      });
    return json({
      nextPageToken: "uploads-2",
      items: [
        {
          contentDetails: {
            videoId: videoIds[0],
            videoPublishedAt: published(60),
          },
        },
        {
          contentDetails: {
            videoId: videoIds[1],
            videoPublishedAt: published(86400 * 2),
          },
        },
      ],
    });
  }
  if (url.pathname === "/youtube/v3/videos") {
    const ids = url.searchParams.get("id")!.split(",");
    return json({
      items: ids.map((id) => ({
        id,
        snippet: {
          channelId: channelA,
          title: `動画 ${id}`,
          ...(url.searchParams.get("fields")?.includes("description") && { description: id === videoIds[0] ? "冒頭\n５：１７説明" : "" }),
          publishedAt: published(
            id === videoIds[0]
              ? 60
              : id === videoIds[1]
                ? 86400 * 2
                : 86400 * 7,
          ),
          thumbnails: {
            medium: { url: `https://i.ytimg.com/vi/${id}/mqdefault.jpg` },
          },
        },
        contentDetails: { duration: "PT3M1S" },
        status: { embeddable: true, privacyStatus: "public" },
      })),
    });
  }
  throw new Error(`テストで許可していない通信: ${url.hostname}${url.pathname}`);
}

function options(script: string): MiniflareOptions {
  const vars = {
    APP_ORIGIN: origin,
    GOOGLE_CLIENT_ID: "test-client",
    GOOGLE_CLIENT_SECRET: "test-client-secret",
    TOKEN_ENCRYPTION_KEY: key,
    ALLOWED_GOOGLE_EMAIL: "owner@example.net",
    ALLOWED_GOOGLE_SUB: "",
    ALLOW_DEMO: "false",
    UPLOAD_PAGES_PER_CHANNEL: "2",
    SYNC_OVERLAP_SECONDS: "600",
  };
  return {
    cf: false,
    enableDevRegistry: false,
    telemetry: { enabled: false },
    workers: [
      {
        config: {
          name: "youtube-kit-tests",
          compatibilityDate: "2026-10-23",
          compatibilityFlags: ["nodejs_compat"],
          manifest: {
            mainModule: "worker.mjs",
            modules: { "worker.mjs": { type: "esm", contents: script } },
          },
          env: {
            ...Object.fromEntries(
              Object.entries(vars).map(([name, value]) => [
                name,
                { type: "text", value },
              ]),
            ),
            DB: { type: "d1", id: "youtube-kit-tests" },
          },
        },
        dev: { outboundService: { type: "fetcher", handler: upstream } },
      },
    ],
  };
}

async function post(
  path: string,
  body?: object,
  headers: Record<string, string> = {},
) {
  return mf.dispatchFetch(`${origin}${path}`, {
    method: "POST",
    headers: {
      Cookie: sessionCookie,
      Origin: origin,
      "X-CSRF-Token": csrf,
      "Content-Type": "application/json",
      ...headers,
    },
    ...(body && { body: JSON.stringify(body) }),
  });
}

function cookie(
  response: Awaited<ReturnType<Miniflare["dispatchFetch"]>>,
  name: string,
) {
  return (
    response.headers
      .getSetCookie()
      .find((value) => value.startsWith(name))
      ?.split(";")[0] ?? ""
  );
}

async function login(
  claims: {
    sub?: string;
    email?: string;
    email_verified?: boolean;
    nonce?: string;
  } = {},
) {
  const begin = await mf.dispatchFetch(`${origin}/auth/login`, {
    redirect: "manual",
  });
  expect(begin.status).toBe(302);
  const target = new URL(begin.headers.get("Location")!);
  expect(target.searchParams.get("code_challenge_method")).toBe("S256");
  expect(target.searchParams.get("scope")).toContain(youtubeScope);
  idToken = await new SignJWT({
    nonce: target.searchParams.get("nonce"),
    email: "owner@example.net",
    email_verified: true,
    ...claims,
  })
    .setProtectedHeader({ alg: "RS256", kid: "test-key" })
    .setSubject(claims.sub ?? sub)
    .setAudience("test-client")
    .setIssuer("https://accounts.google.com")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(pair.privateKey);
  const callbackUrl = `${origin}/auth/callback?code=test-code&state=${target.searchParams.get("state")}`;
  const callback = await mf.dispatchFetch(callbackUrl, {
    redirect: "manual",
    headers: { Cookie: cookie(begin, "__Host-yk_oauth=") },
  });
  return { callback, begin, callbackUrl };
}

async function authenticated() {
  const { callback } = await login();
  expect(callback.status, await callback.clone().text()).toBe(302);
  sessionCookie = cookie(callback, "__Host-yk_session=");
  const status = await mf.dispatchFetch(`${origin}/api/status`, {
    headers: { Cookie: sessionCookie },
  });
  const data = await status.json<{ csrfToken: string }>();
  csrf = data.csrfToken;
}

async function runConsent({
  noRefresh = false, refused = false, grantWrite = true, refreshScope = writeScope, callbackSub = sub,
} = {}) {
  const begin = await post("/api/youtube/consent");
  expect(begin.status, await begin.clone().text()).toBe(200);
  const target = new URL((await begin.json<{ url: string }>()).url);
  expect(target.searchParams.get("scope")).toContain(writeScope);
  expect(target.searchParams.get("include_granted_scopes")).toBe("true");
  idToken = await new SignJWT({
    nonce: target.searchParams.get("nonce"), email: "owner@example.net", email_verified: true,
  }).setProtectedHeader({ alg: "RS256", kid: "test-key" }).setSubject(callbackSub).setAudience("test-client")
    .setIssuer("https://accounts.google.com").setIssuedAt().setExpirationTime("10m").sign(pair.privateKey);
  codeRefresh = !noRefresh;
  codeScope = `openid email ${youtubeScope}${grantWrite ? ` ${writeScope}` : ""}`;
  refreshedScope = refreshScope === writeScope ? `${youtubeScope} ${writeScope}` : refreshScope;
  const result = await mf.dispatchFetch(
    `${origin}/auth/callback?${refused ? "error=access_denied" : "code=test-code"}&state=${target.searchParams.get("state")}`, {
      redirect: "manual", headers: { Cookie: `${sessionCookie}; ${cookie(begin, "__Host-yk_oauth=")}` },
    });
  expect(result.status).toBe(302);
  return result.headers.get("Location");
}

const apiGet = (path: string) => mf.dispatchFetch(`${origin}${path}`, { headers: { Cookie: sessionCookie } });
const videoPath = `/api/videos/${videoIds[0]}`;
const operation = () => `${seconds()}.${crypto.randomUUID()}`;

async function accepted(writeAccess = false) {
  await authenticated();
  expect((await post("/api/youtube/privacy")).status).toBe(200);
  if (writeAccess) expect(await runConsent()).toBe(`${origin}/`);
}

describe("概要欄・高評価・コメント（Workers + D1）", () => {
  it("同意前は概要欄を取得せず、移行済みのNULLから遅延取得し一覧には本文を含めない", async () => {
    await authenticated();
    await runSync();
    expect((await apiGet(`${videoPath}/description`)).status).toBe(403);
    expect(await db.prepare("SELECT description FROM videos WHERE video_id = ?").bind(videoIds[0]).first("description")).toBeNull();
    expect(seen.some((path) => path.includes("description"))).toBe(false);
    expect((await post("/api/youtube/privacy")).status).toBe(200);
    expect(await (await apiGet(`${videoPath}/description`)).json()).toEqual({ description: "冒頭\n５：１７説明" });
    expect(await (await apiGet(`/api/videos/${videoIds[1]}/description`)).json()).toEqual({ description: "" });
    seen = [];
    expect((await apiGet(`/api/videos/${videoIds[1]}/description`)).status).toBe(200);
    expect(seen).toEqual([]);
    expect(await (await apiGet("/api/catalog")).text()).not.toContain("５：１７説明");
    quotaFailure = true;
    expect((await apiGet(`/api/videos/${videoIds[2]}/description`)).status).toBe(429);
  });

  it("追加同意の拒否、別のアカウント、権限不足、継続トークン未確認でも読み取り接続を維持する", async () => {
    await accepted();
    const initial = await db.prepare("SELECT refresh_token_cipher FROM accounts").first("refresh_token_cipher");
    for (const option of [{ refused: true }, { grantWrite: false }, { callbackSub: "another-user" },
      { noRefresh: true, refreshScope: youtubeScope }, { noRefresh: true, refreshScope: "" }]) {
      expect(await runConsent(option)).toContain("auth_error=youtube_write");
      expect(await db.prepare("SELECT refresh_token_cipher FROM accounts").first("refresh_token_cipher")).toBe(initial);
      expect((await apiGet("/api/catalog")).status).toBe(200);
    }
    expect(await runConsent({ noRefresh: true })).toBe(`${origin}/`);
    expect(await db.prepare("SELECT youtube_write FROM accounts").first("youtube_write")).toBe(1);
    invalidGrant = true;
    expect((await apiGet(`${videoPath}/interactions`)).status).toBe(401);
    expect(await db.prepare("SELECT youtube_write FROM accounts").first("youtube_write")).toBe(0);
  });

  it("読み取り権限でも再生対象の評価を毎回確認し、失敗時にD1の評価を維持する", async () => {
    await accepted();
    expect(await (await apiGet(`${videoPath}/interactions`)).json()).toMatchObject({ rating: "none", channel: { canWrite: false } });
    rating = "like";
    expect(await (await apiGet(`${videoPath}/interactions`)).json()).toMatchObject({ rating: "like", ratingFresh: true });
    ratingFailure = true;
    expect(await (await apiGet(`${videoPath}/interactions`)).json()).toMatchObject({ rating: "like", ratingFresh: false });
    expect(await db.prepare("SELECT rating FROM video_ratings").first("rating")).toBe("like");
    expect((await post(`${videoPath}/rating`, { channelId: channelA, rating: "none" })).status).toBe(403);
  });

  it("古い認可の失効応答で追加同意後の認可を消さない", async () => {
    await accepted();
    invalidGrant = true;
    const incoming = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    holdRefresh = () => { incoming.resolve(); return release.promise; };
    const oldRequest = apiGet(`${videoPath}/interactions`);
    await incoming.promise;
    invalidGrant = false;
    try {
      expect(await runConsent()).toBe(`${origin}/`);
    } finally {
      release.resolve();
    }
    expect((await oldRequest).status).toBe(401);
    expect(await (await apiGet("/api/status")).json()).toMatchObject({ connected: true, youtube: { canWrite: true } });
  });

  it("古い評価取得が高評価操作の確定後に返っても保存結果を巻き戻さない", async () => {
    await accepted(true);
    const incoming = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    holdRating = () => { incoming.resolve(); return release.promise; };
    const oldRequest = apiGet(`${videoPath}/interactions`);
    await incoming.promise;
    try {
      expect((await post(`${videoPath}/rating`, { channelId: channelA, rating: "like" })).status).toBe(200);
    } finally {
      release.resolve();
    }
    expect(await (await oldRequest).json()).toMatchObject({ rating: "like" });
    expect(await db.prepare("SELECT rating FROM video_ratings").first("rating")).toBe("like");
  });

  it("50件の上限サイズの概要欄を2 MiB以内で取得できる", async () => {
    const ids = Array.from({ length: 50 }, (_, index) => `video${String(index).padStart(6, "0")}`);
    const description = String.fromCharCode(1).repeat(5000);
    const client = new YouTubeClient("mock", async () => new Response(JSON.stringify({
      items: ids.map((id) => ({ id, snippet: { channelId: channelA, title: "タイトル", publishedAt: published(60), description } })),
    })));
    const videos = await client.videos(ids);
    expect(videos).toHaveLength(50);
    expect(videos[0].description).toBe(description);
  });

  it("本人チャンネルを確認し、低評価を解除せず、204の高評価と解除を保存する", async () => {
    await accepted(true);
    rating = "dislike";
    const set = (wanted: string, channelId = channelA) => post(`${videoPath}/rating`, { channelId, rating: wanted });
    expect(await (await set("none")).json()).toMatchObject({ rating: "dislike" });
    expect(seen.some((path) => path.includes("/videos/rate"))).toBe(false);
    expect(await (await set("like")).json()).toMatchObject({ rating: "like" });
    expect(await (await set("none")).json()).toMatchObject({ rating: "none" });
    actionChannel = channelB;
    expect((await set("like")).status).toBe(409);
    expect(await (await set("like", channelB)).json()).toMatchObject({ rating: "like" });
    expect(await db.prepare("SELECT COUNT(*) n FROM video_ratings").first("n")).toBe(2);
    actionChannel = "";
    expect((await set("none", channelB)).status).toBe(409);
  });

  it("同時投稿と操作IDの再送を止め、トップレベルIDで編集・削除・再投稿し、解除で管理データを消す", async () => {
    await accepted(true);
    const text = "日本語😀".repeat(800);
    const create = { action: "create", channelId: channelA, operation: operation(), body: text };
    const endpoint = `${videoPath}/comment`;
    const responses = await Promise.all([post(endpoint, create), post(endpoint, { ...create, operation: operation() })]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(commentWrites).toBe(1);
    expect(await db.prepare("SELECT comment_id FROM video_comments").first("comment_id")).toBe("top-comment");
    const opened = await (await apiGet(`${endpoint}?channel=${channelA}`)).json<{ state: string; body: string; revision: string }>();
    expect(opened).toMatchObject({ state: "posted", body: text });
    actionChannel = channelB;
    expect(await (await apiGet(`${videoPath}/interactions`)).json()).toMatchObject({ comment: "empty" });
    expect((await apiGet(`${endpoint}?channel=${channelA}`)).status).toBe(409);
    actionChannel = channelA;
    const edit = { ...create, action: "edit", operation: operation(), revision: opened.revision, body: "更新済み" };
    expect((await post(endpoint, edit)).status).toBe(200);
    expect((await post(endpoint, { ...edit, action: "delete", operation: operation() })).status).toBe(409);
    const updated = await (await apiGet(`${endpoint}?channel=${channelA}`)).json<{ body: string; revision: string }>();
    expect(updated.body).toBe("更新済み");
    expect((await post(endpoint, { ...edit, action: "delete", operation: operation(), revision: updated.revision })).status).toBe(200);
    const empty = await (await apiGet(`${endpoint}?channel=${channelA}`)).json<{ state: string; revision: string }>();
    expect(empty.state).toBe("empty");
    expect((await post(endpoint, { ...edit, action: "create", revision: empty.revision })).status).toBe(409);
    expect((await post(endpoint, { ...create, operation: operation(), revision: empty.revision })).status).toBe(200);
    expect(seen.filter((path) => path.startsWith("/youtube/v3/commentThreads")).every((path) => path === "/youtube/v3/commentThreads?part=snippet")).toBe(true);
    expect(seen.filter((path) => path.startsWith("/youtube/v3/comments?")).every((path) => !path.includes("videoId=") && !path.includes("parentId="))).toBe(true);
    expect((await post("/api/disconnect")).status).toBe(200);
    expect(comment?.id).toBe("top-comment");
    for (const table of ["video_comments", "video_ratings", "comment_operations"])
      expect(await db.prepare(`SELECT COUNT(*) n FROM ${table}`).first("n")).toBe(0);
  });

  it("コメント不可と結果不明を分け、期限経過で自動再送せず明示的な復旧だけを許可する", async () => {
    await accepted(true);
    const endpoint = `${videoPath}/comment`;
    const create = { action: "create", channelId: channelA, body: "投稿" };
    commentFailure = "disabled";
    const disabled = await post(endpoint, { ...create, operation: operation() });
    expect(await disabled.json()).toMatchObject({ code: "COMMENTS_DISABLED" });
    const empty = await (await apiGet(`${endpoint}?channel=${channelA}`)).json<{ revision: string }>();
    commentFailure = "unknown";
    const result = await post(endpoint, { ...create, operation: operation(), revision: empty.revision });
    expect(await result.json()).toMatchObject({ code: "COMMENT_UNKNOWN" });
    await db.prepare("UPDATE video_comments SET updated_at = 0").run();
    const details = await (await apiGet(`${endpoint}?channel=${channelA}`)).json<{ state: string; revision: string }>();
    expect(details.state).toBe("unknown");
    expect((await post(endpoint, { ...create, operation: operation(), revision: details.revision })).status).toBe(409);
    expect(commentWrites).toBe(2);
    expect((await post(endpoint, { action: "reset", channelId: channelA, operation: operation(),
      revision: details.revision, confirmed: true })).status).toBe(200);
  });

  it("YouTubeでの投稿成功後にD1保存が失敗しても投稿を再送しない", async () => {
    await accepted(true);
    await db.prepare(`CREATE TRIGGER fail_comment_save BEFORE UPDATE ON video_comments
      WHEN NEW.state = 'posted' BEGIN SELECT RAISE(ABORT, 'test persistence failure'); END`).run();
    try {
      const endpoint = `${videoPath}/comment`;
      const create = { action: "create", channelId: channelA, body: "保存前に中断" };
      expect(await (await post(endpoint, { ...create, operation: operation() })).json()).toMatchObject({ code: "COMMENT_UNKNOWN" });
      expect(comment?.id).toBe("top-comment");
      await db.prepare("UPDATE video_comments SET updated_at = 0").run();
      const details = await (await apiGet(`${endpoint}?channel=${channelA}`)).json<{ state: string; revision: string }>();
      expect(details.state).toBe("unknown");
      expect((await post(endpoint, { ...create, operation: operation(), revision: details.revision })).status).toBe(409);
      expect(commentWrites).toBe(1);
    } finally {
      await db.prepare("DROP TRIGGER fail_comment_save").run();
    }
  });

  it("日次処理は保存したコメントIDを再確認して期限を延ばす", async () => {
    await accepted(true);
    expect((await post(`${videoPath}/comment`, { action: "create", channelId: channelA, body: "期限を更新", operation: operation() })).status).toBe(200);
    const old = seconds() - 23 * 86400;
    await db.prepare("UPDATE video_comments SET checked_at = ?").bind(old).run();
    const env = await mf.getBindings<Env>();
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await upstream(new Request(input, init));
      return new Response(await response.text(), { status: response.status, headers: Object.fromEntries(response.headers) });
    });
    try {
      await cleanup(env);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(seen.some((path) => path.startsWith("/youtube/v3/comments?part=snippet&id=top-comment"))).toBe(true);
    expect(Number(await db.prepare("SELECT checked_at FROM video_comments").first("checked_at"))).toBeGreaterThan(old);
    expect(commentWrites).toBe(1);
  });

  it("投稿直後に取得できなくてもIDを維持し、省略されたメタデータで最新本文を読み直す", async () => {
    await accepted(true);
    sparseComment = true;
    const endpoint = `${videoPath}/comment`;
    const create = { action: "create", channelId: channelA, body: "公開コメント" };
    expect((await post(endpoint, { ...create, operation: operation() })).status).toBe(200);
    const get = () => apiGet(`${endpoint}?channel=${channelA}`);
    commentMissing = true;
    expect(await (await get()).json()).toMatchObject({ code: "COMMENT_NOT_VISIBLE_YET" });
    expect(await db.prepare("SELECT comment_id FROM video_comments").first("comment_id")).toBe("top-comment");
    expect((await post(endpoint, { ...create, operation: operation() })).status).toBe(409);
    commentMissing = false;
    const posted = await (await get()).json<{ state: string; body: string; revision: string }>();
    expect(posted).toMatchObject({ state: "posted", body: "公開コメント" });
    expect(commentWrites).toBe(1);
    expect((await post(endpoint, { ...create, action: "edit", revision: posted.revision, operation: operation(), body: "更新後" })).status).toBe(200);
    expect(await (await get()).json()).toMatchObject({ state: "posted", body: "更新後" });
    sparseComment = false;
    comment!.snippet.videoId = videoIds[1];
    expect(await (await get()).json()).toMatchObject({ code: "COMMENT_UNVERIFIED" });
    comment!.snippet.videoId = videoIds[0];
    comment!.snippet.authorChannelId.value = channelB;
    expect(await (await get()).json()).toMatchObject({ code: "COMMENT_UNVERIFIED" });
    expect(await db.prepare("SELECT comment_id FROM video_comments").first("comment_id")).toBe("top-comment");
  });

  it("対象コメントの明確な消失だけで管理枠を解放し、期限切れはAPI由来のIDを消して確認を要求する", async () => {
    await accepted(true);
    const endpoint = `${videoPath}/comment`;
    const create = { action: "create", channelId: channelA, body: "公開コメント" };
    expect((await post(endpoint, { ...create, operation: operation() })).status).toBe(200);
    const get = () => apiGet(`${endpoint}?channel=${channelA}`);
    quotaFailure = true;
    expect((await get()).status).toBe(429);
    expect(await db.prepare("SELECT comment_id FROM video_comments").first("comment_id")).toBe("top-comment");
    quotaFailure = false;
    await db.prepare("UPDATE video_comments SET updated_at = ?").bind(seconds() - 301).run();
    commentMissing = true;
    const empty = await (await get()).json<{ state: string; revision: string }>();
    expect(empty.state).toBe("empty");
    commentMissing = false;
    expect((await post(endpoint, { ...create, operation: operation(), revision: empty.revision })).status).toBe(200);
    const old = seconds() - 30 * 86400;
    await db.prepare("UPDATE video_comments SET checked_at = ?, updated_at = ?").bind(old, old).run();
    await db.prepare("UPDATE accounts SET refresh_token_cipher = NULL, youtube_checked_at = ?").bind(old).run();
    await cleanup(await mf.getBindings<Env>());
    const stored = await db.prepare("SELECT state, comment_id, author_channel_id, video_id FROM video_comments").first();
    expect(stored).toEqual({ state: "unknown", comment_id: null, author_channel_id: null, video_id: null });
    expect(await db.prepare("SELECT youtube_channel_id FROM accounts").first("youtube_channel_id")).toBeNull();
  });
});

async function runSync(full = false) {
  const started = await post("/api/sync/start", { full });
  expect(started.status, await started.clone().text()).toBe(200);
  let state = await started.json<{
    jobId: string;
    done: boolean;
    issues: SyncIssue[];
    processedChannels: number;
  }>();
  for (let steps = 0; !state.done && steps < 20; steps++) {
    const response = await post("/api/sync/step", { jobId: state.jobId });
    expect(response.status, await response.clone().text()).toBe(200);
    state = await response.json();
  }
  expect(state.done).toBe(true);
  return state;
}

beforeAll(async () => {
  pair = await generateKeyPair("RS256");
  jwk = {
    ...(await exportJWK(pair.publicKey)),
    kid: "test-key",
    use: "sig",
    alg: "RS256",
  };
  mf = new Miniflare(
    options(await readFile(".wrangler/test/worker.mjs", "utf8")),
  );
  db = await mf.getD1Database("DB");
  const schema =
    (await readFile("migrations/0001_accounts_catalog.sql", "utf8")) +
    "\n" +
    (await readFile("migrations/0002_channel_ranges.sql", "utf8")) +
    "\n" +
    (await readFile("migrations/0003_cloud_state.sql", "utf8")) + "\n" +
    (await readFile("migrations/0004_video_interactions.sql", "utf8"));
  // D1のexecは行単位で実行するため、CREATE文を一文ずつ渡す。
  for (const sql of schema
    .replace(/^--.*$/gm, "")
    .split(";")
    .filter((part) => part.trim()))
    await db.prepare(sql).run();
}, 30000);

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM accounts"),
    db.prepare("DELETE FROM owner_binding"),
    db.prepare("DELETE FROM oauth_attempts"),
  ]);
  idToken = "";
  quotaFailure = false;
  seen = [];
  sessionCookie = "";
  csrf = "";
  corruptSignature = false;
  uploadFailure = null;
  extraUploadPage = false;
  codeScope = "";
  codeRefresh = true;
  refreshedScope = undefined;
  invalidGrant = false;
  holdRating = undefined;
  holdRefresh = undefined;
  actionChannel = channelA;
  rating = "none";
  ratingFailure = false;
  commentFailure = null;
  commentMissing = false;
  sparseComment = false;
  commentWrites = 0;
  comment = null;
});
afterAll(async () => {
  await mf?.dispose();
});

describe("認証とAPIアクセス（Workers + 実D1バインディング）", () => {
  it("未認証の一覧取得と更新を拒否する", async () => {
    expect((await mf.dispatchFetch(`${origin}/api/catalog`)).status).toBe(401);
    expect((await post("/api/sync/start", {})).status).toBe(401);
  });
  it("署名付きGoogle IDから所有者を固定し、安全なCookieとCSRFトークンを発行する", async () => {
    const result = await login();
    expect(result.callback.status).toBe(302);
    const header = result.callback.headers
      .getSetCookie()
      .find((value) => value.startsWith("__Host-yk_session="))!;
    expect(header).toContain("HttpOnly");
    expect(header).toContain("Secure");
    expect(header).toContain("SameSite=Lax");
    expect(await db.prepare("SELECT sub FROM owner_binding").first("sub")).toBe(
      sub,
    );
    const account = await db
      .prepare("SELECT refresh_token_cipher FROM accounts")
      .first<{ refresh_token_cipher: string }>();
    expect(account?.refresh_token_cipher).not.toContain("test-refresh");
    expect(
      (
        await mf.dispatchFetch(result.callbackUrl, {
          headers: { Cookie: cookie(result.begin, "__Host-yk_oauth=") },
          redirect: "manual",
        })
      ).status,
    ).toBe(400);
  });
  it("stateなしのコールバックはトークン交換前に拒否する", async () => {
    expect(
      (
        await mf.dispatchFetch(
          `${origin}/auth/callback?code=unknown&state=unknown`,
        )
      ).status,
    ).toBe(400);
    expect(seen).toHaveLength(0);
  });
  it("許可されないメールや未確認メールのGoogleアカウントを拒否する", async () => {
    expect((await login({ email: "other@example.net" })).callback.status).toBe(
      403,
    );
    expect((await login({ email_verified: false })).callback.status).toBe(403);
    expect(
      await db.prepare("SELECT COUNT(*) AS n FROM sessions").first("n"),
    ).toBe(0);
  });
  it("初回と同じメールでも別subへの置き換えを拒否する", async () => {
    await authenticated();
    expect((await login({ sub: "other-sub" })).callback.status).toBe(403);
  });
  it("異なるnonceと不正なIDトークン署名を拒否する", async () => {
    expect((await login({ nonce: "wrong-nonce" })).callback.status).toBe(401);
    corruptSignature = true;
    expect((await login()).callback.status).toBe(401);
    expect(
      await db.prepare("SELECT COUNT(*) AS n FROM sessions").first("n"),
    ).toBe(0);
  });
  it("期限切れのセッションで一覧を返さない", async () => {
    await authenticated();
    await db
      .prepare("UPDATE sessions SET expires_at = ?")
      .bind(seconds() - 1)
      .run();
    expect(
      (
        await mf.dispatchFetch(`${origin}/api/catalog`, {
          headers: { Cookie: sessionCookie },
        })
      ).status,
    ).toBe(401);
  });
  it("OriginとCSRFを検証し、認証情報を応答本文に含めない", async () => {
    await authenticated();
    expect(
      (
        await post(
          "/api/sync/start",
          {},
          { Origin: "https://evil.example.net" },
        )
      ).status,
    ).toBe(403);
    expect(
      (await post("/api/sync/start", {}, { "X-CSRF-Token": "wrong" })).status,
    ).toBe(403);
    const response = await mf.dispatchFetch(`${origin}/api/status`, {
      headers: { Cookie: sessionCookie },
    });
    const body = await response.text();
    expect(body).not.toMatch(
      /test-access|test-refresh|test-client-secret|refresh_token_cipher/,
    );
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});

describe("チャンネル別の表示範囲と履歴", () => {
  it("チャンネル順位の候補を認証付きで公開順に返し、公開日が同じページ境界を処理する", async () => {
    const path = `${origin}/api/channel-video-order`;
    expect((await mf.dispatchFetch(path)).status).toBe(401);
    await authenticated();
    await runSync();
    const date = published(30);
    await db.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<251)
       INSERT INTO videos(sub,video_id,channel_id,title,published_at,duration_seconds,embeddable,availability,last_fetched_at)
       SELECT ?,printf('%011d',70000000000+i),?,'同じ公開日の動画',?,7200,1,'public',? FROM n`,
    ).bind(sub, channelA, date, seconds()).run();
    const headers = { Cookie: sessionCookie };
    const query = new URLSearchParams({ minDuration: "7199", maxDuration: "7200" });
    const readPage = async () => {
      const result = await mf.dispatchFetch(`${path}?${query}`, { headers });
      expect(result.status, await result.clone().text()).toBe(200);
      return result.json<{ videos: { id: string; publishedAt: string; durationSeconds: number }[]; hasMore: boolean }>();
    };
    const first = await readPage();
    expect(first.videos).toHaveLength(250);
    expect(first.videos.every((video) => video.durationSeconds === 7200)).toBe(true);
    expect(first.hasMore).toBe(true);
    query.set("before", date);
    query.set("afterId", first.videos[249].id);
    const last = await readPage();
    expect(last.videos.map((video) => video.id)).toEqual(["70000000251"]);
    expect(last.hasMore).toBe(false);
  });
  it("履歴取得と保存キュー取得も認証・CSRF・入力を検証する", async () => {
    expect(
      (await post("/api/channel/history", { channelId: channelA })).status,
    ).toBe(401);
    expect(
      (await mf.dispatchFetch(`${origin}/api/saved-videos?ids=${videoIds[0]}`))
        .status,
    ).toBe(401);
    await authenticated();
    await runSync();
    expect(
      (
        await post(
          "/api/channel/history",
          { channelId: channelA },
          { "X-CSRF-Token": "wrong" },
        )
      ).status,
    ).toBe(403);
    expect(
      (await post("/api/channel/history", { channelId: "invalid" })).status,
    ).toBe(400);
    expect(
      (
        await mf.dispatchFetch(`${origin}/api/catalog?channelId=invalid`, {
          headers: { Cookie: sessionCookie },
        })
      ).status,
    ).toBe(400);
  });
  it("履歴ページの取得失敗ではカーソルと保存済み動画を進めず、再試行できる", async () => {
    await authenticated();
    extraUploadPage = true;
    await runSync();
    uploadFailure = {
      playlist: "uploads-A",
      status: 500,
      reason: "backendError",
      page: "uploads-3",
    };
    expect(
      (await post("/api/channel/history", { channelId: channelA })).status,
    ).toBe(502);
    expect(
      await db
        .prepare("SELECT history_page_token FROM channels WHERE channel_id = ?")
        .bind(channelA)
        .first("history_page_token"),
    ).toBe("uploads-3");
    expect(
      await db
        .prepare(
          "SELECT history_lease_token FROM channels WHERE channel_id = ?",
        )
        .bind(channelA)
        .first("history_lease_token"),
    ).toBeNull();
    uploadFailure = null;
    expect(
      (await post("/api/channel/history", { channelId: channelA })).status,
    ).toBe(200);
  });
  it("中断中の過去分再取得と通常更新は、明示されたモードへ安全に切り替える", async () => {
    await authenticated();
    const normal = await (
      await post("/api/sync/start", {})
    ).json<{ jobId: string }>();
    const full = await (
      await post("/api/sync/start", { full: true })
    ).json<{ jobId: string }>();
    expect(full.jobId).not.toBe(normal.jobId);
    expect(
      JSON.parse(
        (await db
          .prepare("SELECT state_json FROM sync_jobs")
          .first("state_json")) as string,
      ).full,
    ).toBe(true);
    const latest = await (
      await post("/api/sync/start", {})
    ).json<{ jobId: string }>();
    expect(latest.jobId).not.toBe(full.jobId);
    expect(
      JSON.parse(
        (await db
          .prepare("SELECT state_json FROM sync_jobs")
          .first("state_json")) as string,
      ).full,
    ).toBe(false);
  });
  it("全体は最新30件、月1投稿のチャンネルもそのチャンネルだけの最新30件を返す", async () => {
    await authenticated();
    await runSync();
    await db
      .prepare(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<1100)
      INSERT INTO videos(sub,video_id,channel_id,title,thumbnail_url,published_at,duration_seconds,embeddable,availability,last_fetched_at)
      SELECT ?,printf('%011d',70000000000+i),?,'高頻度動画','',strftime('%Y-%m-%dT%H:%M:%SZ','now','-'||i||' minutes'),200,1,'public',? FROM n`,
      )
      .bind(sub, channelA, seconds())
      .run();
    await db
      .prepare(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<35)
      INSERT INTO videos(sub,video_id,channel_id,title,thumbnail_url,published_at,duration_seconds,embeddable,availability,last_fetched_at)
      SELECT ?,printf('%011d',80000000000+i),?,'月1動画','',strftime('%Y-%m-%dT%H:%M:%SZ','now','-'||(i*30)||' days'),200,1,'public',? FROM n`,
      )
      .bind(sub, channelB, seconds())
      .run();
    const get = async (query: string) =>
      (
        await mf.dispatchFetch(`${origin}/api/catalog${query}`, {
          headers: { Cookie: sessionCookie },
        })
      ).json<{
        videos: { id: string; channelId: string }[];
        hasMore: boolean;
        cacheHasMore: boolean;
      }>();
    const all = await get("");
    expect(all.videos).toHaveLength(30);
    expect(all.videos.every((video) => video.channelId === channelA)).toBe(
      true,
    );
    const channel = await get(
      `?channelId=${channelB}&limit=30&minDuration=180`,
    );
    expect(channel.videos).toHaveLength(30);
    expect(channel.videos.every((video) => video.channelId === channelB)).toBe(
      true,
    );
    expect(channel.cacheHasMore).toBe(true);
    const more = await get(`?channelId=${channelB}&limit=60`);
    expect(more.videos).toHaveLength(35);
    expect(more.hasMore).toBe(false);
    const saved = await mf.dispatchFetch(
      `${origin}/api/saved-videos?ids=80000000035`,
      { headers: { Cookie: sessionCookie } },
    );
    expect(await saved.json()).toHaveLength(1);
  });
  it("チャンネルごとに取得範囲の両端と過去分の続きを保存し、さらに表示で続きだけ取得する", async () => {
    await authenticated();
    extraUploadPage = true;
    await runSync();
    const range = await db
      .prepare(
        "SELECT newest_published_at, oldest_published_at, history_page_token, history_complete FROM channels WHERE channel_id = ?",
      )
      .bind(channelA)
      .first<{
        newest_published_at: string;
        oldest_published_at: string;
        history_page_token: string;
        history_complete: number;
      }>();
    expect(Date.parse(range!.newest_published_at)).toBeGreaterThan(
      Date.parse(range!.oldest_published_at),
    );
    expect(range!.history_page_token).toBe("uploads-3");
    expect(range!.history_complete).toBe(0);
    seen = [];
    expect(
      (await post("/api/channel/history", { channelId: channelA })).status,
    ).toBe(200);
    expect(seen.some((url) => url.includes("pageToken=uploads-3"))).toBe(true);
    expect(
      await db
        .prepare("SELECT history_complete FROM channels WHERE channel_id = ?")
        .bind(channelA)
        .first("history_complete"),
    ).toBe(1);
    seen = [];
    expect(
      (await post("/api/channel/history", { channelId: channelA })).status,
    ).toBe(200);
    expect(seen).toEqual([]);
  });
  it("古い取得カーソルやAPIの無効ページ情報は先頭から再確認できる", async () => {
    await authenticated();
    extraUploadPage = true;
    await runSync();
    uploadFailure = {
      playlist: "uploads-A",
      status: 400,
      reason: "invalidPageToken",
      page: "uploads-3",
    };
    const reset = await post("/api/channel/history", { channelId: channelA });
    expect(await reset.json()).toMatchObject({ reset: true });
    uploadFailure = null;
    seen = [];
    expect(
      (await post("/api/channel/history", { channelId: channelA })).status,
    ).toBe(200);
    expect(seen.some((url) => url.includes("pageToken="))).toBe(false);
    await db
      .prepare(
        "UPDATE channels SET history_started_at = ? WHERE channel_id = ?",
      )
      .bind(seconds() - 28 * 86400, channelA)
      .run();
    seen = [];
    expect(
      (await post("/api/channel/history", { channelId: channelA })).status,
    ).toBe(200);
    expect(seen.some((url) => url.includes("pageToken="))).toBe(false);
  });
  it("全体更新と履歴取得のリースが競合した場合はデータを二重更新しない", async () => {
    await authenticated();
    await runSync();
    await db
      .prepare("UPDATE sync_jobs SET lease_until = ?")
      .bind(seconds() + 60)
      .run();
    expect(
      (await post("/api/channel/history", { channelId: channelA })).status,
    ).toBe(409);
    await db.prepare("UPDATE sync_jobs SET lease_until = 0").run();
    const started = await post("/api/sync/start", {});
    const state = await started.json<{ jobId: string }>();
    await db
      .prepare(
        "UPDATE channels SET history_lease_until = ? WHERE channel_id = ?",
      )
      .bind(seconds() + 60, channelA)
      .run();
    expect((await post("/api/sync/step", state)).status).toBe(409);
  });
  it("通常更新の失敗では通知の世代を変えず、過去分再取得の再失敗でだけ世代を変える", async () => {
    await authenticated();
    uploadFailure = {
      playlist: "uploads-B",
      status: 404,
      reason: "playlistNotFound",
    };
    await runSync();
    expect(
      await db
        .prepare("SELECT warning_revision FROM accounts")
        .first("warning_revision"),
    ).toBe("");
    await runSync(true);
    const first = await db
      .prepare("SELECT warning_revision FROM accounts")
      .first("warning_revision");
    expect(first).not.toBe("");
    await runSync();
    expect(
      await db
        .prepare("SELECT warning_revision FROM accounts")
        .first("warning_revision"),
    ).toBe(first);
    await runSync(true);
    expect(
      await db
        .prepare("SELECT warning_revision FROM accounts")
        .first("warning_revision"),
    ).not.toBe(first);
  });
  it("一部失敗しても成功したチャンネルの基準日時を使い、次回に過去分を繰り返し取得しない", async () => {
    await authenticated();
    uploadFailure = {
      playlist: "uploads-B",
      status: 404,
      reason: "playlistNotFound",
    };
    await runSync();
    expect(
      await db
        .prepare("SELECT video_watermark FROM channels WHERE channel_id = ?")
        .bind(channelA)
        .first("video_watermark"),
    ).toBeGreaterThan(0);
    expect(
      await db
        .prepare("SELECT video_watermark FROM channels WHERE channel_id = ?")
        .bind(channelB)
        .first("video_watermark"),
    ).toBeNull();
    seen = [];
    await runSync();
    expect(seen.some((url) => url.includes("pageToken=uploads-2"))).toBe(false);
  });
});

describe("チャンネル同期と日時による差分取得", () => {
  it("登録チャンネルの全ページを取得し、動画を重複なく保存する", async () => {
    await authenticated();
    await runSync();
    expect(seen.some((url) => url.includes("pageToken=subscriptions-2"))).toBe(
      true,
    );
    expect(
      await db
        .prepare("SELECT COUNT(*) AS n FROM channels WHERE subscribed = 1")
        .first("n"),
    ).toBe(2);
    expect(
      await db.prepare("SELECT COUNT(*) AS n FROM videos").first("n"),
    ).toBe(3);
    const response = await mf.dispatchFetch(`${origin}/api/catalog`, {
      headers: { Cookie: sessionCookie },
    });
    const body = await response.json<{
      videos: unknown[];
      watermark: number;
    }>();
    expect(body.videos).toHaveLength(3);
    expect(body.watermark).toBeGreaterThan(0);
  });
  it("通常更新は古い日付で打ち切り、明示的な再取得では過去ページも取得する", async () => {
    await authenticated();
    await runSync();
    seen = [];
    await runSync();
    expect(seen.some((url) => url.includes("pageToken=uploads-2"))).toBe(false);
    const detailRequests = seen.filter((url) =>
      url.includes("/youtube/v3/videos"),
    );
    expect(detailRequests).toHaveLength(1);
    expect(detailRequests[0]).not.toContain(videoIds[1]);
    seen = [];
    await runSync(true);
    expect(seen.some((url) => url.includes("pageToken=uploads-2"))).toBe(true);
  });
  it("通常更新は複数チャンネルの新着確認を1回のステップで並行する", async () => {
    await authenticated();
    await runSync();
    const started = await post("/api/sync/start", {});
    let state = await started.json<{
      jobId: string;
      phase: string;
      processedChannels: number;
    }>();
    while (state.phase !== "uploads") {
      const response = await post("/api/sync/step", { jobId: state.jobId });
      expect(response.status, await response.clone().text()).toBe(200);
      state = await response.json();
    }

    seen = [];
    const response = await post("/api/sync/step", { jobId: state.jobId });
    expect(response.status, await response.clone().text()).toBe(200);
    state = await response.json();
    expect(state.processedChannels).toBe(2);
    expect(
      seen.filter((url) => url.includes("/youtube/v3/playlistItems")),
    ).toHaveLength(2);
    expect(seen.some((url) => url.includes("playlistId=uploads-A"))).toBe(true);
    expect(seen.some((url) => url.includes("playlistId=uploads-B"))).toBe(true);
    expect(
      seen.filter((url) => url.includes("/youtube/v3/videos")),
    ).toHaveLength(1);
  });
  it("API失敗時に基準日時と保存済み一覧を失わず、同じジョブを再開できる", async () => {
    await authenticated();
    await runSync();
    await db
      .prepare("UPDATE accounts SET video_watermark = ?")
      .bind(seconds() - 7200)
      .run();
    const watermark = await db
      .prepare("SELECT video_watermark FROM accounts")
      .first("video_watermark");
    const started = await post("/api/sync/start", {});
    const state = await started.json<{ jobId: string }>();
    quotaFailure = true;
    expect((await post("/api/sync/step", state)).status).toBe(429);
    expect(
      await db
        .prepare("SELECT video_watermark FROM accounts")
        .first("video_watermark"),
    ).toBe(watermark);
    expect(
      await db.prepare("SELECT COUNT(*) AS n FROM videos").first("n"),
    ).toBe(3);
    quotaFailure = false;
    await runSync();
  });
  it.each([
    [404, "playlistNotFound"],
    [403, "playlistItemsNotAccessible"],
    [500, "backendError"],
  ])(
    "チャンネルのHTTP %i失敗を記録し、後続を取得して部分結果を表示できる",
    async (status, reason) => {
      await authenticated();
      uploadFailure = { playlist: "uploads-B", status, reason };
      const result = await runSync();
      expect(result.processedChannels).toBe(2);
      expect(result.issues).toHaveLength(1);
      expect(result.issues[0].title).toBe("チャンネルB");
      expect(result.issues[0].message).toContain(`HTTP ${status}`);
      const response = await mf.dispatchFetch(`${origin}/api/catalog`, {
        headers: { Cookie: sessionCookie },
      });
      const body = await response.json<{
        videos: unknown[];
        watermark: null;
        issues: SyncIssue[];
      }>();
      expect(body.videos).toHaveLength(3);
      expect(body.watermark).toBeNull();
      expect(body.issues).toEqual(result.issues);
      expect(JSON.stringify(body)).not.toContain(
        "非表示にする上流の生メッセージ",
      );
      expect(
        await db
          .prepare("SELECT last_synced_at FROM accounts")
          .first("last_synced_at"),
      ).toBeNull();
    },
  );
  it("途中ページの失敗でも取得済み動画を残し、後続チャンネルへ進み、次回は過去分も再試行する", async () => {
    await authenticated();
    await runSync();
    const previousWatermark = seconds() - 7200;
    await db
      .prepare("UPDATE accounts SET video_watermark = ?")
      .bind(previousWatermark)
      .run();
    uploadFailure = {
      playlist: "uploads-A",
      status: 404,
      reason: "playlistNotFound",
      page: "uploads-2",
    };
    seen = [];
    const result = await runSync(true);
    expect(result.issues[0].channelId).toBe(channelA);
    expect(seen.some((url) => url.includes("playlistId=uploads-B"))).toBe(true);
    expect(
      await db.prepare("SELECT COUNT(*) AS n FROM videos").first("n"),
    ).toBe(3);
    expect(
      await db
        .prepare("SELECT video_watermark FROM accounts")
        .first("video_watermark"),
    ).toBe(previousWatermark);
    uploadFailure = null;
    seen = [];
    const retried = await runSync();
    expect(retried.issues).toEqual([]);
    expect(seen.some((url) => url.includes("pageToken=uploads-2"))).toBe(true);
    expect(
      await db
        .prepare("SELECT video_watermark FROM accounts")
        .first("video_watermark"),
    ).toBeGreaterThan(previousWatermark);
  });
  it.each([
    [401, "authError", 401],
    [403, "quotaExceeded", 429],
    [429, "unknown", 429],
    [403, "insufficientPermissions", 403],
  ])(
    "認証・利用上限のHTTP %iは飛ばさず全体を中断する",
    async (status, reason, expected) => {
      await authenticated();
      const started = await post("/api/sync/start", {});
      const state = await started.json<{ jobId: string }>();
      for (let step = 0; step < 3; step++)
        expect((await post("/api/sync/step", state)).status).toBe(200);
      uploadFailure = { playlist: "uploads-A", status, reason };
      seen = [];
      expect((await post("/api/sync/step", state)).status).toBe(expected);
      expect(seen.some((url) => url.includes("playlistId=uploads-B"))).toBe(
        false,
      );
      expect(
        await db
          .prepare("SELECT video_watermark FROM accounts")
          .first("video_watermark"),
      ).toBeNull();
    },
  );
  it("警告フィールドのない更新前のジョブも続きから再開する", async () => {
    await authenticated();
    const started = await post("/api/sync/start", {});
    const state = await started.json<{ jobId: string }>();
    await db
      .prepare(
        "UPDATE sync_jobs SET state_json = json_remove(state_json, '$.issues')",
      )
      .run();
    expect((await post("/api/sync/step", state)).status).toBe(200);
    expect((await runSync()).issues).toEqual([]);
  });
  it("通常更新の失敗を再試行しても初回用の2ページ上限へ切り替わらない", async () => {
    await authenticated();
    await runSync();
    await db
      .prepare("UPDATE accounts SET video_watermark = ?")
      .bind(seconds() - 20 * 86400)
      .run();
    await db
      .prepare("UPDATE channels SET video_watermark = ?")
      .bind(seconds() - 20 * 86400)
      .run();
    uploadFailure = {
      playlist: "uploads-A",
      status: 404,
      reason: "playlistNotFound",
    };
    expect((await runSync()).issues).toHaveLength(1);
    uploadFailure = null;
    extraUploadPage = true;
    seen = [];
    expect((await runSync()).issues).toEqual([]);
    expect(seen.some((url) => url.includes("pageToken=uploads-3"))).toBe(true);
  });
  it("同時開始は同じジョブへ合流し、別処理のリース中はステップを拒否する", async () => {
    await authenticated();
    const [a, b] = await Promise.all([
      post("/api/sync/start", {}),
      post("/api/sync/start", {}),
    ]);
    const one = await a.json<{ jobId: string }>();
    const two = await b.json<{ jobId: string }>();
    expect(one.jobId).toBe(two.jobId);
    await db
      .prepare("UPDATE sync_jobs SET lease_until = ?")
      .bind(seconds() + 60)
      .run();
    expect((await post("/api/sync/step", one)).status).toBe(409);
  });
  it("ログアウト後は同じCookieで一覧を取得できない", async () => {
    await authenticated();
    expect((await post("/api/logout")).status).toBe(200);
    expect(
      (
        await mf.dispatchFetch(`${origin}/api/catalog`, {
          headers: { Cookie: sessionCookie },
        })
      ).status,
    ).toBe(401);
  });
  it("期限整理は古い動画キャッシュを消し、現在のセッションと所有者設定を残す", async () => {
    await authenticated();
    await runSync();
    await db
      .prepare("UPDATE videos SET last_fetched_at = ?")
      .bind(seconds() - 31 * 86400)
      .run();
    await cleanup(await mf.getBindings<Env>());
    expect(
      await db.prepare("SELECT COUNT(*) AS n FROM videos").first("n"),
    ).toBe(0);
    expect(
      await db.prepare("SELECT COUNT(*) AS n FROM sessions").first("n"),
    ).toBe(1);
    expect(await db.prepare("SELECT sub FROM owner_binding").first("sub")).toBe(
      sub,
    );
  });
  it("接続解除では個人データを消し、所有者の固定は保持する", async () => {
    await authenticated();
    await runSync();
    expect((await post("/api/disconnect")).status).toBe(200);
    expect(
      await db.prepare("SELECT COUNT(*) AS n FROM accounts").first("n"),
    ).toBe(0);
    expect(
      await db.prepare("SELECT COUNT(*) AS n FROM videos").first("n"),
    ).toBe(0);
    expect(
      await db.prepare("SELECT COUNT(*) AS n FROM sessions").first("n"),
    ).toBe(0);
    expect(await db.prepare("SELECT sub FROM owner_binding").first("sub")).toBe(
      sub,
    );
  });
});

it.each([401, 429])(
  "JSON以外のHTTP %iも認証・利用上限として扱う",
  async (status) => {
    const api = new YouTubeClient(
      "test-access",
      async () => new Response("temporarily unavailable", { status }),
    );
    await expect(api.uploads("uploads-A")).rejects.toMatchObject({
      code: status === 401 ? "RECONNECT_REQUIRED" : "YOUTUBE_QUOTA",
    });
  },
);

it("動画の期間を秒に変換し、更新日時の境界を含めて抽出する", () => {
  expect(durationSeconds("P1DT2H3M4S")).toBe(93784);
  const items = [
    { id: "new", publishedAt: "2026-10-29T00:00:01Z" },
    { id: "boundary", publishedAt: "2026-10-29T00:00:00Z" },
    { id: "old", publishedAt: "2026-10-28T23:59:59Z" },
  ];
  expect(
    selectRecentUploads(items, Date.parse("2026-10-29T00:00:00Z") / 1000),
  ).toEqual({ ids: ["new", "boundary"], reachedCutoff: true });
});
