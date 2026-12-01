import { seedDevelopment } from '../seed/seed.js';

if (process.env.NODE_ENV === 'production') {
  console.error('O seed de desenvolvimento não pode rodar em produção.');
  process.exit(1);
}

const platformUrl = process.env.DATABASE_PLATFORM_URL;
const appUrl = process.env.DATABASE_URL;
if (!platformUrl || !appUrl) {
  console.error('Defina DATABASE_PLATFORM_URL (nexmind_platform) e DATABASE_URL (nexmind_app).');
  process.exit(1);
}

const result = await seedDevelopment({ platformUrl, appUrl });
for (const t of result.tenants) {
  console.warn(`${t.created ? 'criado' : 'já existia'}: ${t.slug} (${t.id})`);
}
console.warn('Seed de desenvolvimento concluído. Todos os dados são fictícios.');
