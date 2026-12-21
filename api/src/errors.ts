import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export function errorHandler(err: FastifyError | Error, req: FastifyRequest, reply: FastifyReply) {
  if (err instanceof HttpError) return reply.status(err.status).send({ error: err.code, message: err.message });
  if (err instanceof ZodError) {
    return reply.status(400).send({ error: 'validation', message: err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ') });
  }
  const pgCode = (err as { code?: string }).code;
  const constraint = (err as { constraint?: string }).constraint;
  if (pgCode === '23505') return reply.status(409).send({ error: 'duplicate', message: duplicateMessage(constraint) });
  if (pgCode === '23P01') return reply.status(409).send({ error: 'unit_occupied', message: 'This unit already has an active lease overlapping these dates.' });
  if (pgCode === '23514') return reply.status(400).send({ error: 'invalid_value', message: `Value rejected by rule ${constraint ?? ''}`.trim() });
  if (pgCode === '23503') return reply.status(400).send({ error: 'invalid_reference', message: 'Referenced record does not exist.' });
  const status = (err as FastifyError).statusCode;
  if (status && status < 500) return reply.status(status).send({ error: 'request', message: err.message });
  req.log.error(err);
  return reply.status(500).send({ error: 'internal', message: 'Internal server error' });
}

function duplicateMessage(constraint?: string): string {
  switch (constraint) {
    case 'rent_txn_uq': case 'bill_txn_uq': return 'This Transaction ID is already recorded for this payment method.';
    case 'rent_fs_uq': case 'bill_fs_uq': return 'This FS number is already recorded.';
    case 'tenant_phone_uq': return 'A tenant with this phone number already exists.';
    case 'unit_number_uq': return 'This unit number already exists in the building.';
    case 'parking_one_open': return 'This car is already on parking.';
    default: return `Duplicate value (${constraint ?? 'unique'})`;
  }
}
