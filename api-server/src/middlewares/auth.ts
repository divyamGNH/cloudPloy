import type { Request, Response, NextFunction } from "express";
import { parseAccessToken } from "../jwt/jwt.js";
import { appError } from "../errors/appError.js";

export const requireAuth = (req: Request, res: Response, next: NextFunction) => {
  // We store both the tokens in cookies so no Bearer token check.
  const token = req.cookies["access-token"];

  if (!token) {
    return next(appError("AUTH_REQUIRED"));
  }

  try {
    const claims = parseAccessToken(token);
    if (!claims) {
      return next(appError("INVALID_TOKEN"));
    }

    req.auth = { userId: claims.userId };
    next();
  } catch (error) {
    return next(appError("INVALID_TOKEN", error));
  }
};
