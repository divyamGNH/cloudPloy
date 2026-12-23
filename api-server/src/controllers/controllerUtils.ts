import type { Request } from "express";
import { appError } from "../errors/appError.js";

export function requireUserId(req: Request) {
  const userId = req.auth?.userId;
  if (!userId) throw appError("AUTH_REQUIRED");
  return userId;
}

export function requireString(value: unknown) {
  if (typeof value !== "string" || !value.trim()) throw appError("INVALID_REQUEST");
  return value.trim();
}
