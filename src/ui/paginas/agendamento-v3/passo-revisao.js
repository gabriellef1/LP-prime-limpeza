// Etapa 6. "Revise sua solicitação" (definitivo 17 a 21, 24/11/2026; base nos itens 35, 36 e 47 a 55 do v3).
// - 18.2: blocos compactos com lápis nos editáveis: Serviço e modalidade (com a quantidade de diárias ou profissionais),
//   Endereços e atendimentos (18.3: endereço, serviço, duração, data e horário de CADA diária; nunca um endereço único pra
//   pacote com imóveis diferentes), Resumo financeiro (19.1: origem de cada adicional e desconto, total estimado),
//   Condição de pagamento (19.2 e o texto do 19.3) e Termos de Contratação (20).
// - 17.1: "+ Adicionar cupom" expande o campo e o Aplicar na própria página.
// - 18.4 / 8.5: se a configuração final continua abaixo da estimativa, a ciência é pedida aqui, antes do envio.
// - 20: "Ler Termos de Contratação" abre o documento na própria página; o checkbox só habilita depois.
// O valor vem do servidor (cotação) e é conferido de novo no envio. Nada é cobrado no envio (item 37).
import { el, trocar, cardsEscolha, mostrarErro, anexar, svg } from './ui.js';
import { iconeHTML } from '../../ds/icones.js';
import { campo } from '../../form.js';
import { api, novaChave } from '../../../services/api.js';
import { mensagemErro } from '../../acoes.js';
import { url } from '../../../config/app.js';
import { VERSAO_CONDICOES, VERSAO_LEGAL } from '../../../config/legal.js';
import { SERVICOS_AGENDAMENTO as SERVICOS, ONDE } from '../../../config/agendamento.js';
import { T3 } from '../../../config/agendamento-v3.js';
import { formatarBRL } from '../../../domain/dinheiro.js';
import { totalAmbientes, cfgAmbientes } from '../../../domain/agendamento-v3.js';
import { CONFIG_PRECOS as CFG } from '../../../config/precos.js';
import { estado, salvar, logada, apagarRascunho, novoRascunho, trocarRascunho } from './estado.js';
import { montarPedido, linhas, resolverEndereco, cienteDuracao } from './pedido.js';
import { enderecoEmLinha } from './passo-endereco.js';
import { rotuloData } from './passo-datas.js';
import { totalPecas } from './passo-local.js';
import { linhasDeValor } from './valores.js';

const brl = (c) => formatarBRL(c).replace('R$ ', 'R$');
/** Impressão (FNV-1a, 2 x 32 bits) do conteúdo do envio: compara "mudou ou não" sem guardar o conteúdo no aparelho. */
function resumoConteudo(t) {
  let a = 0x811c9dc5; let b = 0x01000193 ^ t.length;
  for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b ^ c, 2246822519); }
  return `${(a >>> 0).toString(16)}${(b >>> 0).toString(16)}`;
}
const ORDINAIS = ['primeira', 'segunda', 'terceira', 'quarta', 'quinta', 'sexta', 'sétima', 'oitava', 'nona', 'décima'];
export { linhasDeValor };

function resumoMedida(r) {
  const c = r.caracteristicas || {};
  const partes = [ONDE[r.segmento === 'empresa' ? 'empresa' : 'residencial'].titulo];
  if (r.servico === 'passadoria') { const n = totalPecas(c); partes.push(`${n} ${n === 1 ? 'peça' : 'peças'}`); } else {
    if (c.metragem) partes.push(`${c.metragem} m²`);
    const n = r.servico === 'pre_pos_evento' ? c.ambientesTotal : totalAmbientes(c.ambientes, cfgAmbientes(r.servico, CFG));
    if (n) partes.push(`${n} ${n === 1 ? 'ambiente' : 'ambientes'}`);
  }
  return partes.join(' • ');
}

/** "Pacote de 3 diárias", "3 profissionais no mesmo dia" ou "Diária avulsa". */
function modalidadeEmLinha(r, n) {
  if (r.modalidade === 'pacote') return `Pacote de ${n} diárias`;
  if (r.modalidade === 'multi_profissional') return `${n} profissionais no mesmo dia`;
  return T3.modalidades.avulsa.titulo;
}

