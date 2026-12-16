// Painel v2, B4: seções novas das telas reorganizadas (spec-painel-v2, seção 3). As seções antigas que continuam valendo
// (agenda por profissional, designar, pagamentos, cadastros e documentos, automações, preços, LGPD...) ficam ao lado, com
// o mesmo conteúdo e as mesmas ações; nada some.
import { el, trocar, param } from '../dom.js';
import { url } from '../../config/app.js';
import { api } from '../../services/api.js';
import { executarAcao } from '../acoes.js';
import { formatarBRL } from '../../domain/dinheiro.js';
import { formatarData } from '../../domain/calendario.js';
import { abrirFichaCliente } from '../paginas/painel-v3.js';
import { icone } from './icones.js';
import { SITUACOES_CADASTRAIS, PERFIS_EXECUCAO, desdeTexto, diasHabituais } from '../../domain/profissionais.js';
import {
  bloco, botao, selo, avatar, zap, tabelaExpansivel, detalhe, chips, vazio, pedirMotivo, painelLateral, esqueleto, erroBloco, tudoResolvido, ROTULO_HABILIDADE, rosto, modal,
} from './componentes.js';
import { linhaSolicitacao, verSolicitacao } from './inicio.js';

const quando = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }) : '');
const irPara = (params) => { location.href = url('painel/', params); };

// ---------------------------------------------------------------- Solicitações: lista completa com filtros
export async function secaoSolicitacoes(alvo, { casca }) {
  const f = { estado: param('estado') || 'novas', modalidade: param('modalidade') || '', origem: param('origem') || '', de: param('de') || '', ate: param('ate') || '' };
  const motivos = await api.motivosPadrao().catch(() => ({ recusa: [] }));
  const lista = el('div', {}, [esqueleto(4)]);
  const filtros = el('div', { class: 'u-col' }, [
    chips([['novas', 'Novas'], ['aguardando', 'Aguardando pagamento'], ['confirmadas', 'Confirmadas'], ['concluidas', 'Concluídas'], ['recusadas', 'Recusadas'], ['canceladas', 'Canceladas'], ['', 'Todas']],
      f.estado === 'todas' ? '' : f.estado, (v) => irPara({ tela: 'solicitacoes', ...f, estado: v || 'todas' }), { rotulo: 'Situação' }),
    el('div', { class: 'u-grade-filtros' }, [
      selectFiltro('Modalidade', 'modalidade', f.modalidade, [['', 'Todas'], ['avulsa', 'Diária avulsa'], ['multi_profissional', 'Mais de uma profissional'], ['pacote', 'Pacote']], f),
      selectFiltro('Origem', 'origem', f.origem, [['', 'Todas'], ['instagram', 'Instagram'], ['google', 'Google'], ['indicacao', 'Indicação'], ['whatsapp', 'WhatsApp'], ['outro', 'Outro']], f),
      campoData('Primeira diária de', 'de', f), campoData('até', 'ate', f)]),
  ]);

  const carregar = async () => {
    try {
      const r = await api.painelSolicitacoes({ estado: f.estado === 'todas' ? '' : f.estado, modalidade: f.modalidade, origem: f.origem, de: f.de, ate: f.ate, limite: 100 });
      const depois = () => { carregar(); casca.atualizarContadores(); };
      trocar(lista, el('p', { class: 'p-sec', role: 'status', text: `${r.total} ${r.total === 1 ? 'solicitação' : 'solicitações'}` }),
        r.itens.length ? tabelaExpansivel({
          rotulo: 'Solicitações',
          colunas: [{ rotulo: 'Data/Hora' }, { rotulo: 'Cliente', classe: 'p-principal-cel' }, { rotulo: 'Local', classe: 'p-oculta-celular' }, { rotulo: 'Serviço' }, { rotulo: 'Imóvel', classe: 'p-oculta-celular' },
            { rotulo: 'Valor e horas', classe: 'p-dinheiro' }, { rotulo: 'Ações', classe: 'p-acoes-cel', sr: true }],
          linhas: r.itens.map((s) => linhaSolicitacao(s, motivos.recusa || [], depois)),
        }) : vazio('Nenhuma solicitação com esses filtros.'));
      const aberto = param('pedido') && r.itens.find((x) => x.pedidoId === param('pedido'));
      if (aberto) verSolicitacao(aberto);
      else if (param('pedido')) verSolicitacao({ pedidoId: param('pedido'), cliente: { nome: 'cliente' } });
    } catch (e) { trocar(lista, erroBloco(e, carregar)); }
  };
  trocar(alvo, filtros, lista);
  carregar();
}
function selectFiltro(rot, nome, valor, ops, f) {
  const id = `f-${nome}`;
  const s = el('select', { id }, ops.map(([v, r]) => el('option', { value: v, text: r, selected: v === valor })));
  s.addEventListener('change', () => irPara({ tela: 'solicitacoes', ...f, [nome]: s.value }));
  return el('div', { class: 'campo' }, [el('label', { for: id, text: rot }), s]);
}
function campoData(rot, nome, f) {
  const id = `f-${nome}`;
  const i = el('input', { type: 'date', id, value: f[nome] || '' });
  i.addEventListener('change', () => irPara({ tela: 'solicitacoes', ...f, [nome]: i.value }));
  return el('div', { class: 'campo' }, [el('label', { for: id, text: rot }), i]);
}

