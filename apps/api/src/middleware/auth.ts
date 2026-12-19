import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Role } from '@ct/shared-types';

/** What the identity provider (Clerk in production) tells us about a user. */
export interface IdentityProfile {
  email: string;
  username: string | null;
}

/**
 * Pluggable identity provider. Production uses Clerk; tests use a fake.
 * It only answers "who is this?" — roles always come from our database.
 */
export interface AuthAdapter {
  middleware: RequestHandler;
  authId(req: Request): string | null;
  /** For sockets: the identity behind a bearer token, or null if invalid. */
  verifyToken(token: string): Promise<string | null>;
  profile(authId: string): Promise<IdentityProfile>;
}

export interface CurrentUser {
  id: string;
  authId: string;
  email: string;
  username: string;
  role: Role;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: CurrentUser;
  }
}

export type ResolveUser = (authId: string) => Promise<CurrentUser>;

/** 401 unless signed in; loads (or creates) the local user record. */
export function requireUser(auth: AuthAdapter, resolve: ResolveUser): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    const authId = auth.authId(req);
    if (!authId) {
      res.status(401).json({ error: 'unauthenticated' });
      return;
    }
    try {
      req.user = await resolve(authId);
      next();
    } catch (e) {
      next(e);
    }
  };
}

/** Loads the user when signed in; anonymous requests continue without one. */
export function optionalUser(auth: AuthAdapter, resolve: ResolveUser): RequestHandler {
  return async (req, _res, next) => {
    const authId = auth.authId(req);
    if (!authId) return next();
    try {
      req.user = await resolve(authId);
      next();
    } catch (e) {
      next(e);
    }
  };
}

/** 403 unless the signed-in user is an administrator in our database. */
export const requireAdmin: RequestHandler = (req, res, next) => {
  if (req.user?.role !== 'admin') {
    res.status(403).json({ error: 'forbidden' });
    return;
  }
  next();
};

/** Auth for deployments without Clerk keys: everyone is anonymous. */
export const disabledAuth: AuthAdapter = {
  middleware: (_req, _res, next) => next(),
  authId: () => null,
  verifyToken: async () => null,
  profile: async () => {
    throw new Error('Auth is not configured');
  },
};
