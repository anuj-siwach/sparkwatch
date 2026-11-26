import { z } from 'zod';

export const oid = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
export const optId = oid.optional();
export const utility = z.enum(['electricity', 'water']);
export const date = z.coerce.date({ message: 'Invalid date' });
export const num = z.coerce.number().finite();
export const bool = z.union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')]);
export const page = z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(25) });

/** Strict parse (unknown keys are stripped, objects where strings are expected are rejected). */
export const parse = (schema, data) => schema.parse(data ?? {});
export const paged = (items, total, { page: p, limit }) => ({ items, total, page: p, pages: Math.max(1, Math.ceil(total / limit)) });
