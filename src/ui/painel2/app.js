// Painel v2 (spec-painel-v2, etapa B): entrada do painel/. Roteia por ?tela= (início, solicitações, agenda, clientes,
// profissionais, financeiro, gestão) e aceita os links antigos ?aba=: a aba vira a seção dentro da tela nova, com o mesmo
// conteúdo e as mesmas ações (nada some). As telas redesenhadas substituem as seções antigas entrega a entrega.
import { el, trocar, param } from '../dom.js';
import { url, ADAPTER } from '../../config/app.js';
import { adapterAtual } from '../../services/api.js';
import { exigirPapel } from '../../services/auth.js';
import { dataNoFuso } from '../../domain/calendario.js';
import { CONFIG_PRECOS as CFG } from '../../config/precos.js';
import { renderLegado, abasDisponiveis } from '../paginas/painel-legado.js';
import { montarCasca, TELAS, GESTAO, SUBMENUS } from './casca.js';
import { telaInicio } from './inicio.js';
import { telaAgendaEscala, secaoConfigAgenda } from './agenda-escala.js';
import * as T from './telas.js';
import { secaoClientes, secaoRecuperacao, secaoLgpd, secaoProspeccao, novoCliente, importarClientes } from './clientes.js';
import { api } from '../../services/api.js';
import { perfilCliente } from './perfil.js';
import { icone } from './icones.js';
import { telaPacotes, paginaPacote } from './pacotes.js';

const REAL = ADAPTER === 'supabase';

/** Aba antiga -> [tela, seção da gestão]. */
export const MAPA_ABAS = {
  solicitacoes: ['solicitacoes'], agenda: ['agenda'], atribuir: ['agenda'], pagamentos: ['financeiro'],
  clientes: ['clientes'], prospeccao: ['clientes'], recuperacao: ['clientes'], ocorrencias: ['clientes'], relacionamento: ['clientes'], privacidade: ['clientes'], acessos: ['clientes'], 'privacidade-legado': ['clientes'],
  cadastros: ['profissionais'], avaliacoes: ['profissionais'],
  visao: ['gestao', 'indicadores'], notificacoes: ['gestao', 'automacoes'], config: ['configuracoes'], precos: ['configuracoes'], ajuda: ['ajuda'],
};
/** Rotas da Gestão de antes que viraram módulo próprio (30/11/2026): [tela, aba]. */
const GESTAO_ANTIGA = { configuracoes: ['configuracoes', null], ajuda: ['ajuda', null] };

/** Seções de cada tela, na ordem em que aparecem: [chave, rótulo, seção nova?]. Sem função = aba antiga reaproveitada. */
const SECOES = {
  solicitacoes: [['lista', 'Solicitações', T.secaoSolicitacoes], ['solicitacoes', 'Ajustar horários antes de aprovar']],
  // módulo Clientes (spec-modulo-clientes 02): três abas; "Cadastros sem solicitação" virou Recuperação
  clientes: [['clientes', 'Clientes', secaoClientes], ['recuperacao', 'Recuperação', secaoRecuperacao], ['privacidade', 'Pedidos de dados (LGPD)', secaoLgpd]],
  // a antiga agenda por profissional (disponibilidade, férias e folgas) mora em Profissionais; a escala é a Agenda e Escala
  // spec de Profissionais (Isa, 03/12/2026, seção 03): só três abas; o desempenho fica no perfil individual (sem aba geral)
  profissionais: [['equipe', 'Equipe', T.secaoEquipe], ['cadastros', 'Processo seletivo'], ['agenda', 'Disponibilidade']],
  financeiro: [['pagamentos', 'Pagamentos'], ['adiantamentos', 'Adiantamentos e reembolsos', T.secaoAdiantamentos]],
  'gestao:indicadores': [['visao', 'Indicadores']],
  'gestao:automacoes': [['notificacoes', 'Automações']],
  // Configurações da Prime (módulo próprio desde 30/11/2026): o que era configuração dentro da Gestão + os prazos e valores
  configuracoes: [['prazos', 'Prazos e valores', T.secaoPrazosValores], ['config', 'Configurações'], ['motivos', 'Motivos e meta', T.secaoMotivosMeta], ['agenda-escala', 'Agenda e Escala', secaoConfigAgenda], ['precos', 'Preços e horários']],
  // o passo a passo que já existia continua numa aba própria (nada some)
  ajuda: [['treinamento', 'Ajuda e Treinamento', T.secaoAjudaTreinamento], ['ajuda', 'Passo a passo atual']],
};
// sem subtítulo explicativo permanente embaixo dos títulos (resposta 3 da Isa, 30/11/2026)

