// autoagendamento/ v3 (spec-agendamento-v3.txt + autoagendamento-v3-isa.txt, 56 itens da cliente). Roteador das telas:
// 6 etapas na barra de progresso; cada etapa pode ter mais de uma tela, mas sem virar uma página por pergunta (item 56).
// - Rascunho salvo a cada mudança (sem CPF e nascimento); voltar do navegador navega entre telas (history.pushState);
//   deep link da home (?servico=) já cai na identificação.
// - Voltar NUNCA prende nem sai da página (bug de 20/10/2026): o botão calcula a etapa anterior e só usa o histórico quando
//   ele é desta página; ao abrir no meio (rascunho, link da home), o histórico é reconstruído até a etapa atual; uma entrada
//   do histórico que deixou de existir (identificação depois de entrar) cai na etapa anterior que existe, nunca pra frente.
//   O indicador leva às etapas já feitas e "Começar de novo" apaga o rascunho (com confirmação).
// - Guarda de navegação: não dá pra pular uma tela com falta.
import { el, trocar, progresso, confirmar } from './ui.js';
import { montarPagina, definirAbertura } from '../../layout.js';
import { api, agora } from '../../../services/api.js';
import { auth } from '../../../services/auth.js';
import { url } from '../../../config/app.js';
import { CONFIG_PRECOS as CFG } from '../../../config/precos.js';
import { T3, CONTEUDO_AGENDAMENTO_PADRAO, TIPOS_COM_UNIDADE, definirValidadePacote } from '../../../config/agendamento-v3.js';
import { dataNoFuso, horaNoFuso } from '../../../domain/calendario.js';
import { registrarFunil } from '../../observabilidade.js';
import { toast } from '../../toast.js';
import { mensagemErro } from '../../acoes.js';
import { caracteristicasPadrao } from './passo-local.js';
import { paraServidor, estado, salvar, logada, novoRascunho, trocarRascunho } from './estado.js';
import { passoServico } from './passo-servico.js';
import { passoIdentificacao, passoCadastro } from './passo-identificacao.js';
import { passoEndereco } from './passo-endereco.js';
import { passoLocal, faltaLocal } from './passo-local.js';
import { passoModalidade, pacoteComEnderecoEventual } from './passo-modalidade.js';
import { passoDatas, faltaDatas } from './passo-datas.js';
import { passoConfiguracao, faltaConfiguracao } from './passo-configuracao.js';
import { passoRevisao } from './passo-revisao.js';
import { resumoLateral } from './resumo-lateral.js';
import { regiaoV3 } from '../../../domain/agendamento-v3.js';
import * as V from '../../../domain/validacao.js';

const PASSOS = [
  ['servico', 1], ['identificacao', 2], ['cadastro', 2], ['endereco', 3], ['local', 4], ['modalidade', 5], ['datas', 5], ['configuracao', 5], ['revisao', 6],
];
export const ETAPA = Object.fromEntries(PASSOS);
// deep link da home: serviço -> segmento (mudança e evento existem nos dois; a pessoa troca na etapa 1 se quiser)
const SEGMENTO_DO_SERVICO = { residencial: 'residencial', passadoria: 'residencial', empresarial: 'empresa', condominial: 'empresa', pre_pos_mudanca: 'residencial', pre_pos_evento: 'residencial' };

const raiz = el('div', { class: 'fluxo-agendamento fluxo-v3' });
montarPagina(raiz, { ctaDiscreto: true, cabecalhoEscuro: true });
document.body.classList.add('pagina-agendamento', 'agendamento-v3');
// a abertura entra já na carga (antes das chamadas à API): sem ela o conteúdo desce depois (CLS) e o LCP atrasa
// rodada visual fiel (03/12/2026): pele medida nas imagens da cliente (src/ui/agendamento-fiel.css)
document.body.classList.add('vf-ag');
definirAbertura({ rotulo: 'Agendamento', titulo: T3.titulo, lead: T3.lead });