// ---------------------------------------------------------------- Clientes: ficha com linha do tempo única
const ICONE_TL = { pedido: 'solicitacoes', pagamento: 'financeiro', mensagem: 'enviar', ocorrencia: 'alerta', acesso: 'clientes' };
export async function fichaCliente(alvo, clienteId, { sessao }) {
  trocar(alvo, esqueleto(6));
  let f;
  try { f = await api.painelFichaCliente(clienteId); } catch (e) { trocar(alvo, erroBloco(e, () => fichaCliente(alvo, clienteId, { sessao }))); return; }
  const c = f.cliente;
  const fatos = [['Solicitações', f.resumo.pedidos], ['Diárias feitas', f.resumo.diariasFeitas], ['Última diária', f.resumo.ultimaDiaria ? formatarData(f.resumo.ultimaDiaria) : '-'],
    ['Próxima diária', f.resumo.proximaDiaria ? formatarData(f.resumo.proximaDiaria) : '-'], ['Total pago', formatarBRL(f.resumo.totalPagoCentavos || 0)]];
  const cab = el('section', { class: 'p-bloco p-bloco-solto' }, [
    el('div', { class: 'u-entre' }, [
      el('div', {}, [el('h2', { text: c.nome }), el('p', { class: 'p-sec u-mt-1', text: [c.tipo === 'empresa' ? `Empresa${c.razaoSocial ? ` · ${c.razaoSocial}` : ''}` : 'Residencial', c.origem === 'importado' ? 'veio do sistema antigo' : c.origem === 'site' ? 'cadastro pelo site' : null, c.temAcesso ? 'tem acesso à conta' : 'sem acesso à conta'].filter(Boolean).join(' · ') })]),
      el('div', { class: 'u-fila' }, [
        c.telefone ? el('span', { class: 'u-lin' }, [zap(c.telefone, c.nome), el('span', { class: 'p-num', text: c.telefone })]) : null,
        c.email ? el('span', { class: 'p-sec', text: c.email }) : null,
        botao('Endereços, condições e faturamento', { ic: 'local', aoClicar: () => abrirFichaCliente(c.id, { admin: sessao?.papel === 'prime_admin' }) }),
      ]),
    ]),
    el('dl', { class: 'p-numeros p-numeros-auto' }, fatos.map(([k, v]) => el('div', {}, [el('dt', { text: k }), el('dd', { text: String(v) })]))),
    (c.pendencias || []).length ? el('p', { class: 'p-sec', text: `Pendências do cadastro: ${c.pendencias.join(', ')}` }) : null,
  ]);
  const linha = el('section', { class: 'p-bloco p-bloco-solto', 'aria-labelledby': 'tl-titulo' }, [
    el('h2', { id: 'tl-titulo', text: 'Linha do tempo' }), el('p', { class: 'p-sec', text: 'Solicitações, pagamentos, mensagens, ocorrências e acessos, do mais recente pro mais antigo.' }),
    f.linhaDoTempo.length ? el('ul', { class: 'p-lista' }, f.linhaDoTempo.map((x) => el('li', { dataset: { tipo: x.tipo } }, [
      el('span', { class: `p-ic-item ${x.tipo === 'pagamento' ? 'ok' : x.tipo === 'ocorrencia' ? 'urgente' : ''}`, 'aria-hidden': 'true' }, [icone(ICONE_TL[x.tipo] || 'ponto', { pequeno: true })]),
      el('span', { class: 'p-texto-item' }, [el('b', { text: x.titulo }), el('span', { text: [quando(x.em), x.detalhe].filter(Boolean).join(' · ') })]),
      x.ref?.pedidoId ? el('a', { class: 'p-btn p-discreto', href: url('painel/', { tela: 'solicitacoes', estado: 'todas', pedido: x.ref.pedidoId }), text: 'Ver' }) : null,
    ]))) : vazio('Nada registrado ainda.'),
  ]);
  const lgpd = el('section', { class: 'p-bloco p-bloco-solto' }, [
    el('h2', { text: 'Privacidade' }),
    el('p', { class: 'p-sec', text: f.consentimentos.length ? f.consentimentos.map((k) => `${k.tipo}: ${k.concedido ? 'aceitou' : 'recusou'} em ${quando(k.em)}`).join(' · ') : 'Sem consentimentos registrados.' }),
    el('p', { class: 'p-sec', text: f.pedidosDados.length ? `Pedidos de dados: ${f.pedidosDados.map((p) => `${p.tipo} (${p.estado})`).join(', ')}` : 'Nenhum pedido de dados (LGPD).' }),
  ]);
  trocar(alvo, el('p', {}, [el('a', { class: 'p-link', href: url('painel/', { tela: 'clientes' }) }, [icone('voltar', { pequeno: true }), 'Voltar pra Clientes'])]), cab, linha, lgpd);
}

