// Casca do painel v2 (B2): menu lateral (computador) e inferior com "Mais" (celular), topo com busca única, sino,
// ajuda, usuária com o papel e a data. Sem o cabeçalho e o rodapé do site: o painel é ferramenta de trabalho.
import { el, trocar } from '../dom.js';
import { url } from '../../config/app.js';
import { api } from '../../services/api.js';
import { auth } from '../../services/auth.js';
import { linkTrocarArea } from '../escolha-area.js';
import { formatarData, NOMES_DIA, diaDaSemana } from '../../domain/calendario.js';
import { icone } from './icones.js';
import { contador, guardado, prenderFoco, botao } from './componentes.js';

/** Telas e seções. `abas` = abas antigas que viram seções (o roteador aceita ?aba= antigo e acha a tela). */
// Menu da resposta 3 da Isa (30/11/2026): esta ordem, só Financeiro, Gestão e Configurações da Prime expansíveis, Ajuda e
// Treinamento separada embaixo. Solicitações saiu do menu (fica a tela, com acesso pelo Início; menu: false).
export const TELAS = {
  inicio: { rotulo: 'Início', ic: 'inicio' },
  agenda: { rotulo: 'Agenda e Escala', curto: 'Agenda', ic: 'agenda' },
  clientes: { rotulo: 'Clientes', ic: 'clientes' },
  profissionais: { rotulo: 'Profissionais', ic: 'profissionais' },
  pacotes: { rotulo: 'Pacotes', ic: 'pacote' },
  financeiro: { rotulo: 'Financeiro', ic: 'financeiro' },
  gestao: { rotulo: 'Gestão', ic: 'gestao' },
  configuracoes: { rotulo: 'Configurações da Prime', curto: 'Configurações', ic: 'config' },
  ajuda: { rotulo: 'Ajuda e Treinamento', curto: 'Ajuda', ic: 'ajuda' },
  solicitacoes: { rotulo: 'Solicitações', ic: 'solicitacoes', menu: false },
};
export const GESTAO = [['indicadores', 'Indicadores', 'gestao'], ['automacoes', 'Automações', 'robo']];
/** Submenus: os itens que já existiam em cada área (sem divisão nova; a Isa manda as divisões depois). [chave, rótulo, parâmetro]. */
export const SUBMENUS = {
  financeiro: [['pagamentos', 'Pagamentos'], ['adiantamentos', 'Adiantamentos e reembolsos']].map(([k, r]) => [k, r, 'aba']),
  gestao: GESTAO.map(([k, r]) => [k, r, 'sec']),
  configuracoes: [['prazos', 'Prazos e valores'], ['config', 'Configurações'], ['motivos', 'Motivos e meta'], ['agenda-escala', 'Agenda e Escala'], ['precos', 'Preços e horários']].map(([k, r]) => [k, r, 'aba']),
};
const ORDEM_MENU = ['inicio', 'agenda', 'clientes', 'profissionais', 'pacotes', 'financeiro', 'gestao', 'configuracoes'];
const PAPEL = { prime_admin: 'Administradora', prime_atendimento: 'Atendimento' };

const hrefTela = (tela, extra = {}) => url('painel/', { tela, ...extra });

/**
 * compacta (Agenda e Escala, spec da Isa seção 1): menu lateral recolhido por padrão, só com os ícones (a pessoa expande
 * e a escolha fica guardada), e sem a barra do topo: sino, ajuda e usuária vão pro cabeçalho da própria tela (topoAcoes).
 */
