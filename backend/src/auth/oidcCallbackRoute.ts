import { Request, Response } from "express";
import { Prisma } from "../generated/client";
import { logAuditEvent } from "../utils/audit";
import type { RegisterOidcRoutesDeps } from "./oidcRoutes";
import { hashTokenForStorage } from "./tokenSecurity";
import { buildDesktopRedirect, canUseIdTokenSigningAlg, decodeFlowPayload, encodeDesktopHandoff, getOidcErrorMessage, normalizeClaimGroups, normalizeEmail, OIDC_FLOW_COOKIE_NAME, OIDC_PROVIDER_KEY, parseJwtAlgMismatchError, readBooleanClaim, readClaimByPath, readStringClaim } from "./oidcRouteHelpers";

type OidcUser = {
  id: string;
  username: string | null;
  email: string;
  name: string;
  role: string;
  mustResetPassword: boolean;
  isActive: boolean;
};

type RegisterOidcCallbackRouteDeps = RegisterOidcRoutesDeps & {
  clearOidcFlowCookie: (req: Request, res: Response) => void;
  redirectToLoginWithError: (req: Request, res: Response, errorCode: string, returnTo?: string) => void;
  getOidcClient: () => Promise<any>;
  buildOidcClient: (idTokenSignedResponseAlgOverride?: string | null) => Promise<any>;
};