/** Linha do tempo e privacidade da cliente (os mesmos blocos da ficha antiga), pra abrir de forma discreta no perfil (7.5). */
export async function linhaDoTempoCliente(alvo, clienteId) {
  trocar(alvo, esqueleto(4));
  let f;
  try { f = await api.painelFichaCliente(clienteId); } catch (e) { trocar(alvo, erroBloco(e, () => linhaDoTempoCliente(alvo, clienteId))); return; }
  const fatos = [['Solicitações', f.resumo.pedidos], ['Diárias feitas', f.resumo.diariasFeitas], ['Total pago', formatarBRL(f.resumo.totalPagoCentavos || 0)]];
  trocar(alvo, el('dl', { class: 'p-numeros p-numeros-auto' }, fatos.map(([k, v]) => el('div', {}, [el('dt', { text: k }), el('dd', { text: String(v) })]))),
    el('h3', { id: 'tl-titulo', text: 'Linha do tempo' }),
    f.linhaDoTempo.length ? el('ul', { class: 'p-lista' }, f.linhaDoTempo.map((x) => el('li', { dataset: { tipo: x.tipo } }, [
      el('span', { class: `p-ic-item ${x.tipo === 'pagamento' ? 'ok' : x.tipo === 'ocorrencia' ? 'urgente' : ''}`, 'aria-hidden': 'true' }, [icone(ICONE_TL[x.tipo] || 'ponto', { pequeno: true })]),
      el('span', { class: 'p-texto-item' }, [el('b', { text: x.titulo }), el('span', { text: [quando(x.em), x.detalhe].filter(Boolean).join(' · ') })]),
      x.ref?.pedidoId ? el('a', { class: 'p-btn p-discreto', href: url('painel/', { tela: 'solicitacoes', estado: 'todas', pedido: x.ref.pedidoId }), text: 'Ver' }) : null,
    ]))) : vazio('Nada registrado ainda.'),
    el('h3', { text: 'Privacidade' }),
    el('p', { class: 'p-sec', text: f.consentimentos.length ? f.consentimentos.map((k) => `${k.tipo}: ${k.concedido ? 'aceitou' : 'recusou'} em ${quando(k.em)}`).join(' · ') : 'Sem consentimentos registrados.' }),
    el('p', { class: 'p-sec', text: f.pedidosDados.length ? `Pedidos de dados: ${f.pedidosDados.map((p) => `${p.tipo} (${p.estado})`).join(', ')}` : 'Nenhum pedido de dados (LGPD).' }));
}

