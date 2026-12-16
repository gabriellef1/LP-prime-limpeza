// Módulo Clientes no painel (spec-modulo-clientes.md, seções 02, 03, 04 e 14): abas Clientes, Recuperação e Pedidos de
// dados (LGPD). Reaproveita os componentes e a pele do painel (indicadores da Agenda e Escala, tabela, selo, busca, painel
// lateral, modal). Conteúdo vindo de pessoas sempre como texto (el/text). Nada de dado pessoal na URL.
import { el, trocar } from '../dom.js';
import { url } from '../../config/app.js';
import { api } from '../../services/api.js';
import { executarAcao, mensagemErro } from '../acoes.js';
import { selo } from '../comum.js';
import { formatarData, formatarInstante } from '../../domain/calendario.js';
import { SERVICOS_AGENDAMENTO as SERVICOS } from '../../config/agendamento.js';
import { SITUACOES_RECUPERACAO, TIPOS_ALERTA, NOMES_ETAPA, progressoEtapa } from '../../domain/clientes.js';
import { icone, ICONE_SERVICO } from './icones.js';
import { botao, zap, esqueleto, vazio, modal, painelLateral, erroBloco, guardado } from './componentes.js';

const dig = (t) => String(t || '').replace(/\D/g, '');
const tel = (t) => { const d = dig(t); return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : t || ''; };
const iniciais = (n) => String(n || '').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase();
const ha = (iso, agora = Date.now()) => { const d = Math.floor((agora - Date.parse(iso)) / 86400000); return d <= 0 ? 'Hoje' : d === 1 ? 'Há 1 dia' : `Há ${d} dias`; };
const pct = (a, b) => (b > 0 ? Math.round(((a - b) / b) * 100) : null);
const IC_ALERTA = { atencao: 'aviso', ocorrencia_grave: 'alerta', nao_prospectar: 'calendario_x' };
const TOM_ALERTA = { atencao: 'aviso', ocorrencia_grave: 'erro', nao_prospectar: 'neutro' };
// clientes-2: ícone de cada etapa e de cada situação (selo em pílula com ícone)
const IC_ETAPA = { servico: 'pacote', identificacao: 'pessoa', cadastro: 'documento', endereco: 'local', local: 'casa', modalidade: 'pacote', datas: 'calendario', configuracao: 'calendario_ok', revisao: 'documento' };
const IC_SIT = { em_preenchimento: 'editar', disponivel: 'relogio', contatado: 'conversa', retorno_programado: 'calendario', sem_interesse: 'erro', recuperado: 'ok', arquivado: 'caixa' };
const TOM_SIT = { em_preenchimento: 'info', disponivel: 'aviso', contatado: 'ok', retorno_programado: 'info', sem_interesse: 'neutro', recuperado: 'ok', arquivado: 'neutro' };

/** Alertas por escrito (lista geral, 14.1) ou só ícone com o motivo no title (Recuperação, 3.3). */
export function alertasCliente(alertas = [], { soIcone = false, curto = false } = {}) {
  // clientes-1: na lista geral o selo de atenção diz só "Atenção" (o motivo fica no title)
  const rot = (t) => (curto && t === 'atencao' ? 'Atenção' : TIPOS_ALERTA[t]);
  if (!alertas.length) return el('span', { class: 'p-sec', 'aria-label': 'Sem alertas', text: '—' });
  return el('span', { class: 'cl-alertas' }, alertas.map((a) => (soIcone
    ? el('span', { class: `cl-alerta-ic cl-tom-${a.tipo}`, title: `${TIPOS_ALERTA[a.tipo]}: ${a.motivo}`, role: 'img', 'aria-label': `${TIPOS_ALERTA[a.tipo]}: ${a.motivo}` }, [icone(IC_ALERTA[a.tipo], { pequeno: true })])
    : el('span', { class: `selo ${TOM_ALERTA[a.tipo] === 'erro' ? 'selo-erro' : TOM_ALERTA[a.tipo] === 'aviso' ? 'selo-atencao' : ''} cl-alerta`, title: a.motivo }, [icone(IC_ALERTA[a.tipo], { pequeno: true }), ` ${rot(a.tipo)}`]))));
}

export function indicador({ ic, titulo, valor, unidade, sub, ativo, aoClicar, tom = '', tendencia = null }) {
  // clientes-1: a variação do mês fica ao lado do número (seta e percentual em verde ou vermelho, "vs. mês anterior" embaixo)
  const tend = tendencia === null || tendencia === undefined ? null : el('span', { class: `cl-ind-tend ${tendencia < 0 ? 'cl-ind-queda' : ''}` }, [
    el('b', { text: `${tendencia < 0 ? '▼' : '▲'} ${tendencia >= 0 ? '+' : ''}${tendencia}%` }), el('small', { text: 'vs. mês anterior' })]);
  const b = el('button', { type: 'button', class: `cl-ind ${tom}`, 'aria-pressed': String(!!ativo), dataset: { indicador: titulo } }, [
    el('span', { class: 'cl-ind-ic', 'aria-hidden': 'true' }, [icone(ic)]),
    el('span', { class: 'cl-ind-txt' }, [el('span', { class: 'cl-ind-tit', text: titulo }), el('span', { class: 'cl-ind-linha' }, [el('b', {}, [String(valor), unidade ? el('small', { text: ` ${unidade}` }) : null]), tend]), sub ? el('span', { class: 'cl-ind-sub', title: sub, text: sub }) : null]),
    el('span', { class: 'cl-ind-seta', 'aria-hidden': 'true' }, [icone('direita', { pequeno: true })]),
  ]);
  b.addEventListener('click', aoClicar);
  return b;
}

export function paginacao({ total, pagina, limite, rotulo, aoMudar }) {
  const paginas = Math.max(1, Math.ceil(total / limite));
  const ini = total ? (pagina - 1) * limite + 1 : 0; const fim = Math.min(total, pagina * limite);
  const btn = (txt, p, extra = {}) => { const b = el('button', { type: 'button', class: 'cl-pag-btn', disabled: p < 1 || p > paginas || null, 'aria-current': p === pagina && !extra.nav ? 'page' : null, 'aria-label': extra.rot || `Página ${p}`, text: txt }); b.addEventListener('click', () => aoMudar({ pagina: p })); return b; };
  const nums = [];
  for (let p = Math.max(1, pagina - 2); p <= Math.min(paginas, pagina + 2); p++) nums.push(btn(String(p), p));
  const sel = el('select', { 'aria-label': 'Quantos por página' }, [15, 30, 50].map((n) => el('option', { value: String(n), selected: n === limite || null, text: `${n} por página` })));
  sel.addEventListener('change', () => aoMudar({ limite: Number(sel.value), pagina: 1 }));
  return el('div', { class: 'cl-pag' }, [
    el('span', { class: 'p-sec', text: `Mostrando ${ini} – ${fim} de ${total} ${rotulo}` }),
    el('div', { class: 'cl-pag-nums' }, [btn('«', 1, { nav: true, rot: 'Primeira página' }), btn('‹', pagina - 1, { nav: true, rot: 'Página anterior' }), ...nums, btn('›', pagina + 1, { nav: true, rot: 'Próxima página' }), btn('»', paginas, { nav: true, rot: 'Última página' })]),
    el('label', { class: 'cl-pag-lim' }, ['Exibir: ', sel]),
  ]);
}

