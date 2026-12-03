import { resolve } from 'node:path';
import { z } from 'zod';

export function readConfig(env = process.env) {
  const schema = z.object({
    PORT: z.string().regex(/^\d+$/, 'PORT: требуется целое число').transform(Number)
      .pipe(z.number().int().min(1).max(65535)),
    DATABASE_PATH: z.string().trim().min(1),
    CITY_LOCATIVE: z.string().trim().min(1).max(100),
  });
  const config = schema.parse({
    PORT: env.PORT ?? '5000',
    DATABASE_PATH: env.DATABASE_PATH ?? 'data/applications.db',
    CITY_LOCATIVE: env.CITY_LOCATIVE ?? '[городе]',
  });
  return {
    port: config.PORT,
    databasePath: resolve(config.DATABASE_PATH),
    city: config.CITY_LOCATIVE,
  };
}