// ---------------------------------------------------------------- Profissionais: Equipe (spec da Isa 03/12/2026, seção 04; imagem prof-01)
const CHIPS_SITUACAO = [['', 'Todas', 'todas'], ['ativa', 'Ativas'], ['em_avaliacao', 'Em avaliação'], ['aprovada_sem_inicio', 'Aprovadas sem início'], ['afastada', 'Afastadas'], ['inativa', 'Inativas'], ['bloqueada', 'Bloqueadas']];
const TOM_SITUACAO = { ativa: 'ok', em_avaliacao: 'info', aprovada_sem_inicio: 'info', afastada: 'aviso', inativa: 'neutro', bloqueada: 'erro', reprovada: 'neutro' };
/** 4.2: residencial e comercial juntos viram o ícone R+C; passadoria, o ferro; condominial, o prédio (nome no hover e no foco). */
function iconesHabilidade(hs = []) {
  const r = hs.includes('residencial'); const c = hs.includes('empresarial');
  const itens = [];
  const um = (ic, letra, nome) => el('span', { class: 'eq-hab', role: 'img', 'aria-label': nome, title: nome, tabindex: '0' }, [icone(ic, { pequeno: true }), letra ? el('b', { 'aria-hidden': 'true', text: letra }) : null]);
  if (r && c) itens.push(um('vassoura', 'R+C', 'Residencial e comercial')); else if (r) itens.push(um('vassoura', 'R', 'Residencial')); else if (c) itens.push(um('vassoura', 'C', 'Comercial'));
  if (hs.includes('condominial')) itens.push(um('predio', '', 'Condominial'));
  if (hs.includes('passadoria')) itens.push(um('ferro', '', 'Passadoria'));
  // compatibilidade: o teste e a tela antiga procuram os ícones por nome dentro de .p-habilidades
  return el('span', { class: 'p-habilidades eq-habs', role: 'list', 'aria-label': 'Habilidades' }, itens.map((x) => el('span', { role: 'listitem' }, [x])));
}
function iconesRestricao(rs = {}) {
  const x = [];
  if (rs.alergiaGatos || rs.alergiaCaes) x.push(el('span', { class: 'eq-obs eq-obs-alergia', role: 'img', title: `Alergia a ${[rs.alergiaCaes && 'cães', rs.alergiaGatos && 'gatos'].filter(Boolean).join(' e ')}`, 'aria-label': 'Alergia a animais', tabindex: '0' }, [icone('gato', { pequeno: true }), el('b', { 'aria-hidden': 'true', text: 'A' })]));
  if (rs.medoCaes || rs.medoGatos) x.push(el('span', { class: 'eq-obs eq-obs-medo', role: 'img', title: `Medo de ${[rs.medoCaes && 'cães', rs.medoGatos && 'gatos'].filter(Boolean).join(' e ')}`, 'aria-label': 'Medo de animais', tabindex: '0' }, [icone('cachorro', { pequeno: true }), el('b', { 'aria-hidden': 'true', text: 'M' })]));
  if (rs.produtos) x.push(el('span', { class: 'eq-obs', role: 'img', title: `Restrição a produtos: ${rs.produtos}`, 'aria-label': 'Restrição a produtos', tabindex: '0' }, [icone('alerta', { pequeno: true })]));
  return x.length ? el('span', { class: 'eq-obs-lista' }, x) : el('span', { class: 'p-sec', text: '—' });
}
export async function secaoEquipe(alvo, { sessao } = {}) {
  const est = { situacao: param('situacao') || '', busca: param('busca') || '', filtros: {} };
  const corpo = el('div', { class: 'u-col eq' }, [esqueleto(4)]);
  const busca = el('input', { type: 'search', id: 'eq-busca', placeholder: 'Buscar profissional por nome, CPF, telefone, cidade ou bairro...', 'aria-label': 'Buscar profissional por nome, CPF, telefone, cidade ou bairro', value: est.busca });
  let espera; busca.addEventListener('input', () => { clearTimeout(espera); espera = setTimeout(() => { est.busca = busca.value; carregar(); }, 300); });
  const filtrosBtn = botao('Filtros', { ic: 'funil', aoClicar: () => abrirFiltros() });
  const carregar = async () => {
    let r;
    try { r = await api.painelProfissionais({ busca: est.busca, situacao: est.situacao }); } catch (e) { trocar(corpo, erroBloco(e, carregar)); return; }
    const c = r.contagens || {};
    const chips = el('div', { class: 'eq-chips', role: 'group', 'aria-label': 'Situação cadastral' }, CHIPS_SITUACAO.filter(([k]) => !k || c[k] || ['ativa', 'em_avaliacao', 'aprovada_sem_inicio', 'inativa'].includes(k)).map(([k, t, ck]) => {
      const b = el('button', { type: 'button', class: 'eq-chip', 'aria-pressed': String(est.situacao === k), dataset: { situacao: k || 'todas' }, text: `${t} (${c[ck || k] || 0})` });
      b.addEventListener('click', () => { est.situacao = k; carregar(); }); return b; }));
    const f = est.filtros;
    const itens = (r.itens || []).filter((d) => (!f.cidade || d.cidade === f.cidade) && (!f.habilidade || d.habilidades.includes(f.habilidade)) && (!f.perfil || d.perfilExecucao === f.perfil)
      && (!f.avaliacao || (d.mediaAvaliacoes || 0) >= Number(f.avaliacao)) && (!f.alertas || d.ocorrenciasAbertas > 0 || d.documentosVencidos > 0 || Object.keys(d.restricoes || {}).length)
      && (!f.disponibilidade || (f.disponibilidade === 'com' ? (d.disponibilidade?.dias || []).length : !(d.disponibilidade?.dias || []).length)));
    const linhas = itens.map((d) => {
      const dias = diasHabituais(d.disponibilidade?.dias || []);
      const alerta = d.ocorrenciasAbertas ? el('span', { class: 'eq-alerta eq-alerta-erro', title: `${d.ocorrenciasAbertas} ocorrência(s) em aberto`, role: 'img', 'aria-label': `${d.ocorrenciasAbertas} ocorrência(s) em aberto`, tabindex: '0' }, [icone('erro', { pequeno: true }), el('b', { 'aria-hidden': 'true', text: String(d.ocorrenciasAbertas) })])
        : d.documentosVencidos ? el('span', { class: 'eq-alerta', title: 'Documento vencido', role: 'img', 'aria-label': 'Documento vencido', tabindex: '0' }, [icone('aviso', { pequeno: true })]) : el('span', { class: 'p-sec', text: '—' });
      return el('tr', { class: 'p-lin', dataset: { profissional: d.id, situacao: d.situacao || '' } }, [
        el('td', {}, [el('span', { class: 'eq-prof' }, [rosto(d.nome, d.foto), el('span', { class: 'eq-nome' }, [el('a', { href: url('painel/', { tela: 'profissionais', profissional: d.id }), text: d.nome }),
          el('small', { text: d.situacao === 'aprovada_sem_inicio' ? 'Aprovada, sem diária ainda' : desdeTexto(d.dataInicio) || '' })])])]),
        el('td', {}, [d.bairro || d.cidade ? el('span', { class: 'eq-regiao' }, [icone('local', { pequeno: true }), el('span', {}, [el('b', { text: d.bairro || '' }), el('small', { text: d.cidade ? `${d.cidade}/MG` : '' })])]) : el('span', { class: 'p-sec', text: '—' })]),
        el('td', {}, [iconesHabilidade(d.habilidades)]),
        el('td', {}, [iconesRestricao(d.restricoes)]),
        el('td', {}, [el('span', { class: 'eq-dias', role: 'img', 'aria-label': `Dias habituais: ${dias.filter((x) => x.ativo).length ? ['segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'].filter((_, i) => dias[i].ativo).join(', ') : 'nenhum'}` },
          dias.map((x) => el('span', { class: x.ativo ? 'eq-dia' : 'eq-dia eq-dia-nao', 'aria-hidden': 'true', text: x.ativo ? x.letra : '–' })))]),
        el('td', {}, [d.perfilExecucao ? el('span', { class: 'eq-perfil' }, [icone('brilho', { pequeno: true }), ` ${PERFIS_EXECUCAO[d.perfilExecucao]}`]) : el('span', { class: 'eq-perfil p-sec' }, [icone('ponto', { pequeno: true }), ' A definir'])]),
        el('td', {}, [d.mediaAvaliacoes ? el('span', { class: 'eq-nota' }, [el('b', {}, [icone('estrela', { pequeno: true }), ` ${String(d.mediaAvaliacoes).replace('.', ',')}`]), el('small', { text: `${d.diariasRealizadas} diárias` })])
          : el('span', { class: 'eq-nota' }, [el('b', { text: '—' }), el('small', { text: `${d.diariasRealizadas || 0} diárias` })])]),
        el('td', {}, [alerta]),
        el('td', {}, [d.situacao ? el('span', { class: `eq-situ eq-situ-${TOM_SITUACAO[d.situacao] || 'neutro'}` }, [el('span', { class: 'eq-ponto', 'aria-hidden': 'true' }), SITUACOES_CADASTRAIS[d.situacao]]) : null]),
        el('td', {}, [el('span', { class: 'eq-acesso', role: 'img', 'aria-label': d.acessoPortal ? 'Com acesso ao portal' : 'Sem acesso ao portal', title: d.acessoPortal ? 'Com acesso ao portal' : 'Sem acesso ao portal', tabindex: '0' },
          [icone('celular', { pequeno: true }), icone(d.acessoPortal ? 'ok' : 'relogio', { pequeno: true })])]),
        el('td', { class: 'p-acoes-cel' }, [el('span', { class: 'eq-acoes' }, [
          el('a', { class: 'eq-ic-btn', href: url('painel/', { tela: 'profissionais', profissional: d.id }), 'aria-label': `Ver ${d.nome}`, title: 'Ver' }, [icone('olho', { pequeno: true })]),
          zap(d.telefone, d.nome),
          botao('Habilidades', { tom: 'discreto', ic: 'editar', soIcone: true, rotulo: `Habilidades de ${d.nome}`, aoClicar: () => editarHabilidades(d, carregar) }),
          botao('Carteira', { tom: 'discreto', ic: 'carteira', soIcone: true, rotulo: `Carteira de ${d.nome}`, aoClicar: () => carteiraProfissional(d, { admin: sessao?.papel === 'prime_admin' }) })])]),
      ]);
    });
    const tab = linhas.length ? el('div', { class: 'p-tabela-wrap' }, [el('table', { class: 'p-tabela eq-tabela', 'aria-label': 'Profissionais' }, [
      el('thead', {}, [el('tr', {}, ['Profissional', 'Região', 'Habilidades', 'Obs.', 'Disp. habitual', 'Perfil', 'Avaliação', 'Alertas e ocorrências', 'Situação', 'Acesso', 'Ações'].map((t) => el('th', { scope: 'col', text: t })))]),
      el('tbody', {}, linhas)])]) : vazio('Nenhuma profissional com essa busca ou esses filtros.');
    trocar(corpo, el('div', { class: 'eq-barra' }, [chips, el('label', { class: 'eq-busca' }, [icone('busca', { pequeno: true }), busca]), filtrosBtn]), tab,
      el('p', { class: 'p-sec eq-total', text: `Mostrando ${itens.length} de ${c.todas || 0} profissionais` }));
    const aberta = param('profissional') && (r.itens || []).find((x) => x.id === param('profissional'));
    if (aberta && !corpo.dataset.aberta) { corpo.dataset.aberta = '1'; editarHabilidades(aberta, carregar); }
  };
  function abrirFiltros() {
    const f = { ...est.filtros };
    const sel = (k, rot, ops) => { const s2 = el('select', { 'aria-label': rot }, [el('option', { value: '', text: 'Todas' }), ...ops.map(([v, t]) => el('option', { value: v, selected: f[k] === v || null, text: t }))]); s2.addEventListener('change', () => { f[k] = s2.value || undefined; }); return el('label', { class: 'campo' }, [el('span', { text: rot }), s2]); };
    modal({ titulo: 'Filtros', corpo: el('div', { class: 'u-col' }, [
      sel('habilidade', 'Habilidades', [['residencial', 'Residencial'], ['empresarial', 'Comercial'], ['condominial', 'Condominial'], ['passadoria', 'Passadoria']]),
      sel('perfil', 'Perfil de execução', Object.entries(PERFIS_EXECUCAO)), sel('disponibilidade', 'Disponibilidade', [['com', 'Com dias habituais'], ['sem', 'Sem dias habituais']]),
      sel('avaliacao', 'Avaliação mínima', [['4.5', '4,5 ou mais'], ['4', '4 ou mais'], ['3', '3 ou mais']]), sel('alertas', 'Alertas e restrições', [['1', 'Com alerta ou restrição']]),
    ]), botoes: (fechar) => [botao('Limpar', { aoClicar: () => { est.filtros = {}; fechar(); carregar(); } }), botao('Aplicar', { tom: 'primario', aoClicar: () => { est.filtros = Object.fromEntries(Object.entries(f).filter(([, v]) => v)); fechar(); carregar(); } })] });
  }
  trocar(alvo, corpo);
  carregar();
}
function editarHabilidades(d, depois) {
  const caixas = Object.entries(ROTULO_HABILIDADE).map(([k, r]) => {
    const id = `hab-${k}`;
    return { k, input: el('input', { type: 'checkbox', id, checked: d.habilidades.includes(k) }), label: r, id };
  });
  const corpo = el('div', { class: 'u-col' }, [
    avatar(d.nome, { habilidades: d.habilidades }),
    el('fieldset', { class: 'u-grupo' }, [el('legend', { class: 'p-sec', text: 'Serviços que ela faz bem (aparecem como ícones na agenda e no Início)' }),
      ...caixas.map((c) => el('label', { for: c.id, class: 'u-fila' }, [c.input, c.label]))]),
  ]);
  const fechar = painelLateral({ titulo: `Habilidades de ${d.nome.split(' ')[0]}`, corpo });
  const salvar = botao('Salvar habilidades', { tom: 'primario', acao: () => api.salvarHabilidades(d.id, caixas.filter((c) => c.input.checked).map((c) => c.k)), sucesso: 'Habilidades salvas.', aoSucesso: () => { fechar(); depois(); } });
  corpo.append(el('div', {}, [salvar]), el('p', {}, [el('a', { class: 'p-link', href: url('painel/', { tela: 'profissionais', aba: 'cadastros' }), text: 'Documentos, disponibilidade, bloqueios e repasse' })]));
}

