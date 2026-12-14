import { Request, Response } from "express";
import { logAuditEvent } from "../utils/audit";
import type { RegisterOidcRoutesDeps } from "./oidcRoutes";
import { decodeDesktopHandoff, OIDC_DESKTOP_HANDOFF_TTL_MS } from "./oidcRouteHelpers";
import { hashTokenForStorage } from "./tokenSecurity";

type RegisterOidcDesktopFinishRouteDeps = RegisterOidcRoutesDeps & {
  redirectToLoginWithError: (req: Request, res: Response, errorCode: string, returnTo?: string) => void;
};

/**
 * The second half of an app sign-in (see OidcDesktopFlow): the app's webview
 * opens this with the code its loopback listener received from the browser
 * and the verifier only the app knows. It gets the session cookies the
 * browser would have got, in the app's own profile.
 */
export const registerOidcDesktopFinishRoute = (deps: RegisterOidcDesktopFinishRouteDeps) => {
  const {
    router,
    prisma,
    ensureAuthEnabled,
    generateTokens,
    setAuthCookies,
    getRefreshTokenExpiresAt,
    isMissingRefreshTokenTableError,
    config,
    redirectToLoginWithError,
  } = deps;

  // Codes already redeemed, until they would have expired anyway. A code is
  // also bound to its verifier; this makes it single use on this instance.
  const redeemed = new Map<string, number>();
  const markRedeemed = (id: string, expiresAt: number): boolean => {
    const now = Date.now();
    for (const [key, until] of redeemed) {
      if (until < now) redeemed.delete(key);
    }
    if (redeemed.has(id)) return false;
    redeemed.set(id, Math.max(expiresAt, now + OIDC_DESKTOP_HANDOFF_TTL_MS));
    return true;
  };

  router.get("/oidc/desktop/finish", async (req: Request, res: Response) => {
    // The code and verifier must not linger in the app's history.
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    try {
      if (!(await ensureAuthEnabled(res))) return;
      const handoff = decodeDesktopHandoff(req.query.code, req.query.verifier, config.jwtSecret);
      if (!handoff || !markRedeemed(handoff.id, handoff.expiresAt)) {
        return redirectToLoginWithError(req, res, "desktop_handoff_failed");
      }
      const user = await prisma.user.findUnique({
        where: { id: handoff.userId },
        select: { id: true, email: true, isActive: true },
      });
      if (!user) {
        return redirectToLoginWithError(req, res, "desktop_handoff_failed", handoff.returnTo);
      }
      if (!user.isActive) {
        return redirectToLoginWithError(req, res, "account_inactive", handoff.returnTo);
      }
      const { accessToken, refreshToken } = generateTokens(user.id, user.email, {
        authProvider: "oidc",
        oidcGroups: handoff.oidcGroups,
      });
      if (config.enableRefreshTokenRotation) {
        try {
          await prisma.refreshToken.create({
            data: {
              userId: user.id,
              token: hashTokenForStorage(refreshToken),
              expiresAt: getRefreshTokenExpiresAt(),
            },
          });
        } catch (error) {
          if (isMissingRefreshTokenTableError(error)) {
            return redirectToLoginWithError(req, res, "callback_failed", handoff.returnTo);
          }
          throw error;
        }
      }
      setAuthCookies(req, res, { accessToken, refreshToken });
      if (config.enableAuditLogging) {
        await logAuditEvent({
          userId: user.id,
          action: "oidc_login",
          ipAddress: req.ip || req.connection.remoteAddress || undefined,
          userAgent: req.headers["user-agent"] || undefined,
          details: {
            provider: config.oidc.providerName,
            issuer: handoff.issuer,
            via: "app_browser_handoff",
          },
        });
      }
      return res.redirect(handoff.returnTo || "/");
    } catch (error) {
      console.error("OIDC app sign-in error:", error);
      return redirectToLoginWithError(req, res, "callback_failed");
    }
  });
};