export function montarCasca({ tela, sec, sessao, hoje, compacta = false }) {
  document.body.className = 'p-app';
  document.body.dataset.densidade = 'painel';
  const conteudo = el('main', { class: 'p-conteudo', id: 'conteudo', tabindex: '-1' });

  // ---------- menu lateral (o mesmo construtor serve a gaveta do celular)
  // Solicitações saiu do menu: o contador de novas fica no Início (bloco Solicitações novas) e no sino
  const { lista: listaMenu, ajudaItem } = listaDoMenu({ tela, sec, aoAbrirRecolhido: () => expandirMenu(true) });
  const sair = el('button', { type: 'button', class: 'p-menu-item', title: 'Sair' }, [icone('sair'), el('span', { class: 'p-menu-rot', text: 'Sair' })]);
  sair.addEventListener('click', async () => { await auth.sair(); location.href = url(''); });
  const trocarArea = linkTrocarArea(sessao);
  // menu retrátil em todas as telas (spec Pacotes 01): na Agenda segue recolhido por padrão; nas outras, aberto, e a
  // preferência de cada usuária fica salva neste navegador. Recolhido, o nome do módulo aparece ao passar o mouse.
  // recolhido lembrado por usuária (guardado já usa try/catch: sem storage, vale o padrão)
  const chaveRec = `menu.recolhido.${sessao?.id || 'anon'}`; const chaveExp = `menu.expandido.${sessao?.id || 'anon'}`;
  const expandido = compacta ? guardado.ler(chaveExp) === '1' : guardado.ler(chaveRec) !== '1';
  const alternarMenu = el('button', { type: 'button', class: 'p-menu-item p-menu-alternar', 'aria-expanded': String(expandido), 'aria-label': expandido ? 'Recolher o menu' : 'Expandir o menu', title: expandido ? 'Recolher o menu' : 'Expandir o menu' }, [icone(expandido ? 'esquerda' : 'direita')]);
  const menu = el('nav', { class: 'p-menu', 'aria-label': 'Menu do painel' }, [
    // logo oficial branco no menu azul-noite e a folhagem dourada embaixo, como nas imagens da cliente (17/11/2026)
    el('a', { class: 'p-marca', href: hrefTela('inicio'), 'aria-label': 'Prime Limpeza Especializada, painel da equipe: Início' }, [el('img', { class: 'p-marca-logo', src: url('assets/marca/logo-branco.svg'), alt: '', width: '128', height: '90' }), el('img', { class: 'p-marca-simbolo', src: url('assets/marca/simbolo-branco.svg'), alt: '', width: '44', height: '14' })]),
    listaMenu,
    el('div', { class: 'p-folhagem', 'aria-hidden': 'true' }),
    el('p', { class: 'p-frase', 'aria-hidden': 'true' }, ['Mais que diárias,', el('br'), 'tranquilidade.']),
    // Ajuda e Treinamento: separada, na parte de baixo (resposta 3)
    el('div', { class: 'p-menu-rodape' }, [el('ul', { class: 'p-menu-lista p-menu-baixo' }, [ajudaItem]), trocarArea, sair, alternarMenu]),
  ]);

  // ---------- topo
  const busca = montarBusca();
  const sinoCont = el('span', { class: 'contagem contagem-urgente', hidden: true });
  const sino = el('a', { class: 'p-icone-btn', href: hrefTela('inicio', { foco: 'pendencias' }), 'aria-label': 'Pendências' }, [icone('sino'), sinoCont]);
  const ajuda = el('a', { class: 'p-icone-btn p-ajuda-topo', href: hrefTela('ajuda'), 'aria-label': 'Ajuda e Treinamento', title: 'Ajuda e Treinamento' }, [icone('ajuda')]);
  const nome = sessao?.nome || 'Equipe Prime';
  const usuario = el('button', { type: 'button', class: 'p-usuario', 'aria-haspopup': 'menu', 'aria-expanded': 'false', title: `${nome} · ${PAPEL[sessao?.papel] || 'Equipe Prime'}` }, [
    el('span', { class: 'p-avatar-circulo', 'aria-hidden': 'true', text: nome.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase() }),
    el('div', {}, [el('strong', { text: nome.split(' ')[0] }), el('small', { text: PAPEL[sessao?.papel] || 'Equipe Prime' })]),
    el('span', { class: 'p-sr', text: 'Conta' }),
  ]);
  const menuConta = el('div', { class: 'p-sistema-lista p-menu-conta', role: 'menu', hidden: true });
  const sair2 = el('button', { type: 'button', class: 'p-menu-item', role: 'menuitem' }, [icone('sair'), 'Sair']);
  sair2.addEventListener('click', async () => { await auth.sair(); location.href = url(''); });
  trocar(menuConta, el('p', { class: 'p-sec u-mb-2', text: `${nome} · ${PAPEL[sessao?.papel] || 'Equipe Prime'}` }), linkTrocarArea(sessao), sair2);
  usuario.addEventListener('click', () => { const abrir = menuConta.hidden; menuConta.hidden = !abrir; usuario.setAttribute('aria-expanded', String(abrir)); if (abrir) menuConta.querySelector('button')?.focus(); });
  menuConta.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { menuConta.hidden = true; usuario.setAttribute('aria-expanded', 'false'); usuario.focus(); } });
  document.addEventListener('click', (ev) => { if (!usuario.contains(ev.target) && !menuConta.contains(ev.target)) { menuConta.hidden = true; usuario.setAttribute('aria-expanded', 'false'); } });
  const conta = el('div', { class: 'p-sistema' }, [usuario, menuConta]);
  const data = el('span', { class: 'p-data', text: hoje ? `${NOMES_DIA[diaDaSemana(hoje)].replace(/^./, (c) => c.toUpperCase())}, ${formatarData(hoje)}` : '' });
  const topoAcoes = el('div', { class: 'p-topo-acoes' }, [sino, ajuda, conta, compacta ? null : data]);
  const topo = compacta ? null : el('header', { class: 'p-topo' }, [busca.raiz, topoAcoes]);

  // ---------- menu inferior (celular): 4 telas + "Mais"
  const maisBtn = el('button', { type: 'button', 'aria-haspopup': 'dialog', 'aria-current': ['profissionais', 'financeiro', 'gestao', 'configuracoes', 'ajuda'].includes(tela) ? 'page' : null }, [icone('menu'), 'Menu']);
  maisBtn.addEventListener('click', () => abrirFolha(tela, sec, sessao));
  const barra = el('nav', { class: 'p-barra-inferior', 'aria-label': 'Atalhos do painel' }, [
    ...['inicio', 'agenda', 'clientes', 'pacotes'].map((k) => el('a', { href: hrefTela(k), 'aria-current': tela === k ? 'page' : null }, [icone(TELAS[k].ic), TELAS[k].curto || TELAS[k].rotulo])),
    maisBtn,
  ]);

  trocar(document.body, el('a', { class: 'p-pular', href: '#conteudo', text: 'Pular para o conteúdo' }),
    el('div', { class: `p-casca${compacta || !expandido ? ` p-casca-compacta${expandido ? '' : ' p-casca-recolhida'}` : ''}` }, [el('div', { class: 'p-menu-col' }, [menu]), el('div', { class: 'p-principal' }, [topo, conteudo])]), barra);
  function expandirMenu(abrir) {
    if ((alternarMenu.getAttribute('aria-expanded') === 'true') === abrir) return;
    alternarMenu.click();
  }
  alternarMenu?.addEventListener('click', () => {
    const abrir = alternarMenu.getAttribute('aria-expanded') !== 'true';
    document.querySelector('.p-casca').classList.toggle('p-casca-recolhida', !abrir);
    alternarMenu.setAttribute('aria-expanded', String(abrir));
    const r = abrir ? 'Recolher o menu' : 'Expandir o menu'; alternarMenu.setAttribute('aria-label', r); alternarMenu.title = r;
    trocar(alternarMenu, icone(abrir ? 'esquerda' : 'direita'));
    if (compacta) guardado.gravar(chaveExp, abrir ? '1' : null);
    else { guardado.gravar(chaveRec, abrir ? null : '1'); document.querySelector('.p-casca').classList.toggle('p-casca-compacta', !abrir); }
  });

  /** Contadores do menu e do sino (anunciados pro leitor de tela pelo rótulo). */
  async function atualizarContadores() {
    try {
      const r = await api.painelResumo();
      const n = r.solicitacoesNovas;
      const alerta = r.urgentes + n;
      sinoCont.hidden = !alerta; sinoCont.textContent = String(alerta);
      sino.setAttribute('aria-label', alerta ? `${alerta} pendências: ${r.urgentes} ${r.urgentes === 1 ? 'urgente' : 'urgentes'} e ${n} ${n === 1 ? 'solicitação nova' : 'solicitações novas'}` : 'Pendências: nada urgente');
    } catch { /* contador é acessório: a tela continua */ }
  }
  atualizarContadores();
  return { conteudo, atualizarContadores, topoAcoes };
}