// ---------------------------------------------------------------- Financeiro: adiantamentos e reembolsos
export async function secaoAdiantamentos(alvo) {
  const lista = el('div', {}, [esqueleto(3)]);
  const carregar = async () => {
    try {
      const r = await api.listarSolicitacoesProfissional({});
      trocar(lista, r.itens.length ? tabelaExpansivel({
        rotulo: 'Adiantamentos e reembolsos',
        colunas: [{ rotulo: 'Profissional', classe: 'p-principal-cel' }, { rotulo: 'Tipo' }, { rotulo: 'Valor', classe: 'p-dinheiro' }, { rotulo: 'Pedido em' }, { rotulo: 'Situação' }, { rotulo: 'Ações', classe: 'p-acoes-cel', sr: true }],
        linhas: r.itens.map((x) => ({
          rotulo: x.profissional?.nome, dataset: { solicitacao: x.id },
          celulas: [el('span', { class: 'p-forte', text: x.profissional?.nome || '' }), x.tipo === 'adiantamento' ? 'Adiantamento' : 'Uber / transporte', el('span', { class: 'p-num', text: formatarBRL(x.valorCentavos) }), quando(x.criadoEm),
            x.estado === 'pendente' ? selo('Pendente', 'aguardando') : x.estado === 'aprovada' ? selo('Aprovado', 'ok') : selo('Recusado', 'urgente'),
            x.estado === 'pendente' ? el('span', { class: 'u-lin' }, [
              botao('Aprovar', { tom: 'ok', ic: 'check', acao: (k) => api.decidirSolicitacaoProfissional(x.id, 'aprovada', null, { chave: k }), sucesso: 'Aprovado.', aoSucesso: carregar }),
              botaoRecusar(x, carregar)]) : el('span', { class: 'p-sec', text: x.motivo || '' })],
          detalhe: x.descricao || x.motivo ? () => detalhe([['Descrição', x.descricao || ''], ['Motivo da recusa', x.motivo || '']]) : null,
        })),
      }) : tudoResolvido('Nenhum pedido de adiantamento ou reembolso.'));
    } catch (e) { trocar(lista, erroBloco(e, carregar)); }
  };
  // item 10 (complemento 3): adicional de alimentação como lançamento separado no Financeiro (fora do repasse)
  const ali = el('div', { dataset: { adicionais: '' } }, [esqueleto(2)]);
  const carregarAli = async () => {
    try { trocar(ali, tabelaAdicionais(await api.adicionaisAlimentacaoLista({}), carregarAli)); } catch (e) { trocar(ali, erroBloco(e, carregarAli)); }
  };
  trocar(alvo, el('div', { class: 'u-fim' }, [botao('Registrar pedido da profissional', { ic: 'dinheiro_mao', aoClicar: () => registrarPedido(carregar) })]), lista,
    el('h2', { class: 'u-mt-6', text: 'Adicionais de alimentação' }), el('p', { class: 'p-sec', text: 'Diárias de 6h e 8h, quando aplicável. Repasse integral no próprio dia, antes do almoço, separado do repasse habitual.' }), ali);
  carregar(); carregarAli();
}
const SIT_ALI = { pendente: ['A pagar', 'aguardando'], pago: ['Pago', 'ok'], cancelado: ['Cancelado (diária cancelada)', ''] };
export function tabelaAdicionais(itens, depois, { comProfissional = true } = {}) {
  if (!itens.length) return tudoResolvido('Nenhum adicional de alimentação.');
  return el('div', { class: 'p-tabela-rolagem' }, [el('table', { class: 'p-tabela' }, [
    el('thead', {}, [el('tr', {}, [el('th', { text: 'Lançamento' }), el('th', { text: 'Data' }), comProfissional ? el('th', { text: 'Profissional' }) : null, el('th', { text: 'Valor' }), el('th', { text: 'Situação' }), el('th', { text: '' })])]),
    el('tbody', {}, itens.map((x) => el('tr', { dataset: { adicional: x.id, situacao: x.situacao } }, [
      el('td', { text: x.tipo }), el('td', { text: formatarData(x.data) }), comProfissional ? el('td', { text: x.profissional || '—' }) : null,
      el('td', { class: 'p-num', text: formatarBRL(x.valorCentavos) }), el('td', {}, [selo(...(SIT_ALI[x.situacao] || [x.situacao, '']))]),
      el('td', {}, [x.situacao === 'pendente' ? botao('OK', { tom: 'primario', rotulo: `Confirmar o pagamento do adicional de ${x.profissional || ''}`, acao: (k) => api.confirmarAdicionalAlimentacao(x.id, { chave: k }), sucesso: 'Pagamento confirmado.', aoSucesso: depois })
        : el('span', { class: 'p-sec', text: x.pagoEm ? `${quando(x.pagoEm)}${x.pagoPor ? ` · ${x.pagoPor}` : ''}` : '' })]),
    ])))])]);
}
/** Carteira da profissional (item 10): chave Pix e os adicionais de alimentação, separados do repasse. */
export function carteiraProfissional(d, { admin }) {
  const corpo = el('div', { class: 'u-col', dataset: { carteira: d.id } }, [esqueleto(3)]);
  painelLateral({ titulo: `Carteira: ${d.nome}`, corpo });
  const desenhar = async () => {
    let itens;
    try { itens = await api.adicionaisAlimentacaoLista({ diarista: d.id }); } catch (e) { trocar(corpo, erroBloco(e, desenhar)); return; }
    const pix = el('input', { id: 'cart-pix', maxlength: '77', value: d.chavePix || '', readonly: !admin || null });
    const pago = itens.filter((x) => x.situacao === 'pago').reduce((s, x) => s + x.valorCentavos, 0);
    trocar(corpo,
      el('div', { class: 'campo' }, [el('label', { for: 'cart-pix', text: 'Chave Pix' }), pix]),
      admin ? botao('Salvar chave Pix', { acao: async () => { const r = await api.salvarChavePixProfissional(d.id, pix.value); d.chavePix = r.chavePix; return r; }, sucesso: 'Chave Pix salva.' }) : null,
      el('h3', { class: 'u-mt-5', text: 'Adicional de alimentação' }),
      el('p', { class: 'p-sec', text: `Pago no total: ${formatarBRL(pago)}. Lançamento separado: não desconta do repasse habitual nem entra no fechamento.` }),
      tabelaAdicionais(itens, desenhar, { comProfissional: false }));
  };
  desenhar();
}
function botaoRecusar(x, depois) {
  const b = botao('Recusar', { tom: 'perigo', ic: 'fechar', aoClicar: async () => {
    const m = await pedirMotivo({ titulo: 'Recusar o pedido', rotuloConfirmar: 'Recusar', consequencia: 'O motivo fica registrado no histórico.' });
    if (m) executarAcao(b, (k) => api.decidirSolicitacaoProfissional(x.id, 'recusada', m.texto, { chave: k }), { sucesso: 'Recusado.', aoSucesso: depois });
  } });
  return b;
}
async function registrarPedido(depois) {
  const pros = (await api.listarDiaristas({})).itens.filter((d) => d.status === 'aprovada');
  const sel = el('select', { id: 'rp-prof' }, pros.map((d) => el('option', { value: d.id, text: d.nome })));
  const tipo = el('select', { id: 'rp-tipo' }, [el('option', { value: 'adiantamento', text: 'Adiantamento' }), el('option', { value: 'reembolso_transporte', text: 'Uber / transporte' })]);
  const valor = el('input', { id: 'rp-valor', inputmode: 'decimal', placeholder: '0,00' });
  const desc = el('input', { id: 'rp-desc', maxlength: '280' });
  const erro = el('p', { class: 'p-erro-campo', 'aria-live': 'polite' });
  const corpo = el('div', { class: 'u-col' }, [
    ...[['rp-prof', 'Profissional', sel], ['rp-tipo', 'Tipo', tipo], ['rp-valor', 'Valor (R$)', valor], ['rp-desc', 'Descrição (opcional)', desc]].map(([id, r, i]) => el('div', { class: 'campo' }, [el('label', { for: id, text: r }), i])), erro,
  ]);
  const fechar = painelLateral({ titulo: 'Registrar pedido da profissional', corpo });
  const salvar = botao('Registrar', { tom: 'primario', aoClicar: () => {
    const centavos = Math.round(Number(String(valor.value).replace(/\./g, '').replace(',', '.')) * 100);
    if (!sel.value || !Number.isFinite(centavos) || centavos <= 0) { erro.textContent = 'Escolha a profissional e um valor maior que zero'; return; }
    executarAcao(salvar, (k) => api.registrarSolicitacaoProfissional({ diaristaId: sel.value, tipo: tipo.value, valorCentavos: centavos, descricao: desc.value }, { chave: k }), { sucesso: 'Pedido registrado. Ele aparece em "Precisa de você".', aoSucesso: () => { fechar(); depois(); } });
  } });
  corpo.append(salvar);
}