const ctx = {
  hoje: '', conteudo: CONTEUDO_AGENDAMENTO_PADRAO, enderecos: null, errosPendentes: null, cadastroConteudo: '', url,
  avancar, voltar, render, irPara,
  // depois de entrar, identificação e cadastro saem da lista de telas: segue direto pro endereço
  entrou() {
    ctx.enderecos = null; const r = estado(); r.identificacao = 'cliente'; r.ticket = ''; salvar(); irPara('endereco');
    api.obterMeuCadastro().then((c) => { ctx.tipoCliente = c?.tipo || ''; if (estado().passo === 'endereco' && estado().segmento === 'empresa') render(); }).catch(() => {}); // definitivo 2.4
    retomarRascunho().then((trocou) => { if (trocou) { ctx.enderecos = null; render(); } }); // definitivo 22.2
  },
  servicoMudou() { const r = estado(); Object.assign(r, { caracteristicas: {}, duracaoHoras: 0, duracaoManual: false, cienteMenor: false, cienteFinal: false, justificativa: '' }); },
  segmentoMudou(v) {
    const r = estado();
    r.segmento = v;
    if (!CFG.PRECOS.servicosPorTipoCliente[v].includes(r.servico)) { r.servico = ''; ctx.servicoMudou(); }
    // o tipo do imóvel depende do segmento (item 8)
    r.endereco.novo.tipoImovel = ''; r.endereco.novo.tipoImovelOutro = '';
  },
};

// ---------- o que falta em cada tela (guarda de navegação) ----------
function falta(passo) {
  const r = estado();
  switch (passo) {
    case 'servico': return !r.segmento ? 'Escolha onde será realizado o atendimento' : !(CFG.PRECOS.servicosPorTipoCliente[r.segmento] || []).includes(r.servico) ? 'Escolha o serviço' : null;
    case 'identificacao': return logada() ? null : !r.identificacao ? 'Escolha uma opção' : r.identificacao === 'cliente' ? 'Entre com seus dados de acesso' : null;
    case 'cadastro': return logada() || r.ticket ? null : 'Conclua o cadastro';
    case 'endereco': {
      if (r.endereco.modo === 'salvo') return r.endereco.id ? null : 'Escolha o endereço';
      // definitivo 3.2: 'autorizada' = CEP fora da cobertura liberado pelo código da Prime
      if (!['atendida', 'autorizada'].includes(r.endereco.cepSituacao)) return 'Informe um CEP atendido';
      const tipos = ctx.conteudo.tiposImovel[r.segmento === 'empresa' ? 'empresa' : 'residencial'];
      const e = V.validarEnderecoV3(r.endereco.novo, tipos, ctx.conteudo.tiposComUnidade || TIPOS_COM_UNIDADE);
      if (Object.keys(e).length) return Object.values(e)[0];
      const reg = regiaoV3(r.endereco.novo, CFG);
      if ((!reg || reg.sobConsulta) && r.endereco.cepSituacao !== 'autorizada') return T3.foraArea;
      return r.endereco.uso ? null : 'Escolha como deseja utilizar este endereço';
    }
    case 'local': return faltaLocal();
    case 'modalidade': return !r.modalidade ? 'Escolha a modalidade' : r.modalidade === 'pacote' && pacoteComEnderecoEventual(ctx) ? T3.enderecoEventualPacote : r.modalidade === 'pacote' && !r.pagamentoPacote ? 'Escolha a forma de pagamento do pacote' : null;
    case 'datas': return faltaDatas(ctx);
    case 'configuracao': return faltaConfiguracao(ctx);
    default: return ctx.faltaExtra?.(passo) ?? null;
  }
}
const passosAtivos = () => PASSOS.map(([p]) => p).filter((p) => {
  const r = estado();
  if (p === 'identificacao' || p === 'cadastro') return !logada() && (p === 'identificacao' || r.identificacao === 'novo');
  if (p === 'configuracao') return ['multi_profissional', 'pacote'].includes(r.modalidade);
  return true;
});
const primeiroIncompleto = () => passosAtivos().find((p) => p !== 'revisao' && falta(p)) || 'revisao';
const indice = (p) => passosAtivos().indexOf(p);