function abrirFolha(tela, sec, sessao) {
  const fundo = el('div', { class: 'p-folha-fundo' });
  const antes = document.activeElement;
  const fechar = () => { fundo.remove(); folha.remove(); document.removeEventListener('keydown', esc); for (const x of document.querySelectorAll('[inert]')) x.removeAttribute('inert'); antes?.focus(); };
  const esc = (ev) => { if (ev.key === 'Escape') fechar(); else prenderFoco(folha, ev); };
  const sair = el('button', { type: 'button', class: 'p-menu-item' }, [icone('sair'), 'Sair']);
  sair.addEventListener('click', async () => { await auth.sair(); location.href = url(''); });
  const { lista, ajudaItem } = listaDoMenu({ tela, sec });
  const folha = el('div', { class: 'p-folha', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Menu do painel' }, [
    el('div', { class: 'u-fim' }, [botao('Fechar', { ic: 'fechar', tom: 'discreto', aoClicar: () => fechar() })]),
    lista,
    el('ul', { class: 'p-menu-lista p-menu-baixo' }, [ajudaItem, el('li', {}, [linkTrocarArea(sessao)]), el('li', {}, [sair])]),
  ]);
  fundo.addEventListener('click', fechar);
  document.addEventListener('keydown', esc);
  document.body.append(fundo, folha);
  document.querySelector('.p-casca')?.setAttribute('inert', '');
  document.querySelector('.p-barra-inferior')?.setAttribute('inert', '');
  folha.querySelector('a')?.focus();
}