// ---------------------------------------------------------------- Gestão > Configurações: motivos e meta
export async function secaoMotivosMeta(alvo, { sessao }) {
  const admin = sessao?.papel === 'prime_admin';
  const meta = bloco({ id: 'gestao-meta', titulo: 'Meta de diárias do mês', ic: 'meta', recolhivel: false, carregar: async () => {
    const r = await api.painelIndicadoresHome(null);
    const pct = el('input', { id: 'meta-pct', type: 'number', min: '0', max: '100', step: '1', value: String(r.meta.percentual), disabled: !admin });
    const salvar = admin ? botao('Salvar meta', { tom: 'primario', acao: () => api.salvarMeta(Number(pct.value)), sucesso: 'Meta salva.', aoSucesso: () => meta.recarregar() }) : null;
    return { sub: 'Quantos por cento a mais que as diárias realizadas no mês anterior.', conteudo: el('div', { class: 'u-fim-base' }, [
      el('div', { class: 'campo' }, [el('label', { for: 'meta-pct', text: 'Meta (%)' }), pct]), salvar,
      admin ? null : el('p', { class: 'p-sec', text: 'Só a administração muda a meta.' })]) };
  } });
  const mot = bloco({ id: 'gestao-motivos', titulo: 'Motivos de recusa e de cancelamento', ic: 'rosca', recolhivel: false, carregar: async () => {
    const r = await api.listarMotivos();
    const grupo = (tipo, titulo) => el('div', { class: 'u-col-2' }, [el('h3', { text: titulo }),
      el('ul', { class: 'p-lista' }, r.itens.filter((m) => m.tipo === tipo).map((m) => el('li', { dataset: { motivo: `${m.tipo}:${m.codigo}` } }, [
        el('span', { class: 'p-texto-item' }, [el('b', { text: m.rotulo }), el('span', { text: m.ativo ? 'na lista' : 'fora da lista' })]),
        admin && m.codigo !== 'outro' ? botao(m.ativo ? 'Tirar da lista' : 'Voltar pra lista', { acao: () => api.salvarMotivo({ tipo: m.tipo, codigo: m.codigo, rotulo: m.rotulo, ativo: !m.ativo }), aoSucesso: () => mot.recarregar() }) : null,
      ]))),
      admin ? novoMotivo(tipo, () => mot.recarregar()) : null]);
    return { sub: 'A lista que aparece ao recusar ou cancelar. Alimenta o gráfico de motivos do Início. "Outro" fica sempre.',
      conteudo: el('div', { class: 'p-grade p-grade-2' }, [grupo('recusa', 'Recusa'), grupo('cancelamento', 'Cancelamento')]) };
  } });
  trocar(alvo, meta.raiz, mot.raiz);
  meta.recarregar(); mot.recarregar();
}
function novoMotivo(tipo, depois) {
  const id = `novo-${tipo}`;
  const i = el('input', { id, maxlength: '80', placeholder: 'Novo motivo' });
  const b = botao('Adicionar', { aoClicar: () => { if (i.value.trim().length < 3) { i.focus(); return; } executarAcao(b, () => api.salvarMotivo({ tipo, rotulo: i.value }), { sucesso: 'Motivo adicionado.', aoSucesso: depois }); } });
  return el('div', { class: 'u-fim-base' }, [el('div', { class: 'campo u-cresce' }, [el('label', { for: id, text: `Novo motivo de ${tipo === 'recusa' ? 'recusa' : 'cancelamento'}` }), i]), b]);
}