export function seletor(rotulo, valor, opcoes, aoMudar, { ic } = {}) {
  const s = el('select', { class: 'cl-filtro', 'aria-label': rotulo }, [el('option', { value: '', text: rotulo }), ...opcoes.map(([v, t]) => el('option', { value: v, selected: v === valor || null, text: t }))]);
  s.addEventListener('change', () => aoMudar(s.value));
  // clientes-1: filtro em pílula, com o ícone do assunto à esquerda e a seta à direita
  return ic ? el('span', { class: 'cl-sel' }, [el('span', { class: 'cl-sel-ic', 'aria-hidden': 'true' }, [icone(ic, { pequeno: true })]), s, el('span', { class: 'cl-sel-seta', 'aria-hidden': 'true' }, [icone('abaixo', { pequeno: true })])]) : s;
}

export function tabela(colunas, linhas, { rotulo, vazioTexto }) {
  if (!linhas.length) return vazio(vazioTexto);
  return el('div', { class: 'p-tabela-wrap' }, [el('table', { class: 'p-tabela cl-tabela', 'aria-label': rotulo }, [
    el('thead', {}, [el('tr', {}, colunas.map((c) => el('th', { scope: 'col' }, Array.isArray(c) ? c : [c])))]),
    el('tbody', {}, linhas),
  ])]);
}

/** Menu de três pontos (Ações) com as ações compatíveis. */
export function menuAcoes(rotulo, itens) {
  const b = el('button', { type: 'button', class: 'ae-icone-btn ae-mais', 'aria-label': `Ações: ${rotulo}`, 'aria-haspopup': 'true', 'aria-expanded': 'false' }, [icone('mais')]);
  b.addEventListener('click', () => {
    let fecharMenu = () => {};
    modal({ titulo: rotulo, corpo: el('div', { class: 'u-col cl-menu' }, itens.filter(Boolean).map(([t, fn, desab]) => {
      const x = el('button', { type: 'button', class: 'btn btn-p btn-secundario', disabled: desab || null, text: t });
      x.addEventListener('click', () => { fecharMenu(); fn(); });
      return x;
    })), botoes: (fechar) => { fecharMenu = fechar; return [botao('Fechar', { aoClicar: () => fechar() })]; } });
  });
  return b;
}