export function passoRevisao(ctx) {
  const r = estado();
  const ls = linhas();
  const datas = [...new Set(ls.map((l) => l.data))].sort();
  const sec = el('section', { class: 'passo-fluxo revisao-v3', 'aria-labelledby': 'titulo-passo', dataset: { passo: 'revisao' } });
  const lapis = (rot, passo) => el('button', { type: 'button', class: 'btn-terciario btn-icone btn-lapis', 'aria-label': `Alterar ${rot.toLowerCase()}`, title: `Alterar ${rot.toLowerCase()}`,
    on: { click: () => { r.retornarRevisao = true; salvar(); ctx.irPara(passo); } } }, [svg(iconeHTML('editar'))]);
  const bloco = (rot, conteudo, passo, chave) => el('div', { class: 'revisao-bloco revisao-cartao', dataset: { bloco: chave } }, [
    el('div', { class: 'revisao-topo' }, [el('h3', { text: rot }), passo ? lapis(rot, passo) : null]),
    ...[].concat(conteudo).filter(Boolean).map((x) => (typeof x === 'string' ? el('p', { text: x }) : x)),
  ]);

  // ---------- Serviço e modalidade ----------
  const servicos = [...new Set(ls.map((l) => l.servico))];
  const blocoServico = bloco('Serviço e modalidade', [
    `${servicos.map((k) => SERVICOS[k].nome).join(' e ')} · ${modalidadeEmLinha(r, ls.length)}`, el('p', { class: 'mudo', text: resumoMedida(r) }),
  ], 'servico', 'servico');

  // ---------- Endereços e atendimentos (18.2 e 18.3): cada diária com o próprio endereço, serviço, duração, data e horário ----------
  const passoLinha = r.modalidade === 'avulsa' ? 'datas' : 'configuracao';
  const nomeEndereco = (ref) => {
    const e = resolverEndereco(ref, ctx);
    if (!e) return '';
    const apelido = e.endereco.apelido || (e.novo?.uso === 'salvar' && e.novo.apelido) || '';
    return apelido ? `${apelido}: ${enderecoEmLinha(e.endereco)}` : enderecoEmLinha(e.endereco);
  };
  const atendimentos = el('ul', { class: 'lista-atendimentos' }, ls.map((l) => el('li', { class: 'atendimento-revisao', dataset: { linha: l.chave } }, [
    el('div', { class: 'revisao-topo' }, [el('h4', { text: l.rotulo }), ls.length > 1 ? lapis(l.rotulo, passoLinha) : null]),
    el('p', { class: 'local' }, [svg(iconeHTML('local')), ` ${nomeEndereco(l.endereco)}`]),
    el('p', { text: `${SERVICOS[l.servico].nome} · ${l.duracaoHoras} horas` }),
    el('p', { class: 'mudo', text: `${rotuloData(l.data, datas)}${l.horaInicio ? ` às ${l.horaInicio}` : ''}` }),
  ])));
  const blocoAtendimentos = bloco(ls.length > 1 ? 'Endereços e atendimentos' : 'Endereço e atendimento', [atendimentos], ls.length > 1 ? null : passoLinha, 'atendimentos');
  if (ls.length === 1) blocoAtendimentos.querySelector('.atendimento-revisao .revisao-topo')?.remove();

  // ---------- 8.5 / 18.4: ciência quando a configuração final continua abaixo da estimativa ----------
  const ciencia = el('div', { class: 'ciencia-final', 'aria-live': 'polite' });
  const erroCiencia = el('p', { class: 'erro-campo', id: 'ciente-final-erro', 'aria-live': 'polite' });
  let precisaCiencia = false;
  function desenharCiencia(c) {
    precisaCiencia = !!(c?.duracao?.insuficiente && !(r.modalidade === 'avulsa' && r.cienteMenor));
    if (!precisaCiencia) { trocar(ciencia); return; }
    const chk = el('input', { type: 'checkbox', id: 'ciente-final', checked: !!r.cienteFinal, 'aria-describedby': 'ciente-final-erro' });
    chk.addEventListener('change', () => { r.cienteFinal = chk.checked; salvar(); erroCiencia.textContent = ''; atualizarBotao(); });
    trocar(ciencia, el('div', { class: 'quadro-recomendacao', dataset: { alerta: 'duracao-final' } }, [
      el('div', { class: 'alerta-inferior' }, [
        el('p', { class: 'alerta-titulo' }, [svg(iconeHTML('alerta')), ` ${T3.alertaMenor}`]),
        el('label', { class: 'check-ciente', for: 'ciente-final' }, [chk, el('span', { text: T3.ciente })]), erroCiencia,
      ]),
    ]));
  }

  // ---------- Resumo financeiro (19.1) e cupom (17) ----------
  const valores = el('div', { class: 'bloco-valor', 'aria-live': 'polite' }, [el('p', { class: 'mudo', text: 'Calculando o valor…' })]);
  const avisoNovo = el('div', { class: 'aviso-novo-endereco' });
  const cupomCampo = campo({ id: 'cupom', rotulo: T3.cupomCampo, valor: r.cupomAplicado || r.cupom, attrs: { maxlength: 30, autocomplete: 'off', autocapitalize: 'characters' } });
  const cupomMsg = el('p', { class: 'cupom-msg', id: 'cupom-msg', 'aria-live': 'polite' });
  const cupomBtn = el('button', { type: 'button', class: 'btn btn-secundario btn-p', dataset: { acao: 'aplicar-cupom' }, text: T3.cupomAplicar });
  const cupomCorpo = el('div', { class: 'cupom-linha', id: 'cupom-corpo', hidden: !(r.cupomAplicado || r.cupom) }, [cupomCampo.raiz, cupomBtn]);
  const cupomAbrir = el('button', { type: 'button', class: 'btn-terciario', dataset: { acao: 'adicionar-cupom' }, 'aria-expanded': String(!cupomCorpo.hidden), 'aria-controls': 'cupom-corpo', text: T3.cupomAdicionar });
  cupomAbrir.addEventListener('click', () => { cupomCorpo.hidden = !cupomCorpo.hidden; cupomAbrir.setAttribute('aria-expanded', String(!cupomCorpo.hidden)); if (!cupomCorpo.hidden) cupomCampo.input.focus(); });
  const blocoValores = bloco(T3.blocoValores, [valores, el('div', { class: 'cupom' }, [cupomAbrir, cupomCorpo, cupomMsg]), avisoNovo], null, 'valores');

  // ---------- Condição de pagamento (19.2 e 19.3) ----------
  const pagamento = el('div', { class: 'revisao-pagamento' });
  const blocoPagamento = bloco(T3.condicaoPagamento, [pagamento], r.modalidade === 'pacote' ? 'modalidade' : null, 'pagamento');

  // ---------- origem e Termos de Contratação (20) ----------
  const origemExtra = el('div', { class: 'origem-extra' });
  const desenharOrigemExtra = () => {
    const o = r.origem.origem;
    if (o !== 'indicacao' && o !== 'outro') { trocar(origemExtra); return; }
    const k = o === 'indicacao' ? 'quemIndicou' : 'outroQual';
    const f = campo({ id: k, rotulo: o === 'indicacao' ? T3.quemIndicou : 'Qual?', valor: r.origem[k], attrs: { maxlength: 80 } });
    f.input.addEventListener('input', () => { r.origem[k] = f.input.value; salvar(); });
    trocar(origemExtra, f.raiz);
  };
  const origem = cardsEscolha({
    nome: 'origem', legenda: T3.origemPergunta, valor: r.origem.origem, colunas: 3,
    opcoes: Object.entries(T3.origens).map(([k, v]) => ({ valor: k, titulo: v })),
    aoMudar: (v) => { r.origem.origem = v; salvar(); desenharOrigemExtra(); },
  });
  desenharOrigemExtra();
  let leuTermos = false;
  const aceite = el('input', { type: 'checkbox', id: 'aceite-termos-v3', name: 'aceite', disabled: true, 'aria-describedby': 'aceite-erro' });
  const documento = el('div', { class: 'termos-inline', id: 'termos-inline', hidden: true, tabindex: -1 });
  const abrirTermos = el('button', { type: 'button', class: 'btn btn-secundario btn-bloco', dataset: { acao: 'ler-termos' }, 'aria-expanded': 'false', 'aria-controls': 'termos-inline', text: T3.lerTermos, on: { click: () => abrirCondicoes() } });
  const declaracao = el('label', { class: 'aceite-unico', for: 'aceite-termos-v3' }, [aceite, el('span', { text: T3.aceiteCheck })]);
  const ciente = el('p', { class: 'nota-discreta' }, ['Ao enviar, você declara estar ciente dos ',
    el('a', { href: url('termos/'), target: '_blank', rel: 'noopener', text: 'Termos de Uso' }), ' e da ',
    el('a', { href: url('privacidade/'), target: '_blank', rel: 'noopener', text: 'Política de Privacidade' }), '.']);
  const erroAceite = el('p', { class: 'erro-campo', id: 'aceite-erro', 'aria-live': 'polite' });
  const enviar = el('button', { type: 'button', class: 'btn btn-primario btn-enviar', text: T3.botaoFinal, disabled: true });
  const erroGeral = el('p', { class: 'alerta alerta-erro', role: 'alert', hidden: true, tabindex: -1 });
  let cot = null;
  const atualizarBotao = () => { enviar.disabled = !cot || !leuTermos || !aceite.checked || (precisaCiencia && !r.cienteFinal); };
  aceite.addEventListener('change', () => { erroAceite.textContent = ''; atualizarBotao(); });
  const blocoTermos = el('div', { class: 'revisao-bloco aceite-bloco', dataset: { aceite: 'unico', bloco: 'termos' } }, [
    el('h3', { class: 'recomendacao-titulo' }, [svg(iconeHTML('documento')), ` ${T3.aceiteTitulo}`]), el('p', { text: T3.aceiteTexto }),
    abrirTermos, documento, declaracao, erroAceite, ciente,
  ]);
  const blocoOrigem = el('div', { class: 'revisao-bloco', dataset: { bloco: 'origem' } }, [origem.raiz, origemExtra]);

  async function abrirCondicoes() {
    if (!documento.hidden) { documento.hidden = true; abrirTermos.setAttribute('aria-expanded', 'false'); return; }
    documento.hidden = false; abrirTermos.setAttribute('aria-expanded', 'true');
    leuTermos = true; aceite.disabled = false; atualizarBotao();
    if (documento.dataset.carregado) return;
    const corpo = el('div', { class: 'texto-legal texto-modal' }, [el('p', { class: 'mudo', text: 'Carregando…' })]);
    trocar(documento, el('h4', { text: T3.nomeTermos }), corpo);
    try {
      const html = await (await fetch(url('condicoes/'))).text();
      const art = new DOMParser().parseFromString(html, 'text/html').getElementById('texto-legal');
      art?.querySelector('h1')?.remove();
      art?.querySelector('#escopo-servicos')?.remove();
      if (art) { trocar(corpo, ...[...art.childNodes].map((n) => document.importNode(n, true))); documento.dataset.carregado = '1'; }
    } catch {
      trocar(corpo, el('p', {}, ['Não conseguimos carregar agora. ', el('a', { href: url('condicoes/'), target: '_blank', rel: 'noopener', text: `Abra os ${T3.nomeTermos} em outra aba` }), '.']));
    }
  }

  const dadosBase = () => ({ ...montarPedido(ctx), ...(logada() ? {} : { ticket: r.ticket }) });
  function mostrarCotacao(c) {
    const ls2 = linhasDeValor(c);
    trocar(valores, el('dl', { class: 'linhas-valor' }, ls2.flatMap(([a, b, cod]) => [el('dt', { dataset: { valor: cod }, text: a }), el('dd', { dataset: { valor: cod }, text: b })])),
      el('p', { class: 'valor-total' }, [el('span', { text: T3.totalEstimado }), el('strong', { dataset: { valor: 'total' }, text: brl(c.totalCentavos) })]));
    const p = [];
    if (c.faturamento) p.push(T3.pagamentoFaturamento);
    else if (c.modalidade === 'pacote') {
      const forma = r.pagamentoPacote === 'integral' ? 'integral' : 'duas_etapas';
      p.push(el('p', { class: 'forte', dataset: { condicao: forma }, text: T3.formasPagamentoPacote[forma] }));
      const m2 = (c.parcelas || []).find((x) => x.parcela === 'metade_2');
      const ds = c.atendimentos.map((x) => x.data).sort();
      const i = m2?.marcoData ? ds.indexOf(m2.marcoData) : -1;
      if (forma === 'duas_etapas' && i > 0) p.push(el('p', { dataset: { segundaParcela: m2.marcoData }, text: T3.segundaParcela(ORDINAIS[i] || `${i + 1}ª`, rotuloData(m2.marcoData, ds)) }));
      p.push(T3.pagamentoTexto);
    } else p.push(el('p', { class: 'forte', dataset: { condicao: 'integral' }, text: T3.modalidades[c.modalidade]?.pagamento || T3.modalidades.avulsa.pagamento }), T3.pagamentoTexto);
    trocar(pagamento, ...p.map((x) => (typeof x === 'string' ? el('p', { text: x }) : x)));
    trocar(avisoNovo, c.pacoteEnderecoNovo ? el('div', { class: 'alerta alerta-info', dataset: { aviso: 'pacote-endereco-novo' } }, [el('p', { class: 'forte', text: T3.novoEnderecoPacote }), el('p', { text: T3.novoEnderecoPacoteTexto })]) : null);
    desenharCiencia(c);
  }
  async function cotar(cupom) {
    const d = dadosBase();
    if (cupom !== undefined) d.pedido = { ...d.pedido, cupom: cupom || undefined };
    return api.cotarV3(d);
  }
  cupomBtn.addEventListener('click', async () => {
    const codigo = cupomCampo.input.value.trim().toUpperCase();
    cupomMsg.className = 'cupom-msg';
    if (!codigo) { cupomMsg.textContent = ''; r.cupomAplicado = ''; salvar(); return; }
    cupomBtn.disabled = true;
    try {
      const c = await cotar(codigo);
      if (c.cupom?.aplicado) { r.cupomAplicado = codigo; cupomMsg.textContent = T3.cupomOk; cupomMsg.classList.add('ok'); cot = c; mostrarCotacao(c); }
      else { r.cupomAplicado = ''; cupomMsg.textContent = T3.cupomErro; cupomMsg.classList.add('erro'); cot = await cotar(''); mostrarCotacao(cot); }
      r.cupom = codigo; salvar();
    } catch (e) { cupomMsg.textContent = mensagemErro(e); cupomMsg.classList.add('erro'); }
    finally { cupomBtn.disabled = false; atualizarBotao(); }
  });

  enviar.addEventListener('click', async () => {
    if (enviar.getAttribute('aria-busy') === 'true') return;
    if (precisaCiencia && !r.cienteFinal) { erroCiencia.textContent = 'Confirme que está ciente da duração escolhida'; document.getElementById('ciente-final')?.focus(); return; }
    if (!leuTermos) { erroAceite.textContent = `Abra os ${T3.nomeTermos} antes de aceitar.`; abrirTermos.focus(); return; }
    if (!aceite.checked) { erroAceite.textContent = 'Marque a declaração para enviar.'; aceite.focus(); return; }
    // desabilita na hora (item 55): duplo clique não envia duas vezes; a chave repete o mesmo envio se a resposta se perder
    enviar.disabled = true; enviar.setAttribute('aria-busy', 'true'); erroGeral.hidden = true;
    const dados = { ...dadosBase(), origem: r.origem.origem ? r.origem : undefined, aceite: { condicoes: VERSAO_CONDICOES, legal: VERSAO_LEGAL, leuTermos: true }, valorEsperadoCentavos: cot.totalCentavos };
    const conteudo = resumoConteudo(JSON.stringify(dados)); // só uma impressão do conteúdo vai pro aparelho (o conteúdo tem endereço)
    if (r.chaveConteudo !== conteudo) { r.chave = novaChave(); r.chaveConteudo = conteudo; salvar(); }
    try {
      const res = await api.solicitarV3(dados, { chave: r.chave });
      telaFinal(ctx, res);
    } catch (e) {
      enviar.removeAttribute('aria-busy');
      if (e.codigo === 'CONFLITO_IDEMPOTENCIA') { r.chave = novaChave(); r.chaveConteudo = ''; salvar(); }
      if (e.detalhes?.precoMudou) { try { cot = await cotar(r.cupomAplicado); mostrarCotacao(cot); } catch { /* segue com a mensagem */ } }
      mostrarErro(erroGeral, e.detalhes?.precoMudou ? 'O valor foi atualizado. Confira a revisão antes de enviar.' : e.codigo === 'SERVICO_INDISPONIVEL' ? 'Não conseguimos falar com o servidor. Sua solicitação está salva; tente de novo.' : mensagemErro(e));
      atualizarBotao();
    }
  });

  const voltarBtn = el('button', { class: 'btn btn-secundario', type: 'button', text: 'Voltar', on: { click: ctx.voltar } });
  anexar(sec, el('h2', { id: 'titulo-passo', class: 'titulo-passo', text: T3.tituloRevisao, tabindex: -1 }), el('p', { class: 'sub-passo', text: T3.revisaoSub }),
    blocoServico, blocoAtendimentos, ciencia, blocoValores, blocoPagamento, blocoOrigem, blocoTermos, erroGeral,
    el('div', { class: 'barra-acoes' }, [voltarBtn, el('span', { class: 'espaco' }), enviar]));

  (async () => {
    try { cot = await cotar(r.cupomAplicado || ''); mostrarCotacao(cot); if (r.cupomAplicado) { cupomMsg.textContent = T3.cupomOk; cupomMsg.classList.add('ok'); } }
    catch (e) { trocar(valores, el('p', { class: 'alerta alerta-erro', text: e.codigo === 'DATA_INVALIDA' ? `${e.message}. Altere as datas ou o horário.` : `${mensagemErro(e)} Recarregue a página para ver o valor.` })); }
    atualizarBotao();
  })();
  return sec;
}