const sessao = exigirPapel('prime', url('painel/entrar/'));
if (sessao?.trocaSenha) location.replace(url('painel/entrar/')); // A0: senha temporária ainda não trocada

function rota() {
  let tela = param('tela'); let sec = param('sec'); const aba = param('aba');
  if (!TELAS[tela] && aba && MAPA_ABAS[aba]) { [tela, sec] = MAPA_ABAS[aba]; }
  if (tela === 'gestao' && GESTAO_ANTIGA[sec]) { const [t, a] = GESTAO_ANTIGA[sec]; history.replaceState(null, '', url('painel/', { tela: t, ...(a ? { aba: a } : {}) })); return rota(); }
  if (!TELAS[tela]) tela = 'inicio';
  if (tela === 'gestao' && !GESTAO.some(([k]) => k === sec)) sec = 'indicadores';
  if (tela !== 'gestao') sec = null;
  return { tela, sec, aba };
}

async function iniciar() {
  if (!sessao || sessao.trocaSenha) return;
  const { tela, sec, aba } = rota();
  const ad = await adapterAtual().catch(() => null);
  const hoje = dataNoFuso((ad?.relogio ? ad.relogio.agora() : new Date()).toISOString(), CFG.regrasNotificacao.fuso);
  const casca = montarCasca({ tela, sec, sessao, hoje, compacta: tela === 'agenda' });
  document.title = `${tela === 'gestao' ? (GESTAO.find(([k]) => k === sec)?.[1] || 'Gestão') : TELAS[tela].rotulo} | Painel da Prime`;
  const ctx = { sessao, hoje, casca, real: REAL };
  // rodada visual fiel (03/12/2026): Clientes (lista, abas e perfil) e Pacotes com a pele medida nas imagens da cliente
  if (tela === 'clientes') document.body.classList.add('vf-cl');
  if (tela === 'pacotes') document.body.classList.add('vf-pc');
  if (tela === 'profissionais') document.body.classList.add('vf-pf');
  if (tela === 'inicio') { await telaInicio(ctx); return; }
  if (tela === 'agenda') { await telaAgendaEscala(ctx); return; }
  // módulo Pacotes (fase F): página geral e página individual (?pacote=id)
  if (tela === 'pacotes') {
    const alvo = el('div', { class: 'pc' });
    trocar(casca.conteudo, alvo);
    if (param('pacote')) await paginaPacote(alvo, param('pacote'), ctx); else await telaPacotes(alvo, ctx);
    return;
  }
  // perfil individual da cliente (fase E): cabeçalho padronizado e sete abas; na URL só o id e a aba
  if (tela === 'clientes' && param('cliente')) {
    const alvo = el('div', { class: 'pf' });
    trocar(casca.conteudo, alvo);
    await perfilCliente(alvo, param('cliente'), { ...ctx, sec: param('sec') });
    return;
  }
  await telaComSecoes(tela === 'gestao' ? `gestao:${sec}` : tela, aba, ctx);
}

