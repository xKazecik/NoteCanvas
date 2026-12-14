import crypto from "crypto";
import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const discoverMock = vi.fn();
const callbackMock = vi.fn();
const clientConfigs: Record<string, unknown>[] = [];
const issuerMetadata = {
  issuer: "https://issuer.example",
  token_endpoint_auth_methods_supported: ["client_secret_basic"],
  id_token_signing_alg_values_supported: ["HS256", "RS256"],
};
const discoveredIssuer = {
  metadata: issuerMetadata,
} as any;

Object.defineProperty(discoveredIssuer, "issuer", {
  get: () => issuerMetadata.issuer,
  enumerable: true,
});

vi.mock("openid-client", () => {
  class MockClient {
    issuer = discoveredIssuer;

    constructor(config: Record<string, unknown>) {
      clientConfigs.push({ ...config });
    }

    callbackParams(req: { query: unknown }) {
      return req.query;
    }

    callback(...args: unknown[]) {
      return callbackMock(...args);
    }

    authorizationUrl() {
      return "https://issuer.example/auth";
    }
  }

  discoveredIssuer.Client = MockClient;
  discoverMock.mockResolvedValue(discoveredIssuer);

  return {
    Issuer: {
      discover: discoverMock,
    },
    generators: {
      state: () => "state-fixed",
      nonce: () => "nonce-fixed",
      codeVerifier: () => "verifier-fixed",
      codeChallenge: () => "challenge-fixed",
    },
  };
});

const base64UrlEncode = (value: Buffer | string): string => {
  const buffer = typeof value === "string" ? Buffer.from(value, "utf8") : value;
  return buffer
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
};

const createPrismaMock = (options?: {
  providerIdentity?: { id: string; issuer: string; subject: string } | null;
  // Make the issuer+subject lookup find user-1 (a returning OIDC user).
  linked?: boolean;
  // Emails that belong to some other account.
  takenEmails?: string[];
}) => {
  const user = {
    id: "user-1",
    username: null,
    email: "alice@example.com",
    name: "Alice",
    role: "USER",
    mustResetPassword: false,
    isActive: true,
  };

  const providerIdentity = options?.providerIdentity ?? null;

  const tx = {
    authIdentity: {
      findUnique: vi.fn(async (args?: Record<string, unknown>) => {
        const where = (args?.where || {}) as Record<string, unknown>;
        if (where.issuer_subject) {
          return options?.linked ? { id: "identity-1", user } : null;
        }
        if (where.provider_userId) {
          return providerIdentity;
        }
        return null;
      }),
      update: vi.fn(async () => ({})),
      create: vi.fn(async () => ({})),
    },
    user: {
      findUnique: vi.fn(async (args: { where: { email?: string } }) => {
        if (args.where.email === user.email) return user;
        if (options?.takenEmails?.includes(args.where.email ?? "")) {
          return { ...user, id: "user-2", email: args.where.email };
        }
        return null;
      }),
      count: vi.fn(async () => 1),
      create: vi.fn(async () => user),
      update: vi.fn(async (args: { data: Record<string, unknown> }) => ({
        ...user,
        ...args.data,
      })),
    },
    collection: {
      findFirst: vi.fn(async () => ({ id: "trash:user-1" })),
      create: vi.fn(async () => ({})),
    },
  };

  return {
    $transaction: vi.fn(async (runner: (arg: typeof tx) => Promise<unknown>) =>
      runner(tx),
    ),
    refreshToken: {
      create: vi.fn(async () => ({})),
    },
    user: {
      findUnique: vi.fn(async (args: { where: { id?: string } }) =>
        args.where.id === user.id ? user : null,
      ),
    },
    __tx: tx,
  };
};

const createApp = async (
  idTokenAlgOverride: string | null,
  issuerUrlOverride: string | null = null,
  prismaOverride?: Record<string, unknown>,
  oidcOverrides: Record<string, unknown> = {},
) => {
  const { registerOidcRoutes } = await import("./oidcRoutes");
  const app = express();
  const router = express.Router();
  app.use(router);
  registerOidcRoutes({
    router,
    prisma: (prismaOverride || createPrismaMock()) as any,
    ensureAuthEnabled: vi.fn(async () => true),
    ensureSystemConfig: vi.fn(async () => ({
      id: "default",
      oidcJitProvisioningEnabled: true,
    })),
    sanitizeText: (input: unknown) => String(input ?? ""),
    generateTokens: vi.fn(() => ({
      accessToken: "access-token",
      refreshToken: "refresh-token",
    })),
    setAuthCookies: vi.fn(),
    getRefreshTokenExpiresAt: () => new Date(Date.now() + 60_000),
    isMissingRefreshTokenTableError: () => false,
    config: {
      authMode: "oidc_enforced",
      jwtSecret: "test-secret",
      enableRefreshTokenRotation: false,
      enableAuditLogging: false,
      oidc: {
        enabled: true,
        enforced: true,
        providerName: "Test OIDC",
        issuerUrl: issuerUrlOverride || "https://issuer.example",
        discoveryUrl: null,
        clientId: "client-id",
        clientSecret: "client-secret",
        redirectUri: "https://app.example/api/auth/oidc/callback",
        idTokenSignedResponseAlg: idTokenAlgOverride,
        tokenEndpointAuthMethod: null,
        scopes: "openid email profile",
        userIdClaim: "sub",
        displayNameClaim: "name",
        emailClaim: "email",
        emailVerifiedClaim: "email_verified",
        groupsClaim: "groups",
        adminGroups: [],
        requireEmailVerified: true,
        jitProvisioning: true,
        firstUserAdmin: true,
        ...oidcOverrides,
      },
    },
  });
  return app;
};

