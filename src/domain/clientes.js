// Módulo Clientes (spec-modulo-clientes.md, seções 02, 03, 04 e 14). Funções PURAS, espelhadas no banco
// (supabase/migrations/20261130100000_clientes_d.sql). Nada aqui grava nem envia mensagem.
//
// - situacaoRecuperacao: as 7 situações da 3.4 a partir do rascunho (fase C) e das ações registradas, com os prazos
//   configuráveis da 3.5 (1 hora sem interação = disponível; 30 dias = arquivado; retorno programado vale mesmo depois).
// - faixaReativacao: 30 a 59, 60 a 89 e 90+ dias desde a ÚLTIMA SOLICITAÇÃO ENVIADA (2.3).
// - progressoEtapa: percentual real das etapas obrigatórias do autoagendamento (3.3).
// - prazoLgpd: prazo de resposta do pedido do titular e a situação do prazo (04).

export const SITUACOES_RECUPERACAO = {
  em_preenchimento: 'Em preenchimento', disponivel: 'Disponível para contato', contatado: 'Contatado', retorno_programado: 'Retorno programado',
  sem_interesse: 'Sem interesse', recuperado: 'Recuperado', arquivado: 'Arquivado',
};
export const TIPOS_ALERTA = {
  atencao: 'Atenção no atendimento', ocorrencia_grave: 'Ocorrência grave', nao_prospectar: 'Não prospectar',
};
export const PRAZOS_RECUPERACAO_PADRAO = { horasDisponivel: 1, diasArquivar: 30 };

// etapas do autoagendamento na ordem; a identificação e o cadastro valem pra quem é novo (condicionais)
const ETAPAS = ['servico', 'identificacao', 'cadastro', 'endereco', 'local', 'modalidade', 'datas', 'configuracao', 'revisao'];
export const NOMES_ETAPA = {
  servico: 'Seleção de serviços', identificacao: 'Identificação', cadastro: 'Dados pessoais', endereco: 'Endereço', local: 'Características do local',
  modalidade: 'Modalidade', datas: 'Escolha da data', configuracao: 'Configuração das diárias', revisao: 'Confirmação de dados',
};

/**
 * Percentual real de conclusão (3.3): conta só as etapas obrigatórias daquele preenchimento. Quem já é cliente não passa por
 * identificação e cadastro; configuração só existe em pacote e em várias profissionais.
 * @returns {number} 0 a 100 (inteiro)
 */
export function progressoEtapa(etapa, { clienteJaCadastrado = false, modalidade = '' } = {}) {
  const aplicaveis = ETAPAS.filter((e) => !(clienteJaCadastrado && (e === 'identificacao' || e === 'cadastro'))
    && !(e === 'configuracao' && !['pacote', 'multi_profissional'].includes(modalidade)));
  const i = aplicaveis.indexOf(etapa);
  if (i < 0) return 0;
  return Math.round((i / aplicaveis.length) * 100);
}

/**
 * Situação da oportunidade de recuperação (3.4 e 3.5).
 * r: {situacao: 'ativo'|'concluido'|'descartado', atualizadoEm, acao: ''|'contatado'|'retorno_programado'|'sem_interesse'|'arquivado',
 *     acaoEm, retornoEm, contatos: n}
 * ctx: {agora (ISO), prazos, restricao (Não prospectar), telefoneValido}
 */
export function situacaoRecuperacao(r, { agora, prazos = PRAZOS_RECUPERACAO_PADRAO, restricao = false, telefoneValido = true } = {}) {
  if (r.situacao === 'concluido') return 'recuperado';
  const t = Date.parse(agora);
  const atualizado = Date.parse(r.atualizadoEm);
  const horas = (t - atualizado) / 3600000;
  if (r.situacao === 'descartado') return 'arquivado';
  if (r.acao === 'sem_interesse') return 'sem_interesse';
  if (r.acao === 'arquivado') return 'arquivado';
  // retomou o preenchimento depois da última ação: volta pra "Em preenchimento" e suspende as abordagens (3.5)
  const acaoEm = r.acaoEm ? Date.parse(r.acaoEm) : null;
  const retomou = acaoEm !== null && atualizado > acaoEm;
  if (horas < prazos.horasDisponivel) return 'em_preenchimento';
  // a restrição comercial suspende retornos e abordagens (3.5 e 14.3): sem contato, só o arquivamento pelo prazo
  if (!retomou && !restricao && r.acao === 'retorno_programado' && r.retornoEm) return 'retorno_programado';
  if (horas >= prazos.diasArquivar * 24) return 'arquivado';
  if (!retomou && r.acao === 'contatado') return 'contatado';
  if (restricao || !telefoneValido) return 'arquivado';
  return 'disponivel';
}

/** Faixa de reativação (2.3) pelos dias desde a última solicitação ENVIADA; null fora das faixas. */
export function faixaReativacao(ultimaSolicitacaoEm, agora) {
  if (!ultimaSolicitacaoEm) return null;
  const dias = Math.floor((Date.parse(agora) - Date.parse(ultimaSolicitacaoEm)) / 86400000);
  if (dias >= 90) return '90+';
  if (dias >= 60) return '60-89';
  if (dias >= 30) return '30-59';
  return null;
}

/** Prazo de resposta do pedido do titular (04): dias corridos da configuração; situação do prazo pra alerta. */
export function prazoLgpd(criadoEm, { agora, diasPrazo = 15, diasAviso = 3, concluido = false } = {}) {
  const limite = new Date(Date.parse(criadoEm) + diasPrazo * 86400000).toISOString();
  if (concluido) return { limite, situacao: 'concluido' };
  const resta = (Date.parse(limite) - Date.parse(agora)) / 86400000;
  return { limite, situacao: resta < 0 ? 'vencido' : resta <= diasAviso ? 'proximo' : 'no_prazo' };
}

/** Busca sem depender de formatação (2.4): documento e telefone pelos dígitos; o resto sem acento e caixa. */
export function normalizarBusca(t) {
  return String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}
