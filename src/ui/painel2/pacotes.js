// Módulo Pacotes no painel (spec-modulo-pacotes.md): página geral (indicadores, busca, filtros discretos, ordenação, Cards
// ou Tabela, abas Em gestão e Histórico) e página individual única (sem abas internas). Tudo sobre as mesmas cobranças do
// Financeiro; copiar mensagem ou abrir o WhatsApp nunca conta como envio (há "Registrar envio"). Na URL só o id do pacote.
import { el, trocar } from '../dom.js';
import { url } from '../../config/app.js';
import { api } from '../../services/api.js';
import { executarAcao, mensagemErro } from '../acoes.js';
import { formatarData, formatarInstante } from '../../domain/calendario.js';
import { formatarBRL } from '../../domain/dinheiro.js';
import { SERVICOS_AGENDAMENTO as SERVICOS } from '../../config/agendamento.js';
import { programacaoTexto, dadosContador, SITUACOES_RENOVACAO, COBRANCA_NF, datasRecorrencia, modeloRecorrencia, proximoCiclo } from '../../domain/pacotes.js';
import { icone, ICONE_SERVICO } from './icones.js';
import { botao, esqueleto, vazio, modal, erroBloco, guardado, confirmar } from './componentes.js';
import { alertasCliente, indicador, paginacao, seletor, tabela, menuAcoes } from './clientes.js';
import { blocoAnexos } from './anexos.js';
import { GRUPOS_COBRANCA } from '../../domain/cobrancas.js';

const nomeServ = (s) => SERVICOS[s]?.titulo || (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, ' ') : '—');
const ddmm = (d) => (d ? formatarData(d).slice(0, 5) : '—');
const horas = (min) => (min ? `${Math.round(min / 6) / 10}h`.replace('.', ',') : '—');
const DIA = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const dow = (d) => DIA[new Date(`${d}T12:00:00`).getDay()];
const SITU = { a_confirmar: ['A confirmar', 'selo-info'], contratado: ['Contratado', 'selo-info'], em_andamento: ['Em andamento', 'selo-sucesso'], concluido: ['Concluído', ''], cancelado: ['Cancelado', 'selo-erro'] };
const MODO_PROF = { fixa: 'Fixa', variavel: 'Variável', multiplas: 'Múltiplas', a_definir: 'A definir' };
const CONDICAO = { integral: 'Integral', duas_etapas: 'Parcelado (50% + 50%)', faturamento: 'Faturamento via NF' };
const PARCELA = { integral: 'Integral', metade_1: '1ª parcela', metade_2: '2ª parcela', entrada: 'Entrada', pacote: 'Pacote', faturamento: 'Faturamento', diaria: 'Diária', dia: 'Diária' };
const STATUS_AT = { agendado: 'Agendada', confirmado: 'Confirmada', diarista_a_caminho: 'A caminho', em_andamento: 'Em andamento', finalizado: 'Realizada', avaliado: 'Realizada', cancelado: 'Cancelada' };
const fnv = (t) => { let h = 0x811c9dc5; for (const c of t) { h ^= c.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); };
const copiar = async (t) => { try { await navigator.clipboard.writeText(t); return true; } catch { return false; } };
const irPacote = (id) => url('painel/', { tela: 'pacotes', pacote: id });

// pacotes-1: selo de situação com ícone (relógio, cartão, check, calendário)
const IC_SITU = { a_confirmar: 'calendario', contratado: 'calendario', em_andamento: 'ok', concluido: 'ok', cancelado: 'fechar' };
function seloSitu(j) {
  const [t, c] = SITU[j.situacao] || ['—', ''];
  return el('span', { class: `selo ${c}` }, [icone(IC_SITU[j.situacao] || 'ponto', { pequeno: true }), ` ${t}`]);
}
function progresso(j) {
  const p = j.periodo; const pct = p.contratadas ? Math.round((p.realizadas / p.contratadas) * 100) : 0;
  return el('div', { class: 'pc-prog' }, [el('span', { class: 'p-sec', text: `${p.realizadas} de ${p.contratadas} diárias (${pct}%)` }),
    el('div', { class: 'pc-barra', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(p.contratadas), 'aria-valuenow': String(p.realizadas), 'aria-label': 'Diárias realizadas' }, [el('span', { style: `width:${pct}%` })])]);
}
const periodoTxt = (p) => `${ddmm(p.inicio)} a ${p.restantes && !p.fim ? 'A definir' : p.fim ? formatarData(p.fim) : '—'}`;
function cobrancaTxt(j) {
  const nf = j.nfDados || {};
  const base = COBRANCA_NF[j.cobrancaNf] || '—';
  const env = j.financeiro.parcelas.find((x) => x.enviadoEm && x.status === 'pendente');
  const prog = j.financeiro.parcelas.find((x) => x.envioEm && x.status === 'pendente');
  const det = j.cobrancaNf === 'enviada' && env ? ` em ${ddmm(env.enviadoEm.slice(0, 10))}` : j.cobrancaNf === 'programada' && prog ? ` para ${ddmm(prog.envioEm)}` : '';
  return `${base}${det}${nf.numero ? ` · NF nº ${nf.numero}` : ''}`;
}
function renovTxt(j) {
  const r = j.renovacao;
  if (r.proximo) return `Renovado: ${r.proximo.codigo}`;
  return `${r.modo === 'automatica' ? 'Automática' : 'Manual'}${r.situacao ? ` · ${SITUACOES_RENOVACAO[r.situacao]}` : ''}`;
}

// ======================================================================= ações rápidas (compartilhadas)
async function registrarEnvio(titulo, fazer, depois) {
  const canal = el('select', {}, [['whatsapp', 'WhatsApp'], ['email', 'E-mail'], ['telefone', 'Telefone'], ['presencial', 'Presencial'], ['outro', 'Outro']].map(([v, t]) => el('option', { value: v, text: t })));
  const erro = el('p', { class: 'p-erro', role: 'alert', hidden: true });
  modal({ titulo, corpo: el('div', { class: 'u-col' }, [el('p', { text: 'Confirme que a mensagem foi enviada fora do sistema. Copiar ou abrir o WhatsApp não registra envio.' }),
    el('label', { class: 'campo' }, [el('span', { class: 'campo-rotulo', text: 'Canal' }), canal]), erro]),
  botoes: (fechar) => [botao('Cancelar', { aoClicar: () => fechar() }), botao('Registrar envio', { tom: 'primario', aoClicar: async () => {
    try { await fazer(canal.value); fechar(); depois(); } catch (e) { erro.textContent = mensagemErro(e); erro.hidden = false; }
  } })] });
}
function acaoPacote(id, dados) { return api.pacoteAcao(id, dados, { chave: crypto.randomUUID() }); }

async function registrarPagamento(j, depois) {
  const abertas = j.financeiro.parcelas.filter((x) => ['pendente', 'informado_pelo_cliente'].includes(x.status));
  if (!abertas.length) { modal({ titulo: 'Registrar pagamento', corpo: el('p', { text: 'Nenhuma cobrança em aberto neste pacote.' }) }); return; }
  const g = abertas[0];
  const ok = await confirmar({ titulo: `Registrar pagamento: ${j.codigo}`, texto: `${PARCELA[g.parcela] || g.parcela} de ${formatarBRL(g.valorCentavos)}${g.venceEm ? `, vencimento ${formatarData(g.venceEm)}` : ''}. Valor pago até agora: ${formatarBRL(j.financeiro.pagoCentavos)}; saldo: ${formatarBRL(j.financeiro.saldoCentavos)}. A baixa fica registrada com o seu nome.`, rotuloConfirmar: `Confirmar recebimento de ${formatarBRL(g.valorCentavos)}` });
  if (!ok) return;
  await executarAcao(null, (k) => api.confirmarPagamento(g.id, { chave: k }), { sucesso: 'Pagamento registrado.', aoSucesso: depois });
}
function enviarCobranca(j, depois) {
  const g = j.financeiro.parcelas.find((x) => x.status === 'pendente');
  if (!g) { modal({ titulo: 'Enviar cobrança', corpo: el('p', { text: 'Nenhuma cobrança em aberto: nada a enviar.' }) }); return; }
  if (j.financeiro.condicao === 'faturamento' && !j.nfDados?.numero) { modal({ titulo: 'Enviar cobrança', corpo: el('p', { text: 'Disponível depois da emissão e do registro da NF.' }) }); return; }
  registrarEnvio(`Enviar cobrança: ${PARCELA[g.parcela] || g.parcela} de ${formatarBRL(g.valorCentavos)}`, (canal) => acaoPacote(j.id, { acao: 'registrar_envio_cobranca', pagamentoId: g.id, canal }), depois);
}