export const registerOidcCallbackRoute = (deps: RegisterOidcCallbackRouteDeps) => {
  const { router, prisma, ensureAuthEnabled, ensureSystemConfig, sanitizeText, generateTokens, setAuthCookies, getRefreshTokenExpiresAt, isMissingRefreshTokenTableError, config, clearOidcFlowCookie, redirectToLoginWithError, getOidcClient, buildOidcClient } = deps;
  const userSelect = {
    id: true,
    username: true,
    email: true,
    name: true,
    role: true,
    mustResetPassword: true,
    isActive: true,
  } as const;
  const ensureTrashCollection = async (
    tx: Prisma.TransactionClient,
    userId: string,
  ) => {
    const trashCollectionId = `trash:${userId}`;
    const existingTrash = await tx.collection.findFirst({
      where: { id: trashCollectionId, userId },
      select: { id: true },
    });
    if (!existingTrash) {
      await tx.collection.create({
        data: { id: trashCollectionId, name: "Trash", userId },
      });
    }
  };
  router.get("/oidc/callback", async (req: Request, res: Response) => {
    const cookieValue = (() => {
      const cookieHeader = req.headers.cookie;
      if (!cookieHeader) return null;
      for (const part of cookieHeader.split(";")) {
        const [rawKey, ...rawValueParts] = part.split("=");
        if (!rawKey || rawValueParts.length === 0) continue;
        if (rawKey.trim() !== OIDC_FLOW_COOKIE_NAME) continue;
        const rawValue = rawValueParts.join("=").trim();
        try {
          return decodeURIComponent(rawValue);
        } catch {
          return rawValue;
        }
      }
      return null;
    })();
    const flow = decodeFlowPayload(cookieValue, config.jwtSecret);
    clearOidcFlowCookie(req, res);
    if (!flow) {
      return redirectToLoginWithError(req, res, "missing_flow");
    }
    // Errors go back to where the sign-in started: the app (which shows them
    // on its login page) or this browser's login page.
    const fail = (errorCode: string) => {
      if (flow.desktop) {
        return res.redirect(
          buildDesktopRedirect(flow.desktop, {
            error: errorCode,
            message: getOidcErrorMessage(errorCode),
          }),
        );
      }
      return redirectToLoginWithError(req, res, errorCode, flow.returnTo);
    };
    try {
      if (!(await ensureAuthEnabled(res))) return;
      if (typeof req.query.error === "string") {
        return fail("provider_error");
      }
      const client = await getOidcClient();
      const params = client.callbackParams(req);
      const checks = {
        state: flow.state,
        nonce: flow.nonce,
        code_verifier: flow.codeVerifier,
      };
      let tokenSet;
      try {
        tokenSet = await client.callback(
          config.oidc.redirectUri as string,
          params,
          checks,
        );
      } catch (error) {
        const mismatch = parseJwtAlgMismatchError(error);
        const hasExplicitAlgOverride = Boolean(
          config.oidc.idTokenSignedResponseAlg,
        );
        const canRetryWithObservedAlg =
          !hasExplicitAlgOverride &&
          mismatch !== null &&
          canUseIdTokenSigningAlg(
            mismatch.got,
            Boolean(config.oidc.clientSecret),
          );
        if (!canRetryWithObservedAlg) {
          throw error;
        }
        console.warn(
          `OIDC callback id_token alg mismatch (expected ${mismatch.expected}, got ${mismatch.got}); retrying once with ${mismatch.got}.`,
        );
        const retryClient = await buildOidcClient(mismatch.got);
        tokenSet = await retryClient.callback(
          config.oidc.redirectUri as string,
          params,
          checks,
        );
      }
      const idTokenClaims = tokenSet.claims() as Record<string, unknown>;
      let userinfoClaims: Record<string, unknown> = {};
      const emailMissingFromIdToken =
        !readStringClaim(idTokenClaims, config.oidc.emailClaim) &&
        !readStringClaim(idTokenClaims, "email");
      const userIdMissingFromIdToken = !readStringClaim(
        idTokenClaims,
        config.oidc.userIdClaim,
      );
      if (emailMissingFromIdToken || userIdMissingFromIdToken) {
        try {
          userinfoClaims = (await client.userinfo(tokenSet)) as Record<
            string,
            unknown
          >;
        } catch (userinfoError) {
          console.error(
            "OIDC: userinfo request failed, falling back to ID token claims only:",
            userinfoError,
          );
        }
      }
      const claims: Record<string, unknown> = {
        ...userinfoClaims,
        ...idTokenClaims,
      };
      const issuer = client.issuer.issuer;
      const subject = readStringClaim(claims, config.oidc.userIdClaim);
      if (!subject) {
        return fail("missing_subject");
      }
      const rawEmail =
        readStringClaim(claims, config.oidc.emailClaim) ??
        readStringClaim(claims, "email");
      if (!rawEmail) {
        return fail("missing_email");
      }
      const normalizedEmail = normalizeEmail(rawEmail);
      const rawDisplayName = readStringClaim(
        claims,
        config.oidc.displayNameClaim,
      );
      const claimedName = rawDisplayName
        ? sanitizeText(rawDisplayName, 100) || null
        : null;
      const systemConfig = await ensureSystemConfig();
      const jitProvisioningEnabled =
        typeof systemConfig.oidcJitProvisioningEnabled === "boolean"
          ? systemConfig.oidcJitProvisioningEnabled
          : config.oidc.jitProvisioning;
      // Trust email verification only from the signed ID token, never from the
      // unsigned UserInfo response — otherwise a provider/tenant that lets a
      // user assert email_verified could match an existing account by email.
      const emailVerified = readBooleanClaim(
        idTokenClaims,
        config.oidc.emailVerifiedClaim,
      );
      if (config.oidc.requireEmailVerified && emailVerified !== true) {
        return fail("unverified_email");
      }
      const oidcGroups = Array.from(
        new Set(
          normalizeClaimGroups(
            readClaimByPath(claims, config.oidc.groupsClaim),
          ),
        ),
      );
      const adminGroups = new Set(config.oidc.adminGroups);
      const shouldBeAdmin =
        adminGroups.size > 0 &&
        oidcGroups.some((group) => adminGroups.has(group));
      const user = await prisma.$transaction(async (tx) => {
        const linkedIdentity = await tx.authIdentity.findUnique({
          where: { issuer_subject: { issuer, subject } },
          include: { user: { select: userSelect } },
        });
        if (linkedIdentity) {
          await tx.authIdentity.update({
            where: { id: linkedIdentity.id },
            data: { lastLoginAt: new Date(), emailAtLink: normalizedEmail },
          });
          const linkedUser = linkedIdentity.user;
          const profileUpdate: { name?: string; email?: string } = {};
          if (claimedName && linkedUser.name !== claimedName) {
            profileUpdate.name = claimedName;
          }
          // Follow email changes made at the provider. Emails are unique, so
          // if another account already has the new address keep the old one
          // rather than failing the login.
          if (linkedUser.email !== normalizedEmail) {
            const emailOwner = await tx.user.findUnique({
              where: { email: normalizedEmail },
              select: { id: true },
            });
            if (emailOwner) {
              console.warn(
                `OIDC: not updating the email of user ${linkedUser.id}; the provider's new address is already used by another account.`,
              );
            } else {
              profileUpdate.email = normalizedEmail;
            }
          }
          if (Object.keys(profileUpdate).length > 0) {
            return tx.user.update({
              where: { id: linkedUser.id },
              data: profileUpdate,
              select: userSelect,
            });
          }
          return linkedUser;
        }
        const existingUser = await tx.user.findUnique({
          where: { email: normalizedEmail },
          select: userSelect,
        });
        if (existingUser && !existingUser.isActive) {
          return existingUser;
        }
        let resolvedUser: OidcUser;
        if (existingUser) {
          resolvedUser =
            claimedName && existingUser.name !== claimedName
              ? await tx.user.update({
                  where: { id: existingUser.id },
                  data: { name: claimedName },
                  select: userSelect,
                })
              : existingUser;
        } else {
          if (!jitProvisioningEnabled) {
            throw new Error("OIDC provisioning disabled");
          }
          const activeUsers = await tx.user.count({
            where: { isActive: true },
          });
          const defaultName =
            readStringClaim(claims, "preferred_username") ??
            normalizedEmail.split("@")[0] ??
            "User";
          const sanitizedName =
            claimedName ?? (sanitizeText(defaultName, 100) || "User");
          const role =
            activeUsers === 0 && config.oidc.firstUserAdmin ? "ADMIN" : "USER";
          resolvedUser = await tx.user.create({
            data: {
              email: normalizedEmail,
              username: null,
              passwordHash: "",
              name: sanitizedName,
              role,
              mustResetPassword: false,
              isActive: true,
            },
            select: userSelect,
          });
          await ensureTrashCollection(tx, resolvedUser.id);
        }
        const existingProviderIdentity = await tx.authIdentity.findUnique({
          where: {
            provider_userId: {
              provider: OIDC_PROVIDER_KEY,
              userId: resolvedUser.id,
            },
          },
          select: { id: true, issuer: true, subject: true },
        });
        if (existingProviderIdentity) {
          await tx.authIdentity.update({
            where: { id: existingProviderIdentity.id },
            data: {
              issuer,
              subject,
              emailAtLink: normalizedEmail,
              lastLoginAt: new Date(),
            },
          });
        } else {
          await tx.authIdentity.create({
            data: {
              userId: resolvedUser.id,
              provider: OIDC_PROVIDER_KEY,
              issuer,
              subject,
              emailAtLink: normalizedEmail,
              lastLoginAt: new Date(),
            },
          });
        }
        if (adminGroups.size > 0) {
          const nextRole = shouldBeAdmin ? "ADMIN" : "USER";
          if (resolvedUser.role !== nextRole) {
            resolvedUser = await tx.user.update({
              where: { id: resolvedUser.id },
              data: { role: nextRole },
              select: userSelect,
            });
          }
        }
        return resolvedUser;
      });
      if (!user.isActive) {
        return fail("account_inactive");
      }
      if (flow.desktop) {
        // The app signs in with this code in its own webview; the session
        // (and its audit entry) is created there, at /oidc/desktop/finish.
        const code = encodeDesktopHandoff(
          {
            userId: user.id,
            oidcGroups,
            issuer,
            returnTo: flow.returnTo,
            challenge: flow.desktop.challenge,
          },
          config.jwtSecret,
        );
        return res.redirect(buildDesktopRedirect(flow.desktop, { code }));
      }
      const { accessToken, refreshToken } = generateTokens(
        user.id,
        user.email,
        { authProvider: "oidc", oidcGroups },
      );
      setAuthCookies(req, res, { accessToken, refreshToken });
      if (config.enableRefreshTokenRotation) {
        const expiresAt = getRefreshTokenExpiresAt();
        try {
          await prisma.refreshToken.create({
            data: {
              userId: user.id,
              token: hashTokenForStorage(refreshToken),
              expiresAt,
            },
          });
        } catch (error) {
          if (isMissingRefreshTokenTableError(error)) {
            return fail("callback_failed");
          }
          throw error;
        }
      }
      if (config.enableAuditLogging) {
        await logAuditEvent({
          userId: user.id,
          action: "oidc_login",
          ipAddress: req.ip || req.connection.remoteAddress || undefined,
          userAgent: req.headers["user-agent"] || undefined,
          details: { provider: config.oidc.providerName, issuer },
        });
      }
      return res.redirect(flow.returnTo || "/");
    } catch (error) {
      if (
        error instanceof Error &&
        /OIDC provisioning disabled/i.test(error.message)
      ) {
        return fail("provisioning_disabled");
      }
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        return fail("callback_failed");
      }
      console.error("OIDC callback error:", error);
      return fail("callback_failed");
    }
  });};
