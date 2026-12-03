import { resolve } from 'node:path';
import { z } from 'zod';

export function readConfig(env = process.env) {
  const schema = z.object({
    PORT: z.string().regex(/^\d+$/, 'PORT: требуется целое число').transform(Number)
      .pipe(z.number().int().min(1).max(65535)),
    DATABASE_PATH: z.string().trim().min(1),
    CITY_LOCATIVE: z.string().trim().min(1).max(100),
    BETTER_AUTH_SECRET: z.string().min(32, 'BETTER_AUTH_SECRET должен содержать не менее 32 символов.').optional(),
  });
  const config = schema.parse({
    PORT: env.PORT ?? '5000',
    DATABASE_PATH: env.DATABASE_PATH ?? 'data/applications-v2.db',
    CITY_LOCATIVE: env.CITY_LOCATIVE ?? '[городе]',
    BETTER_AUTH_SECRET: env.BETTER_AUTH_SECRET?.trim() || undefined,
  });
  return {
    port: config.PORT,
    baseURL: `http://127.0.0.1:${config.PORT}`,
    databasePath: resolve(config.DATABASE_PATH),
    city: config.CITY_LOCATIVE,
    authSecret: config.BETTER_AUTH_SECRET,
  };
}
