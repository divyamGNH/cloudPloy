import type { Request, Response } from "express";
import * as authService from "../services/authService.js";
import type { AuthTokens, LoginReq, SignupReq } from "../types/authTypes.js";
import { record, string } from "../validation/requestValidation.js";
import { requireUserId } from "./controllerUtils.js";
import { appError } from "../errors/appError.js";

const sessionCookie = { httpOnly: true, path: "/", sameSite: "lax", secure: false } as const;

function setAccessCookie(res: Response, token: string, ttl: number) {
  res.cookie("access-token", token, { ...sessionCookie, maxAge: ttl * 1000 });
}

function setTokenCookies(res: Response, tokens: AuthTokens) {
  res.cookie("refresh-token", tokens.refreshToken, { ...sessionCookie, maxAge: tokens.refreshTTL * 1000 });
  setAccessCookie(res, tokens.accessToken, tokens.accessTTL);
}

function loginRequest(value: unknown): LoginReq {
  const input = record(value);
  const email = string(input.email);
  const password = typeof input.password === "string" ? input.password : "";
  if (!email || !password) throw appError("INVALID_REQUEST");
  return { email, password };
}

function signupRequest(value: unknown): SignupReq {
  const input = record(value);
  const name = string(input.name);
  const email = string(input.email);
  const password = typeof input.password === "string" ? input.password : "";
  if (!name || !email || !password) throw appError("INVALID_REQUEST");
  return { name, email, password };
}

export async function login(req: Request, res: Response) {
  const result = await authService.login(loginRequest(req.body));
  setTokenCookies(res, result.tokens);
  return res.json(result);
}

export async function signup(req: Request, res: Response) {
  const result = await authService.signup(signupRequest(req.body));
  return res.status(201).json(result);
}

export function logout(_req: Request, res: Response) {
  res.clearCookie("refresh-token", { path: "/" });
  res.clearCookie("access-token", { path: "/" });
  return res.json({ loggedOut: true });
}

export function me(req: Request, res: Response) {
  return res.json({ authenticated: true, userId: requireUserId(req) });
}

export async function refresh(req: Request, res: Response) {
  const token = req.cookies["refresh-token"];
  if (typeof token !== "string" || !token) throw appError("AUTH_REQUIRED");
  const result = await authService.refresh(token);
  setAccessCookie(res, result.accessToken, result.accessTTL);
  res.set("Cache-Control", "no-store");
  return res.json({ accessToken: result.accessToken });
}