/** Etapa ativa imediatamente antes de `passo` na ordem do fluxo (vale também pra telas que deixaram de existir). */
function anteriorAtivo(passo) {
  const ordem = PASSOS.map(([p]) => p); const ativos = passosAtivos();
  for (let i = ordem.indexOf(passo) - 1; i >= 0; i--) if (ativos.includes(ordem[i])) return ordem[i];
  return ativos[0];
}
const profundidade = () => (Number.isInteger(history.state?.n) ? history.state.n : 0);
// geração do histórico: "Começar de novo" invalida as entradas antigas (elas não podem levar pra frente)
let geracao = 0;
const estadoHist = (passo, n, ant) => ({ passo, n, ant: ant || null, g: geracao });

function irPara(passo, { empilhar = true } = {}) {
  const r = estado();
  const alvo = indice(passo) > indice(primeiroIncompleto()) ? primeiroIncompleto() : passo;
  r.passo = alvo; salvar();
  if (empilhar) history.pushState(estadoHist(alvo, profundidade() + 1, history.state?.passo), '');
  else history.replaceState(estadoHist(alvo, profundidade(), history.state?.ant), '');
  render();
  document.getElementById('titulo-passo')?.focus?.();
  window.scrollTo?.({ top: 0 });
}
/** Voltar uma tela: pelo histórico quando a entrada anterior é desta página; senão, direto pra etapa anterior. */
function voltar() {
  const r = estado();
  if (indice(r.passo) <= 0) return;
  r.retornarRevisao = false; // voltar por conta própria desfaz o "Alterar" da revisão
  const anterior = anteriorAtivo(r.passo);
  // pelo histórico só quando a entrada anterior é exatamente a etapa anterior (senão o Voltar levaria pra frente)
  if (profundidade() > 0 && history.state?.passo === r.passo && history.state?.ant === anterior && history.state?.g === geracao) { history.back(); return; }
  irPara(anterior, { empilhar: false });
}
/** Indicador de passos: a primeira tela ativa da etapa k (só etapas já feitas viram botão). */
const telaDaEtapa = (k) => passosAtivos().find((x) => ETAPA[x] === k);
function irEtapa(k) {
  const p = telaDaEtapa(k);
  if (!p) return;
  estado().retornarRevisao = false;
  irPara(p);
}
async function recomecar() {
  const ok = await confirmar({ titulo: 'Começar de novo?', texto: 'As escolhas desta solicitação serão apagadas deste aparelho. Nada foi enviado à Prime ainda.', confirmar: 'Começar de novo', cancelar: 'Cancelar' });
  if (!ok) return;
  trocarRascunho(novoRascunho());
  ctx.enderecos = logada() ? ctx.enderecos : null;
  geracao += 1;
  history.replaceState(estadoHist('servico', 0), '');
  render();
  document.getElementById('titulo-passo')?.focus?.();
  window.scrollTo?.({ top: 0 });
}
/** Definitivo 22.1: a cada etapa válida, o rascunho vai pro servidor (só com identidade: sessão ou ticket do cadastro novo). */
function salvarNoServidor() {
  const r = estado();
  if (!logada() && !r.ticket) return;
  api.salvarRascunho({ ...(logada() ? {} : { ticket: r.ticket }), etapa: r.passo, rascunho: paraServidor(r) }).catch(() => { /* segue: o aparelho guarda o resto */ });
}

/**
 * Definitivo 22.2: depois da identificação (login ou ticket do próprio cadastro), o rascunho do servidor volta. Mesmo
 * rascunho (mesma chave): completa o que o aparelho não guarda (endereços). Outro: pergunta "Continuar de onde parei" ou
 * "Iniciar nova solicitação".
 */