// ======================================================================= aba Clientes (02)
export async function secaoClientes(alvo, ctx) {
  const est = { busca: '', pagina: 1, limite: Number(guardado.ler('clientes.limite')) || 15, filtros: {} };
  const corpo = el('div', { class: 'u-col' });
  trocar(alvo, corpo);
  let espera;
  async function carregar() {
    trocar(corpo, esqueleto(6));
    let r;
    try { r = await api.clientesLista({ ...est.filtros, busca: est.busca, pagina: est.pagina, limite: est.limite }); } catch (e) { trocar(corpo, erroBloco(e, carregar)); return; }
    const i = r.indicadores;
    const novos = pct(i.novos, i.novosAnterior); const atend = pct(i.atendidos, i.atendidosAnterior);
    const filtrarPor = (k, v) => { est.filtros = est.filtros[k] === v ? {} : { [k]: v }; est.pagina = 1; carregar(); };
    const inds = el('section', { class: 'cl-inds', 'aria-label': 'Indicadores de clientes' }, [
      indicador({ ic: 'equipe', titulo: 'Total de clientes', valor: i.total, ativo: !Object.keys(est.filtros).length, aoClicar: () => { est.filtros = {}; est.pagina = 1; carregar(); } }),
      indicador({ ic: 'usuario_mais', titulo: 'Novos neste mês', valor: i.novos, tendencia: novos, ativo: est.filtros.indicador === 'novos', aoClicar: () => filtrarPor('indicador', 'novos') }),
      indicador({ ic: 'calendario_ok', titulo: 'Atendidos neste mês', valor: i.atendidos, tendencia: atend, ativo: est.filtros.indicador === 'atendidos', aoClicar: () => filtrarPor('indicador', 'atendidos') }),
      indicador({ ic: 'pacote', titulo: 'Clientes com pacote ativo', valor: i.pacote, ativo: est.filtros.indicador === 'pacote', aoClicar: () => filtrarPor('indicador', 'pacote') }),
    ]);
    // 2.3: reativação pela última solicitação enviada, sem quem nunca enviou e sem "Não prospectar"
    const faixa = (k, rot) => { const b = el('button', { type: 'button', class: 'cl-reat-item', 'aria-pressed': String(est.filtros.reativacao === k), dataset: { reativacao: k } }, [el('span', { class: 'cl-reat-cal', 'aria-hidden': 'true' }, [icone('calendario_ok')]), el('span', {}, [el('span', { class: 'cl-reat-num' }, [el('b', { text: String(r.reativacao[k]) }), ' clientes']), el('br'), rot])]); b.addEventListener('click', () => filtrarPor('reativacao', k)); return b; };
    const reat = el('section', { class: 'cl-reat', 'aria-label': 'Clientes para reativação' }, [
      el('div', { class: 'cl-reat-tit' }, [el('span', { class: 'cl-reat-ic', 'aria-hidden': 'true' }, [icone('recarregar')]), el('div', {}, [el('h2', { text: 'Clientes para reativação' }), el('p', { class: 'p-sec', text: 'Sem nova solicitação de atendimento.' })])]),
      faixa('30-59', 'Há 30 a 59 dias'), faixa('60-89', 'Há 60 a 89 dias'), faixa('90+', 'Há 90 dias ou mais'),
      el('a', { class: 'btn btn-p btn-secundario cl-reat-btn', href: url('painel/', { tela: 'clientes', aba: 'prospeccao' }) }, ['Acessar prospecção ', el('span', { 'aria-hidden': 'true' }, [icone('seta', { pequeno: true })])]),
    ]);
    // 2.4: busca em todos os endereços, sem depender de formatação; filtros rápidos e Mais filtros
    const busca = el('input', { type: 'search', 'aria-label': 'Buscar clientes (nome, CPF/CNPJ, telefone, e-mail ou endereço)', placeholder: 'Buscar por nome, CPF/CNPJ ou telefone...', value: est.busca });
    busca.addEventListener('input', () => { clearTimeout(espera); espera = setTimeout(() => { est.busca = busca.value; est.pagina = 1; carregar(); }, 350); });
    const setF = (k) => (v) => { if (v) est.filtros[k] = v; else delete est.filtros[k]; est.pagina = 1; carregar(); };
    const cidades = [...new Set(r.itens.map((x) => x.endereco.cidade).filter(Boolean))].sort();
    const barra = el('div', { class: 'ae-barra cl-barra', dataset: { barra: 'clientes' } }, [
      el('label', { class: 'ae-busca' }, [icone('busca', { pequeno: true }), busca]),
      seletor('Cidade / Região', est.filtros.cidade, (est.filtros.cidade && !cidades.includes(est.filtros.cidade) ? [est.filtros.cidade, ...cidades] : cidades).map((c) => [c, c]), setF('cidade'), { ic: 'local' }),
      seletor('Serviços', est.filtros.servico, Object.keys(ICONE_SERVICO).filter((k) => SERVICOS[k]).map((k) => [k, SERVICOS[k].nome]), setF('servico'), { ic: 'pacote' }),
      seletor('Saldo do pacote', est.filtros.saldo, [['com', 'Com diárias no pacote'], ['sem', 'Sem saldo']], setF('saldo'), { ic: 'pacote' }),
      seletor('Restrições', est.filtros.restricao, [['qualquer', 'Com algum alerta'], ...Object.entries(TIPOS_ALERTA)], setF('restricao'), { ic: 'escudo' }),
      el('button', { type: 'button', class: 'btn cl-mais-filtros', on: { click: () => maisFiltros() } }, [icone('funil', { pequeno: true }), ' Mais filtros ', el('span', { class: 'cl-sel-seta', 'aria-hidden': 'true' }, [icone('abaixo', { pequeno: true })])]),
      // clientes-1: Limpar filtros sempre à vista, como na imagem
      el('button', { type: 'button', class: 'cl-limpar', text: 'Limpar filtros', on: { click: () => { est.filtros = {}; est.busca = ''; est.pagina = 1; carregar(); } } }),
    ]);
    const linhas = r.itens.map((c) => el('tr', { class: 'p-lin', dataset: { cliente: c.id } }, [
      el('td', {}, [el('span', { class: 'cl-cliente' }, [el('span', { class: 'cl-ini', 'aria-hidden': 'true', text: iniciais(c.nome) }),
        el('span', {}, [el('a', { class: 'cl-nome', href: url('painel/', { tela: 'clientes', cliente: c.id }), text: c.nome }),
          c.parceria || c.tipoDocumento === 'cnpj' ? el('span', { class: 'p-sec cl-ident', text: [c.parceria ? 'Parceira' : '', c.tipoDocumento === 'cnpj' ? 'Pessoa jurídica' : ''].filter(Boolean).join(' · ') }) : null])])]),
      el('td', {}, [alertasCliente(c.alertas, { curto: true })]),
      el('td', {}, [el('span', { class: 'cl-contato' }, [zap(c.telefone, c.nome), el('span', { text: tel(c.telefone) })])]),
      el('td', {}, [c.endereco.rua || c.endereco.bairro ? el('span', { class: 'cl-end-cel' }, [el('span', { class: 'cl-pino', 'aria-hidden': 'true' }, [icone('local', { pequeno: true })]), el('span', { class: 'cl-end' }, [el('span', { text: c.endereco.rua || '' }),
        el('span', {}, [[c.endereco.bairro, c.endereco.cidade].filter(Boolean).join(', '), c.endereco.metragem ? el('b', { text: ` – ${c.endereco.metragem} m²` }) : null]),
        c.endereco.adicionais ? el('b', { class: 'cl-mais-imovel', text: `+ ${c.endereco.adicionais} ${c.endereco.adicionais === 1 ? 'imóvel' : 'imóveis'}` }) : null])]) : el('span', { class: 'p-sec', text: '—' })]),
      el('td', {}, [c.servicos.length ? el('span', { class: 'cl-servicos' }, c.servicos.filter((s) => ICONE_SERVICO[s]).map((s) => el('span', { title: SERVICOS[s]?.nome || s, role: 'img', 'aria-label': SERVICOS[s]?.nome || s }, [icone(ICONE_SERVICO[s], { pequeno: true })]))) : el('span', { class: 'p-sec', text: '—' })]),
      el('td', {}, [c.saldo ? el('a', { class: 'selo selo-sucesso cl-saldo', href: url('painel/', { tela: 'clientes', cliente: c.id, sec: 'pacotes' }) }, [icone('pacote', { pequeno: true }), ` ${c.saldo} ${c.saldo === 1 ? 'diária' : 'diárias'}`]) : el('span', { class: 'p-sec', text: '—' })]),
      el('td', { class: 'p-dinheiro', text: String(c.realizadas) }),
      el('td', {}, [c.ultimo ? el('span', { class: 'cl-data' }, [el('span', { text: formatarData(c.ultimo) }), el('span', { class: 'p-sec', text: ha(`${c.ultimo}T12:00:00Z`) })]) : el('span', { class: 'p-sec', text: '—' })]),
      el('td', { text: c.proximo ? formatarData(c.proximo) : '—' }),
      el('td', { class: 'p-acoes-cel' }, [menuAcoes(c.nome, [
        ['Abrir perfil', () => { location.href = url('painel/', { tela: 'clientes', cliente: c.id }); }],
        ['WhatsApp', () => { const a = zap(c.telefone, c.nome); if (a) window.open(a.href, '_blank', 'noopener'); }, !dig(c.telefone)],
        ['Alertas e restrições', () => gerirAlertas(c, ctx, carregar)],
      ])]),
    ]));
    // clientes-1: total ao lado de "Cliente" e o (i) com a explicação em Alertas e Saldo
    const dica = (t) => el('span', { class: 'cl-th-info', title: t, role: 'img', 'aria-label': t }, [icone('info', { pequeno: true })]);
    trocar(corpo, inds, reat, barra, filtrosAtivos(), tabela([['Cliente', el('span', { class: 'cl-th-total', text: ` (${r.total.toLocaleString('pt-BR')})` })],
      ['Alertas e restrições ', dica('Atenção, ocorrência grave e "Não prospectar" ativos na cliente.')], 'Contato', 'Endereço principal (área)', 'Serviços',
      ['Saldo do pacote ', dica('Diárias do pacote ativo ainda não realizadas.')], 'Diárias realizadas', 'Último atendimento', 'Próximo atendimento', 'Ações'],
      linhas, { rotulo: `Clientes (${r.total})`, vazioTexto: 'Nenhuma cliente com essa busca ou esses filtros.' }),
    paginacao({ total: r.total, pagina: r.pagina, limite: r.limite, rotulo: 'clientes', aoMudar: (m) => { Object.assign(est, m); if (m.limite) guardado.gravar('clientes.limite', String(m.limite)); carregar(); } }));
  }
  const ROT_F = { cidade: 'Cidade', servico: 'Serviço', saldo: 'Saldo', restricao: 'Restrição', tipoPessoa: 'Tipo', origem: 'Origem', cadastroDe: 'Cadastro desde', cadastroAte: 'Cadastro até', nuncaAtendidos: 'Nunca atendidos', parceria: 'Parceiras', indicador: 'Indicador', reativacao: 'Reativação', ordem: 'Ordem' };
  function filtrosAtivos() {
    const ks = Object.keys(est.filtros);
    if (!ks.length) return null;
    return el('div', { class: 'cl-ativos', 'aria-label': 'Filtros ativos' }, ks.map((k) => {
      const b = el('button', { type: 'button', class: 'ae-chip', 'aria-label': `Tirar o filtro ${ROT_F[k] || k}` }, [`${ROT_F[k] || k}: ${String(est.filtros[k]) === 'true' ? 'sim' : est.filtros[k]} `, icone('fechar', { pequeno: true })]);
      b.addEventListener('click', () => { delete est.filtros[k]; est.pagina = 1; carregar(); });
      return b;
    }));
  }
  function maisFiltros() {
    const f = { ...est.filtros };
    const campo = (rot, no) => el('label', { class: 'campo' }, [el('span', { text: rot }), no]);
    const tp = seletor('Pessoa física ou jurídica', f.tipoPessoa, [['pf', 'Pessoa física'], ['pj', 'Pessoa jurídica']], (v) => { f.tipoPessoa = v; });
    const og = seletor('Origem', f.origem, [['site', 'Site (autoagendamento)'], ['importado', 'Importada ou cadastro interno']], (v) => { f.origem = v; });
    const de = el('input', { type: 'date', value: f.cadastroDe || '' }); const ate = el('input', { type: 'date', value: f.cadastroAte || '' });
    const nunca = el('input', { type: 'checkbox', checked: !!f.nuncaAtendidos }); const parc = el('input', { type: 'checkbox', checked: !!f.parceria });
    const ord = seletor('Ordenar por', f.ordem, [['ultimo', 'Último atendimento'], ['proximo', 'Próximo atendimento'], ['realizadas', 'Diárias realizadas']], (v) => { f.ordem = v; });
    modal({ titulo: 'Mais filtros', corpo: el('div', { class: 'u-col' }, [campo('Pessoa física ou jurídica', tp), campo('Origem do cadastro', og), campo('Cadastro desde', de), campo('Cadastro até', ate),
      el('label', { class: 'opcao-check' }, [nunca, el('span', { text: 'Clientes nunca atendidos' })]), el('label', { class: 'opcao-check' }, [parc, el('span', { text: 'Parceiras' })]), campo('Ordenar por', ord),
      el('p', { class: 'p-sec', text: 'Situação financeira, contratos, reclamações e perfil comercial entram nos filtros junto com as abas do perfil.' })]),
    botoes: (fechar) => [botao('Cancelar', { aoClicar: () => fechar() }), botao('Aplicar', { tom: 'primario', aoClicar: () => {
      f.cadastroDe = de.value || undefined; f.cadastroAte = ate.value || undefined; f.nuncaAtendidos = nunca.checked || undefined; f.parceria = parc.checked || undefined;
      est.filtros = Object.fromEntries(Object.entries(f).filter(([, v]) => v)); est.pagina = 1; fechar(); carregar();
    } })] });
  }
  await carregar();
}

