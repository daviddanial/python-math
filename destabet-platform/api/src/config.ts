function req(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === '') throw new Error(`Missing required environment variable ${name}`);
  return v;
}

export const config = {
  port: Number(process.env.PORT ?? 8080),
  databaseUrl: req('DATABASE_URL'),
  jwtSecret: req('JWT_SECRET'),
  companyCode: process.env.COMPANY_CODE ?? 'DESTABET',
  companyName: process.env.COMPANY_NAME ?? 'Desta bet',
  buildingCode: process.env.BUILDING_CODE ?? 'destabet',
  adminUsername: process.env.ADMIN_USERNAME ?? 'admin',
  adminPassword: process.env.ADMIN_PASSWORD ?? '',
  seedTestData: process.env.SEED_TEST_DATA === 'true',
  migrationsDir: process.env.MIGRATIONS_DIR ?? new URL('../../db', import.meta.url).pathname,
  corsOrigin: process.env.CORS_ORIGIN ?? '*',
};
