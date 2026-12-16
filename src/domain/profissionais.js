// Módulo Profissionais (spec da Isa 03/12/2026, seções 03 e 04): regras puras da Equipe, espelhadas em SQL
// (painel_profissionais, migration 20261216100000). Situação cadastral separada de disponibilidade (4.4).

export const SITUACOES_CADASTRAIS = {
  ativa: 'Ativa', afastada: 'Afastada temporariamente', inativa: 'Inativa', bloqueada: 'Bloqueada',
  aprovada_sem_inicio: 'Aprovada sem início', em_avaliacao: 'Em avaliação', reprovada: 'Reprovada',
};
export const PERFIS_EXECUCAO = { agil: 'Ágil', muito_agil: 'Muito ágil', equilibrada: 'Equilibrada', detalhista: 'Detalhista' };

/**
 * Situação mostrada na Equipe. A situação gravada (afastada, inativa, bloqueada, ativa) vale para quem foi aprovada;
 * aprovada sem situação gravada e sem nenhuma diária realizada é "Aprovada sem início" (4.4); ativa sem horário livre
 * continua ativa (a disponibilidade é outra coisa).
 */
export function situacaoCadastral({ status, situacaoCadastral = null }, realizadas = 0) {
  if (status === 'pendente') return 'em_avaliacao';
  if (status === 'reprovada') return 'reprovada';
  if (status !== 'aprovada') return null;
  if (situacaoCadastral) return situacaoCadastral;
  return realizadas > 0 ? 'ativa' : 'aprovada_sem_inicio';
}

/** Tempo de atuação a partir da data de início (4.1): "Desde mar/2025". Sem data, nada. */
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export function desdeTexto(dataInicio) {
  if (!dataInicio) return null;
  const [a, m] = String(dataInicio).slice(0, 7).split('-').map(Number);
  return `Desde ${MESES[m - 1]}/${a}`;
}
/** Meses completos de atuação até hoje (para ordenar e filtrar). */
export function mesesDeAtuacao(dataInicio, hoje) {
  if (!dataInicio) return 0;
  const [a1, m1, d1] = String(dataInicio).slice(0, 10).split('-').map(Number); const [a2, m2, d2] = String(hoje).slice(0, 10).split('-').map(Number);
  return Math.max(0, (a2 - a1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0));
}

const dig = (t) => String(t || '').replace(/\D/g, '');
const norm = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
/** Busca por nome, CPF, telefone, cidade e bairro; CPF e telefone com ou sem máscara (4.3). */
export function casaBusca(d, busca) {
  const b = norm(busca); if (!b) return true;
  const n = dig(busca);
  if (n.length >= 3 && (dig(d.cpf).includes(n) || dig(d.telefone).includes(n))) return true;
  return [d.nome, d.endereco?.cidade, d.endereco?.bairro].some((x) => norm(x).includes(b));
}

/** Dias da semana habituais (seg a sáb) como letras da imagem: S T Q Q S S, "–" no dia que não atende. */
export function diasHabituais(dias = []) {
  return [1, 2, 3, 4, 5, 6].map((d, i) => ({ letra: 'STQQSS'[i], ativo: dias.includes(d) }));
}
