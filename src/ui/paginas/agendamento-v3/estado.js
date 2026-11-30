// Estado do autoagendamento v3: rascunho salvo a cada mudança (item 56: "salvar progresso"), SEM CPF e data de nascimento
// (ficam só em memória e, depois do cadastro, nem isso: o servidor guarda). O rascunho NUNCA vira solicitação sozinho.
// O ticket do cadastro (opaco, 24 h, só serve pra enviar esta solicitação) acompanha o rascunho pra recarregar não refazer
// o cadastro.
import { novaChave } from '../../../services/api.js';
import { sessaoAtual } from '../../../services/sessao.js';

export const LS = 'prime.rascunho.agendamento.v3';

export function novoRascunho() {
  return {
    versao: 3, passo: 'servico', chave: novaChave(), chaveConteudo: '',
    segmento: '', servico: '',
    identificacao: '', // 'cliente' (já sou) | 'novo' (quero me cadastrar)
    contato: { nome: '', telefone: '', email: '', cnpj: '', razaoSocial: '', responsavel: '' },
    telefoneConfirmado: '', // dígitos confirmados no "Confirme seu WhatsApp"
    ticket: '', ticketEm: '', chaveCadastro: '',
    // endereço do atendimento principal: salvo (id) ou novo (campos + uso)
    endereco: { modo: '', id: '', cepSituacao: '', novo: vazioEndereco(), uso: '', apelido: '' },
    enderecosExtras: [], // endereços novos usados nos cards de outras diárias/profissionais (V4)
    caracteristicas: {}, localRefeicao: null,
    duracaoHoras: 0, duracaoManual: false, cienteMenor: false, justificativa: '',
    cienteFinal: false, // definitivo 8.5 / 18.4: ciência na revisão quando a configuração final continua abaixo da estimativa
    tipoCadastro: '', // definitivo 2.4: 'pf' ou 'pj' quando o atendimento é empresarial
    modalidade: '', frequencia: '', pagamentoPacote: '', datas: [], qtdDiarias: 4, qtdProfissionais: 2, horario: '', manterHorario: null, horarios: {},
    itens: {}, // V4: configuração por diária (data) ou por profissional (índice)
    cupom: '', cupomAplicado: '', origem: { origem: '', quemIndicou: '', outroQual: '' },
    retornarRevisao: false,
  };
}
export function vazioEndereco() {
  return { cep: '', logradouro: '', numero: '', complemento: '', bairro: '', cidade: '', uf: 'MG', pontoReferencia: '', tipoImovel: '', tipoImovelOutro: '' };
}

export function carregar() {
  try {
    const j = JSON.parse(localStorage.getItem(LS) || 'null');
    if (j && j.versao === 3 && j.chave) {
      const r = { ...novoRascunho(), ...j };
      // definitivo 13 e F1: rascunho de antes de 24/11/2026. A passadoria antiga (peças + tipo) volta pra tela das peças,
      // com o resto preservado; frequência suspensa (quinzenal, mensal) zera só as datas do pacote.
      if (r.caracteristicas?._servico === 'passadoria' && !r.caracteristicas.pecasPorTipo) {
        r.caracteristicas = { pecasPorTipo: { diaADia: 0, camaMesaBanho: 0, sociais: 0, complexas: 0 }, animais: r.caracteristicas.animais || { tem: null, caes: 0, gatos: 0, outros: 0, outrosQual: '' }, _servico: 'passadoria' };
        Object.assign(r, { duracaoHoras: 0, duracaoManual: false, cienteMenor: false });
      }
      if (['quinzenal', 'mensal'].includes(r.frequencia)) Object.assign(r, { frequencia: '', datas: [], itens: {}, horarios: {}, manterHorario: null });
      // ticket vencido (24 h) não vale mais: o cadastro é refeito
      if (r.ticketEm && Date.now() - Date.parse(r.ticketEm) > 23 * 3600000) Object.assign(r, { ticket: '', ticketEm: '', chaveCadastro: '' });
      return r;
    }
  } catch { /* rascunho corrompido */ }
  return novoRascunho();
}

let r = carregar();
export const estado = () => r;
export function trocarRascunho(novo) { r = novo; salvar(); }
/**
 * O que vai pro aparelho (localStorage): o rascunho SEM dado pessoal (nome, telefone, e-mail, endereços, quem indicou).
 * Esses ficam na memória e, depois da identificação, no rascunho do servidor (definitivo 22), que devolve ao recarregar.
 */
export function semDadosPessoais(x) {
  const vazio = vazioEndereco();
  return {
    ...x,
    contato: Object.fromEntries(Object.keys(x.contato || {}).map((k) => [k, ''])),
    endereco: { ...x.endereco, novo: vazio, apelido: '', cepSituacao: x.endereco?.modo === 'novo' ? '' : x.endereco?.cepSituacao },
    enderecosExtras: (x.enderecosExtras || []).map(() => ({ ...vazio, uso: '' })),
    origem: { ...x.origem, quemIndicou: '', outroQual: '' },
    telefoneConfirmado: '',
  };
}
/** O que vai pro rascunho do servidor: tudo, menos o ticket e o contato (o contato já está no cadastro). */
export function paraServidor(x) {
  const { ticket: _t, ticketEm: _te, chaveCadastro: _k, contato: _c, telefoneConfirmado: _w, ...resto } = x;
  return resto;
}
export function salvar() { try { localStorage.setItem(LS, JSON.stringify(semDadosPessoais(r))); } catch { /* sem storage: segue sem retomar */ } }
export function apagarRascunho() { try { localStorage.removeItem(LS); } catch { /* ignora */ } }

/** Só em memória: nunca no localStorage. */
export const mem = { cpf: '', dataNascimento: '' };

export const logada = () => sessaoAtual()?.ator === 'cliente';
export const empresa = () => r.segmento === 'empresa' && r.tipoCadastro !== 'pf';
/** Definitivo 2.4: cadastro PF num atendimento empresarial (a empresa vai no imóvel). Logada: pelo tipo do cadastro. */
export const pfComImovelEmpresarial = (ctx) => r.segmento === 'empresa' && (logada() ? ctx?.tipoCliente === 'residencial' : r.tipoCadastro === 'pf');
export const passadoria = () => r.servico === 'passadoria';