const desktopParams = {
  desktopRedirect: "http://127.0.0.1:49152/callback",
  desktopState: "app-state-0123456789",
};
const verifier = "app-verifier-0123456789abcdef0123456789";
const challengeFor = (value: string) =>
  base64UrlEncode(crypto.createHash("sha256").update(value, "utf8").digest());

const signInThroughBrowser = async (app: express.Express) => {
  callbackMock.mockResolvedValue({
    claims: () => ({
      sub: "subject-1",
      email: "alice@example.com",
      email_verified: true,
    }),
  });
  const start = await request(app)
    .get("/oidc/start")
    .query({ ...desktopParams, desktopChallenge: challengeFor(verifier), returnTo: "/board/1" });
  expect(start.status).toBe(302);
  const flowCookie = String(start.headers["set-cookie"]?.[0] ?? "").split(";")[0];
  return request(app)
    .get("/oidc/callback?code=test-code&state=state-fixed")
    .set("Cookie", [flowCookie]);
};

describe("OIDC sign-in from an app through the system browser", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clientConfigs.length = 0;
    issuerMetadata.issuer = "https://issuer.example";
  });

  it("hands the session to the app's loopback address instead of the browser", async () => {
    const prisma = createPrismaMock();
    const app = await createApp(null, null, prisma as any);
    const callback = await signInThroughBrowser(app);

    expect(callback.status).toBe(302);
    const location = new URL(callback.headers.location);
    expect(location.origin + location.pathname).toBe(desktopParams.desktopRedirect);
    expect(location.searchParams.get("state")).toBe(desktopParams.desktopState);
    expect(location.searchParams.get("code")).toBeTruthy();
    // The browser itself is not signed in.
    expect(String(callback.headers["set-cookie"] ?? "")).not.toContain("excalidash-access-token");

    const finish = await request(app)
      .get("/oidc/desktop/finish")
      .query({ code: location.searchParams.get("code"), verifier });
    expect(finish.status).toBe(302);
    expect(finish.headers.location).toBe("/board/1");
    expect(finish.headers["cache-control"]).toBe("no-store");
    expect(prisma.user.findUnique).toHaveBeenCalledTimes(1);
  });

  it("redeems a code only once, and only with the app's verifier", async () => {
    const app = await createApp(null);
    const callback = await signInThroughBrowser(app);
    const code = new URL(callback.headers.location).searchParams.get("code");

    const wrong = await request(app)
      .get("/oidc/desktop/finish")
      .query({ code, verifier: "someone-elses-verifier-0123456789" });
    expect(wrong.headers.location).toContain("oidcError=desktop_handoff_failed");

    const first = await request(app).get("/oidc/desktop/finish").query({ code, verifier });
    expect(first.headers.location).toBe("/board/1");

    const again = await request(app).get("/oidc/desktop/finish").query({ code, verifier });
    expect(again.headers.location).toContain("oidcError=desktop_handoff_failed");
  });

  it("sends sign-in errors back to the app", async () => {
    const app = await createApp(null);
    callbackMock.mockResolvedValue({
      claims: () => ({ sub: "subject-1", email: "alice@example.com", email_verified: false }),
    });
    const start = await request(app)
      .get("/oidc/start")
      .query({ ...desktopParams, desktopChallenge: challengeFor(verifier) });
    const flowCookie = String(start.headers["set-cookie"]?.[0] ?? "").split(";")[0];
    const callback = await request(app)
      .get("/oidc/callback?code=test-code&state=state-fixed")
      .set("Cookie", [flowCookie]);

    const location = new URL(callback.headers.location);
    expect(location.origin).toBe("http://127.0.0.1:49152");
    expect(location.searchParams.get("error")).toBe("unverified_email");
    expect(location.searchParams.get("state")).toBe(desktopParams.desktopState);
  });

  it.each([
    ["https://evil.example/callback"],
    ["http://evil.example:8080/callback"],
    ["http://127.0.0.1/callback"],
    ["http://127.0.0.1:8080/callback?x=1"],
  ])("refuses a non-loopback or odd redirect %s", async (desktopRedirect) => {
    const app = await createApp(null);
    const response = await request(app)
      .get("/oidc/start")
      .query({ ...desktopParams, desktopRedirect, desktopChallenge: challengeFor(verifier) });
    expect(response.status).toBe(400);
  });
});