/** Alertas e restrições de uma cliente: ativos, histórico, aplicar e retirar (14). */
export async function gerirAlertas(c, ctx, depois) {
  const corpo = el('div', { class: 'u-col' }, [esqueleto(3)]);
  painelLateral({ titulo: `Alertas e restrições: ${c.nome}`, corpo });
  async function desenhar() {
    let l = [];
    try { l = await api.alertasDoCliente(c.id); } catch (e) { trocar(corpo, el('p', { class: 'p-erro', text: mensagemErro(e) })); return; }
    // resposta 2 da Isa (30/11): a equipe toda aplica e retira "Não prospectar"; o motivo é opcional nessa restrição
    const tipo = seletor('Tipo', '', Object.entries(TIPOS_ALERTA), () => {});
    const motivo = el('textarea', { rows: 2, maxlength: 500, 'aria-label': 'Motivo' });
    const aplicar = botao('Aplicar', { tom: 'primario', acao: (k) => api.definirAlertaCliente(c.id, { tipo: tipo.value, motivo: motivo.value }, { chave: k }), sucesso: 'Alerta aplicado.', aoSucesso: () => { desenhar(); depois?.(); } });
    trocar(corpo,
      el('h3', { text: 'Ativos' }), l.some((a) => a.ativo) ? el('ul', { class: 'p-lista' }, l.filter((a) => a.ativo).map((a) => el('li', { dataset: { alerta: a.tipo } }, [
        alertasCliente([a]), el('p', { text: a.motivo }), el('p', { class: 'p-sec', text: `${formatarInstante(a.criadoEm)}${a.criadoPor ? ` · ${a.criadoPor}` : ''}` }),
        botao('Retirar', { acao: (k) => api.retirarAlertaCliente(a.id, {}, { chave: k }), sucesso: 'Alerta retirado.', aoSucesso: () => { desenhar(); depois?.(); } }),
      ]))) : vazio('Sem alertas ativos.'),
      el('h3', { text: 'Aplicar' }), el('label', { class: 'campo' }, [el('span', { text: 'Tipo' }), tipo]), el('label', { class: 'campo' }, [el('span', { text: 'Motivo' }), motivo]),
      el('p', { class: 'p-sec', text: 'Ocorrência grave não bloqueia novas solicitações: a equipe recebe o alerta e decide. "Não prospectar" tira a cliente das listas e abordagens comerciais, sem impedir avisos de atendimento e pagamento.' }), aplicar,
      el('h3', { text: 'Histórico' }), l.some((a) => !a.ativo) ? el('ul', { class: 'p-lista' }, l.filter((a) => !a.ativo).map((a) => el('li', {}, [
        el('b', { text: TIPOS_ALERTA[a.tipo] }), el('p', { text: a.motivo }), el('p', { class: 'p-sec', text: `Aplicado em ${formatarInstante(a.criadoEm)}${a.criadoPor ? ` por ${a.criadoPor}` : ''} · retirado em ${formatarInstante(a.retiradoEm)}${a.retiradoPor ? ` por ${a.retiradoPor}` : ''}${a.retiradoMotivo ? `: ${a.retiradoMotivo}` : ''}` }),
      ]))) : vazio('Sem histórico.'));
  }
  desenhar();
}

