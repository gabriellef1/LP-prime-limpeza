// Conferência antes e depois de cada migration no homolog (rodada 30/11; profissionais desde 16/12): quantos clientes e
// profissionais reais (não fictícios) existem. Só as contagens, nenhum dado pessoal.
// Uso: bash scripts/cli.sh node22 scripts/conta-clientes-reais.mjs
import { sql, fecharSql } from './lib-supabase.mjs';
const [r] = await sql('select count(*)::int reais from public.clientes where not coalesce(ficticio, false)');
const [d] = await sql('select count(*)::int reais from public.diaristas where not coalesce(ficticio, false)');
console.log(`clientes reais: ${r.reais}`); console.log(`profissionais reais: ${d.reais}`); await fecharSql();