// ======================================================================= página geral (02)
export async function telaPacotes(alvo, ctx) {
  const lerJ = (k, d) => { try { return JSON.parse(guardado.ler(k) || 'null') ?? d; } catch { return d; } };
  const est = { aba: 'gestao', busca: '', ordem: 'prioridade', filtros: lerJ('pacotes.filtros', {}), indicador: null, vista: guardado.ler('pacotes.vista') || 'cards', pagina: 1, itens: [], total: 0 };
  const corpo = el('div', { class: 'u-col' });
  const busca = el('input', { type: 'search', placeholder: 'Buscar por cliente, código do pacote, CPF/CNPJ ou imóvel', 'aria-label': 'Buscar pacotes', value: '' });
  let espera; busca.addEventListener('input', () => { clearTimeout(espera); espera = setTimeout(() => { est.busca = busca.value; est.pagina = 1; carregar(); }, 300); });
  const novo = el('a', { class: 'btn btn-p btn-primario pc-novo', href: url('autoagendamento/') }, [icone('mais_sinal', { pequeno: true }), ' Novo pacote']);
  // pacotes-1: "Pacotes" com o traço dourado; Relatórios foi para as reticências do cabeçalho, como na imagem
  const relat = menuAcoes('Página de pacotes', [['Relatórios', () => { location.href = url('painel/', { tela: 'gestao', sec: 'indicadores' }); }]]);
  trocar(alvo, el('div', { class: 'p-cabecalho pc-cab' }, [el('h1', {}, ['Pacotes', el('span', { class: 'pc-risco', 'aria-hidden': 'true' })]), el('div', { class: 'u-fila pc-cab-acoes' }, [el('label', { class: 'pc-busca' }, [icone('busca', { pequeno: true }), busca]), novo, relat])]), corpo);

  async function carregar(mais = false) {
    if (!mais) { trocar(corpo, esqueleto(6)); est.itens = []; }
    let r;
    const tam = est.vista === 'tabela' ? 15 : 30;
    try { r = await api.pacotesLista({ ...est.filtros, aba: est.aba, busca: est.busca, ordem: est.ordem, indicador: est.indicador, pagina: est.pagina, tamanho: tam }); } catch (e) { trocar(corpo, erroBloco(e, () => carregar())); return; }
    est.itens = est.vista === 'tabela' ? r.itens : [...est.itens, ...r.itens]; est.total = r.total;
    const i = r.indicadores;
    const ind = (k, ic, titulo, valor, unidade, sub, tom) => indicador({ ic, titulo, valor, unidade, sub, tom, ativo: est.indicador === k, aoClicar: () => { est.indicador = est.indicador === k ? null : k; est.pagina = 1; carregar(); } });
    const inds = el('section', { class: 'cl-inds pc-inds', 'aria-label': 'Indicadores de pacotes' }, [
      ind('gestao', 'pacote', 'Em gestão', i.gestao, '', 'Pacotes com algo a acompanhar'),
      // item 5 (resposta 4): três grupos separados, cada cobrança num só; "A cobrar" conta só as que precisam ser enviadas agora
      ind('proximas', 'calendario', 'Próximas cobranças', i.proximas, '', `${formatarBRL(i.proximasCentavos)} · próximos ${i.janelaDias} dias`),
      ind('cobrar', 'carteira', 'A cobrar', i.cobrar, '', `${formatarBRL(i.cobrarCentavos)} · cobranças a enviar`),
      ind('atraso', 'relogio', 'Em atraso', i.atraso, '', formatarBRL(i.atrasoCentavos), i.atraso ? 'pc-ind-erro' : ''),
      ind('nf', 'documento', 'Faturamento/NF', i.nf, '', 'Notas a emitir ou enviar'),
      ind('renovacoes', 'recarregar', 'Renovações', i.renovacoes, '', `Automáticas: ${i.renovacoesAutomaticas} · Manuais: ${i.renovacoes - i.renovacoesAutomaticas}`),
      ind('operacional', 'aviso', 'Pendências operacionais', i.operacional, '', 'Diárias a confirmar ou sem profissional'),
    ]);
    const aba = (k, t, n) => { const b = el('button', { type: 'button', class: 'pf-chip', 'aria-pressed': String(est.aba === k) }, [`${t} (${n})`]); b.addEventListener('click', () => { est.aba = k; est.pagina = 1; carregar(); }); return b; };
    const vista = (k, ic, t) => { const b = el('button', { type: 'button', class: 'pf-chip', 'aria-pressed': String(est.vista === k) }, [icone(ic, { pequeno: true }), ` ${t}`]); b.addEventListener('click', () => { est.vista = k; guardado.gravar('pacotes.vista', k); est.pagina = 1; carregar(); }); return b; };
    const filtrosBtn = botao(`Filtros${Object.keys(est.filtros).length ? ` (${Object.keys(est.filtros).length})` : ''}`, { ic: 'filtro', aoClicar: () => abrirFiltros() });
    const ordem = seletor('Ordenar por', est.ordem, [['prioridade', 'Prioridade'], ['cliente', 'Cliente'], ['periodo', 'Período'], ['vencimento', 'Vencimento']], (v) => { est.ordem = v || 'prioridade'; est.pagina = 1; carregar(); });
    const ativos = Object.entries(est.filtros).map(([k, v]) => { const b = el('button', { type: 'button', class: 'selo pc-ativo', 'aria-label': `Remover filtro ${k}` }, [`${ROT_FILTRO[k] || k}: ${v}`, ' ', icone('fechar', { pequeno: true })]); b.addEventListener('click', () => { const f = { ...est.filtros }; delete f[k]; est.filtros = f; guardado.gravar('pacotes.filtros', JSON.stringify(f)); est.pagina = 1; carregar(); }); return b; });
    // pacotes-1: abas e Cards/Tabela numa linha; Filtros, os quatro seletores em pílula e "Ordenar por" na linha de baixo
    const rapido = (k, rot, todos, ops) => { const sel = el('select', { 'aria-label': rot }, [el('option', { value: '', text: todos }), ...ops.map(([v, t]) => el('option', { value: v, selected: est.filtros[k] === v || null, text: t }))]);
      sel.addEventListener('change', () => { if (sel.value) est.filtros[k] = sel.value; else delete est.filtros[k]; guardado.gravar('pacotes.filtros', JSON.stringify(est.filtros)); est.pagina = 1; carregar(); });
      return el('label', { class: 'pc-sel' }, [el('span', { text: `${rot}:` }), sel, el('span', { class: 'pc-sel-seta', 'aria-hidden': 'true' }, [icone('abaixo', { pequeno: true })])]); };
    const ordemSel = el('label', { class: 'pc-sel pc-ordem' }, [el('span', { text: 'Ordenar por:' }), ordem, el('span', { class: 'pc-sel-seta', 'aria-hidden': 'true' }, [icone('abaixo', { pequeno: true })])]);
    const barra = el('div', { class: 'u-col pc-barras' }, [el('div', { class: 'pc-barra-linha' }, [el('div', { class: 'u-fila pc-abas', role: 'group', 'aria-label': 'Abas' }, [aba('gestao', 'Em gestão', r.contagem.gestao), aba('historico', 'Histórico / Finalizados', r.contagem.historico)]),
      el('div', { class: 'u-fila pc-vistas', role: 'group', 'aria-label': 'Visualização' }, [vista('cards', 'menu', 'Cards'), vista('tabela', 'documento', 'Tabela')])]),
      el('div', { class: 'pc-filtros' }, [el('div', { class: 'u-fila' }, [filtrosBtn, rapido('situacao', 'Situação', 'Todas', Object.entries(SITU).map(([k, [t]]) => [k, t])), rapido('servico', 'Serviço', 'Todos', Object.entries(SERVICOS).map(([k, v]) => [k, v.titulo])),
        rapido('cobranca', 'Pagamento', 'Todos', Object.entries(COBRANCA_NF)), rapido('renovacao', 'Renovação', 'Todas', [['automatica', 'Automática'], ['manual', 'Manual']]),
        rapido('profissionalModo', 'Profissional', 'Todas', Object.entries(MODO_PROF)),
        el('button', { type: 'button', class: 'pc-limpar', on: { click: () => { est.filtros = {}; guardado.gravar('pacotes.filtros', null); est.pagina = 1; carregar(); } } }, [icone('fechar', { pequeno: true }), ' Limpar filtros'])]), ordemSel])]);
    const conteudo = est.aba === 'historico' ? tabelaHistorico(est.itens) : est.vista === 'tabela' ? tabelaPacotes(est.itens, carregar) : cardsPacotes(est.itens, carregar);
    const rodape = est.vista === 'tabela' || est.aba === 'historico'
      ? (r.total ? paginacao({ total: r.total, pagina: est.pagina, limite: 15, rotulo: 'pacotes', aoMudar: (m) => { est.pagina = m.pagina || 1; carregar(); } }) : null)
      : el('div', { class: 'pc-rodape' }, [el('span', { class: 'p-sec', 'aria-live': 'polite', text: `${est.itens.length} de ${r.total} pacotes` }),
        est.itens.length < r.total ? botao('Carregar mais', { aoClicar: () => { est.pagina += 1; carregar(true); } }) : null,
        el('a', { class: 'p-link', href: '#conteudo', text: 'Voltar ao topo' })]);
    const y = window.scrollY;
    trocar(corpo, inds, barra, ativos.length ? el('div', { class: 'cl-ativos' }, ativos) : null, conteudo, rodape);
    if (mais) window.scrollTo(0, y);
    // carregamento progressivo nos cards: carrega mais ao chegar no fim
    const sent = corpo.querySelector('.pc-rodape button');
    if (sent && 'IntersectionObserver' in window) new IntersectionObserver((ents, o) => { if (ents.some((x) => x.isIntersecting)) { o.disconnect(); sent.click(); } }).observe(sent);
  }
  function abrirFiltros() {
    const f = { ...est.filtros };
    const s = (k, rot, ops) => seletor(rot, f[k] || '', ops, (v) => { if (v) f[k] = v; else delete f[k]; });
    const de = el('input', { type: 'date', value: f.de || '', 'aria-label': 'De' }); const ate = el('input', { type: 'date', value: f.ate || '', 'aria-label': 'Até' });
    modal({ titulo: 'Filtros', corpo: el('div', { class: 'u-col' }, [
      s('situacao', 'Situação', Object.entries(SITU).map(([k, [t]]) => [k, t])), s('servico', 'Serviço', Object.entries(SERVICOS).map(([k, v]) => [k, v.titulo])),
      s('carga', 'Carga horária', [['4', '4h'], ['6', '6h'], ['8', '8h'], ['mista', 'Carga mista']]), s('diarias', 'Quantidade de diárias', [2, 3, 4, 5, 6, 8, 10].map((n) => [String(n), `${n} diárias`])),
      s('profissionalModo', 'Profissional', Object.entries(MODO_PROF)), s('cobranca', 'Cobrança/NF', Object.entries(COBRANCA_NF)),
      s('renovacao', 'Renovação', [['automatica', 'Automática'], ['manual', 'Manual'], ...Object.entries(SITUACOES_RENOVACAO)]), s('desconto', 'Desconto especial', [['1', 'Com desconto especial']]),
      s('referencia', 'Período por', [['inicio', 'Início'], ['fim', 'Término']]), el('div', { class: 'u-fila' }, [el('span', { text: 'De' }), de, el('span', { text: 'até' }), ate]),
    ]), botoes: (fechar) => [botao('Limpar', { aoClicar: () => { est.filtros = {}; guardado.gravar('pacotes.filtros', null); fechar(); est.pagina = 1; carregar(); } }),
      botao('Aplicar', { tom: 'primario', aoClicar: () => { if (de.value) f.de = de.value; else delete f.de; if (ate.value) f.ate = ate.value; else delete f.ate; est.filtros = f; guardado.gravar('pacotes.filtros', JSON.stringify(f)); fechar(); est.pagina = 1; carregar(); } })] });
  }
  await carregar();
}
const ROT_FILTRO = { situacao: 'Situação', servico: 'Serviço', carga: 'Carga', diarias: 'Diárias', profissionalModo: 'Profissional', cobranca: 'Cobrança/NF', renovacao: 'Renovação', desconto: 'Desconto', referencia: 'Período por', de: 'De', ate: 'Até' };