/** + Novo cliente (5.1): confere duplicidade antes; não gera contratação, cobrança, contrato nem mensagem. */
export function novoCliente(depois) {
  const tipo = seletor('Pessoa física ou jurídica', 'pf', [['pf', 'Pessoa física'], ['pj', 'Pessoa jurídica']], () => {});
  tipo.value = 'pf';
  const campos = { nome: el('input', { maxlength: 120 }), documento: el('input', { inputmode: 'numeric', maxlength: 18 }), telefone: el('input', { inputmode: 'tel', maxlength: 15 }), email: el('input', { type: 'email', maxlength: 254 }), origem: el('input', { maxlength: 60 }) };
  const rot = { nome: 'Nome completo ou razão social', documento: 'CPF ou CNPJ', telefone: 'Telefone/WhatsApp', email: 'E-mail', origem: 'Origem (como conheceu a Prime)' };
  const msg = el('p', { 'aria-live': 'polite' });
  modal({ titulo: 'Novo cliente', corpo: el('div', { class: 'u-col' }, [el('label', { class: 'campo' }, [el('span', { text: 'Tipo' }), tipo]),
    ...Object.entries(campos).map(([k, i]) => el('label', { class: 'campo' }, [el('span', { text: rot[k] }), i])),
    el('p', { class: 'p-sec', text: 'O endereço principal pode ser cadastrado depois. O cadastro não gera atendimento, cobrança, contrato nem mensagem.' }), msg]),
  botoes: (fechar) => { const b = botao('Cadastrar', { tom: 'primario', aoClicar: () => executarAcao(b, (k) => api.criarClienteInterno({ tipoPessoa: tipo.value, ...Object.fromEntries(Object.entries(campos).map(([k2, i]) => [k2, i.value])) }, { chave: k }), {
    aoSucesso: (r) => { if (r.duplicado) { trocar(msg, el('span', { class: 'p-erro' }, ['Já existe um cadastro com esse documento, telefone ou e-mail. ', el('a', { href: url('painel/', { tela: 'clientes', cliente: r.id }), text: 'Abrir o cadastro' })])); return; } fechar(); depois?.(r); },
    aoErro: (e) => { msg.textContent = mensagemErro(e); },
  }) }); return [botao('Cancelar', { aoClicar: () => fechar() }), b]; } });
}

/**
 * Importação (2.5): planilha CSV (nome;documento;telefone;email). Cada linha passa pela mesma checagem de duplicidade do
 * cadastro interno; nada de atendimento, cobrança, contrato ou mensagem. Mostra o relatório no fim.
 */
export function importarClientes(depois) {
  const arq = el('input', { type: 'file', accept: '.csv,text/csv', 'aria-label': 'Planilha CSV' });
  const saida = el('div', { 'aria-live': 'polite' });
  modal({ titulo: 'Importar clientes', corpo: el('div', { class: 'u-col' }, [el('p', { text: 'Planilha CSV com as colunas: nome; documento (CPF ou CNPJ); telefone; e-mail. Primeira linha com os títulos.' }), arq,
    el('p', { class: 'p-sec', text: 'Quem já existe (mesmo documento, telefone ou e-mail) não é duplicado. A importação não gera atendimentos, cobranças, contratos nem mensagens.' }), saida]),
  botoes: (fechar) => { const b = botao('Importar', { tom: 'primario', aoClicar: async () => {
    const f = arq.files?.[0]; if (!f) { saida.textContent = 'Escolha a planilha.'; return; }
    if (f.size > 2 * 1024 * 1024) { saida.textContent = 'Planilha maior que 2 MB: divida em partes.'; return; }
    b.disabled = true;
    const linhas = (await f.text()).split(/\r?\n/).slice(1).map((l) => l.split(/[;,]/).map((x) => x.trim())).filter((l) => l[0]);
    const rel = { novos: 0, duplicados: 0, erros: [] };
    for (const [i, [nome, documento, telefone, email]] of linhas.entries()) {
      try {
        const r = await api.criarClienteInterno({ tipoPessoa: dig(documento).length === 14 ? 'pj' : 'pf', nome, documento, telefone, email, origem: 'Importação' }, { chave: `imp-${f.name}-${i}-${dig(documento)}`.slice(0, 100) });
        if (r.duplicado) rel.duplicados++; else rel.novos++;
      } catch (e) { rel.erros.push(`Linha ${i + 2}: ${mensagemErro(e)}`); }
      saida.textContent = `${i + 1} de ${linhas.length} linhas…`;
    }
    trocar(saida, el('p', { text: `${rel.novos} novos, ${rel.duplicados} já existiam, ${rel.erros.length} com erro.` }), rel.erros.length ? el('ul', {}, rel.erros.slice(0, 20).map((x) => el('li', { text: x }))) : null);
    depois?.();
  } }); return [botao('Fechar', { aoClicar: () => fechar() }), b]; } });
}