// ---------------------------------------------------------------- Configurações da Prime > Prazos e valores (rodada 30/11, item 11)
const ROTULO_HIST = {
  'config_clientes.lgpd.diasPrazo': 'LGPD: prazo', 'config_clientes.lgpd.diasAviso': 'LGPD: aviso', 'config_clientes.lgpd.porTipo': 'LGPD: prazo por tipo',
  'config_pacotes.cobrancaJanelaDias': 'Pacotes: janela das próximas cobranças', 'config_pacotes.renovacao': 'Pacotes: renovação automática',
  'config_prime.pacoteValidadeDias': 'Pacotes: validade', 'config_prime.alimentacaoValorCentavos': 'Adicional de alimentação',
};
function textoValor(tipo, v) {
  if (v === null || v === undefined) return tipo === 'dias_opcional' ? 'usa o prazo geral' : '—';
  if (tipo === 'chave') return v ? 'Ligada' : 'Desligada';
  if (tipo === 'centavos') return formatarBRL(v);
  return `${v} ${v === 1 ? 'dia' : 'dias'}`;
}
const textoHist = (v) => (v === null || v === undefined ? '—' : typeof v === 'object' ? (v.automaticaLigada !== undefined ? (v.automaticaLigada ? 'ligada' : 'desligada') : JSON.stringify(v)) : String(v));