function acoesRapidas(j, depois) {
  const pend = j.financeiro.saldoCentavos > 0;
  return [
    pend ? botao('Registrar pagamento', { tom: 'primario', ic: 'cartao', aoClicar: () => registrarPagamento(j, depois) }) : null,
    pend ? botao('Enviar cobrança', { ic: 'enviar', aoClicar: () => enviarCobranca(j, depois) }) : null,
    j.nfDados?.numero ? botao('Ver NF', { ic: 'documento', aoClicar: () => modal({ titulo: `NF nº ${j.nfDados.numero}`, corpo: el('p', { text: `Emitida em ${formatarData(j.nfDados.emitidaEm)}${j.nfDados.enviadaEm ? `, enviada em ${formatarInstante(j.nfDados.enviadaEm)}` : ', envio pendente'}. Valor ${formatarBRL(j.nfDados.valorCentavos || 0)}.` }) }) }) : null,
    j.renovacao.proximo ? el('a', { class: 'btn btn-p btn-secundario', href: irPacote(j.renovacao.proximo.id) }, ['Consultar próximo pacote']) : null,
    el('a', { class: 'btn btn-p btn-secundario', href: irPacote(j.id) }, [icone('olho', { pequeno: true }), ' Ver detalhes']),
  ].filter(Boolean);
}

function cardsPacotes(itens, depois) {
  if (!itens.length) return vazio('Nenhum pacote com esses filtros.');
  return el('div', { class: 'pc-cards' }, itens.map((j) => {
    const f = j.financeiro; const p = j.periodo;
    const parcela = f.parcelas.find((x) => x.status === 'pendente');
    const tom = f.vencidoCentavos > 0 ? 'pc-erro' : j.situacao === 'a_confirmar' ? 'pc-info' : f.saldoCentavos === 0 && f.pagoCentavos > 0 ? 'pc-ok' : f.saldoCentavos > 0 ? 'pc-atencao' : '';
    const linha = (k, v, cls = '') => el('div', { class: `pc-lin ${cls}` }, [el('span', { text: k }), el('b', { text: v })]);
    return el('article', { class: `pc-card ${tom}`, dataset: { pacote: j.id } }, [
      el('header', { class: 'pc-card-cab' }, [el('span', { class: 'pc-card-ic', 'aria-hidden': 'true' }, [icone(ICONE_SERVICO[j.servico] || 'casa')]),
        el('div', {}, [el('h3', {}, [el('a', { href: irPacote(j.id), text: j.cliente.razaoSocial || j.cliente.nome })]), el('p', { class: 'p-sec', text: `${j.codigo} · ${nomeServ(j.servico)} · ${j.imoveis} ${j.imoveis === 1 ? 'imóvel' : 'imóveis'}` }),
          j.cliente.alertas?.length ? alertasCliente(j.cliente.alertas, { soIcone: true }) : null]),
        f.vencidoCentavos > 0 ? el('span', { class: 'selo selo-erro' }, [icone('relogio', { pequeno: true }), ' Em atraso']) : seloSitu(j), menuPacote(j, depois)]),
      el('div', { class: 'pc-card-corpo' }, [
        el('div', { class: 'pc-col' }, [el('b', {}, [icone('calendario', { pequeno: true }), ' Período']), el('span', { text: periodoTxt(p) }),
          el('span', { class: 'p-sec', text: `Carga: ${p.cargaMista ? 'carga mista' : horas(p.cargaMinutos)}` }), progresso(j),
          el('span', {}, [icone('agenda', { pequeno: true }), ` Próxima diária: ${p.restantes === 0 ? '—' : p.proxima ? `${ddmm(p.proxima.data)} (${p.restantes} restantes)` : 'A agendar'}`]),
          el('span', {}, [icone('pessoa', { pequeno: true }), ` Profissional: ${j.profissional.nome || MODO_PROF[j.profissional.modo]}`, j.profissional.modo === 'fixa' ? el('span', { class: 'selo selo-atencao', text: 'Fixa' }) : null])]),
        el('div', { class: 'pc-col' }, [el('b', {}, [icone('carteira', { pequeno: true }), ' Financeiro']), linha('Valor do pacote', formatarBRL(f.totalCentavos)),
          linha('Desconto', f.descontoCentavos ? `${formatarBRL(f.descontoCentavos)}${f.descontoEspecial ? ' (especial)' : ''}` : '—'), linha('Valor pago', formatarBRL(f.pagoCentavos)),
          !f.parcelas.length ? linha('Cobranças', 'após a confirmação') : f.saldoCentavos === 0 ? linha('Saldo', f.quitadoEm ? `Quitado em ${ddmm(f.quitadoEm.slice(0, 10))}` : formatarBRL(0), 'pc-saldo-ok') : linha(f.vencidoCentavos ? 'Vencido' : 'Em aberto', formatarBRL(f.vencidoCentavos || f.saldoCentavos), f.vencidoCentavos ? 'pc-saldo-erro' : 'pc-saldo-aberto'),
          el('span', { class: 'p-sec', text: `Condição: ${CONDICAO[f.condicao] || f.condicao}${parcela ? ` · ${PARCELA[parcela.parcela] || ''} · Vencimento: ${parcela.venceEm ? ddmm(parcela.venceEm) : '—'}` : ''}` })]),
      ]),
      el('div', { class: 'pc-card-rodape' }, [el('span', {}, [icone('ok', { pequeno: true }), el('b', { text: ' Cobrança/NF ' }), el('span', { text: cobrancaTxt(j) })]),
        el('span', {}, [icone('recarregar', { pequeno: true }), el('b', { text: ' Renovação ' }), el('span', { text: renovTxt(j) })])]),
      el('div', { class: 'pc-card-acoes' }, acoesRapidas(j, depois)),
    ]);
  }));
}