/** Tela com seções: as novas (função) e as antigas reaproveitadas (renderLegado), com as mesmas ações de antes. */
async function telaComSecoes(chave, aba, ctx) {
  const { sessao: s, casca } = ctx;
  const disp = new Set(abasDisponiveis());
  const secoes = (SECOES[chave] || []).filter(([k, , novo]) => novo || disp.has(k));
  const titulo = chave.startsWith('gestao:') ? GESTAO.find(([k]) => `gestao:${k}` === chave)[1] : TELAS[chave].rotulo;
  const atual = secoes.some(([k]) => k === aba) ? aba : secoes[0]?.[0];
  const alvo = el('div', { class: 'p-secao-legada' });
  const [tela, sec] = chave.split(':');
  // Financeiro, Gestão e Configurações navegam pelo submenu do menu lateral: as abas não se repetem na tela
  const abas = secoes.length > 1 && !SUBMENUS[tela] ? el('nav', { class: 'abas', 'aria-label': 'Seções' }, secoes.map(([k, r]) => el('a', {
    href: url('painel/', { tela, ...(sec ? { sec } : {}), aba: k }), 'aria-current': k === atual ? 'page' : null, text: r,
  }))) : null;
  const semReal = !secoes.length ? el('p', { class: 'p-vazio', text: 'Esta parte do painel só existe com o backend real (homologação ou produção).' }) : null;
  // Clientes: + Novo cliente e importação no cabeçalho; contadores nas abas; Ocorrências e Relacionamento continuam por link
  // clientes-2: na aba Recuperação o cabeçalho tem só "Ver relatório" (posto pela própria aba)
  // prof-01: "+ Nova profissional" no cabeçalho de Profissionais abre o autocadastro (o mesmo formulário da candidata)
  const acoesProf = tela === 'profissionais' ? el('div', { class: 'cl-cab-acoes' }, [el('a', { class: 'btn btn-p btn-primario cl-novo', href: url('diarista/cadastro/') }, [el('span', { class: 'cl-novo-mais', text: '+' }), ' Nova profissional'])]) : null;
  const acoesCab = tela === 'profissionais' ? acoesProf : tela === 'clientes' && aba === 'recuperacao' ? el('div', { class: 'cl-cab-acoes', dataset: { aba: 'recuperacao' } }) : tela === 'clientes' ? el('div', { class: 'cl-cab-acoes' }, [
    el('button', { type: 'button', class: 'btn btn-p btn-secundario', text: 'Importar clientes', on: { click: () => importarClientes(() => location.reload()) } }),
    el('button', { type: 'button', class: 'btn btn-p btn-primario cl-novo', on: { click: () => novoCliente((r) => { location.href = url('painel/', { tela: 'clientes', cliente: r.id }); }) } }, [el('span', { class: 'cl-novo-mais', text: '+' }), ' Novo cliente']),
  ]) : null;
  const extrasCli = tela === 'clientes' ? el('p', { class: 'p-sec cl-extras' }, ['Também: ', el('a', { href: url('painel/', { tela: 'clientes', aba: 'ocorrencias' }), text: 'Ocorrências' }), ' · ', el('a', { href: url('painel/', { tela: 'clientes', aba: 'relacionamento' }), text: 'Relacionamento' }),
    // acesso da cliente (completar e-mail, bloquear, desbloquear) e a execução dos pedidos de dados: telas de antes, só no backend real
    ...(disp.has('clientes') ? [' · ', el('a', { href: url('painel/', { tela: 'clientes', aba: 'acessos' }), text: 'Acessos e cadastros' }), ' · ', el('a', { href: url('painel/', { tela: 'clientes', aba: 'privacidade-legado' }), text: 'Execução de pedidos de dados' })] : [])]) : null;
  trocar(casca.conteudo,
    el('div', { class: 'p-cabecalho' }, [el('div', {}, [el('h1', {}, [tela === 'clientes' ? el('span', { class: 'cl-tit-ic', 'aria-hidden': 'true' }, [icone('equipe')]) : null, titulo])]), acoesCab]),
    // sem as abas na tela (o submenu navega), o nome da seção aparece logo abaixo do título
    SUBMENUS[tela] && tela !== 'gestao' && secoes.length > 1 ? el('h2', { class: 'p-secao-titulo', text: secoes.find(([k]) => k === atual)?.[1] || '' }) : null,
    abas, semReal, alvo, extrasCli);
  if (tela === 'clientes' && abas) {
    Promise.all([api.recuperacaoLista({ limite: 1 }).catch(() => null), api.lgpdLista({}).catch(() => null)]).then(([rc, lg]) => {
      const n = { recuperacao: rc ? rc.indicadores.cadastros + rc.indicadores.solicitacoes : 0, privacidade: lg ? lg.indicadores.pendentes + lg.indicadores.emAnalise : 0 };
      abas.querySelectorAll('a').forEach((a) => { const k = new URL(a.href).searchParams.get('aba'); if (n[k]) a.append(el('span', { class: 'ae-cont', text: String(n[k]) })); });
    });
  }
  // prospecção: por enquanto a página "em breve"; Ocorrências, Relacionamento e a execução do LGPD seguem nas telas de antes
  if (tela === 'clientes' && aba === 'prospeccao' && !param('cliente')) { await secaoProspeccao(alvo); return; }
  if (tela === 'clientes' && ['ocorrencias', 'relacionamento', 'privacidade-legado', 'acessos'].includes(aba) && !param('cliente')) { await renderLegado(aba === 'privacidade-legado' ? 'privacidade' : aba === 'acessos' ? 'clientes' : aba, alvo, { sessao: s }); return; }
  // ficha da cliente (busca do topo, Novos cadastros, alertas): ?cliente=id
  if (tela === 'clientes' && param('cliente')) { await T.fichaCliente(alvo, param('cliente'), ctx); return; }
  const novo = secoes.find(([k]) => k === atual)?.[2];
  if (novo) await novo(alvo, ctx);
  else if (atual) await renderLegado(atual, alvo, { sessao: s });
}

iniciar();
