import { betterAuth } from 'better-auth';
import { getMigrations } from 'better-auth/db/migration';

export const DEMO_USERS = [
  { name: 'Учебный родитель', email: 'parent@ryadom.local', password: 'Uchebny-roditel', role: 'parent' },
  { name: 'Сотрудник «Рядом»', email: 'team@ryadom.local', password: 'Uchebny-sotrudnik', role: 'staff' },
];

function createAuth({ db, baseURL, secret, seedRoles }) {
  return betterAuth({
    database: db,
    baseURL,
    secret,
    trustedOrigins: [baseURL],
    emailAndPassword: {
      enabled: true,
      disableSignUp: !seedRoles,
      autoSignIn: false,
      requireEmailVerification: false, // Только вымышленные учебные аккаунты.
    },
    user: {
      additionalFields: {
        role: { type: 'string', required: true, defaultValue: 'parent', input: false },
      },
    },
    // Роль при создании известна только серверному контуру инициализации.
    ...(seedRoles ? {
      databaseHooks: {
        user: {
          create: {
            before: async user => {
              const role = seedRoles.get(user.email);
              if (!role) return false;
              return { data: { ...user, role } };
            },
          },
        },
      },
    } : {}),
    // Проверка сессии по БД на каждом запросе: роль и выход не кэшируются в cookie.
    session: { cookieCache: { enabled: false } },
    telemetry: { enabled: false },
    logger: { disabled: true },
  });
}

export async function initializeAuth({ db, baseURL, secret, demoUsers = DEMO_USERS }) {
  const options = { db, baseURL, secret };
  const seedRoles = new Map(demoUsers.map(user => [user.email, user.role]));
  const bootstrap = createAuth({ ...options, seedRoles });
  const { runMigrations } = await getMigrations(bootstrap.options);
  await runMigrations();

  // Эта версия экземпляра Better Auth существует только при старте, не монтируется в HTTP.
  // Библиотека, а не наше приложение, создаёт пользователя, credential account и хеш пароля.
  for (const { name, email, password, role } of demoUsers) {
    let existing = db.prepare('SELECT id, role FROM "user" WHERE email = ?').get(email);
    if (!existing) {
      await bootstrap.api.signUpEmail({ body: { name, email, password } });
      existing = db.prepare('SELECT id, role FROM "user" WHERE email = ?').get(email);
    }
    if (existing?.role !== role) {
      throw new Error('Некорректная роль учебной учётной записи. Проверьте локальную базу.');
    }
  }

  // Экземпляр для HTTP запрещает регистрацию; библиотека управляет cookie и сессиями.
  return createAuth(options);
}