/** perfil-4: pacote ativo da cliente em faixa larga (identificação, diárias, profissional, financeiro e faixa de cobrança embaixo). */
function cardPacoteCliente(j, depois) {
  const f = j.financeiro; const p = j.periodo;
  const pct = p.contratadas ? Math.round((p.realizadas / p.contratadas) * 100) : 0;
  const parcela = f.parcelas.find((x) => x.status === 'pendente');
  const num = (rot, v) => el('div', { class: 'pcc-num' }, [el('small', { text: rot }), el('b', { text: String(v) })]);
  const data = (rot, v) => el('div', { class: 'pcc-data' }, [icone('calendario', { pequeno: true }), el('span', {}, [el('small', { text: rot }), el('b', { text: v })])]);
  const val = (rot, v, cls = '') => el('div', { class: `pcc-val ${cls}` }, [el('span', { text: rot }), el('b', { text: v })]);
  const fixa = j.profissional.modo === 'fixa';
  return el('article', { class: 'pcc', dataset: { pacote: j.id } }, [
    el('div', { class: 'pcc-corpo' }, [
      el('div', { class: 'pcc-id' }, [el('span', { class: 'pcc-ic', 'aria-hidden': 'true' }, [icone('pacote')]), el('div', {}, [
        el('small', { text: j.codigo }), el('h4', {}, [el('a', { href: irPacote(j.id), text: `Pacote de ${p.contratadas} ${p.contratadas === 1 ? 'diária' : 'diárias'}` })]),
        el('span', {}, [icone(ICONE_SERVICO[j.servico] || 'casa', { pequeno: true }), ` ${nomeServ(j.servico)}`]),
        el('span', {}, [icone('relogio', { pequeno: true }), ` ${p.cargaMista ? 'Carga mista' : horas(p.cargaMinutos)}`]),
        el('span', { class: 'pcc-cond' }, [icone(f.condicao === 'faturamento' ? 'documento' : 'cartao', { pequeno: true }), ` ${f.condicao === 'duas_etapas' ? 'Parcelado • 2x' : CONDICAO[f.condicao] || f.condicao}`])])]),
      el('div', { class: 'pcc-diarias' }, [el('div', { class: 'pcc-nums' }, [num('Contratadas', p.contratadas), num('Realizadas', p.realizadas), num('Restantes', p.restantes)]),
        el('div', { class: 'pc-barra', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(p.contratadas), 'aria-valuenow': String(p.realizadas), 'aria-label': 'Diárias realizadas' }, [el('span', { style: `width:${pct}%` })]),
        el('span', { class: 'pcc-pct', text: `${pct}% realizado` }),
        el('div', { class: 'pcc-datas' }, [data('Primeira diária', p.inicio ? formatarData(p.inicio) : '—'), data('Próxima diária', p.proxima ? formatarData(p.proxima.data) : '—'), data('Última diária prevista', p.fim ? formatarData(p.fim) : 'A definir')])]),
      el('div', { class: 'pcc-prof' }, [el('span', { class: 'pcc-prof-ic', 'aria-hidden': 'true' }, [icone('pessoa')]), el('div', {}, [el('small', { text: fixa ? 'Profissional fixa' : 'Profissional' }),
        el('b', { text: j.profissional.nome || MODO_PROF[j.profissional.modo] })])]),
      el('div', { class: 'pcc-fin' }, [val('Valor bruto', formatarBRL(f.brutoCentavos ?? f.totalCentavos)), val('Descontos', f.descontoCentavos ? `– ${formatarBRL(f.descontoCentavos)}` : '—', 'pcc-desc'),
        val('Valor total', formatarBRL(f.totalCentavos), 'pcc-total'), val('Pago', formatarBRL(f.pagoCentavos)), val(f.saldoCentavos ? 'Saldo a pagar' : 'Saldo', formatarBRL(f.saldoCentavos))]),
      menuPacote(j, depois),
    ]),
    el('div', { class: 'pcc-faixa' }, [
      el('span', { class: `pcc-parcela ${f.vencidoCentavos ? 'pcc-atraso' : ''}` }, [icone('relogio', { pequeno: true }), el('span', {}, [el('b', { text: parcela ? `${PARCELA[parcela.parcela] || 'Parcela'} · ${f.vencidoCentavos ? 'Em atraso' : 'Em aberto'}` : f.saldoCentavos ? 'Cobrança em aberto' : 'Quitado' }),
        parcela?.venceEm ? el('small', { text: ` Vencimento: ${formatarData(parcela.venceEm)}` }) : null])]),
      el('span', { class: 'pcc-envio' }, [icone('ok', { pequeno: true }), el('span', { text: cobrancaTxt(j) })]),
      el('span', { class: 'pcc-acoes' }, acoesRapidas(j, depois)),
    ]),
  ]);
}

function menuPacote(j, depois) {
  const f = j.financeiro;
  return menuAcoes(`Pacote ${j.codigo}`, [
    ['Ver detalhes', () => { location.href = irPacote(j.id); }],
    f.saldoCentavos ? ['Registrar pagamento', () => registrarPagamento(j, depois)] : null,
    f.saldoCentavos ? ['Enviar cobrança', () => enviarCobranca(j, depois)] : null,
    j.renovacao.proximo ? ['Consultar próximo pacote', () => { location.href = irPacote(j.renovacao.proximo.id); }] : null,
  ]);
}