// ======================================================================= aba Recuperação (03)
export async function secaoRecuperacao(alvo, ctx) {
  const est = { pagina: 1, limite: 15, filtros: {} };
  const corpo = el('div', { class: 'u-col' });
  trocar(alvo, corpo);
  async function carregar() {
    trocar(corpo, esqueleto(6));
    let r;
    try { r = await api.recuperacaoLista({ ...est.filtros, pagina: est.pagina, limite: est.limite }); } catch (e) { trocar(corpo, erroBloco(e, carregar)); return; }
    const i = r.indicadores; const agora = Date.now();
    const filtrarPor = (f) => { est.filtros = JSON.stringify(est.filtros) === JSON.stringify(f) ? {} : f; est.pagina = 1; carregar(); };
    const inds = el('section', { class: 'cl-inds', 'aria-label': 'Indicadores da recuperação' }, [
      indicador({ ic: 'usuario_mais', titulo: 'Cadastros incompletos', valor: i.cadastros, unidade: 'cadastros', sub: 'Primeira solicitação não enviada', ativo: est.filtros.tipo === 'cadastros', aoClicar: () => filtrarPor({ tipo: 'cadastros' }) }),
      indicador({ ic: 'calendario', titulo: 'Solicitações incompletas', valor: i.solicitacoes, unidade: 'solicitações', sub: 'Clientes já cadastrados', ativo: est.filtros.tipo === 'solicitacoes', aoClicar: () => filtrarPor({ tipo: 'solicitacoes' }) }),
      indicador({ ic: 'conversa', titulo: 'Disponíveis para contato', valor: i.disponiveis, unidade: 'oportunidades', sub: 'Elegíveis para recuperação', ativo: est.filtros.situacao === 'disponivel', aoClicar: () => filtrarPor({ situacao: 'disponivel' }) }),
      indicador({ ic: 'ok', titulo: 'Recuperados neste mês', valor: i.recuperadosMes, unidade: 'solicitações', sub: `Concluídas após interrupção · ${i.recuperadosEspontanea} espontâneas, ${i.recuperadosPosContato} após contato`, ativo: !!est.filtros.recuperadoMes, aoClicar: () => filtrarPor({ situacao: 'recuperado', recuperadoMes: '1' }) }),
    ]);
    const setF = (k) => (v) => { if (v) est.filtros[k] = v; else delete est.filtros[k]; est.pagina = 1; carregar(); };
    const de = el('input', { type: 'date', 'aria-label': 'Período: início desde', value: est.filtros.de || '' }); de.addEventListener('change', () => setF('de')(de.value));
    // clientes-2: filtros em pílula com ícone; "Limpar filtros" sempre à vista; "Ver relatório" no cabeçalho da página
    const rel = el('button', { type: 'button', class: 'btn cl-relatorio', on: { click: () => relatorio(i, r) } }, [icone('grafico'), ' Ver relatório']);
    const cab = document.querySelector('.cl-cab-acoes[data-aba=recuperacao]');
    if (cab) trocar(cab, rel);
    const barra = el('div', { class: 'ae-barra cl-barra', dataset: { barra: 'recuperacao' } }, [
      seletor('Todos os históricos', est.filtros.tipo, [['cadastros', 'Cadastros incompletos'], ['solicitacoes', 'Solicitações incompletas']], setF('tipo'), { ic: 'busca' }),
      seletor('Região / Cidade', est.filtros.cidade, [...new Set(r.itens.map((x) => x.cidade).filter(Boolean))].sort().map((c) => [c, c]), setF('cidade'), { ic: 'local' }),
      seletor('Etapa', est.filtros.etapa, Object.entries(NOMES_ETAPA), setF('etapa'), { ic: 'pacote' }),
      seletor('Situação', est.filtros.situacao, Object.entries(SITUACOES_RECUPERACAO), setF('situacao'), { ic: 'documento' }),
      el('label', { class: 'cl-sel cl-periodo' }, [el('span', { class: 'cl-sel-ic', 'aria-hidden': 'true' }, [icone('calendario', { pequeno: true })]), el('span', { class: 'cl-periodo-rot', text: 'Período' }), de]),
      seletor('Restrições', est.filtros.restricoes, [['com', 'Com alerta'], ['sem', 'Sem alerta']], setF('restricoes'), { ic: 'calendario_x' }),
      el('button', { type: 'button', class: 'cl-limpar', text: 'Limpar filtros', on: { click: () => { est.filtros = {}; est.pagina = 1; carregar(); } } }),
      cab ? null : rel,
    ]);
    const HIST = { primeiro: ['Primeiro cadastro', 'Novo potencial cliente', 'usuario_mais'], cadastrado: ['Cliente cadastrado', '0 diárias realizadas', 'pacote'], atendido: ['Cliente já atendido', '', 'ok'] };
    const linhas = r.itens.map((x) => {
      const [h1, h2, hic] = HIST[x.historico];
      const prog = progressoEtapa(x.etapa, { clienteJaCadastrado: x.historico !== 'primeiro', modalidade: x.modalidade });
      const restr = x.restricao;
      return el('tr', { class: 'p-lin', dataset: { rascunho: x.id, situacao: x.situacao } }, [
        el('td', {}, [el('span', { class: 'cl-cliente' }, [el('span', { class: 'cl-ini', 'aria-hidden': 'true', text: iniciais(x.nome) }), el('span', { class: 'cl-col' }, [
          el('button', { type: 'button', class: 'cl-nome ae-link', text: x.nome, on: { click: () => detalhe(x) } }), el('span', { class: 'cl-contato' }, [zap(x.telefone, x.nome), el('span', { class: 'p-sec', text: tel(x.telefone) })])])])]),
        el('td', {}, [alertasCliente(x.alertas, { soIcone: true })]),
        el('td', {}, [el('span', { class: 'cl-hist' }, [icone(hic, { pequeno: true }), el('span', {}, [el('b', { text: h1 }), el('br'),
          x.historico === 'atendido' ? `${x.realizadas} ${x.realizadas === 1 ? 'diária realizada' : 'diárias realizadas'}` : h2,
          x.ultimaContratacao ? el('span', { class: 'p-sec', title: formatarInstante(x.ultimaContratacao) }, [el('br'), `Última contratação: ${ha(x.ultimaContratacao, agora).toLowerCase()}`]) : null])])]),
        el('td', {}, [x.bairro || x.cidade ? el('span', { class: 'cl-end-cel' }, [el('span', { class: 'cl-pino', 'aria-hidden': 'true' }, [icone('local', { pequeno: true })]), el('span', { class: 'cl-col' }, [x.bairro || '', x.bairro && x.cidade ? el('br') : null, x.cidade || ''])]) : '—']),
        el('td', {}, [el('span', { class: 'cl-etapa' }, [el('span', { class: 'cl-etapa-lin' }, [el('span', { class: 'cl-etapa-ic', 'aria-hidden': 'true' }, [icone(IC_ETAPA[x.etapa] || 'documento', { pequeno: true })]),
          el('span', {}, [el('span', { text: NOMES_ETAPA[x.etapa] || x.etapa }), el('br'), el('span', { class: 'cl-etapa-pct', text: `(${prog}% concluído)` })])]),
          el('span', { class: 'cl-barra-prog', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(prog), 'aria-label': `${prog}% concluído` }, [el('span', { style: `width:${prog}%` })])])]),
        el('td', {}, [el('span', { class: 'cl-ic-cel' }, [el('span', { class: 'cl-cal', 'aria-hidden': 'true' }, [icone('calendario', { pequeno: true })]), el('span', { class: 'cl-preench' }, [el('span', { text: `Início: ${formatarInstante(x.iniciadoEm)}` }), el('span', { text: `Atualização: ${formatarInstante(x.atualizadoEm)}` }), el('b', { text: `Sem interação ${ha(x.atualizadoEm, agora).toLowerCase()}` })])])]),
        el('td', {}, [x.ultimoContatoEm ? el('span', { class: 'cl-ic-cel' }, [el('span', { class: 'cl-cal', 'aria-hidden': 'true' }, [icone('calendario', { pequeno: true })]), el('span', { class: 'cl-col', text: formatarInstante(x.ultimoContatoEm) })]) : '—']),
        el('td', {}, [el('span', { class: `cl-sit cl-sit-${x.situacao}` }, [icone(IC_SIT[x.situacao] || 'ponto', { pequeno: true }), el('span', { text: x.situacao === 'retorno_programado' && x.retornoEm ? `Retorno programado ${formatarData(x.retornoEm.slice(0, 10))}` : SITUACOES_RECUPERACAO[x.situacao] })])]),
        el('td', { class: 'p-acoes-cel' }, [menuAcoes(x.nome, [
          ['Abrir WhatsApp', () => { const a = zap(x.telefone, x.nome); if (a) window.open(a.href, '_blank', 'noopener'); }, !dig(x.telefone) || restr],
          ['Visualizar preenchimento', () => detalhe(x)],
          ['Registrar contato', () => acao(x, { acao: 'contatado' }, 'Contato registrado.'), restr || !['disponivel', 'contatado', 'retorno_programado'].includes(x.situacao)],
          ['Programar retorno', () => programarRetorno(x), restr || ['recuperado', 'arquivado', 'sem_interesse'].includes(x.situacao)],
          ['Marcar como sem interesse', () => acao(x, { acao: 'sem_interesse' }, 'Marcado como sem interesse.'), ['recuperado', 'sem_interesse'].includes(x.situacao)],
          ['Arquivar oportunidade', () => acao(x, { acao: 'arquivado' }, 'Oportunidade arquivada.'), ['recuperado', 'arquivado'].includes(x.situacao)],
        ])]),
      ]);
    });
    trocar(corpo, inds, barra, tabela(['Cliente', 'Alerta', 'Histórico do cliente', 'Região/Cidade', 'Etapa em que parou', 'Preenchimento', 'Último contato', 'Situação', 'Ações'], linhas,
      { rotulo: `Recuperação (${r.total})`, vazioTexto: 'Nenhuma oportunidade com esses filtros.' }),
    paginacao({ total: r.total, pagina: r.pagina, limite: r.limite, rotulo: 'registros', aoMudar: (m) => { Object.assign(est, m); carregar(); } }));
  }
  const acao = (x, dados, sucesso) => executarAcao(null, (k) => api.acaoRecuperacao(x.id, dados, { chave: k }), { sucesso, aoSucesso: () => carregar() });
  function programarRetorno(x) {
    const quando = el('input', { type: 'datetime-local', 'aria-label': 'Data e horário do retorno' });
    const obs = el('textarea', { rows: 2, maxlength: 300, 'aria-label': 'Observação' });
    modal({ titulo: `Programar retorno: ${x.nome}`, corpo: el('div', { class: 'u-col' }, [el('label', { class: 'campo' }, [el('span', { text: 'Data e horário' }), quando]), el('label', { class: 'campo' }, [el('span', { text: 'Observação (opcional)' }), obs])]),
      botoes: (fechar) => { const b = botao('Programar', { tom: 'primario', aoClicar: () => executarAcao(b, (k) => api.acaoRecuperacao(x.id, { acao: 'retorno_programado', retornoEm: quando.value ? new Date(quando.value).toISOString() : '', observacao: obs.value }, { chave: k }), { sucesso: 'Retorno programado.', aoSucesso: () => { fechar(); carregar(); } }) }); return [botao('Cancelar', { aoClicar: () => fechar() }), b]; } });
  }
  function detalhe(x) {
    painelLateral({ titulo: `Preenchimento: ${x.nome}`, corpo: el('dl', { class: 'p-detalhe' }, [
      ...[['Etapa em que parou', NOMES_ETAPA[x.etapa] || x.etapa], ['Serviço', SERVICOS[x.servico]?.nome || '—'], ['Duração', x.duracaoHoras ? `${x.duracaoHoras} horas` : '—'],
        ['Modalidade', x.modalidade || '—'], ['Início', formatarInstante(x.iniciadoEm)], ['Última atualização', formatarInstante(x.atualizadoEm)], ['Contatos registrados', String(x.contatos)],
        ['Situação', SITUACOES_RECUPERACAO[x.situacao]], ['Retorno', x.retornoEm ? `${formatarInstante(x.retornoEm)}${x.retornoObs ? ` · ${x.retornoObs}` : ''}` : '—']].flatMap(([a, b]) => [el('dt', { text: a }), el('dd', { text: b })]),
    ]) });
  }
  function relatorio(i, r) {
    painelLateral({ titulo: 'Relatório da recuperação', corpo: el('dl', { class: 'p-detalhe' }, [
      ...[['Cadastros incompletos', i.cadastros], ['Solicitações incompletas', i.solicitacoes], ['Disponíveis para contato', i.disponiveis], ['Recuperadas neste mês', i.recuperadosMes],
        ['Recuperação espontânea', i.recuperadosEspontanea], ['Recuperação após contato', i.recuperadosPosContato], ['Prazo para disponibilizar', `${r.prazos.horasDisponivel} hora(s) sem interação`], ['Arquivamento', `${r.prazos.diasArquivar} dias sem interação`]]
        .flatMap(([a, b]) => [el('dt', { text: a }), el('dd', { text: String(b) })]),
      el('dt', { text: 'Observação' }), el('dd', { text: 'Recuperada é a solicitação enviada depois da interrupção; pagamento confirmado aparece no Financeiro.' }),
    ]) });
  }
  await carregar();
}