/** Definitivo 21: "Solicitação recebida!", a situação, a mensagem e o aviso (com o número da solicitação, item 55). */
export function telaFinal(ctx, res) {
  const raiz = document.querySelector('.fluxo-agendamento');
  const numero = res?.pedido?.numero;
  const acompanhar = logada() && res?.pedido?.id ? url('acompanhamento/', { pedido: res.pedido.id }) : url('entrar/');
  trocar(raiz, el('section', { class: 'passo-fluxo enviado', 'aria-labelledby': 'titulo-passo', dataset: { passo: 'enviado' } }, [
    el('p', { class: 'icone-enviado', 'aria-hidden': 'true' }, [svg(iconeHTML('ok'))]),
    el('h2', { id: 'titulo-passo', class: 'titulo-passo', text: T3.recebida, tabindex: -1 }),
    el('p', {}, [el('span', { class: 'selo-sugerida selo-situacao', dataset: { situacao: 'aguardando' }, text: T3.recebidaStatus })]),
    numero ? el('p', { class: 'numero-solicitacao', dataset: { numero: String(numero) }, text: T3.numero(numero) }) : null,
    el('p', { text: T3.recebidaTexto }),
    el('p', { class: 'nota-discreta aviso-recebida', text: T3.recebidaAviso }),
    el('div', { class: 'acoes' }, [el('a', { class: 'btn btn-primario', href: acompanhar, text: logada() ? 'Acompanhar a solicitação' : 'Entrar na minha conta' })]),
  ]));
  apagarRascunho(); trocarRascunho(novoRascunho()); apagarRascunho();
  document.getElementById('titulo-passo')?.focus?.();
  window.scrollTo?.({ top: 0 });
}