function tabelaPacotes(itens, depois) {
  const linhas = itens.map((j) => {
    const f = j.financeiro; const p = j.periodo;
    return el('tr', { class: 'p-lin', dataset: { pacote: j.id } }, [
      // rodada 30/11 (layout fiel à pacotes-2-tabela.png): imóveis embaixo do cliente; "N de M (x%)" com barra; Financeiro numa coluna só
      el('td', {}, [el('a', { class: 'cl-nome', href: irPacote(j.id), text: j.cliente.razaoSocial || j.cliente.nome }), el('small', { class: 'cl-ident p-sec', text: `${j.codigo} · ${nomeServ(j.servico)}` }),
        el('small', { class: 'cl-ident p-sec', text: `${j.imoveis} ${j.imoveis === 1 ? 'imóvel' : 'imóveis'}` })]),
      el('td', {}, [el('span', { text: periodoTxt(p) }), el('small', { class: 'cl-ident p-sec', text: p.restantes ? (p.proxima ? `Próxima: ${ddmm(p.proxima.data)}` : 'A agendar') : 'Todas realizadas' })]),
      el('td', {}, [el('span', { text: `${p.realizadas} de ${p.contratadas} (${p.contratadas ? Math.round((p.realizadas / p.contratadas) * 100) : 0}%)` }), progresso(j)]),
      el('td', { text: j.profissional.nome || MODO_PROF[j.profissional.modo] }),
      el('td', {}, [el('b', { text: formatarBRL(f.totalCentavos) }), el('small', { class: 'cl-ident p-sec', text: `Pago: ${formatarBRL(f.pagoCentavos)}` }), f.vencidoCentavos ? el('span', { class: 'selo selo-erro', text: `Vencido ${formatarBRL(f.vencidoCentavos)}` }) : f.saldoCentavos ? el('span', { class: 'selo selo-atencao', text: `Aberto ${formatarBRL(f.saldoCentavos)}` }) : el('span', { class: 'selo selo-sucesso', text: 'Quitado' })]),
      el('td', { text: cobrancaTxt(j) }),
      el('td', { text: renovTxt(j) }),
      // pacotes-2: ações diretas na linha (reenviar/enviar cobrança, registrar pagamento), ver e "..."
      el('td', {}, [el('span', { class: 'u-fila pc-acoes-linha' }, [
        f.saldoCentavos ? botao('Enviar cobrança', { ic: 'enviar', soIcone: true, rotulo: `Enviar cobrança: ${j.codigo}`, aoClicar: () => enviarCobranca(j, depois) }) : null,
        f.saldoCentavos ? botao('Registrar pagamento', { ic: 'cartao', soIcone: true, rotulo: `Registrar pagamento: ${j.codigo}`, aoClicar: () => registrarPagamento(j, depois) }) : null,
        el('a', { class: 'btn btn-p btn-secundario btn-icone', href: irPacote(j.id), 'aria-label': `Ver detalhes: ${j.codigo}`, title: 'Ver detalhes' }, [icone('olho', { pequeno: true })]),
        menuPacote(j, depois)])]),
    ]);
  });
  return tabela(['Cliente/Pacote', 'Período', 'Atendimentos', 'Profissional', 'Financeiro', 'Cobrança/NF', 'Renovação', 'Ações'], linhas, { rotulo: 'Pacotes', vazioTexto: 'Nenhum pacote com esses filtros.' });
}

function tabelaHistorico(itens) {
  const linhas = itens.map((j) => el('tr', { class: 'p-lin', dataset: { pacote: j.id } }, [
    el('td', { text: j.cliente.razaoSocial || j.cliente.nome }), el('td', {}, [el('a', { href: irPacote(j.id), text: j.codigo })]), el('td', { text: periodoTxt(j.periodo) }),
    el('td', { text: `${j.periodo.realizadas}/${j.periodo.contratadas}` }), el('td', { class: 'p-num', text: formatarBRL(j.financeiro.totalCentavos) }),
    el('td', { text: j.financeiro.saldoCentavos ? 'Em aberto' : 'Quitado' }), el('td', { text: (SITU[j.situacao] || ['—'])[0] }),
    el('td', { text: j.periodo.fim ? formatarData(j.periodo.fim) : '—' }), el('td', {}, [el('a', { class: 'btn btn-p btn-secundario', href: irPacote(j.id) }, ['Ver detalhes'])]),
  ]));
  return tabela(['Cliente', 'Pacote', 'Período', 'Utilização', 'Valor total', 'Situação financeira', 'Situação operacional', 'Encerramento', 'Ações'], linhas, { rotulo: 'Histórico de pacotes', vazioTexto: 'Nenhum pacote encerrado.' });
}

