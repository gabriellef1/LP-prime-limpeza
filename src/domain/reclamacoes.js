// Reclamações (spec-modulo-clientes.md 13.3): circunstância do recebimento em relação ao atendimento. PURO.
// Não rejeita nada: só descreve, pra análise. Horários em São Paulo (UTC-3, sem horário de verão desde 2019).

const FUSO = -3 * 60;
const minutosLocais = (iso) => { const d = new Date(iso); return { dia: new Date(d.getTime() + FUSO * 60000).toISOString().slice(0, 10), min: Math.floor(((d.getTime() / 60000) + FUSO) % 1440 + 1440) % 1440 }; };
const hm = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
const horas = (min) => (min < 60 ? `${min}min` : `${Math.floor(min / 60)}h${min % 60 ? String(min % 60).padStart(2, '0') : ''}`);

/**
 * @param {string} recebidoEm ISO do recebimento da reclamação
 * @param {{data:string, horaInicio?:string, duracaoMinutos?:number, liberadaEm?:string}} at atendimento
 * @returns {{codigo:'durante'|'apos_termino'|'apos_liberacao'|'dia_seguinte'|'dias_depois'|'antes'|'a_verificar', texto:string}}
 */
export function prazoReclamacao(recebidoEm, at) {
  if (!recebidoEm || !at?.data) return { codigo: 'a_verificar', texto: 'A verificar: sem data do atendimento' };
  if (!at.horaInicio || !at.duracaoMinutos) return { codigo: 'a_verificar', texto: 'A verificar: horário de término não confirmado' };
  const r = minutosLocais(recebidoEm);
  const ini = hm(at.horaInicio); const fim = ini + at.duracaoMinutos;
  if (r.dia < at.data || (r.dia === at.data && r.min < ini)) return { codigo: 'antes', texto: 'Antes do início do atendimento' };
  // liberada antes do horário previsto: o que chega depois da liberação (no mesmo dia, até o fim previsto) é "após a liberação"
  if (at.liberadaEm && Date.parse(recebidoEm) > Date.parse(at.liberadaEm) && r.dia === at.data && r.min <= fim) {
    const lib = minutosLocais(at.liberadaEm);
    if (lib.dia === at.data && lib.min < fim) return { codigo: 'apos_liberacao', texto: 'Após a liberação da profissional' };
  }
  if (r.dia === at.data && r.min <= fim) return { codigo: 'durante', texto: 'Dentro do prazo: durante o atendimento' };
  if (r.dia === at.data) return { codigo: 'apos_termino', texto: `Fora do prazo estipulado: ${horas(r.min - fim)} após o término` };
  const dias = Math.round((Date.parse(`${r.dia}T12:00:00Z`) - Date.parse(`${at.data}T12:00:00Z`)) / 86400000);
  return dias === 1 ? { codigo: 'dia_seguinte', texto: 'Fora do prazo estipulado: no dia seguinte' } : { codigo: 'dias_depois', texto: `Fora do prazo estipulado: ${dias} dias depois` };
}

export const MOTIVOS_RECLAMACAO = { qualidade: 'Qualidade da limpeza', atraso: 'Atraso', conduta: 'Conduta profissional', nao_realizado: 'Serviço não realizado', orientacao: 'Descumprimento de orientação', dano: 'Dano relatado', outros: 'Outros' };
export const RESULTADOS = { procedente: 'Procedente', parcial: 'Parcialmente procedente', improcedente: 'Não condizente/improcedente', prazo: 'Encerrada após análise do prazo de recebimento' };
export const RESOLUCOES = { resolvida: 'Resolvida', parcial: 'Parcialmente resolvida', nao_resolvida: 'Não resolvida', nao_se_aplica: 'Não se aplica' };
