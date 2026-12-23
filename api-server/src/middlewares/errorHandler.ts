import type { ErrorRequestHandler, RequestHandler } from "express";
import { AppError, appError } from "../errors/appError.js";

type DatabaseError = { code?: unknown };

function publicError(error: unknown) {
  if (error instanceof AppError) return error;
  if (error instanceof SyntaxError && typeof error === "object" && error && "body" in error) {
    return appError("INVALID_REQUEST", error);
  }
  if (typeof error === "object" && error && (error as DatabaseError).code === "23505") {
    return appError("RESOURCE_CONFLICT", error);
  }
  return appError("INTERNAL_ERROR", error);
}

// Send every API error in one stable format and keep internal details out of responses.
export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  const response = publicError(error);
  if (response.code === "INTERNAL_ERROR") {
    console.error(`${req.method} ${req.originalUrl} failed`, error);
  }
  res.status(response.status).json({ code: response.code, error: response.message });
};

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(appError("ROUTE_NOT_FOUND"));
};