// ======================================================================= página individual (03)
export async function paginaPacote(alvo, id, ctx) {
  trocar(alvo, esqueleto(8));
  let j;
  try { j = await api.pacoteDetalhe(id); } catch (e) { trocar(alvo, erroBloco(e, () => paginaPacote(alvo, id, ctx))); return; }
  const recarregar = () => paginaPacote(alvo, id, ctx);
  const admin = ctx.sessao?.papel === 'prime_admin';
  const f = j.financeiro; const p = j.periodo;
  const sec = (titulo, ic, conteudo, acao) => el('section', { class: 'pc-sec', 'aria-label': titulo }, [el('div', { class: 'pc-sec-cab' }, [el('h2', {}, [icone(ic), ` ${titulo}`]), acao || null]), ...[].concat(conteudo)]);
  const ident = el('header', { class: 'pc-ident' }, [
    el('a', { class: 'p-icone-btn', href: url('painel/', { tela: 'pacotes' }), 'aria-label': 'Voltar para Pacotes' }, [icone('voltar')]),
    el('span', { class: 'pc-card-ic', 'aria-hidden': 'true' }, [icone(ICONE_SERVICO[j.servico] || 'casa')]),
    el('div', {}, [el('h1', { class: 'pc-titulo', text: j.cliente.razaoSocial || j.cliente.nome }), el('p', { class: 'p-sec', text: `${j.codigo} · ${nomeServ(j.servico)} · ${j.imoveis} ${j.imoveis === 1 ? 'imóvel' : 'imóveis'}` }),
      el('a', { class: 'p-link', href: url('painel/', { tela: 'clientes', cliente: j.cliente.id, sec: 'pacotes' }), text: 'Perfil da cliente' })]),
    f.vencidoCentavos ? el('span', { class: 'selo selo-erro', text: 'Em atraso' }) : seloSitu(j),
  ]);
  // período e financeiro
  const per = el('div', { class: 'pc-dupla' }, [
    el('div', { class: 'u-col' }, [el('b', { class: 'pc-grande', text: periodoTxt(p) }), el('span', { text: `${p.contratadas} diárias · ${p.cargaMista ? 'carga mista' : horas(p.cargaMinutos)}` }),
      el('span', { text: `${p.realizadas} realizadas · ${p.restantes} restantes` }), progresso(j),
      // item 8 (complemento 1): validade de 31 dias (configurável) a partir da primeira diária, com prorrogação autorizada
      linhaValidade(j, admin, recarregar),
      el('span', {}, [icone('pessoa', { pequeno: true }), ` Profissional: ${j.profissional.nome || MODO_PROF[j.profissional.modo]}`, j.profissional.modo === 'fixa' ? el('span', { class: 'selo selo-atencao', text: 'Fixa' }) : null])]),
    el('div', { class: 'u-col' }, [
      el('div', { class: 'pc-lin' }, [el('span', { text: 'Valor bruto' }), el('b', { text: formatarBRL(f.brutoCentavos) })]),
      el('button', { type: 'button', class: 'pc-lin pc-lin-btn', title: 'Composição do desconto', on: { click: () => modal({ titulo: 'Composição do desconto', corpo: el('div', { class: 'u-col' }, [
        el('p', { text: `Desconto total: ${formatarBRL(f.descontoCentavos)}. Desconto do pacote pela quantidade de diárias (uma vez sobre o total)${f.descontoEspecial ? ', mais a condição especial da cliente' : ''}${j.condicaoComercial ? ` (${j.condicaoComercial.tipo === 'percentual' ? `${j.condicaoComercial.valor}%` : formatarBRL(j.condicaoComercial.valor)})` : ''}.` }),
        el('p', { class: 'p-sec', text: 'Na lista de diárias, o valor de cada uma é o líquido proporcional, só informativo: a cobrança é do pacote.' })]) }) } }, [el('span', { text: 'Desconto' }), el('b', { text: f.descontoCentavos ? `- ${formatarBRL(f.descontoCentavos)}` : '—' })]),
      el('div', { class: 'pc-lin' }, [el('span', { text: 'Valor total' }), el('b', { text: formatarBRL(f.totalCentavos) })]),
      el('div', { class: 'pc-lin' }, [el('span', { text: 'Pago' }), el('b', { text: formatarBRL(f.pagoCentavos) })]),
      el('div', { class: `pc-lin ${f.vencidoCentavos ? 'pc-saldo-erro' : f.saldoCentavos ? 'pc-saldo-aberto' : 'pc-saldo-ok'}` }, [el('span', { text: f.vencidoCentavos ? 'Vencido' : f.saldoCentavos ? 'Em aberto' : 'Quitado' }), el('b', { text: formatarBRL(f.vencidoCentavos || f.saldoCentavos) })]),
      el('span', { class: 'p-sec', text: `Condição: ${CONDICAO[f.condicao] || f.condicao}` })]),
  ]);
  // programação das diárias (5.1) e conferência (5.2)
  const texto = programacaoTexto(j.diarias);
  const versao = fnv(texto);
  const conf = j.conferencia || {};
  const desatualizada = conf.versao && conf.versao !== versao;
  const linhas = j.diarias.map((d) => el('tr', { class: 'p-lin', dataset: { diaria: d.id, status: d.status } }, [
    el('td', { text: `${formatarData(d.data).slice(0, 5)} • ${dow(d.data)}.` }), el('td', { text: d.horaInicio ? d.horaInicio.slice(0, 5) : 'A definir' }), el('td', { text: horas(d.duracaoMinutos) }),
    el('td', {}, [el('button', { type: 'button', class: 'p-link', text: [d.endereco?.logradouro, d.endereco?.bairro].filter(Boolean).join(' - ') || '—', on: { click: () => modal({ titulo: d.endereco?.apelido || 'Endereço', corpo: el('p', { text: [[d.endereco?.logradouro, d.endereco?.numero].filter(Boolean).join(', '), d.endereco?.complemento, d.endereco?.bairro, [d.endereco?.cidade, d.endereco?.uf].filter(Boolean).join('/'), d.endereco?.cep].filter(Boolean).join(' - ') }) }) } })]),
    el('td', { text: d.profissional || 'A definir' }),
    el('td', {}, [el('span', { class: `selo ${['finalizado', 'avaliado'].includes(d.status) ? 'selo-sucesso' : d.status === 'cancelado' ? 'selo-erro' : 'selo-info'}`, text: STATUS_AT[d.status] || d.status }), d.dataOriginal ? el('small', { class: 'cl-ident p-sec', text: `Remarcada de ${ddmm(d.dataOriginal)}` }) : null]),
    el('td', {}, [menuAcoes(`Diária de ${formatarData(d.data)}`, [['Abrir na Agenda e Escala', () => { location.href = url('painel/', { tela: 'agenda', data: d.data, atendimento: d.id }); }],
      // item 10: marcação do adicional de alimentação na diária (só 6h e 8h)
      [360, 480].includes(d.duracaoMinutos) && d.status !== 'cancelado' ? [d.adicionalAlimentacao ? 'Tirar adicional de alimentação' : 'Marcar adicional de alimentação',
        () => executarAcao(null, () => api.marcarAdicionalAlimentacao('diaria', d.id, d.adicionalAlimentacao ? null : true), { sucesso: 'Diária atualizada.', aoSucesso: recarregar })] : null])]),
  ]));
  const primeiraData = j.diarias.filter((d) => d.status !== 'cancelado').map((d) => d.data).sort()[0];
  const prog = sec('Programação das diárias', 'calendario', [
    tabela(['Data', 'Horário', 'Carga', 'Endereço (para conferência com o cliente)', 'Profissional', 'Status', 'Ações'], linhas, { rotulo: 'Diárias do pacote', vazioTexto: 'Nenhuma diária.' }),
    desatualizada ? el('p', { class: 'alerta alerta-aviso', text: 'A programação mudou depois do último envio para conferência. Há uma versão atualizada para enviar.' }) : null,
    conf.enviadaEm && !desatualizada ? el('p', { class: 'p-sec', text: `Enviada para conferência em ${formatarInstante(conf.enviadaEm)} (${conf.canal}). O envio não é confirmação da cliente.` }) : null,
    el('div', { class: 'u-fila pc-acoes-fim' }, [
      botao('Copiar programação', { ic: 'copiar', aoClicar: async () => { await copiar(texto); } }),
      botao('Enviar para conferência (cliente)', { tom: 'primario', ic: 'enviar', aoClicar: () => previaConferencia(j, texto, versao, recarregar) }),
    ]),
  ], primeiraData ? el('a', { class: 'btn btn-p btn-secundario', href: url('painel/', { tela: 'agenda', data: primeiraData }) }, [icone('editar', { pequeno: true }), ' Gerenciar datas']) : null);
  // faturamento/NF, contador e cobrança
  const contador = dadosContador({ cliente: { nome: j.clienteDados.nome, razaoSocial: j.clienteDados.razaoSocial, documento: j.clienteDados.documento }, enderecoFiscal: j.enderecoFiscal, diarias: j.diarias, totalLiquidoCentavos: f.totalCentavos, hoje: ctx.hoje });
  const nfD = j.nfDados || {};
  const fat = sec('Faturamento/NF', 'documento', [
    el('p', { class: 'p-sec', text: j.nf ? COBRANCA_NF[j.nf] + (nfD.numero ? `: nº ${nfD.numero}, emitida em ${formatarData(nfD.emitidaEm)}${nfD.enviadaEm ? `, enviada em ${formatarInstante(nfD.enviadaEm)}` : ''}` : '') : 'Este pacote não é faturado via NF.' }),
    j.nf ? el('div', { class: 'u-col' }, [el('b', { text: 'Arquivo da NF' }), blocoAnexos({ contexto: 'nf', refId: j.id, aceita: 'ambos', rotulo: 'Anexar arquivo da NF (PDF ou imagem)', max: 3 })]) : null,
    el('div', { class: 'pc-contador' }, [el('div', { class: 'u-entre' }, [el('b', { text: 'Dados para o contador' }), botao('Copiar', { ic: 'copiar', aoClicar: async () => { await copiar(contador); } })]), el('pre', { class: 'pc-pre', text: contador })]),
    el('div', { class: 'u-fila pc-acoes-fim' }, [
      botao('Encaminhar ao contador', { ic: 'enviar', aoClicar: () => registrarEnvio('Encaminhar ao contador', (canal) => acaoPacote(j.id, { acao: 'encaminhar_contador', canal }), recarregar) }),
      botao('Registrar NF', { tom: 'primario', ic: 'documento', aoClicar: () => registrarNf(j, recarregar) }),
      nfD.numero && !nfD.enviadaEm ? botao('Registrar envio da NF', { ic: 'enviar', aoClicar: () => registrarEnvio(`Enviar NF nº ${nfD.numero}`, (canal) => acaoPacote(j.id, { acao: 'registrar_envio_nf', canal }), recarregar) }) : null,
    ]),
  ]);
  const parcelas = f.parcelas.map((g) => el('li', { class: 'pc-parcela', dataset: { pagamento: g.id } }, [
    el('div', {}, [el('b', { text: `${PARCELA[g.parcela] || g.parcela}: ${formatarBRL(g.valorCentavos)}` }), el('span', { class: 'p-sec', text: ` · vencimento ${g.venceEm ? formatarData(g.venceEm) : '—'}` }),
      g.grupo ? el('span', { class: `selo pc-grupo ${g.grupo === 'atraso' ? 'selo-erro' : g.grupo === 'a_enviar' ? 'selo-atencao' : 'selo-info'}`, dataset: { grupo: g.grupo }, text: GRUPOS_COBRANCA[g.grupo] }) : null,
      g.recebidoCentavos ? el('span', { class: 'p-sec', text: ` · recebido ${formatarBRL(g.recebidoCentavos)}, saldo ${formatarBRL(g.saldoCentavos)}` }) : null,
      el('small', { class: 'cl-ident p-sec', text: g.status === 'confirmado' ? `Pago em ${g.confirmadoEm ? formatarInstante(g.confirmadoEm) : '—'}` : g.status === 'informado_pelo_cliente' ? 'Cliente informou pagamento: conferir' : g.enviadoEm ? `Cobrança enviada em ${formatarInstante(g.enviadoEm)}` : g.envioEm ? `Envio programado para ${formatarData(g.envioEm)}` : g.status === 'pendente' ? 'Cobrança ainda não enviada' : g.status })]),
    g.status === 'pendente' ? menuAcoes(`Cobrança ${PARCELA[g.parcela] || ''}`, [
      g.brcode ? ['Copiar Pix', () => { copiar(g.brcode); }] : null,
      ['Registrar pagamento', () => registrarPagamento({ ...j, financeiro: { ...f, parcelas: [g] } }, recarregar)],
      ['Enviar cobrança', () => enviarCobranca({ ...j, financeiro: { ...f, parcelas: [g] } }, recarregar)],
      ['Programar envio', () => programarEnvio(j, g, recarregar)],
      admin ? ['Alterar vencimento', () => alterarVencimento(j, g, recarregar)] : null,
    ]) : g.status === 'informado_pelo_cliente' ? botao('Confirmar recebimento', { aoClicar: () => registrarPagamento({ ...j, financeiro: { ...f, parcelas: [g] } }, recarregar) }) : null,
  ]));
  const aguardaNf = f.condicao === 'faturamento' && !nfD.numero;
  const cob = sec('Cobrança', 'carteira', [f.parcelas.length ? el('ul', { class: 'p-lista' }, parcelas) : vazio('As cobranças aparecem quando a disponibilidade for confirmada.'),
    // pacotes-3: Registrar pagamento e Enviar cobrança à vista (enviar fica indisponível até a NF, quando faturado)
    f.saldoCentavos > 0 ? el('div', { class: 'u-fila pc-acoes-fim' }, [botao('Registrar pagamento', { ic: 'cartao', aoClicar: () => registrarPagamento(j, recarregar) }),
      aguardaNf ? el('button', { type: 'button', class: 'btn btn-p btn-secundario', disabled: true, title: 'Disponível após a emissão da NF.' }, [icone('enviar', { pequeno: true }), ' Enviar cobrança'])
        : botao('Enviar cobrança', { ic: 'enviar', aoClicar: () => enviarCobranca(j, recarregar) })]) : null,
    f.condicao === 'faturamento' && !nfD.numero ? el('p', { class: 'p-sec', text: 'Envio da cobrança disponível depois da emissão da NF.' }) : null]);
  // renovação (09)
  const r = j.renovacao;
  const ren = sec('Renovação', 'recarregar', r.proximo ? [
    el('p', { text: `${r.modo === 'automatica' ? 'Automática' : 'Manual'} · Renovado` }),
    el('p', { class: 'p-sec', text: `${r.proximo.codigo}: ${r.proximo.diarias} diárias, ${ddmm(r.proximo.inicio)} a ${r.proximo.fim ? formatarData(r.proximo.fim) : '—'}` }),
    el('a', { class: 'btn btn-p btn-secundario', href: irPacote(r.proximo.id) }, [`Consultar próximo pacote (${r.proximo.codigo})`]),
  ] : renovacaoBloco(j, recarregar));
  const recentes = j.eventos.slice(0, 3);
  const histCab = el('div', { class: 'pc-hist-resumo', dataset: { histResumo: '' } }, [
    el('p', { class: 'p-sec', text: 'Principais ações e tratativas.' }),
    recentes.length ? el('ul', { class: 'pc-hist-recentes' }, recentes.map((e) => el('li', { text: `${formatarData(String(e.em).slice(0, 10)).slice(0, 5)} – ${ROT_EVENTO[e.tipo] || e.tipo}` }))) : null]);
  const hist = el('details', { class: 'pc-hist' }, [el('summary', {}, [icone('historico'), ' Histórico do pacote', el('span', { class: 'pc-hist-ver', text: 'Ver histórico completo' })]),
    j.eventos.length || j.historicoPedido.length ? el('ul', { class: 'p-lista' }, [
      ...j.eventos.map((e) => el('li', {}, [el('b', { text: `${formatarInstante(e.em)} · ${ROT_EVENTO[e.tipo] || e.tipo}` }), el('span', { class: 'p-sec', text: ` ${[e.dados?.canal, e.dados?.numero ? `NF ${e.dados.numero}` : null, e.dados?.codigo, e.dados?.motivo].filter(Boolean).join(' · ')} · ${e.porNome || 'Equipe'} (${e.origem})` })])),
      ...j.historicoPedido.slice().reverse().map((h) => el('li', {}, [el('b', { text: `${h.em ? formatarInstante(h.em) : '—'} · ${h.evento || h.para}` }), el('span', { class: 'p-sec', text: ` ${h.ator || ''}` })])),
    ]) : vazio('Nada registrado ainda.')]);
  const [colPeriodo, colFinanceiro] = [...per.children]; // pega as duas colunas antes de mover (cada uma vira um cartão)
  trocar(alvo, el('p', { class: 'pf-trilha' }, [el('a', { class: 'p-link', href: url('painel/', { tela: 'pacotes' }), text: 'Pacotes' }), ' › Detalhes do pacote']),
    el('div', { class: 'p-bloco p-bloco-solto pc-pagina' }, [ident, el('div', { class: 'pc-dupla pc-periodo-fin' }, [sec('Período do pacote', 'calendario', colPeriodo), sec('Financeiro', 'carteira', colFinanceiro)]), prog, el('div', { class: 'pc-dupla' }, [fat, el('div', { class: 'u-col' }, [cob, ren])]), el('div', { class: 'pc-sec pc-hist-bloco' }, [hist, histCab])]));
}
const ROT_EVENTO = { validade_prorrogada: 'Validade prorrogada', cobranca_enviada: 'Cobrança enviada', cobranca_programada: 'Envio de cobrança programado', vencimento_alterado: 'Vencimento alterado', conferencia_enviada: 'Programação enviada para conferência',
  contador_encaminhado: 'Dados encaminhados ao contador', nf_registrada: 'NF registrada', nf_enviada: 'NF enviada', renovacao: 'Renovação atualizada', renovado: 'Pacote renovado', criado_por_renovacao: 'Criado por renovação', renovacao_falhou: 'Renovação automática não gerada' };