/** Busca única no topo (combobox): 3+ letras, espera 300 ms; Enter abre o primeiro; setas navegam; Esc fecha. */
function montarBusca() {
  const lista = el('div', { class: 'p-busca-res', id: 'p-busca-res', role: 'listbox', hidden: true });
  const input = el('input', { type: 'search', id: 'p-busca', autocomplete: 'off', placeholder: 'Buscar cliente, profissional, solicitação, endereço, telefone…', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'p-busca-res', 'aria-autocomplete': 'list', 'aria-keyshortcuts': '/ Control+K' });
  const rotulo = el('label', { for: 'p-busca', class: 'p-sr', text: 'Buscar cliente, profissional, solicitação, endereço ou telefone' });
  const raiz = el('div', { class: 'p-busca', role: 'search' }, [rotulo, el('div', { class: 'p-busca-campo' }, [icone('busca'), input, el('kbd', { class: 'p-atalho', 'aria-hidden': 'true', title: 'Atalho: / ou Ctrl+K', text: '/' })]), lista]);
  let timer; let seqBusca = 0; let links = [];
  const fechar = () => { lista.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
  const destino = (x) => (x.tipo === 'solicitacao' ? hrefTela('solicitacoes', { pedido: x.id })
    : x.tipo === 'profissional' ? hrefTela('profissionais', { profissional: x.id }) : hrefTela('clientes', { cliente: x.id }));
  const GRUPO = { cliente: 'Clientes', endereco: 'Endereços', profissional: 'Profissionais', solicitacao: 'Solicitações' };
  async function buscar() {
    const t = input.value.trim();
    if (t.length < 3) { ++seqBusca; links = []; fechar(); return; } // busca curta: descarta resultado antigo e resposta pendente
    const meu = ++seqBusca;
    let r;
    try { r = await api.buscarGlobal(t); } catch (e) { r = { itens: [], erro: e }; }
    if (meu !== seqBusca) return; // resposta atrasada de uma busca anterior
    links = r.itens.map((x, i) => el('a', { href: destino(x), role: 'option', id: `p-busca-op-${i}`, 'aria-selected': 'false' }, [icone(x.tipo === 'solicitacao' ? 'solicitacoes' : x.tipo === 'profissional' ? 'profissionais' : x.tipo === 'endereco' ? 'local' : 'clientes', { pequeno: true }), el('span', {}, [el('b', { text: x.titulo }), el('br'), el('span', { class: 'p-sec', text: x.sub || '' })])]));
    const grupos = []; let ultimo = null;
    r.itens.forEach((x, i) => { if (x.tipo !== ultimo) { grupos.push(el('div', { class: 'p-grupo', role: 'presentation', text: GRUPO[x.tipo] })); ultimo = x.tipo; } grupos.push(links[i]); });
    trocar(lista, ...(r.itens.length ? grupos : [el('p', { class: 'p-vazio', role: 'status', text: r.erro ? (r.erro.message || 'Não foi possível buscar agora.') : 'Nada encontrado. Tente pelo nome, telefone, e-mail, endereço ou número da solicitação.' })]));
    lista.hidden = false; input.setAttribute('aria-expanded', 'true');
  }
  let ativo = -1;
  const marcar = (i) => { links.forEach((a, j) => a.setAttribute('aria-selected', String(j === i))); ativo = i; if (links[i]) { input.setAttribute('aria-activedescendant', links[i].id); links[i].scrollIntoView({ block: 'nearest' }); } };
  input.addEventListener('input', () => { clearTimeout(timer); ativo = -1; timer = setTimeout(buscar, 300); });
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') { if (lista.hidden && input.value) { input.value = ''; ++seqBusca; links = []; } else if (lista.hidden) input.blur(); fechar(); return; }
    if (ev.key === 'ArrowDown' && links.length) { ev.preventDefault(); marcar(Math.min(ativo + 1, links.length - 1)); }
    if (ev.key === 'ArrowUp' && links.length) { ev.preventDefault(); marcar(Math.max(ativo - 1, 0)); }
    if (ev.key === 'Enter') { ev.preventDefault(); const a = links[ativo >= 0 ? ativo : 0]; if (a) location.href = a.href; else { clearTimeout(timer); buscar(); } }
  });
  document.addEventListener('click', (ev) => { if (!raiz.contains(ev.target)) fechar(); });
  // atalho: "/" ou Ctrl+K (Cmd+K) leva pra busca; nunca quando a pessoa está digitando em outro campo
  document.addEventListener('keydown', (ev) => {
    const alvo = ev.target; const digitando = alvo?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(alvo?.tagName || '');
    const ctrlK = (ev.ctrlKey || ev.metaKey) && !ev.altKey && ev.key.toLowerCase() === 'k';
    const barra = ev.key === '/' && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !digitando;
    if (!ctrlK && !barra) return;
    if (document.querySelector('[role=dialog][aria-modal=true], dialog[open]')) return; // modal aberto: o foco fica nele
    ev.preventDefault(); input.focus(); input.select();
  });
  return { raiz };
}

