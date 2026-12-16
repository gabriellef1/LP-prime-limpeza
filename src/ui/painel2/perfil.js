// Perfil individual da cliente (spec-modulo-clientes.md, seções 06 a 09): cabeçalho padronizado em todas as abas e as abas
// Resumo, Atendimentos, Endereços e Imóveis e Pacotes (fase F), Financeiro (fase G), Contratos e Reclamações (fase H).
// Reaproveita a pele do painel e os componentes do módulo Clientes. Conteúdo de pessoas sempre como texto. Na URL só o id.
import { el, trocar } from '../dom.js';
import { url } from '../../config/app.js';
import { api } from '../../services/api.js';
import { executarAcao, mensagemErro } from '../acoes.js';
import { formatarData, formatarInstante } from '../../domain/calendario.js';
import { formatarBRL } from '../../domain/dinheiro.js';
import { SERVICOS_AGENDAMENTO as SERVICOS } from '../../config/agendamento.js';
import { icone, ICONE_SERVICO } from './icones.js';
import { botao, zap, esqueleto, vazio, modal, erroBloco, guardado, fotoUrl } from './componentes.js';
import { gerarCsv, baixarCsv } from '../../domain/csv.js';
import { alertasCliente, gerirAlertas, paginacao, seletor, tabela, menuAcoes } from './clientes.js';
import { abrirFichaCliente } from '../paginas/painel-v3.js';
import { pacotesDaCliente } from './pacotes.js';
import { linhaDoTempoCliente } from './telas.js';
import { financeiroDaCliente } from './perfil-financeiro.js';
import { contratosDaCliente, reclamacoesDaCliente } from './perfil-contratos.js';
import { agendarInterno } from './agendar-interno.js';

export const ABAS_PERFIL = [['resumo', 'Resumo', 'inicio'], ['atendimentos', 'Atendimentos', 'agenda'], ['imoveis', 'Endereços e Imóveis', 'local'],
  ['pacotes', 'Pacotes', 'pacote'], ['financeiro', 'Financeiro', 'carteira'], ['contratos', 'Contratos', 'documento'], ['reclamacoes', 'Reclamações', 'aviso']];
