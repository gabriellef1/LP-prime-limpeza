// Conferência antes e depois de cada migration no homolog (rodada 30/11): quantos clientes reais (não fictícios) existem. Só a contagem, nenhum dado pessoal.
// Uso: bash scripts/cli.sh node22 scripts/conta-clientes-reais.mjs
import { sql, fecharSql } from './lib-supabase.mjs';
const [r] = await sql('select count(*)::int reais from public.clientes where not coalesce(ficticio, false)');
console.log(`clientes reais: ${r.reais}`); await fecharSql();