export async function secaoPrazosValores(alvo, { sessao }) {
  const admin = sessao?.papel === 'prime_admin';
  const { ITENS_PRAZOS } = await import('../../domain/prazos-valores.js');
  trocar(alvo, esqueleto(4));
  let r;
  try { r = await api.prazosValores(); } catch (e) { trocar(alvo, erroBloco(e, () => secaoPrazosValores(alvo, { sessao }))); return; }
  const linhas = ITENS_PRAZOS.map(([chave, rotulo, tipo, min, max]) => {
    const v = r.valores[chave];
    const id = `pv-${chave.replace(/\./g, '-')}`;
    let entrada = null; let salvar = null;
    if (admin && tipo === 'chave') {
      salvar = botao(v ? 'Desligar' : 'Ligar', { acao: () => api.salvarPrazoValor(chave, !v), sucesso: 'Configuração salva.', aoSucesso: () => secaoPrazosValores(alvo, { sessao }) });
    } else if (admin) {
      entrada = el('input', { id, type: 'number', min: String(tipo === 'centavos' ? min / 100 : min), max: String(tipo === 'centavos' ? max / 100 : max), step: tipo === 'centavos' ? '0.01' : '1',
        value: v === null || v === undefined ? '' : String(tipo === 'centavos' ? (v / 100).toFixed(2) : v), placeholder: tipo === 'dias_opcional' ? 'geral' : '', 'aria-label': rotulo });
      salvar = botao('Salvar', { acao: () => {
        const t = entrada.value.trim();
        const valor = t === '' && tipo === 'dias_opcional' ? null : tipo === 'centavos' ? Math.round(Number(t.replace(',', '.')) * 100) : Number(t);
        return api.salvarPrazoValor(chave, valor);
      }, sucesso: 'Configuração salva.', aoSucesso: () => secaoPrazosValores(alvo, { sessao }) });
    }
    const aviso = chave === 'renovacaoAutomatica' ? el('p', { class: 'p-sec pv-aviso', text: 'Desligada para clientes reais até a autorização da Isa. Ligada, a rotina só renova pacotes de clientes fictícias (demonstração e testes).' }) : null;
    return el('tr', { dataset: { prazo: chave } }, [
      el('td', {}, [el('b', { text: rotulo }), aviso]),
      el('td', { dataset: { atual: '' }, text: textoValor(tipo, v) }),
      el('td', {}, admin ? [el('div', { class: 'u-fila' }, [entrada, salvar])] : []),
    ]);
  });
  const hist = r.historico.length ? el('ul', { class: 'p-lista pv-hist' }, r.historico.slice(0, 30).map((h) => el('li', { text: `${quando(h.em)} · ${h.por}: ${ROTULO_HIST[h.chave] || h.chave}, de ${textoHist(h.de)} para ${textoHist(h.para)}` })))
    : el('p', { class: 'p-sec', text: 'Nenhuma alteração ainda.' });
  trocar(alvo,
    admin ? null : el('p', { class: 'alerta alerta-info', text: 'Só a administração altera estes valores.' }),
    el('div', { class: 'p-tabela-rolagem' }, [el('table', { class: 'p-tabela pv-tabela' }, [
      el('thead', {}, [el('tr', {}, [el('th', { text: 'Configuração' }), el('th', { text: 'Valor atual' }), el('th', { text: admin ? 'Alterar' : '' })])]),
      el('tbody', {}, linhas)])]),
    el('h2', { class: 'u-mt-6', text: 'Histórico de alterações' }), hist);
}

// ---------------------------------------------------------------- Ajuda e Treinamento (rodada 30/11, item 2)
export async function secaoAjudaTreinamento(alvo) {
  trocar(alvo, el('div', { class: 'p-vazio-grande' }, [icone('ajuda'), vazio('Em breve: vídeos, procedimentos e materiais de consulta')]));
}