const dig = (t) => String(t || '').replace(/\D/g, '');
const tel = (t) => { const d = dig(t); return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : t || ''; };
const doc = (t, tipo) => { const d = dig(t); if (tipo === 'cnpj' && d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`; return d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : t || '—'; };
const iniciais = (n) => String(n || '').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase();
const nomeServ = (s) => SERVICOS[s]?.titulo || (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, ' ') : '—');
const horas = (min) => (min ? `${Math.round(min / 6) / 10}h`.replace('.', ',') : '—');
const DIA_SEM = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const diaSemana = (d) => DIA_SEM[new Date(`${d}T12:00:00`).getDay()];
const ORIGEM = { site: 'Autoagendamento', importado: 'Sistema anterior', interno: 'Cadastro pela equipe' };
const PERFIL = { avulsa: 'Avulsa', recorrente: 'Recorrente', parceira: 'Parceira' };
const DIAS = [['seg', 'Seg'], ['ter', 'Ter'], ['qua', 'Qua'], ['qui', 'Qui'], ['sex', 'Sex'], ['sab', 'Sáb'], ['dom', 'Dom']];
const SIT_AT = { concluido: ['Concluído', 'selo-sucesso'], agendado: ['Agendado', 'selo-info'], reagendado: ['Reagendado', 'selo-atencao'], cancelado: ['Cancelado', 'selo-erro'] };
const PAG = { pago: ['Pago', 'selo-sucesso', 'ok'], aberto: ['Em aberto', 'selo-atencao', 'relogio'], atraso: ['Em atraso', 'selo-erro', 'alerta'], sem_cobranca: ['Sem cobrança', '', 'ponto'],
  estornado: ['Estornado', '', 'troca'], cancelado: ['Cancelado', '', 'fechar'], pacote: ['Via pacote', 'selo-info', 'pacote'], pacote_aberto: ['Pacote em aberto', 'selo-atencao', 'pacote'],
  pacote_atraso: ['Pacote em atraso', 'selo-erro', 'pacote'] };
const COBERTURA = { atendida: ['Atendimento na área de cobertura', 'selo-sucesso'], adicional: ['Atendida com adicional de deslocamento', 'selo-atencao'], autorizacao: ['Necessita de autorização', 'selo-erro'] };

function irAba(id, aba) { location.href = url('painel/', { tela: 'clientes', cliente: id, sec: aba }); }

// ======================================================================= cabeçalho (6.1)
function cabecalho(c, aba) {
  const f = c.financeiro;
  const ind = (ic, valor, rot, dest, tom = '', extra = null) => {
    const b = el('a', { class: `pf-ind ${tom}`, href: url('painel/', { tela: 'clientes', cliente: c.id, sec: dest }), dataset: { indicador: dest } }, [
      el('span', { class: 'pf-ind-ic', 'aria-hidden': 'true' }, [icone(ic)]), el('span', { class: 'pf-ind-txt' }, [el('b', { text: valor }), el('small', { text: rot }), extra]),
    ]);
    return b;
  };
  const finInd = f.situacao === 'atraso' ? ind('cartao', formatarBRL(f.vencidoCentavos), 'em atraso', 'financeiro', 'pf-erro')
    : f.situacao === 'pendente' ? ind('cartao', formatarBRL(f.pendenteCentavos), 'pendente no prazo', 'financeiro', 'pf-atencao') : ind('cartao', 'Em dia', 'financeiro', 'financeiro', 'pf-ok');
  return el('header', { class: 'pf-cab p-bloco p-bloco-solto' }, [el('div', { class: 'pf-cab-lin' }, [
    el('div', { class: 'pf-id' }, [
      el('span', { class: 'pf-avatar', 'aria-hidden': 'true', text: iniciais(c.nome) }),
      el('div', {}, [
        el('div', { class: 'pf-nome-linha' }, [el('h2', { class: 'pf-nome', text: c.nome }), alertasCliente(c.alertas)]),
        el('p', { class: 'pf-situ' }, [el('span', { class: `pf-ponto ${c.situacao === 'ativo' ? 'ok' : ''}`, 'aria-hidden': 'true' }),
          `${c.situacao === 'ativo' ? 'Cliente ativo' : 'Pré-cadastro'} · ${c.tipo === 'empresa' ? 'Empresa' : 'Residencial'} · ${PERFIL[c.perfilComercial]}`]),
      ]),
    ]),
    el('div', { class: 'pf-inds' }, [
      ind('agenda', String(c.atendimentos), 'atendimentos', 'atendimentos'),
      ind('pacote', c.pacotesAtivos ? String(c.pacotesAtivos) : 'Nenhum', c.pacotesAtivos === 1 ? 'pacote ativo' : c.pacotesAtivos ? 'pacotes ativos' : 'pacote ativo', 'pacotes', c.pacotesAtivos ? 'pf-ok' : ''),
      ind('aviso', String(c.reclamacoes), c.reclamacoes === 1 ? 'reclamação' : 'reclamações', 'reclamacoes', c.reclamacoesPendentes ? 'pf-atencao' : '',
        c.reclamacoesPendentes ? el('span', { class: 'pf-ind-extra', text: `${c.reclamacoesPendentes} pendente${c.reclamacoesPendentes > 1 ? 's' : ''}` }) : null),
      finInd,
      el('a', { class: 'btn btn-p btn-primario pf-novo', href: url('painel/', { tela: 'clientes', cliente: c.id, sec: 'agendar' }) }, [icone('mais_sinal', { pequeno: true }), ' Novo agendamento']),
    ])]),
    el('nav', { class: 'abas pf-abas', 'aria-label': 'Abas do perfil' }, ABAS_PERFIL.map(([k, t, ic]) => el('a', { href: url('painel/', { tela: 'clientes', cliente: c.id, sec: k }), 'aria-current': k === aba ? 'page' : null },
      [icone(ic, { pequeno: true }), ` ${t}`]))),
  ]);
}

export async function perfilCliente(alvo, clienteId, ctx) {
  const aba = ABAS_PERFIL.some(([k]) => k === ctx.sec) ? ctx.sec : ctx.sec === 'agendar' ? 'agendar' : 'resumo';
  trocar(alvo, esqueleto(6));
  let r;
  try { r = await api.perfilCliente(clienteId); } catch (e) { trocar(alvo, erroBloco(e, () => perfilCliente(alvo, clienteId, ctx))); return; }
  const corpo = el('div', { class: 'u-col pf-corpo' });
  // perfil-1 a 7: seta de voltar num círculo, "Clientes > Ana Silva" com o nome em destaque
  trocar(alvo, el('p', { class: 'pf-trilha' }, [el('a', { class: 'p-link', href: url('painel/', { tela: 'clientes' }) }, [icone('voltar', { pequeno: true }), ' Clientes']), el('span', { 'aria-hidden': 'true', text: '>' }), el('b', { text: r.cabecalho.nome })]),
    cabecalho(r.cabecalho, aba), corpo);
  const recarregar = () => perfilCliente(alvo, clienteId, ctx);
  if (aba === 'resumo') resumo(corpo, r, { ...ctx, recarregar });
  else if (aba === 'atendimentos') await atendimentos(corpo, clienteId);
  else if (aba === 'imoveis') await imoveis(corpo, clienteId, { ...ctx, recarregar });
  else if (aba === 'pacotes') await pacotesDaCliente(corpo, clienteId);
  else if (aba === 'financeiro') await financeiroDaCliente(corpo, clienteId, ctx);
  else if (ctx.sec === 'agendar') await agendarInterno(corpo, clienteId, ctx);
  else if (aba === 'contratos') await contratosDaCliente(corpo, clienteId, { ...ctx, telefone: r.dados.telefone });
  else if (aba === 'reclamacoes') await reclamacoesDaCliente(corpo, clienteId, ctx);
  else trocar(corpo, el('section', { class: 'p-bloco p-bloco-solto' }, [el('h2', { text: ABAS_PERFIL.find(([k]) => k === aba)[1] }),
    vazio('Esta aba entra na próxima etapa do módulo. Os dados continuam nas telas de Solicitações e Financeiro.')]));
}

// ======================================================================= Resumo (07)
function cartao(titulo, ic, conteudo, acao) {
  return el('section', { class: 'p-bloco p-bloco-solto pf-cartao' }, [
    el('div', { class: 'pf-cartao-cab' }, [el('span', { class: 'pf-cartao-ic', 'aria-hidden': 'true' }, [icone(ic)]), el('h3', { text: titulo }), acao || null]),
    ...[].concat(conteudo),
  ]);
}
const linhaDado = (ic, texto, extra) => el('li', {}, [icone(ic, { pequeno: true }), el('span', { text: texto }), extra || null]);

/** Resposta 2 da Isa (30/11): situação da restrição, aplicar/retirar pela equipe toda e o histórico (ação, quem, data e hora, motivo). */
function quadroNaoProspectar(r, ctx) {
  const raiz = el('div', { class: 'u-col pf-np', dataset: { naoProspectar: '' } }, [esqueleto(2)]);
  const c = { id: r.cabecalho.id, nome: r.dados.nome };
  (async () => {
    let l;
    try { l = (await api.alertasDoCliente(c.id)).filter((a) => a.tipo === 'nao_prospectar'); } catch (e) { trocar(raiz, el('p', { class: 'p-erro', text: mensagemErro(e) })); return; }
    const ativo = l.find((a) => a.ativo);
    const eventos = l.flatMap((a) => [{ acao: 'Aplicada', em: a.criadoEm, por: a.criadoPor, motivo: a.motivo }, ...(a.retiradoEm ? [{ acao: 'Retirada', em: a.retiradoEm, por: a.retiradoPor, motivo: a.retiradoMotivo }] : [])])
      .sort((x, y) => String(y.em).localeCompare(String(x.em)));
    trocar(raiz,
      el('p', { dataset: { situacao: ativo ? 'ativa' : 'inativa' } }, [el('b', { text: ativo ? 'Restrição ativa' : 'Sem restrição' }), ativo ? el('span', { class: 'p-sec', text: ` desde ${formatarInstante(ativo.criadoEm)}` }) : null]),
      botao(ativo ? 'Retirar restrição' : 'Aplicar restrição', { ic: 'editar', aoClicar: () => gerirAlertas(c, ctx, () => ctx.recarregar?.()) }),
      el('b', { class: 'u-mt-3', text: 'Histórico' }),
      eventos.length ? el('ul', { class: 'p-lista pf-np-hist' }, eventos.map((e) => el('li', { dataset: { acao: e.acao } }, [
        el('span', { text: `${e.acao} em ${formatarInstante(e.em)}${e.por ? ` por ${e.por}` : ''}` }), e.motivo ? el('span', { class: 'p-sec', text: ` · ${e.motivo}` }) : null]))) : vazio('Nenhuma alteração.'));
  })();
  return raiz;
}

function resumo(corpo, r, ctx) {
  const d = r.dados; const cm = r.comercial; const pr = r.preferencias; const o = r.orientacoes;
  const admin = ctx.sessao?.papel === 'prime_admin';
  const dados = cartao('Dados da cliente', 'pessoa', el('ul', { class: 'pf-dados' }, [
    linhaDado('pessoa', d.razaoSocial ? `${d.nome} · ${d.razaoSocial}` : d.nome),
    d.telefone ? linhaDado('telefone', tel(d.telefone), zap(d.telefone, d.nome)) : null,
    d.email ? linhaDado('email', d.email) : null,
    linhaDado('cartao', `${d.tipoDocumento === 'cnpj' ? 'CNPJ' : 'CPF'}: ${doc(d.documento, d.tipoDocumento)}`),
    linhaDado('calendario', `Cadastro: ${d.criadoEm ? formatarData(String(d.criadoEm).slice(0, 10)) : '—'}`),
    linhaDado('alternar', `Origem: ${ORIGEM[d.origem] || d.origem || '—'}`),
    linhaDado('cadeado', d.temAcesso ? 'Tem acesso à conta' : 'Sem acesso à conta'),
  ]), botao('Editar', { ic: 'editar', aoClicar: () => editarDados(r, ctx.recarregar) }));
  const cond = cm.condicao;
  const comercial = cartao('Perfil comercial', 'aperto', [
    el('div', { class: `pf-perfil pf-perfil-${cm.tipo}` }, [el('span', { class: 'pf-perfil-ic', 'aria-hidden': 'true' }, [icone('aperto')]), el('span', {}, [el('b', { text: PERFIL[cm.tipo] }),
      el('span', { class: 'p-sec', text: cm.tipo === 'parceira' ? 'Condições conforme acordo de parceria' : cm.tipo === 'recorrente' ? 'Pacote ou profissional fixa ativos' : 'Contrata por diária' })])]),
    el('ul', { class: 'pf-dados' }, [
      linhaDado('dolar', cond ? `Condição: ${cond.tipo === 'percentual' ? `${cond.valor}% de desconto` : `${formatarBRL(cond.valor)} de desconto`}${cond.validade === 'periodo' && cond.valido_ate ? ` até ${formatarData(cond.valido_ate)}` : ''}${cond.acumula ? ', acumula' : ', não acumula'}` : 'Condição especial: nenhuma'),
    ]),
  ], botao('Condições e faturamento', { ic: 'editar', aoClicar: () => abrirFichaCliente(r.cabecalho.id, { admin }) }));
  // perfil-1: cada item com o ícone à esquerda e o lápis à direita; o botão do cartão é "+ Adicionar" (o mesmo editor)
  const lapis = (rot) => el('button', { type: 'button', class: 'pf-pref-lapis', 'aria-label': `Editar ${rot}`, on: { click: () => editarPreferencias(r, ctx.recarregar) } }, [icone('editar')]);
  const icp = (n) => el('span', { class: 'pf-pref-ic', 'aria-hidden': 'true' }, [icone(n)]);
  const pref = cartao('Preferências e observações', 'estrela', [
    el('dl', { class: 'pf-pref' }, [
      el('div', {}, [el('dt', {}, [icp('estrela'), 'Preferências da cliente', lapis('preferências da cliente')]), el('dd', { text: [pr.profissionalPreferidaNome ? `Prefere ${pr.profissionalPreferidaNome} (sem garantia)` : null,
        pr.diasPreferidos.length ? `Dias: ${pr.diasPreferidos.map((x) => DIAS.find(([k]) => k === x)?.[1]).join(', ')}` : null, pr.horarioPreferido, pr.texto].filter(Boolean).join(' · ') || '—' })]),
      pr.profissionaisFixas.length ? el('div', {}, [el('dt', {}, [icp('pessoa'), 'Profissional fixa', lapis('profissional fixa')]), el('dd', { text: pr.profissionaisFixas.join(', ') })]) : null,
      el('div', {}, [el('dt', {}, [icp('prancheta'), 'Orientações às profissionais', lapis('orientações às profissionais')]), el('dd', { text: o.gerais || '—' })]),
      el('div', {}, [el('dt', {}, [icp('cadeado'), 'Observações internas', lapis('observações internas')]), el('dd', { text: o.internas || '—' })]),
    ]),
    o.destaqueAgenda ? el('p', { class: 'p-sec' }, [icone('info', { pequeno: true }), ' Em destaque na Agenda e Escala']) : null,
    o.historico.length ? el('button', { type: 'button', class: 'p-link pf-hist', text: `Histórico de alterações (${o.historico.length})` }) : null,
  ], botao('Adicionar', { ic: 'mais_sinal', aoClicar: () => editarPreferencias(r, ctx.recarregar) }));
  pref.querySelector('.pf-hist')?.addEventListener('click', () => modal({ titulo: 'Histórico de alterações', corpo: el('ul', { class: 'p-lista' }, [...o.historico].reverse().map((h) => el('li', {}, [
    el('b', { text: h.em ? formatarInstante(h.em) : '—' }), el('span', { text: [h.preferencias && `Preferências: ${h.preferencias}`, h.orientacoes && `Orientações: ${h.orientacoes}`, h.internas && `Internas: ${h.internas}`].filter(Boolean).join(' · ') || 'Sem texto' })]))) }));
  const p = r.proximo;
  // perfil-1: dados do atendimento numa linha; profissional embaixo à esquerda e a situação à direita
  const prox = cartao('Próximo atendimento', 'agenda', p ? el('div', { class: 'u-col pf-prox-2' }, [el('div', { class: 'pf-prox' }, [
    el('span', {}, [icone('calendario', { pequeno: true }), ` ${formatarData(p.data)}`]), el('span', {}, [icone('relogio', { pequeno: true }), ` ${p.horaInicio || '—'} · ${horas(p.duracaoMinutos)}`]),
    el('span', {}, [icone('casa', { pequeno: true }), ` ${p.imovel || '—'}`]),
    el('span', {}, [icone(ICONE_SERVICO[p.servico] || 'casa', { pequeno: true }), ` ${nomeServ(p.servico)}${p.modalidade === 'pacote' ? ' (pacote)' : ''}`])]),
    el('div', { class: 'pf-prox pf-prox-prof' }, [el('span', {}, [el('span', { class: 'pf-mini', 'aria-hidden': 'true', text: iniciais(p.profissional || '?') }), ` ${p.profissional || 'Sem profissional'}`]),
    el('span', { class: `selo ${['confirmado', 'diarista_a_caminho', 'em_andamento'].includes(p.status) ? 'selo-sucesso' : 'selo-info'}`, text: p.status === 'agendado' ? 'Agendado' : 'Confirmado' })]),
  ]) : vazio('Nenhum atendimento futuro.'), el('a', { class: 'btn btn-p btn-secundario', href: url('painel/', { tela: 'agenda' }) }, ['Ver agenda ', icone('externo', { pequeno: true })]));
  const e = r.imovelPrincipal;
  const imovel = cartao('Imóvel principal', 'local', e ? el('div', { class: 'pf-imovel' }, [icone(r.cabecalho.tipo === 'empresa' ? 'predio' : 'casa'), el('div', {}, [el('b', { text: e.apelido || 'Endereço principal' }),
    el('span', { class: 'p-sec', text: [[e.logradouro, e.numero].filter(Boolean).join(', '), e.bairro, [e.cidade, e.uf].filter(Boolean).join('/')].filter(Boolean).join(' – ') })]),
    el('span', { class: 'pf-imovel-tipo', text: r.cabecalho.tipo === 'empresa' ? 'Empresarial' : 'Residencial' })])
    : vazio('Sem endereço salvo.'), el('a', { class: 'btn btn-p btn-secundario', href: url('painel/', { tela: 'clientes', cliente: r.cabecalho.id, sec: 'imoveis' }) }, ['Ver imóveis ', icone('externo', { pequeno: true })]));
  // 7.5: histórico (linha do tempo, mensagens, pagamentos e privacidade) por ação discreta, carregado só ao abrir
  const tl = el('div', { class: 'u-col' });
  const hist = el('details', { class: 'p-bloco p-bloco-solto pf-hist-cli' }, [el('summary', {}, [icone('historico', { pequeno: true }), ' Linha do tempo e histórico']), tl]);
  hist.addEventListener('toggle', () => { if (hist.open && !tl.childElementCount) linhaDoTempoCliente(tl, r.cabecalho.id); });
  const restricao = cartao('Não prospectar', 'calendario_x', quadroNaoProspectar(r, ctx));
  trocar(corpo, el('div', { class: 'pf-grade' }, [el('div', { class: 'u-col' }, [dados, comercial, restricao]), el('div', { class: 'u-col' }, [pref, prox, imovel])]), hist);
}

function campo(rotulo, entrada) { return el('label', { class: 'campo' }, [el('span', { class: 'campo-rotulo', text: rotulo }), entrada]); }

function editarDados(r, depois) {
  const d = r.dados;
  const nome = el('input', { value: d.nome || '', autocomplete: 'off', maxlength: '120' });
  const fone = el('input', { value: tel(d.telefone), inputmode: 'tel', autocomplete: 'off' });
  const email = el('input', { value: d.email || '', type: 'email', autocomplete: 'off' });
  const erro = el('p', { class: 'p-erro', role: 'alert', hidden: true });
  modal({ titulo: 'Editar dados da cliente', corpo: el('div', { class: 'u-col' }, [campo('Nome', nome), campo('Telefone (WhatsApp)', fone), campo('E-mail', email),
    el('p', { class: 'p-sec', text: 'O documento não muda por aqui. As alterações ficam registradas.' }), erro]),
  botoes: (fechar) => [botao('Cancelar', { aoClicar: () => fechar() }), botao('Salvar', { tom: 'primario', aoClicar: async () => {
    erro.hidden = true;
    try { await api.editarDadosCliente(r.cabecalho.id, { nome: nome.value, telefone: fone.value, email: email.value }, { chave: crypto.randomUUID() }); fechar(); depois(); } catch (e) { erro.textContent = mensagemErro(e); erro.hidden = false; }
  } })] });
}

async function editarPreferencias(r, depois) {
  const pr = r.preferencias; const o = r.orientacoes;
  let profs = [];
  try { profs = ((await api.listarDiaristas({}))?.itens || []).filter((x) => x.status === 'aprovada'); } catch { profs = []; }
  const sel = el('select', {}, [el('option', { value: '', text: 'Sem preferência' }), ...profs.map((x) => el('option', { value: x.id, selected: x.id === pr.profissionalPreferida || null, text: x.nome }))]);
  const dias = el('div', { class: 'u-fila', role: 'group', 'aria-label': 'Dias preferidos' }, DIAS.map(([k, t]) => el('label', { class: 'u-lin' }, [el('input', { type: 'checkbox', value: k, checked: pr.diasPreferidos.includes(k) || null }), ` ${t}`])));
  const hora = el('input', { value: pr.horarioPreferido || '', maxlength: '60', placeholder: 'Ex.: pela manhã' });
  const txt = el('textarea', { rows: '2', maxlength: '1000', text: pr.texto || '' });
  const ori = el('textarea', { rows: '3', maxlength: '2000', text: o.gerais || '' });
  const int = el('textarea', { rows: '3', maxlength: '2000', text: o.internas || '' });
  const dest = el('input', { type: 'checkbox', checked: o.destaqueAgenda || null });
  const erro = el('p', { class: 'p-erro', role: 'alert', hidden: true });
  modal({ titulo: 'Preferências e observações', corpo: el('div', { class: 'u-col' }, [
    campo('Profissional de preferência (considerada na escala, sem garantia)', sel), el('fieldset', { class: 'campo' }, [el('legend', { class: 'campo-rotulo', text: 'Dias preferidos' }), dias]),
    campo('Horário preferido', hora), campo('Outras preferências da cliente', txt), campo('Orientações às profissionais (reaproveitadas nas próximas contratações)', ori),
    campo('Observações internas (só a Prime vê)', int), el('label', { class: 'u-lin' }, [dest, ' Destacar na Agenda e Escala']), erro]),
  botoes: (fechar) => [botao('Cancelar', { aoClicar: () => fechar() }), botao('Salvar', { tom: 'primario', aoClicar: async () => {
    erro.hidden = true;
    try {
      await api.salvarPerfilCliente(r.cabecalho.id, { profissionalPreferida: sel.value || null, diasPreferidos: [...dias.querySelectorAll('input:checked')].map((x) => x.value), horarioPreferido: hora.value,
        preferencias: txt.value, orientacoes: ori.value, internas: int.value, destaqueAgenda: dest.checked }, { chave: crypto.randomUUID() });
      fechar(); depois();
    } catch (e) { erro.textContent = mensagemErro(e); erro.hidden = false; }
  } })] });
}

// ======================================================================= Atendimentos (08)
async function atendimentos(corpo, clienteId) {
  const est = { pagina: 1, tamanho: Number(guardado.ler('perfil.tamanho')) || 15, f: {} };
  async function carregar() {
    trocar(corpo, esqueleto(6));
    let r;
    try { r = await api.perfilAtendimentos(clienteId, { ...est.f, pagina: est.pagina, tamanho: est.tamanho }); } catch (e) { trocar(corpo, erroBloco(e, carregar)); return; }
    const muda = (k, v) => { est.f = { ...est.f, [k]: v || undefined }; est.pagina = 1; carregar(); };
    const chip = (k, t, n, ic) => { const b = el('button', { type: 'button', class: 'pf-chip', 'aria-pressed': String(est.f.situacao === k || (!k && !est.f.situacao)) }, [icone(ic, { pequeno: true }), ` ${t} (${n})`]); b.addEventListener('click', () => muda('situacao', k)); return b; };
    const i = r.indicadores;
    const de = el('input', { type: 'date', value: est.f.de || '', 'aria-label': 'De' }); de.addEventListener('change', () => muda('de', de.value));
    const ate = el('input', { type: 'date', value: est.f.ate || '', 'aria-label': 'Até' }); ate.addEventListener('change', () => muda('ate', ate.value));
    // rodada 30/11 (perfil-2 da Isa): os filtros ficam atrás do botão Filtros (abertos quando há filtro em uso)
    const filtrosEmUso = Object.entries(est.f).some(([k, v]) => v && k !== 'situacao');
    const barra = el('div', { class: 'cl-barra pf-barra', id: 'pf-at-filtros', hidden: !filtrosEmUso && !est.filtrosAbertos }, [
      el('label', { class: 'u-lin' }, ['Período ', de, ' a ', ate]),
      seletor('Profissional', est.f.profissional, r.opcoes.profissionais.map((x) => [x.id, x.nome]), (v) => muda('profissional', v)),
      seletor('Imóvel', est.f.imovel, r.opcoes.imoveis.map((x) => [x.id, x.nome]), (v) => muda('imovel', v)),
      seletor('Serviço', est.f.servico, Object.entries(SERVICOS).map(([k, v]) => [k, v.titulo]), (v) => muda('servico', v)),
      seletor('Carga horária', est.f.carga, [4, 6, 8].map((h) => [String(h), `${h}h`]), (v) => muda('carga', v)),
      seletor('Avulso ou pacote', est.f.modalidade, [['avulsa', 'Avulso'], ['pacote', 'Pacote']], (v) => muda('modalidade', v)),
      r.opcoes.pacotes.length ? seletor('Pacote', est.f.pacote, r.opcoes.pacotes.map((x) => [x.id, `Pacote nº ${x.numero ?? '—'}`]), (v) => muda('pacote', v)) : null,
      seletor('Avaliação', est.f.avaliacao, [['recebida', 'Recebida'], ['nao_respondida', 'Não respondida'], ['nao_aplicavel', 'Não aplicável']], (v) => muda('avaliacao', v)),
      seletor('Situação financeira', est.f.financeiro, [['pago', 'Pago'], ['aberto', 'Em aberto'], ['atraso', 'Em atraso']], (v) => muda('financeiro', v)),
      el('label', { class: 'u-lin' }, [Object.assign(el('input', { type: 'checkbox', checked: est.f.reclamacoes || null }), { onchange: (ev) => muda('reclamacoes', ev.target.checked ? '1' : '') }), ' Com reclamação']),
    ]);
    const linhas = r.itens.map((a) => {
      const [st, stc] = SIT_AT[a.situacao]; const [pt, pc, pi] = PAG[a.pagamento] || PAG.sem_cobranca;
      const pag = el('button', { type: 'button', class: `selo ${pc} pf-pag`, title: a.modalidade === 'pacote' ? `Pacote nº ${a.numero ?? '—'}, diária ${a.sequencia} de ${a.diariasPacote}` : 'Ver cobrança' }, [icone(pi, { pequeno: true }), ` ${pt}`]);
      pag.addEventListener('click', () => verCobranca(a));
      return el('tr', { class: 'p-lin', dataset: { atendimento: a.id, situacao: a.situacao } }, [
        el('td', {}, [el('b', { text: formatarData(a.data) }), el('span', { class: 'p-sec', text: ` ${diaSemana(a.data)}${a.horaInicio ? ` · ${a.horaInicio}` : ''}` })]),
        el('td', {}, [icone(ICONE_SERVICO[a.servico] || 'casa', { pequeno: true }), ` ${nomeServ(a.servico)}`]),
        el('td', {}, [el('span', { text: a.imovel || '—' }), a.cidade ? el('small', { class: 'p-sec', text: ` ${a.cidade}` }) : null]),
        el('td', { class: 'p-num', text: horas(a.duracaoMinutos) }),
        el('td', {}, [a.profissional ? el('span', { class: 'pf-prof' }, [(a.foto ? el('img', { class: 'pf-mini pf-foto', src: fotoUrl(a.foto), alt: '', width: '28', height: '28', loading: 'lazy', decoding: 'async' }) : el('span', { class: 'pf-mini', 'aria-hidden': 'true', text: iniciais(a.profissional) })), ` ${a.profissional}`]) : el('span', { class: 'p-sec', text: 'Sem profissional' })]),
        el('td', { class: 'p-num' }, [el('span', { text: a.valorCentavos == null ? '—' : formatarBRL(a.valorCentavos) }), a.modalidade === 'pacote' ? el('small', { class: 'p-sec', text: ' proporcional' }) : null]),
        el('td', {}, [pag]),
        el('td', {}, [a.avaliacao === 'recebida' ? el('span', {}, [icone('estrela', { pequeno: true }), ` ${String(a.nota).replace('.', ',')}`]) : el('span', { class: 'p-sec', text: a.avaliacao === 'nao_respondida' ? 'Não respondida' : '—' }),
          a.reclamacao ? el('span', { class: 'selo selo-erro pf-recl', title: 'Tem reclamação registrada' }, [icone('aviso', { pequeno: true })]) : null]),
        el('td', {}, [el('span', { class: `selo ${stc}`, text: st })]),
        // perfil-2: botão de visualizar na linha, antes do menu
        el('td', {}, [el('a', { class: 'btn btn-p btn-secundario btn-icone', href: url('painel/', { tela: 'agenda', data: a.data, atendimento: a.id }), 'aria-label': `Ver o atendimento de ${formatarData(a.data)}`, title: 'Ver detalhamento' }, [icone('olho', { pequeno: true })]), menuAcoes(`Atendimento de ${formatarData(a.data)}`, [
          ['Ver detalhamento', () => { location.href = url('painel/', { tela: 'agenda', data: a.data, atendimento: a.id }); }],
          ['Ver cobrança', () => verCobranca(a)],
          ['Abrir solicitação', () => { location.href = url('painel/', { tela: 'solicitacoes', estado: 'todas', pedido: a.pedidoId }); }],
        ])]),
      ]);
    });
    const filtrosBtn = botao(`Filtros${filtrosEmUso ? ' (em uso)' : ''}`, { ic: 'filtro', aoClicar: () => { est.filtrosAbertos = barra.hidden; barra.hidden = !barra.hidden; filtrosBtn.setAttribute('aria-expanded', String(!barra.hidden)); } });
    filtrosBtn.setAttribute('aria-controls', 'pf-at-filtros'); filtrosBtn.setAttribute('aria-expanded', String(!barra.hidden));
    // busca na página atual (como "Buscar atendimento..." da imagem): esconde as linhas que não batem
    const busca = el('input', { type: 'search', class: 'pf-busca-at', placeholder: 'Buscar atendimento…', 'aria-label': 'Buscar atendimento' });
    busca.addEventListener('input', () => { const t = busca.value.trim().toLowerCase(); for (const tr of corpo.querySelectorAll('tr[data-atendimento]')) tr.hidden = !!t && !tr.textContent.toLowerCase().includes(t); });
    trocar(corpo, el('section', { class: 'p-bloco p-bloco-solto' }, [
      el('div', { class: 'u-entre' }, [el('h2', {}, [icone('agenda'), ' Atendimentos']), el('div', { class: 'u-fila' }, [
        botao('Exportar', { ic: 'baixar', aoClicar: () => baixarCsv(`atendimentos-${clienteId.slice(0, 8)}.csv`, gerarCsv([{ titulo: 'Data', campo: 'data', tipo: 'data' }, { titulo: 'Serviço', campo: 'servico' }, { titulo: 'Imóvel', campo: 'imovel' },
          { titulo: 'Carga (min)', campo: 'duracaoMinutos', tipo: 'numero' }, { titulo: 'Profissional', campo: 'profissional' }, { titulo: 'Valor', campo: 'valor' }, { titulo: 'Pagamento', campo: 'pagamento' }, { titulo: 'Situação', campo: 'situacao' }],
          r.itens.map((a) => ({ ...a, servico: nomeServ(a.servico), valor: a.valorCentavos == null ? '' : formatarBRL(a.valorCentavos) })))) }),
        filtrosBtn])]),
      el('div', { class: 'u-entre pf-chips-linha' }, [el('div', { class: 'pf-chips', role: 'group', 'aria-label': 'Situação' }, [chip('', 'Todos', i.todos, 'agenda'),
        chip('agendado', 'Agendados', Math.max(i.todos - i.concluidos - i.reagendados - i.cancelados, 0), 'calendario'), chip('concluido', 'Concluídos', i.concluidos, 'ok'), chip('reagendado', 'Reagendados', i.reagendados, 'recarregar'), chip('cancelado', 'Cancelados', i.cancelados, 'erro')]), busca]),
      barra,
      tabela(['Data', 'Serviço', 'Imóvel', 'Carga', 'Profissional', 'Valor', 'Pagamento', 'Avaliação', 'Situação', 'Ações'], linhas, { rotulo: 'Atendimentos da cliente', vazioTexto: 'Nenhum atendimento com esses filtros.' }),
      r.total ? paginacao({ total: r.total, pagina: est.pagina, limite: est.tamanho, rotulo: 'atendimentos', aoMudar: (m) => { if (m.limite) { est.tamanho = m.limite; guardado.gravar('perfil.tamanho', String(m.limite)); } est.pagina = m.pagina; carregar(); } }) : null,
    ]));
  }
  await carregar();
}

function verCobranca(a) {
  const pacote = a.modalidade === 'pacote';
  modal({ titulo: pacote ? `Pacote nº ${a.numero ?? '—'}` : 'Cobrança do atendimento', corpo: el('div', { class: 'u-col' }, [
    el('p', { text: pacote ? `Diária ${a.sequencia} de ${a.diariasPacote}. Valor proporcional informativo: ${formatarBRL(a.valorCentavos || 0)}. A cobrança é do pacote, conforme a condição de pagamento contratada.` : `Valor: ${formatarBRL(a.valorCentavos || 0)}. Situação: ${(PAG[a.pagamento] || PAG.sem_cobranca)[0]}.` }),
  ]), botoes: (fechar) => [botao('Fechar', { aoClicar: () => fechar() }), el('a', { class: 'btn btn-p btn-primario', href: url('painel/', { tela: 'solicitacoes', estado: 'todas', pedido: a.pedidoId }) }, [pacote ? 'Abrir cobrança do pacote' : 'Abrir cobrança'])] });
}

// ======================================================================= Endereços e Imóveis (09)
async function imoveis(corpo, clienteId, ctx) {
  trocar(corpo, esqueleto(6));
  let r;
  try { r = await api.perfilImoveis(clienteId); } catch (e) { trocar(corpo, erroBloco(e, () => imoveis(corpo, clienteId, ctx))); return; }
  const salvos = r.imoveis.filter((e) => !e.usoUnico && e.ativo); const eventuais = r.imoveis.filter((e) => e.usoUnico); const inativos = r.imoveis.filter((e) => !e.usoUnico && !e.ativo);
  const autorizados = r.imoveis.filter((e) => e.autorizacao);
  let sel = salvos[0] || r.imoveis[0];
  const detalhe = el('div', { class: 'pf-imovel-det' });
  const itemLista = (e) => {
    const b = el('button', { type: 'button', class: 'pf-imovel-item', 'aria-pressed': String(e === sel), dataset: { imovel: e.id } }, [icone(e.tipoImovel === 'apartamento' || e.empresaCnpj ? 'predio' : 'casa'),
      el('span', {}, [el('b', { text: e.apelido || 'Sem nome' }), e.principal ? el('span', { class: 'selo selo-atencao', text: 'Principal' }) : null, el('small', { class: 'p-sec', text: [e.bairro, e.cidade].filter(Boolean).join(' – ') })]),
      icone('direita', { pequeno: true })]);
    b.addEventListener('click', () => { sel = e; lista.querySelectorAll('.pf-imovel-item').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); mostrar(); });
    return b;
  };
  const lista = el('div', { class: 'pf-imovel-lista' }, [
    el('h3', { text: `Meus Imóveis (${salvos.length})` }), ...salvos.map(itemLista),
    el('h3', { text: 'Outros endereços' }),
    el('details', {}, [el('summary', { text: `Endereços eventuais (${eventuais.length})` }), el('p', { class: 'p-sec', text: 'Usados em atendimentos esporádicos. Não aparecem em Meus Endereços da cliente.' }), ...eventuais.map(itemLista)]),
    el('details', {}, [el('summary', { text: `Autorizações excepcionais (${autorizados.length})` }), el('p', { class: 'p-sec', text: 'Fora da cobertura, com liberação da Prime para um uso.' }), ...autorizados.map(itemLista)]),
    inativos.length ? el('details', {}, [el('summary', { text: `Inativos (${inativos.length})` }), ...inativos.map(itemLista)]) : null,
  ]);
  function mostrar() {
    const e = sel;
    if (!e) { trocar(detalhe, vazio('Nenhum imóvel cadastrado.')); return; }
    const c = e.caracteristicas || {};
    const endereco = [[e.logradouro, e.numero].filter(Boolean).join(', '), e.complemento, e.bairro, [e.cidade, e.uf].filter(Boolean).join('/'), e.cep ? `CEP ${e.cep}` : null].filter(Boolean).join(' – ');
    const car = (ic, v, rot) => el('div', { class: 'pf-car' }, [icone(ic), el('b', { text: v ?? '—' }), el('small', { text: rot })]);
    const [ct, cc] = COBERTURA[e.cobertura];
    const animais = c.animais || {};
    trocar(detalhe, el('div', { class: 'u-col' }, [
      el('div', { class: 'u-entre' }, [el('h3', { class: 'pf-imovel-nome' }, [icone('casa'), ` ${e.apelido || 'Sem nome'}`, e.principal ? el('span', { class: 'selo selo-atencao', text: 'Principal' }) : null]),
        el('div', { class: 'u-fila' }, [
          botao('Editar', { ic: 'editar', aoClicar: () => editarImovel(e, () => imoveis(corpo, clienteId, ctx)) }),
          botao('Copiar informações', { ic: 'copiar', aoClicar: async () => { try { await navigator.clipboard.writeText(endereco); } catch { /* sem permissão: nada a fazer */ } } }),
          menuAcoes(`Imóvel ${e.apelido || ''}`, [
            !e.principal && e.ativo && !e.usoUnico ? ['Definir como principal', () => executarAcao(null, () => api.definirImovelPrincipal(e.id), { sucesso: 'Imóvel principal definido.', aoSucesso: () => imoveis(corpo, clienteId, ctx) })] : null,
            ['Endereços, inativar e substituir', () => abrirFichaCliente(clienteId, { admin: ctx.sessao?.papel === 'prime_admin' })],
          ]),
        ])]),
      el('p', {}, [icone('local', { pequeno: true }), ` ${endereco}`]),
      el('div', { class: 'pf-cars' }, [car('grafico', c.metragem ? `${c.metragem} m²` : null, 'Área aprox.'), car('casa', c.quartos, 'Quartos'), car('casa', c.banheiros, 'Banheiros'),
        car('casa', c.salas, 'Sala'), car('casa', c.cozinhas, 'Cozinha'), car('casa', c.areaServico, 'Área de serviço'), car('sol', c.areaExterna, 'Área externa')]),
      el('div', { class: 'pf-cars pf-cars-2' }, [
        el('div', { class: 'pf-car' }, [el('b', { text: 'Animais no local' }), animais.caes || animais.gatos ? el('span', {}, [animais.caes ? el('span', { class: 'selo' }, [icone('cachorro', { pequeno: true }), ` Cachorro (${animais.caes})`]) : null,
          animais.gatos ? el('span', { class: 'selo' }, [icone('gato', { pequeno: true }), ` Gato (${animais.gatos})`]) : null]) : el('span', { class: 'p-sec', text: 'Nenhum' })]),
        el('div', { class: 'pf-car' }, [el('b', { text: 'Tipo de imóvel' }), el('span', { text: e.tipoImovel ? e.tipoImovel[0].toUpperCase() + e.tipoImovel.slice(1) : '—' })]),
        el('div', { class: 'pf-car' }, [el('b', { text: 'Elevador' }), el('span', { text: c.elevador === undefined ? '—' : c.elevador ? 'Sim' : 'Não' })]),
        el('div', { class: 'pf-car' }, [el('b', { text: 'Andar' }), el('span', { text: c.andar == null ? '—' : `${c.andar}º` })]),
      ]),
      el('div', { class: 'pf-cob' }, [el('b', { text: 'Condição de atendimento deste endereço' }), el('span', { class: `selo ${cc}`, text: ct }),
        el('span', { class: 'p-sec', text: e.cobertura === 'adicional' ? `Adicional de deslocamento: ${formatarBRL(e.adicionalCentavos)} (regra vigente nas Configurações)` : 'Adicional de deslocamento: não se aplica' }),
        e.autorizacao ? el('span', { class: 'p-sec', text: `Autorização excepcional: ${e.autorizacao.usadoEm ? 'usada' : e.autorizacao.situacao}. Vale para um uso, não libera o endereço.` }) : null]),
      el('div', { class: 'pf-grade pf-grade-2' }, [
        el('div', { class: 'p-bloco pf-nota' }, [el('b', {}, [icone('cadeado', { pequeno: true }), ' Referência de acesso']), el('p', { text: e.acesso || e.pontoReferencia || '—' })]),
        el('div', { class: 'p-bloco pf-nota' }, [el('b', {}, [icone('brilho', { pequeno: true }), ' Orientações de limpeza']), el('p', { text: e.orientacoesLimpeza || '—' })]),
      ]),
      el('div', { class: 'p-bloco pf-nota' }, [el('b', {}, [icone('conversa', { pequeno: true }), ' Observações do imóvel']), el('p', { text: e.observacoes || '—' })]),
      el('p', { class: 'p-sec', text: `${e.atendimentos} atendimento${e.atendimentos === 1 ? '' : 's'} neste endereço. Imóvel novo não entra sozinho em pacote já contratado.` }),
    ]));
  }
  mostrar();
  trocar(corpo, el('section', { class: 'p-bloco p-bloco-solto' }, [
    // perfil-3: título com o ícone em círculo e a frase embaixo; botão "+ Adicionar imóvel" marinho
    el('div', { class: 'u-entre pf-tit-sub' }, [el('h2', {}, [icone('local'), el('span', {}, ['Endereços e Imóveis', el('small', { class: 'p-sec', text: 'Gerencie os endereços, as características dos imóveis e as orientações de cada local.' })])]),
      el('a', { class: 'btn btn-p btn-primario', href: url('autoagendamento/') }, [icone('mais_sinal', { pequeno: true }), ' Adicionar imóvel'])]),
    el('div', { class: 'pf-imoveis' }, [lista, detalhe]),
  ]));
}

function editarImovel(e, depois) {
  const c = e.caracteristicas || {};
  const num = (k, rot) => { const i = el('input', { type: 'number', min: '0', max: '9999', inputmode: 'numeric', value: c[k] ?? '', dataset: { k } }); return campo(rot, i); };
  const apelido = el('input', { value: e.apelido || '', maxlength: '60' });
  const elev = el('select', {}, [['', 'Não informado'], ['true', 'Sim'], ['false', 'Não']].map(([v, t]) => el('option', { value: v, selected: String(c.elevador ?? '') === v || null, text: t })));
  const caes = el('input', { type: 'number', min: '0', max: '20', value: c.animais?.caes ?? 0 }); const gatos = el('input', { type: 'number', min: '0', max: '20', value: c.animais?.gatos ?? 0 });
  const acesso = el('textarea', { rows: '2', maxlength: '1000', text: e.acesso || '' });
  const ori = el('textarea', { rows: '3', maxlength: '2000', text: e.orientacoesLimpeza || '' });
  const obs = el('textarea', { rows: '2', maxlength: '2000', text: e.observacoes || '' });
  const erro = el('p', { class: 'p-erro', role: 'alert', hidden: true });
  const nums = el('div', { class: 'pf-form-nums' }, [num('metragem', 'Área aprox. (m²)'), num('quartos', 'Quartos'), num('banheiros', 'Banheiros'), num('salas', 'Salas'), num('cozinhas', 'Cozinhas'),
    num('areaServico', 'Área de serviço'), num('areaExterna', 'Áreas externas'), num('andar', 'Andar'), num('escadas', 'Escadas')]);
  modal({ titulo: 'Editar imóvel', corpo: el('div', { class: 'u-col' }, [campo('Nome do imóvel', apelido), nums, campo('Elevador', elev), campo('Cachorros', caes), campo('Gatos', gatos),
    campo('Referência de acesso (portaria, entrada, quem recebe)', acesso), campo('Orientações de limpeza', ori), campo('Observações do imóvel', obs), erro]),
  botoes: (fechar) => [botao('Cancelar', { aoClicar: () => fechar() }), botao('Salvar', { tom: 'primario', aoClicar: async () => {
    erro.hidden = true;
    const caracteristicas = {};
    nums.querySelectorAll('input').forEach((i) => { if (i.value !== '') caracteristicas[i.dataset.k] = i.value; });
    if (elev.value) caracteristicas.elevador = elev.value === 'true';
    caracteristicas.animais = { caes: Number(caes.value) || 0, gatos: Number(gatos.value) || 0 };
    try { await api.salvarImovelDetalhe(e.id, { apelido: apelido.value, caracteristicas, acesso: acesso.value, orientacoesLimpeza: ori.value, observacoes: obs.value }, { chave: crypto.randomUUID() }); fechar(); depois(); } catch (x) { erro.textContent = mensagemErro(x); erro.hidden = false; }
  } })] });
}
export { gerirAlertas };