async function retomarRascunho() {
  const r = estado();
  if (!logada() && !r.ticket) return false;
  let srv = null;
  try { srv = await api.meuRascunho(logada() ? {} : { ticket: r.ticket }); } catch { return false; }
  if (!srv?.dados) return false;
  if (srv.dados.chave === r.chave) {
    const d = srv.dados;
    if (r.endereco.modo === 'novo' && !r.endereco.novo.cep && d.endereco?.novo) Object.assign(r.endereco, { novo: d.endereco.novo, apelido: d.endereco.apelido || '', cepSituacao: d.endereco.cepSituacao || '' });
    if ((d.enderecosExtras || []).length) r.enderecosExtras = d.enderecosExtras.map((e, i) => (r.enderecosExtras[i]?.cep ? r.enderecosExtras[i] : e));
    if (d.origem) r.origem = { ...r.origem, quemIndicou: r.origem.quemIndicou || d.origem.quemIndicou || '', outroQual: r.origem.outroQual || d.origem.outroQual || '' };
    salvar();
    return false;
  }
  if (!srv.etapa || srv.etapa === 'servico') return false;
  const continuar = await escolherRetomada(srv.etapa);
  if (continuar === 'continuar') {
    trocarRascunho({ ...novoRascunho(), ...srv.dados, ticket: r.ticket, ticketEm: r.ticketEm, chaveCadastro: r.chaveCadastro, contato: r.contato, passo: srv.etapa });
    return true;
  }
  if (continuar === 'nova') { try { await api.descartarRascunho(logada() ? {} : { ticket: r.ticket }); } catch { /* fica pra depois */ } }
  return false;
}
function escolherRetomada(etapa) {
  return new Promise((resolver) => {
    let res = '';
    const nova = el('button', { type: 'button', class: 'btn btn-secundario', dataset: { acao: 'iniciar-nova' }, text: T3.retomadaNova });
    const cont = el('button', { type: 'button', class: 'btn btn-primario', dataset: { acao: 'continuar-rascunho' }, text: T3.retomadaContinuar });
    const d = el('dialog', { class: 'dialogo-confirmar', 'aria-labelledby': 'retomada-titulo', role: 'alertdialog', dataset: { dialogo: 'retomada' } }, [
      el('h2', { id: 'retomada-titulo', text: T3.retomadaTitulo }), el('p', { text: T3.retomadaApoio }),
      el('p', { class: 'mudo', dataset: { etapa } }, [el('strong', { text: 'Solicitação em andamento' }), el('br'), `Última etapa preenchida: ${T3.etapas[(ETAPA[etapa] || 1) - 1]}`]),
      el('div', { class: 'dialogo-acoes acoes-retomada' }, [cont, nova]),
    ]);
    nova.addEventListener('click', () => { res = 'nova'; d.close(); });
    cont.addEventListener('click', () => { res = 'continuar'; d.close(); });
    d.addEventListener('close', () => { d.remove(); resolver(res); });
    document.body.append(d); d.showModal(); cont.focus();
  });
}

function avancar() {
  const r = estado();
  const ativos = passosAtivos();
  const i = ativos.indexOf(r.passo);
  if (r.retornarRevisao) {
    const pendente = ativos.slice(i + 1).find((p) => p !== 'revisao' && falta(p));
    irPara(pendente || 'revisao');
    if (!pendente) { r.retornarRevisao = false; salvar(); }
    salvarNoServidor();
    return;
  }
  irPara(ativos[i + 1] || 'revisao');
  salvarNoServidor(); // grava com a etapa alcançada
}
window.addEventListener('popstate', (ev) => {
  const p = ev.state?.passo;
  if (!p || !ETAPA[p]) return;
  const r = estado();
  // entrada de antes do "Começar de novo": fica onde está (nunca leva pra frente)
  if ((ev.state.g ?? 0) !== geracao) { history.replaceState(estadoHist(r.passo, 0), ''); return; }
  // tela que deixou de existir (ex.: identificação depois de entrar): a anterior que existe, nunca pra frente
  const alvo = indice(p) < 0 ? anteriorAtivo(p) : p;
  r.passo = indice(alvo) > indice(primeiroIncompleto()) ? primeiroIncompleto() : alvo;
  if (r.passo !== p) history.replaceState(estadoHist(r.passo, profundidade(), ev.state.ant), '');
  salvar(); render(); document.getElementById('titulo-passo')?.focus?.();
});