function previaConferencia(j, texto, versao, depois) {
  const tel = String(j.clienteDados.telefone || '').replace(/\D/g, '');
  modal({ titulo: 'Enviar para conferência', corpo: el('div', { class: 'u-col' }, [el('pre', { class: 'pc-pre', text: texto })]),
    botoes: (fechar) => [botao('Copiar mensagem', { ic: 'copiar', aoClicar: async () => { await copiar(texto); } }),
      tel ? el('a', { class: 'btn btn-p btn-secundario', href: `https://wa.me/55${tel}?text=${encodeURIComponent(texto)}`, target: '_blank', rel: 'noopener' }, ['Abrir WhatsApp']) : null,
      botao('Registrar envio', { tom: 'primario', aoClicar: () => { fechar(); registrarEnvio('Registrar envio da programação', (canal) => acaoPacote(j.id, { acao: 'registrar_envio_conferencia', versao, canal }), depois); } })].filter(Boolean) });
}
function registrarNf(j, depois) {
  const num = el('input', { maxlength: '30', autocomplete: 'off' }); const em = el('input', { type: 'date' }); const comp = el('input', { type: 'month' });
  const val = el('input', { inputmode: 'decimal', value: (j.financeiro.totalCentavos / 100).toFixed(2).replace('.', ',') }); const obs = el('textarea', { rows: '2', maxlength: '500' });
  const erro = el('p', { class: 'p-erro', role: 'alert', hidden: true });
  const c = (r, i) => el('label', { class: 'campo' }, [el('span', { class: 'campo-rotulo', text: r }), i]);
  modal({ titulo: `Registrar NF: ${j.codigo}`, corpo: el('div', { class: 'u-col' }, [c('Número', num), c('Data de emissão', em), c('Competência fiscal (quando aplicável)', comp), c('Valor', val), c('Observações', obs),
    el('p', { class: 'p-sec', text: 'O envio da NF não significa pagamento recebido.' }), erro]),
  botoes: (fechar) => [botao('Cancelar', { aoClicar: () => fechar() }), botao('Registrar NF', { tom: 'primario', aoClicar: async () => {
    try { await acaoPacote(j.id, { acao: 'registrar_nf', numero: num.value, emitidaEm: em.value, competencia: comp.value, valorCentavos: Math.round(Number(val.value.replace(/\./g, '').replace(',', '.')) * 100) || null, obs: obs.value }); fechar(); depois(); } catch (e) { erro.textContent = mensagemErro(e); erro.hidden = false; }
  } })] });
}
function programarEnvio(j, g, depois) {
  const d = el('input', { type: 'date' }); const erro = el('p', { class: 'p-erro', role: 'alert', hidden: true });
  modal({ titulo: 'Programar envio da cobrança', corpo: el('div', { class: 'u-col' }, [el('label', { class: 'campo' }, [el('span', { class: 'campo-rotulo', text: 'Data do envio' }), d]), el('p', { class: 'p-sec', text: 'O vencimento não muda.' }), erro]),
    botoes: (fechar) => [botao('Cancelar', { aoClicar: () => fechar() }), botao('Programar', { tom: 'primario', aoClicar: async () => { try { await acaoPacote(j.id, { acao: 'programar_cobranca', pagamentoId: g.id, data: d.value }); fechar(); depois(); } catch (e) { erro.textContent = mensagemErro(e); erro.hidden = false; } } })] });
}
function linhaValidade(j, admin, depois) {
  const v = j.validade;
  if (!v || !v.ate) return el('span', { class: 'p-sec', dataset: { validade: '' }, text: 'Validade: começa na primeira diária agendada' });
  return el('span', { class: 'u-fila', dataset: { validade: v.ate } }, [
    icone('calendario', { pequeno: true }),
    el('span', { text: ` Validade até ${formatarData(v.ate)}${v.prorrogadaAte ? ' (prorrogada)' : ` (${v.dias} dias corridos da primeira diária, ${formatarData(v.inicio)})`}` }),
    v.foraDaValidade ? el('span', { class: 'selo selo-erro', text: `${v.foraDaValidade} ${v.foraDaValidade === 1 ? 'diária fora' : 'diárias fora'} da validade` }) : null,
    admin ? botao('Prorrogar validade', { ic: 'calendario', aoClicar: () => prorrogarValidade(j, depois) }) : null,
  ]);
}
function prorrogarValidade(j, depois) {
  const d = el('input', { type: 'date', id: 'pv-validade-ate' }); const m = el('input', { maxlength: '300', id: 'pv-validade-motivo' }); const erro = el('p', { class: 'p-erro', role: 'alert', hidden: true });
  const c = (r, i) => el('label', { class: 'campo' }, [el('span', { class: 'campo-rotulo', text: r }), i]);
  modal({ titulo: 'Prorrogar validade do pacote', corpo: el('div', { class: 'u-col' }, [el('p', { text: `Validade atual: até ${formatarData(j.validade.ate)}. A prorrogação fica no histórico do pacote.` }), c('Nova data de validade', d), c('Motivo', m), erro]),
    botoes: (fechar) => [botao('Cancelar', { aoClicar: () => fechar() }), botao('Prorrogar', { tom: 'primario', aoClicar: async () => {
      try { await acaoPacote(j.id, { acao: 'prorrogar_validade', ate: d.value, motivo: m.value }); fechar(); depois?.(); } catch (e) { erro.textContent = mensagemErro(e); erro.hidden = false; }
    } })] });
}
function alterarVencimento(j, g, depois) {
  const d = el('input', { type: 'date', value: g.venceEm || '' }); const m = el('input', { maxlength: '300' }); const erro = el('p', { class: 'p-erro', role: 'alert', hidden: true });
  modal({ titulo: 'Alterar vencimento', corpo: el('div', { class: 'u-col' }, [el('label', { class: 'campo' }, [el('span', { class: 'campo-rotulo', text: 'Novo vencimento' }), d]), el('label', { class: 'campo' }, [el('span', { class: 'campo-rotulo', text: 'Motivo' }), m]), erro]),
    botoes: (fechar) => [botao('Cancelar', { aoClicar: () => fechar() }), botao('Alterar', { tom: 'primario', aoClicar: async () => { try { await acaoPacote(j.id, { acao: 'alterar_vencimento', pagamentoId: g.id, data: d.value, motivo: m.value }); fechar(); depois(); } catch (e) { erro.textContent = mensagemErro(e); erro.hidden = false; } } })] });
}
function renovacaoBloco(j, depois) {
  const r = j.renovacao;
  const ult = j.diarias.filter((d) => d.status !== 'cancelado').map((d) => d.data).sort().at(-1);
  const [a, m] = (ult || new Date().toISOString().slice(0, 10)).split('-').map(Number);
  const ciclo = proximoCiclo(a, m);
  const sugestao = datasRecorrencia(modeloRecorrencia(j.diarias), ciclo.ano, ciclo.mes, { frequencia: j.frequencia || 'semanal' });
  const modo = seletor('Modo', r.modo, [['manual', 'Manual'], ['automatica', 'Automática']], (v) => { if (v) executarAcao(null, () => acaoPacote(j.id, { acao: 'renovacao', modo: v }), { sucesso: 'Modo de renovação salvo.', aoSucesso: depois }); });
  const situ = seletor('Situação', r.situacao || '', Object.entries(SITUACOES_RENOVACAO).filter(([k]) => k !== 'renovado'), (v) => { if (v) executarAcao(null, () => acaoPacote(j.id, { acao: 'renovacao', situacao: v }), { sucesso: 'Situação da renovação salva.', aoSucesso: depois }); });
  const prev = programacaoTexto(sugestao.map((x) => ({ ...x, endereco: j.diarias.find((d) => d.enderecoId === x.enderecoId)?.endereco })));
  return [
    el('div', { class: 'u-fila' }, [modo, situ]),
    r.obs ? el('p', { class: 'alerta alerta-aviso', text: r.obs }) : null,
    el('p', { class: 'p-sec', text: `Próximo ciclo: ${String(ciclo.mes).padStart(2, '0')}/${ciclo.ano} · ${sugestao.length} diárias sugeridas pela recorrência (${j.frequencia || 'semanal'}): ${sugestao.map((x) => ddmm(x.data)).join(', ') || 'nenhuma'}` }),
    el('div', { class: 'u-fila pc-acoes-fim' }, [
      botao('Confirmar datas com cliente', { ic: 'enviar', aoClicar: () => modal({ titulo: 'Confirmar datas com a cliente', corpo: el('pre', { class: 'pc-pre', text: prev || 'Sem sugestão de datas.' }),
        botoes: (fechar) => [botao('Copiar mensagem', { ic: 'copiar', aoClicar: async () => { await copiar(prev); } }), botao('Registrar envio', { tom: 'primario', aoClicar: () => { fechar(); registrarEnvio('Registrar envio da confirmação de datas', (canal) => acaoPacote(j.id, { acao: 'renovacao', situacao: 'aguardando', canal }), depois); } })] }) }),
      botao('Gerar novo pacote', { tom: 'primario', aoClicar: async () => {
        const ok = await confirmar({ titulo: 'Gerar o próximo pacote', texto: `Cria uma solicitação nova com ${sugestao.length} diárias (${sugestao.map((x) => ddmm(x.data)).join(', ')}), pelo preço e descontos vigentes. A equipe confirma a disponibilidade como qualquer solicitação; nada é cobrado agora.`, rotuloConfirmar: 'Gerar solicitação do próximo pacote' });
        if (!ok) return;
        await executarAcao(null, (k) => api.gerarRenovacao(j.id, { datas: sugestao.map((x) => ({ data: x.data, horaInicio: x.horaInicio, duracaoMinutos: x.duracaoMinutos, enderecoId: x.enderecoId })) }, { chave: k }),
          { sucesso: 'Próximo pacote gerado.', aoSucesso: (n) => { location.href = irPacote(n.id); } });
      } }),
    ]),
  ];
}