// ======================================================================= aba Pedidos de dados (04)
const TIPO_LGPD = { acesso: 'Acesso aos dados', exclusao: 'Exclusão' };
const SIT_LGPD = { pendente: ['Pendente', 'aviso'], em_analise: ['Em análise', 'info'], concluido: ['Concluído', 'ok'] };
const PRAZO_LGPD = { no_prazo: ['No prazo', 'neutro'], proximo: ['Prazo próximo', 'aviso'], vencido: ['Vencido', 'erro'], concluido: ['Concluído', 'ok'] };
export async function secaoLgpd(alvo, ctx) {
  const est = { situacao: '' };
  const corpo = el('div', { class: 'u-col' });
  trocar(alvo, corpo);
  async function carregar() {
    trocar(corpo, esqueleto(4));
    let r;
    try { r = await api.lgpdLista({ situacao: est.situacao }); } catch (e) { trocar(corpo, erroBloco(e, carregar)); return; }
    const i = r.indicadores;
    const f = (v) => { est.situacao = est.situacao === v ? '' : v; carregar(); };
    const linhas = r.itens.map((x) => el('tr', { class: 'p-lin', dataset: { pedidoTitular: x.id } }, [
      el('td', { text: x.nome || '—' }), el('td', {}, [el('span', { class: 'cl-contato' }, [zap(x.telefone, x.nome), el('span', { class: 'p-sec', text: [tel(x.telefone), x.email].filter(Boolean).join(' · ') })])]),
      el('td', { text: TIPO_LGPD[x.tipo] || x.tipo }), el('td', { text: formatarInstante(x.recebidoEm) }),
      el('td', {}, [el('span', {}, [formatarInstante(x.limite), ' ']), selo(PRAZO_LGPD[x.prazo][0], PRAZO_LGPD[x.prazo][1])]),
      el('td', { text: x.responsavel || '—' }), el('td', {}, [selo(SIT_LGPD[x.situacao][0], SIT_LGPD[x.situacao][1])]),
      el('td', { class: 'p-acoes-cel' }, [x.situacao === 'concluido' ? el('span', { class: 'p-sec', text: '—' }) : menuAcoes(x.nome || 'Pedido', [
        ['Assumir (em análise)', () => executarAcao(null, (k) => api.lgpdAcao(x.id, { acao: 'assumir' }, { chave: k }), { sucesso: 'Pedido em análise.', aoSucesso: carregar })],
        ['Registrar identidade verificada', () => executarAcao(null, (k) => api.lgpdAcao(x.id, { acao: 'identidade' }, { chave: k }), { sucesso: 'Identidade registrada.', aoSucesso: carregar })],
        ['Registrar providência', () => providencia(x)],
        ['Responder ou executar', () => { location.href = url('painel/', { tela: 'clientes', aba: 'privacidade-legado' }); }],
      ])]),
    ]));
    trocar(corpo, el('section', { class: 'cl-inds', 'aria-label': 'Indicadores dos pedidos de dados' }, [
      indicador({ ic: 'documento', titulo: 'Pedidos pendentes', valor: i.pendentes, ativo: est.situacao === 'pendente', aoClicar: () => f('pendente') }),
      indicador({ ic: 'relogio', titulo: 'Em análise', valor: i.emAnalise, ativo: est.situacao === 'em_analise', aoClicar: () => f('em_analise') }),
      indicador({ ic: 'aviso', titulo: 'Com prazo próximo', valor: i.prazoProximo, ativo: est.situacao === 'prazo', aoClicar: () => f('prazo') }),
      indicador({ ic: 'ok', titulo: 'Concluídos no mês', valor: i.concluidosMes, ativo: est.situacao === 'concluido', aoClicar: () => f('concluido') }),
    ]), el('p', { class: 'p-sec', text: `Prazo de resposta: ${r.prazos.diasPrazo} dias corridos do recebimento${r.prazos.porTipo && Object.keys(r.prazos.porTipo).length ? ` (${Object.entries(r.prazos.porTipo).map(([k, v]) => `${k === 'acesso' ? 'acesso' : 'exclusão'}: ${v} dias`).join(', ')})` : ''}, aviso ${r.prazos.diasAviso} dias antes. Configurável em Configurações da Prime. Nada é excluído automaticamente.` }),
    tabela(['Solicitante', 'Contato', 'Tipo de pedido', 'Recebimento', 'Prazo aplicável', 'Responsável', 'Situação', 'Ações'], linhas, { rotulo: 'Pedidos de dados', vazioTexto: 'Nenhum pedido de dados.' }));
  }
  function providencia(x) {
    const t = el('textarea', { rows: 3, maxlength: 500, 'aria-label': 'Providência' });
    modal({ titulo: 'Registrar providência', corpo: el('div', { class: 'u-col' }, [t]), botoes: (fechar) => { const b = botao('Registrar', { tom: 'primario', aoClicar: () => executarAcao(b, (k) => api.lgpdAcao(x.id, { acao: 'providencia', texto: t.value }, { chave: k }), { sucesso: 'Providência registrada.', aoSucesso: () => { fechar(); carregar(); } }) }); return [botao('Cancelar', { aoClicar: () => fechar() }), b]; } });
  }
  await carregar();
}