/** Telas dos próximos blocos (V3 a V5) entram aqui. */
const TELAS = { servico: passoServico, identificacao: passoIdentificacao, cadastro: passoCadastro, endereco: passoEndereco, local: passoLocal, modalidade: passoModalidade, datas: passoDatas, configuracao: passoConfiguracao, revisao: passoRevisao };
export function registrarTelas(t, faltaExtra) { Object.assign(TELAS, t); const ant = ctx.faltaExtra; ctx.faltaExtra = (p) => faltaExtra?.(p) ?? ant?.(p) ?? null; }

let leadAtual = T3.lead;
function render() {
  const r = estado();
  if (!ETAPA[r.passo] || indice(r.passo) < 0) r.passo = primeiroIncompleto();
  // definitivo 1: "Falta pouco" só na etapa final
  const lead = r.passo === 'revisao' ? T3.leadFinal : T3.lead;
  if (lead !== leadAtual) { leadAtual = lead; definirAbertura({ rotulo: 'Agendamento', titulo: T3.titulo, lead }); }
  const tela = TELAS[r.passo];
  const prog = () => progresso(ETAPA[r.passo], T3.etapas, { circulos: true, irEtapa, podeIr: (k) => !!telaDaEtapa(k), recomecar });
  if (!tela) { trocar(raiz, prog(), el('section', { class: 'passo-fluxo', dataset: { passo: r.passo } }, [el('h2', { id: 'titulo-passo', class: 'titulo-passo', tabindex: -1, text: T3.etapas[ETAPA[r.passo] - 1] }), el('p', { class: 'mudo', text: 'Esta etapa entra na próxima entrega.' })])); return; }
  const m = tela(ctx);
  const corpo = m?.form || m;
  if (!corpo) return;
  // no computador, da etapa 2 até antes da revisão, o resumo do que já foi escolhido fica ao lado
  const comResumo = !['servico', 'revisao'].includes(r.passo);
  trocar(raiz, prog(), comResumo ? el('div', { class: 'fluxo-corpo' }, [corpo, resumoLateral(ctx)]) : corpo);
}

/** P6: rascunho a partir do pedido anterior (dados_renovacao); o que o pedido antigo não tem (ambientes, animais) a cliente completa. */
function aplicarRenovacao(d) {
  const e = d.endereco || {};
  const salvo = (ctx.enderecos || []).find((x) => x.cep === String(e.cep || '').replace(/\D/g, '') && x.numero === e.numero);
  const r = { ...novoRascunho(), segmento: d.tipoCliente === 'empresa' ? 'empresa' : 'residencial', servico: d.tipoServico, identificacao: 'cliente' };
  r.endereco = salvo ? { ...r.endereco, modo: 'salvo', id: salvo.id }
    : { ...r.endereco, modo: 'novo', cepSituacao: 'atendida', uso: 'unico', novo: { ...r.endereco.novo, ...e, cep: String(e.cep || '').replace(/\D/g, ''), tipoImovel: '' } };
  r.caracteristicas = { ...caracteristicasPadrao(d.tipoServico), _servico: d.tipoServico, ...(d.metragem ? { metragem: String(d.metragem) } : {}) };
  r.localRefeicao = typeof d.semLocalAlmoco === 'boolean' ? !d.semLocalAlmoco : null;
  Object.assign(r, { duracaoHoras: d.duracaoHoras || 0, duracaoManual: true, datas: d.datas || [], horario: d.horario || '', manterHorario: true,
    modalidade: (d.datas || []).length > 1 ? 'pacote' : 'avulsa', frequencia: (d.datas || []).length > 1 ? 'datas' : '', pagamentoPacote: (d.datas || []).length > 1 ? 'duas_etapas' : '', passo: 'revisao' });
  trocarRascunho(r);
}