/** Aba Pacotes do perfil da cliente (clientes 10): os mesmos registros, em cartões compactos. */
export async function pacotesDaCliente(alvo, clienteId) {
  trocar(alvo, esqueleto(4));
  let r;
  try { r = await api.pacotesLista({ cliente: clienteId, aba: 'todas', tamanho: 50 }); } catch (e) { trocar(alvo, erroBloco(e, () => pacotesDaCliente(alvo, clienteId))); return; }
  const ativos = r.itens.filter((j) => j.emGestao); const outros = r.itens.filter((j) => !j.emGestao);
  trocar(alvo, el('section', { class: 'p-bloco p-bloco-solto' }, [
    // perfil-4: "Pacotes da Cliente", pacotes ativos em faixas largas e os encerrados numa tabela aberta
    el('div', { class: 'u-entre' }, [el('h2', {}, [icone('pacote'), ' Pacotes da Cliente']), el('a', { class: 'btn btn-p btn-secundario pcc-novo', href: url('painel/', { tela: 'clientes', cliente: clienteId, sec: 'agendar' }) }, [icone('mais_sinal', { pequeno: true }), ' Novo pacote'])]),
    el('h3', { class: 'pcc-tit' }, [icone('pacote', { pequeno: true }), ` Pacotes Ativos (${ativos.length})`]), ativos.length ? el('div', { class: 'pcc-lista' }, ativos.map((j) => cardPacoteCliente(j, () => pacotesDaCliente(alvo, clienteId)))) : vazio('Nenhum pacote ativo.'),
    outros.length ? el('details', { class: 'pcc-enc', open: true }, [el('summary', {}, [icone('pacote', { pequeno: true }), ` Pacotes Encerrados (${outros.length})`]), tabelaHistorico(outros)]) : null,
  ]));
}