/** Área de Prospecção (2.3 e 15.3): por enquanto só a página "em breve"; o histórico comercial já fica gravado. */
export async function secaoProspeccao(alvo) {
  trocar(alvo, el('section', { class: 'p-bloco p-bloco-solto u-col' }, [el('h2', { text: 'Prospecção' }),
    el('p', { text: 'Em breve. A área de Prospecção vai usar os contatos, retornos e restrições já registrados na Recuperação e na reativação de clientes.' }),
    el('a', { class: 'btn btn-p btn-secundario', href: url('painel/', { tela: 'clientes' }), text: 'Voltar para Clientes' })]));
}

// ======================================================================= 14.1: alertas nas outras telas (ícone + motivo)
// Solicitações e Agenda e Escala ganham só um marcador ao lado do nome: os pedidos da tela são juntados numa chamada.
const cacheAlertas = new Map();
let pendentes = [];
let agendado = null;
export function marcadorAlerta(clienteId) {
  const s = el('span', { class: 'cl-marcador', dataset: { clienteAlerta: clienteId || '' } });
  if (!clienteId) return s;
  if (cacheAlertas.has(clienteId)) { const l = cacheAlertas.get(clienteId); if (l.length) trocar(s, alertasCliente(l, { soIcone: true })); return s; }
  pendentes.push(s);
  if (!agendado) agendado = setTimeout(async () => {
    const lote = pendentes; pendentes = []; agendado = null;
    const ids = [...new Set(lote.map((x) => x.dataset.clienteAlerta))].filter((x) => !cacheAlertas.has(x));
    try { const m = ids.length ? await api.alertasClientes(ids) : {}; for (const id of ids) cacheAlertas.set(id, m[id] || []); } catch { return; }
    for (const x of lote) { const l = cacheAlertas.get(x.dataset.clienteAlerta) || []; if (l.length) trocar(x, alertasCliente(l, { soIcone: true })); }
  }, 60);
  return s;
}