export async function iniciar() {
  // 16.1: o "agora" anda com o relógio do aparelho a partir do relógio do app (simulado na demonstração)
  const base = (await agora()).getTime(); const t0 = Date.now();
  ctx.quando = () => { const i = new Date(base + Date.now() - t0).toISOString(); ctx.hoje = dataNoFuso(i, CFG.regrasNotificacao.fuso); return { hoje: ctx.hoje, agora: horaNoFuso(i, CFG.regrasNotificacao.fuso) }; };
  ctx.quando();
  try {
    const c = await api.conteudoAgendamento(); if (c?.tiposImovel && c?.verMais) ctx.conteudo = c;
    // validade do pacote configurada (Configurações da Prime): o calendário, a cotação e o aviso usam o mesmo número
    if (Number.isInteger(c?.pacoteValidadeDias)) { definirValidadePacote(c.pacoteValidadeDias); if (CFG.PRECOS?.v3?.pacote) CFG.PRECOS.v3.pacote.validadeDias = c.pacoteValidadeDias; }
  } catch { /* fica o padrão do arquivo */ }
  if (logada()) {
    try { ctx.enderecos = await api.meusEnderecos(); } catch { ctx.enderecos = null; }
    try { ctx.tipoCliente = (await api.obterMeuCadastro())?.tipo || ''; } catch { ctx.tipoCliente = ''; } // definitivo 2.4
  }
  await retomarRascunho(); // definitivo 22.2
  let r = estado();
  const q = new URLSearchParams(location.search);
  const servico = q.get('servico');
  if (servico && SEGMENTO_DO_SERVICO[servico]) {
    Object.assign(r, { segmento: SEGMENTO_DO_SERVICO[servico], servico });
    ctx.servicoMudou();
    r.passo = logada() ? 'endereco' : 'identificacao';
  }
  // "CONHECER PACOTES" da home: pacote com a frequência já escolhida (as datas vêm depois da identificação, item 5)
  const freq = q.get('frequencia');
  if ((CFG.PRECOS.v3.pacote?.frequencias || []).includes(freq)) Object.assign(r, { modalidade: 'pacote', frequencia: freq });
  registrarFunil(q.get('etapa') === 'calculadora' ? 'abriu_calculadora' : 'iniciou_solicitacao');
  // P6: link da renovação (M01): a cliente dona recebe o mesmo atendimento com as datas do mês seguinte, pra conferir e enviar
  const repetir = q.get('repetir');
  let avisoRenovacao = null;
  if (repetir) {
    if (!logada()) { location.replace(url('entrar/', { destino: `autoagendamento/?repetir=${encodeURIComponent(repetir)}` })); return; }
    try { aplicarRenovacao(await api.dadosRenovacao(repetir)); avisoRenovacao = ['Trouxemos o mesmo pacote com as datas do mês seguinte. Confira tudo antes de enviar.', 'ok']; }
    catch (e) { avisoRenovacao = [`Não deu pra trazer o pacote: ${mensagemErro(e)}`, 'erro']; }
    r = estado();
  }
  const manter = new URLSearchParams(); if (q.get('v3')) manter.set('v3', q.get('v3')); if (q.get('dev')) manter.set('dev', q.get('dev'));
  if (servico || q.get('etapa') || freq || repetir) history.replaceState(null, '', `${location.pathname}${manter.toString() ? `?${manter}` : ''}`);
  if (!ETAPA[r.passo]) r.passo = 'servico';
  const limite = primeiroIncompleto();
  if (indice(r.passo) > indice(limite) || indice(r.passo) < 0) r.passo = limite;
  salvar();
  // histórico reconstruído até a etapa atual: o voltar do navegador anda uma etapa, mesmo abrindo no meio do fluxo
  const ativos = passosAtivos(); const ate = Math.max(0, ativos.indexOf(r.passo));
  history.replaceState(estadoHist(ativos[0], 0), '');
  for (let i = 1; i <= ate; i++) history.pushState(estadoHist(ativos[i], i, ativos[i - 1]), '');
  render();
  if (avisoRenovacao) toast(...avisoRenovacao, 8000);
}

export { ctx, falta, passosAtivos, novoRascunho, trocarRascunho, auth };
