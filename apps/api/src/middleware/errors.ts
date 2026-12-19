import type { ErrorRequestHandler, RequestHandler } from 'express';
import { DomainError } from '../lib/errors.ts';

export const notFound: RequestHandler = (_req, res) => {
  res.status(404).json({ error: 'not_found' });
};

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof DomainError) {
    res.status(err.status).json({ error: err.code, message: err.message, details: err.details });
    return;
  }
  if ((err as { type?: string }).type === 'entity.parse.failed') {
    res.status(400).json({ error: 'invalid_json' });
    return;
  }
  if ((err as { type?: string }).type === 'entity.too.large') {
    res.status(413).json({ error: 'too_large', message: 'Request is too large' });
    return;
  }
  console.error(err);
  res.status(500).json({ error: 'internal_error' });
};