/**
 * Lista do menu (lateral e gaveta): ordem da Isa, dica com o nome no hover e no foco quando recolhido (data-dica, CSS),
 * só um submenu aberto por vez (abrir um fecha o outro). Recolhido, abrir um expansível expande o menu antes.
 */
export function listaDoMenu({ tela, sec, aoAbrirRecolhido = null }) {
  const aba = new URLSearchParams(location.search).get('aba');
  const link = (k, extra = {}) => hrefTela(k, extra);
  const botoes = [];
  const itens = ORDEM_MENU.map((k) => {
    const t = TELAS[k];
    const sub = SUBMENUS[k];
    if (!sub) return el('li', {}, [el('a', { class: 'p-menu-item', href: link(k), 'aria-current': tela === k ? 'page' : null, dataset: { dica: t.rotulo, menu: k } }, [icone(t.ic), el('span', { class: 'p-menu-rot', text: t.rotulo })])]);
    const id = `p-sub-${k}`;
    const aberto = tela === k;
    const btn = el('button', { type: 'button', class: 'p-menu-item', 'aria-expanded': String(aberto), 'aria-controls': id, dataset: { dica: t.rotulo, menu: k } },
      [icone(t.ic), el('span', { class: 'p-menu-rot', text: t.rotulo }), el('span', { class: 'p-cont' }, [icone(aberto ? 'acima' : 'abaixo', { pequeno: true })])]);
    const ul = el('ul', { class: 'p-submenu', id, hidden: !aberto }, sub.map(([c, r, par], i) => {
      const atual = tela === k && ((par === 'sec' && sec === c) || (par === 'aba' && (aba === c || (!aba && i === 0))));
      return el('li', {}, [el('a', { class: 'p-menu-item', href: link(k, { [par]: c }), 'aria-current': atual ? 'page' : null, text: r })]);
    }));
    const abrirFechar = (abrir) => { ul.hidden = !abrir; btn.setAttribute('aria-expanded', String(abrir)); trocar(btn.lastChild, icone(abrir ? 'acima' : 'abaixo', { pequeno: true })); };
    botoes.push(abrirFechar);
    btn.addEventListener('click', () => {
      const abrir = ul.hidden;
      if (abrir && aoAbrirRecolhido && document.querySelector('.p-casca-recolhida')) aoAbrirRecolhido();
      for (const f of botoes) if (f !== abrirFechar) f(false); // só um submenu aberto por vez
      abrirFechar(abrir);
    });
    return el('li', {}, [btn, ul]);
  });
  const a = TELAS.ajuda;
  const ajudaItem = el('li', {}, [el('a', { class: 'p-menu-item', href: link('ajuda'), 'aria-current': tela === 'ajuda' ? 'page' : null, dataset: { dica: a.rotulo, menu: 'ajuda' } }, [icone(a.ic), el('span', { class: 'p-menu-rot', text: a.rotulo })])]);
  return { lista: el('ul', { class: 'p-menu-lista' }, itens), ajudaItem };
}
