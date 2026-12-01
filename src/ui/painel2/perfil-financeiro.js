// Aba Financeiro do perfil da cliente (spec-modulo-clientes.md, seção 11): três indicadores, filtros rápidos, extrato
// com 7 colunas sobre as MESMAS cobranças do Financeiro e de Pacotes, envio separado da situação financeira, pagamento
// pela equipe (forma e data reais), Novo lançamento (só administração) e Tratativas financeiras em janela.
import { el, trocar } from '../dom.js';
import { url } from '../../config/app.js';
import { api } from '../../services/api.js';
import { executarAcao, mensagemErro } from '../acoes.js';
import { formatarData, formatarInstante } from '../../domain/calendario.js';
import { formatarBRL } from '../../domain/dinheiro.js';
import { icone } from './icones.js';
import { botao, esqueleto, modal, erroBloco, guardado, confirmar } from './componentes.js';
import { indicador, paginacao, seletor, tabela, menuAcoes } from './clientes.js';
import { blocoAnexos } from './anexos.js';

const SIT = { pago: ['Pago', 'selo-sucesso', 'ok'], aberto: ['Em aberto', 'selo-atencao', 'relogio'], parcial: ['Parcialmente paga', 'selo-atencao', 'dolar'], atraso: ['Em atraso', 'selo-erro', 'alerta'], futura: ['Cobrança futura', 'selo-info', 'calendario'],
  estornado: ['Estornado', '', 'troca'], cancelado: ['Cancelado', '', 'fechar'], a_faturar: ['A faturar', 'selo-info', 'documento'], credito: ['Crédito da cliente', 'selo-sucesso', 'dolar'], aplicado: ['Crédito aplicado', '', 'ok'] };
const ENVIO = { nao_enviada: 'Não enviada', programada: 'Programada', automatica: 'Automático', manual: 'Manual', falha: 'Falha no envio' };
const TIPO = { diaria: 'Diária avulsa', pacote: 'Pacote', parcela: 'Pacote', faturamento: 'Faturamento', hora_extra: 'Hora extra', multa: 'Multa', adicional: 'Adicional', diferenca_carga: 'Diferença de carga',
  desconto_posterior: 'Desconto posterior', credito: 'Crédito', compensacao: 'Compensação', ajuste: 'Ajuste' };
const PARCELA = { integral: 'Integral', metade_1: 'Parcela 1/2', metade_2: 'Parcela 2/2', entrada: 'Entrada', pacote: 'Integral', faturamento: 'Faturamento', diaria: '', dia: '', hora_extra: '' };
const FORMA = { pix: 'Pix', transferencia: 'Transferência', dinheiro: 'Dinheiro', cartao: 'Cartão', compensacao: 'Compensação' };
const TRAT = { contato: 'Contato', negociacao: 'Negociação', acordo: 'Acordo', prazo: 'Pedido de prazo', retorno: 'Retorno programado', lembrete: 'Lembrete', providencia: 'Providência', observacao: 'Observação' };
const ICONE = { diaria: 'casa', pacote: 'pacote', parcela: 'pacote', faturamento: 'documento', hora_extra: 'relogio' };
const copiar = async (t) => { try { await navigator.clipboard.writeText(t); return true; } catch { return false; } };
const centavos = (t) => Math.round(Number(String(t || '').replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.')) * 100);

function descricao(x) {
  if (x.origem === 'lancamento') return x.descricao || TIPO[x.tipo];
  const base = TIPO[x.tipo] || 'Cobrança';
  const parc = PARCELA[x.parcela];
  return `${base}${x.dataDiaria ? ` de ${formatarData(x.dataDiaria).slice(0, 5)}` : ''}${parc && x.tipo !== 'diaria' ? `: ${parc}` : ''}${x.origem === 'prevista' ? ' (prevista)' : ''}`;
}

export async function financeiroDaCliente(alvo, clienteId, ctx) {
  const admin = ctx.sessao?.papel === 'prime_admin';
  const est = { rapido: 'extrato', busca: '', pagina: 1, tamanho: Number(guardado.ler('fin.tamanho')) || 15, f: {} };
  async function carregar() {
    trocar(alvo, esqueleto(6));
    let r;
    try { r = await api.perfilFinanceiro(clienteId, { ...est.f, rapido: est.rapido, busca: est.busca, pagina: est.pagina, tamanho: est.tamanho }); } catch (e) { trocar(alvo, erroBloco(e, carregar)); return; }
    const i = r.indicadores;
    const rap = (k) => { est.rapido = est.rapido === k ? 'extrato' : k; est.pagina = 1; carregar(); };
    const inds = el('section', { class: 'cl-inds fn-inds', 'aria-label': 'Indicadores financeiros' }, [
      indicador({ ic: 'carteira', titulo: 'Total pago', valor: formatarBRL(i.pagoCentavos), sub: est.f.de || est.f.ate ? 'No período selecionado' : 'Desde o primeiro atendimento', ativo: false, aoClicar: () => { est.f = { ...est.f, situacao: 'pago' }; est.rapido = 'extrato'; carregar(); } }),
      indicador({ ic: 'relogio', titulo: 'A receber', valor: formatarBRL(i.abertoCentavos + i.atrasoCentavos), sub: `${formatarBRL(i.atrasoCentavos)} em atraso · ${formatarBRL(i.abertoCentavos)} em aberto`, tom: i.atrasoCentavos ? 'pc-ind-erro' : '', ativo: est.rapido === 'pendencias', aoClicar: () => rap('pendencias') }),
      indicador({ ic: 'calendario', titulo: 'Próximas cobranças', valor: formatarBRL(i.proximasCentavos), sub: `${i.proximas} ${i.proximas === 1 ? 'cobrança futura' : 'cobranças futuras'}${i.aFaturar ? ` · ${formatarBRL(i.aFaturarCentavos)} a faturar` : ''}`, ativo: est.rapido === 'proximas', aoClicar: () => rap('proximas') }),
    ]);
    const chip = (k, t, ic) => { const b = el('button', { type: 'button', class: 'pf-chip', 'aria-pressed': String(est.rapido === k) }, [icone(ic, { pequeno: true }), ` ${t}`]); b.addEventListener('click', () => { est.rapido = k; est.pagina = 1; carregar(); }); return b; };
    const de = el('input', { type: 'date', value: est.f.de || '', 'aria-label': 'Período: de' }); const ate = el('input', { type: 'date', value: est.f.ate || '', 'aria-label': 'Período: até' });
    const mud = (k, v) => { est.f = { ...est.f, [k]: v || undefined }; est.pagina = 1; carregar(); };
    de.addEventListener('change', () => mud('de', de.value)); ate.addEventListener('change', () => mud('ate', ate.value));
    const busca = el('input', { type: 'search', placeholder: 'Buscar por referência ou tipo', 'aria-label': 'Buscar no extrato', value: est.busca });
    let espera; busca.addEventListener('input', () => { clearTimeout(espera); espera = setTimeout(() => { est.busca = busca.value; est.pagina = 1; carregar(); }, 350); });
    const filtros = botao(`Filtros${Object.values(est.f).filter(Boolean).length ? ` (${Object.values(est.f).filter(Boolean).length})` : ''}`, { ic: 'filtro', aoClicar: () => abrirFiltros() });
    const exportar = botao('Exportar', { ic: 'baixar', aoClicar: () => exportarCsv() });
    const linhas = r.itens.map((x) => {
      const [st, sc, si] = SIT[x.situacao] || ['—', '', 'ponto'];
      const situ = el('button', { type: 'button', class: `selo ${sc} pf-pag` }, [icone(si, { pequeno: true }), ` ${st}`]);
      situ.addEventListener('click', () => detalhar(x));
      const envio = x.envio?.situacao ? el('span', { class: 'fn-envio' }, [el('b', { text: ENVIO[x.envio.situacao] }), x.envio.em ? el('small', { class: 'cl-ident p-sec', text: String(x.envio.em).length > 10 ? formatarInstante(x.envio.em) : formatarData(x.envio.em) }) : null]) : el('span', { class: 'p-sec', text: '—' });
      return el('tr', { class: 'p-lin', dataset: { lancamento: x.id || `${x.pedidoId}:${x.parcela}`, situacao: x.situacao } }, [
        el('td', {}, [el('span', { class: 'fn-desc' }, [icone(ICONE[x.tipo] || 'dolar', { pequeno: true }), el('span', {}, [el('b', { text: descricao(x) }), el('small', { class: 'cl-ident p-sec', text: x.referencia ? `Ref.: ${x.referencia}` : 'Lançamento' })])])]),
        el('td', { text: x.venceEm ? formatarData(x.venceEm) : '—' }),
        el('td', { class: 'p-num' }, [el('b', { text: `${x.situacao === 'credito' ? '- ' : ''}${formatarBRL(x.valorCentavos)}` })]),
        el('td', {}, [x.formaEfetiva ? el('span', { text: FORMA[x.formaEfetiva] || x.formaEfetiva }) : x.formaPrevista ? el('span', { class: 'p-sec', text: `${FORMA[x.formaPrevista] || x.formaPrevista} (prevista)` }) : el('span', { class: 'p-sec', text: '—' })]),
        el('td', {}, [situ]),
        el('td', {}, [envio]),
        // perfil-5: botão de visualizar na linha, antes do menu
        el('td', {}, [el('span', { class: 'u-fila' }, [botao('Ver detalhes', { ic: 'olho', soIcone: true, rotulo: `Ver detalhes: ${descricao(x)}`, aoClicar: () => detalhar(x) }), acoesLinha(x)])]),
      ]);
    });
    trocar(alvo, el('section', { class: 'p-bloco p-bloco-solto u-col' }, [
      el('div', { class: 'u-entre' }, [el('h2', {}, [icone('carteira'), ' Financeiro']), el('div', { class: 'u-fila' }, [
        botao(`Tratativas financeiras${r.tratativasPendentes ? ` (${r.tratativasPendentes})` : ''}`, { ic: 'conversa', aoClicar: () => abrirTratativas() }),
        admin ? botao('Novo lançamento', { tom: 'primario', ic: 'mais_sinal', aoClicar: () => novoLancamento() }) : null])]),
      inds,
      el('div', { class: 'pc-barra-linha' }, [el('div', { class: 'u-fila', role: 'group', 'aria-label': 'Filtros rápidos' }, [chip('extrato', 'Extrato financeiro', 'documento'), chip('pendencias', 'Pendências', 'aviso'), chip('proximas', 'Próximas cobranças', 'calendario'), chip('faturamentos', 'Faturamentos', 'pacote')]), exportar]),
      el('div', { class: 'cl-barra pf-barra' }, [el('label', { class: 'u-lin' }, ['Período: ', de, ' a ', ate]), filtros, el('label', { class: 'pc-busca' }, [icone('busca', { pequeno: true }), busca])]),
      tabela(['Descrição', 'Vencimento', 'Valor', 'Forma de pagamento', 'Situação', 'Envio da cobrança', 'Ações'], linhas, { rotulo: 'Extrato financeiro', vazioTexto: 'Nenhuma movimentação com esses filtros.' }),
      r.total ? paginacao({ total: r.total, pagina: est.pagina, limite: est.tamanho, rotulo: 'lançamentos', aoMudar: (m) => { if (m.limite) { est.tamanho = m.limite; guardado.gravar('fin.tamanho', String(m.limite)); } est.pagina = m.pagina || 1; carregar(); } }) : null,
    ]));
  }

  function acoesLinha(x) {
    const cob = x.origem === 'cobranca'; const aberta = ['aberto', 'atraso', 'parcial'].includes(x.situacao);
    return menuAcoes(descricao(x), [
      ['Ver detalhes', () => detalhar(x)],
      cob && aberta && x.brcode ? ['Copiar Pix', () => { copiar(x.brcode); }] : null,
      cob && aberta ? ['Enviar cobrança', () => registrarEnvio(x)] : null,
      cob && aberta ? ['Registrar pagamento', () => registrarPagamento(x)] : null,
      // item 6 (resposta 5): registro administrativo excepcional de valor menor que a cobrança
      cob && aberta && admin ? ['Registrar recebimento parcial', () => recebimentoParcial(x)] : null,
      x.origem === 'lancamento' && aberta ? ['Registrar pagamento', () => pagarLancamento(x)] : null,
      x.origem === 'lancamento' && x.situacao === 'credito' ? ['Aplicar crédito', () => executarAcao(null, (k) => api.acaoLancamentoFinanceiro(x.id, { acao: 'aplicar' }, { chave: k }), { sucesso: 'Crédito aplicado.', aoSucesso: carregar })] : null,
      x.origem === 'lancamento' && ['aberto', 'atraso', 'credito'].includes(x.situacao) && admin ? ['Cancelar lançamento', () => cancelarLancamento(x)] : null,
      x.pedidoId ? [x.pacote ? 'Abrir pacote' : 'Abrir solicitação', () => { location.href = x.pacote ? url('painel/', { tela: 'pacotes', pacote: x.pedidoId }) : url('painel/', { tela: 'solicitacoes', estado: 'todas', pedido: x.pedidoId }); }] : null,
      cob && x.situacao === 'pago' && admin ? ['Ajuste ou estorno', () => novoLancamento({ pedidoId: x.pedidoId, pagamentoId: x.id })] : null,
      ['Nova tratativa sobre esta cobrança', () => novaTratativa(x.origem === 'cobranca' ? x.id : null)],
    ]);
  }
  function detalhar(x) {
    const [st] = SIT[x.situacao] || ['—'];
    const pares = [['Descrição', descricao(x)], ['Referência', x.referencia || '—'], ['Lançamento', x.lancadoEm ? formatarInstante(x.lancadoEm) : '—'], ['Vencimento', x.venceEm ? formatarData(x.venceEm) : '—'],
      ['Valor', formatarBRL(x.valorCentavos)], x.recebidoCentavos ? ['Recebido (parcial)', formatarBRL(x.recebidoCentavos)] : null, x.recebidoCentavos ? ['Saldo restante', formatarBRL(x.valorCentavos - x.recebidoCentavos)] : null, ['Situação', st], ['Forma prevista', FORMA[x.formaPrevista] || '—'], ['Forma utilizada', x.formaEfetiva ? FORMA[x.formaEfetiva] : x.situacao === 'pago' ? 'Registrada pela equipe' : '—'],
      ['Pago em', x.pagoEm ? formatarData(x.pagoEm) : '—'], ['Envio da cobrança', x.envio?.situacao ? `${ENVIO[x.envio.situacao]}${x.envio.em ? `, ${String(x.envio.em).length > 10 ? formatarInstante(x.envio.em) : formatarData(x.envio.em)}` : ''}${x.envio.canal ? ` (${x.envio.canal})` : ''}` : '—'],
      x.estorno ? ['Estorno', `${formatarBRL(x.estorno.valorCentavos || x.valorCentavos)}: ${x.estorno.motivo || ''}`] : null].filter(Boolean);
    modal({ titulo: descricao(x), corpo: el('div', { class: 'u-col' }, [el('dl', { class: 'p-numeros' }, pares.map(([k, v]) => el('div', {}, [el('dt', { text: k }), el('dd', { text: v })]))),
      x.origem === 'cobranca' && x.recebidoCentavos ? historicoParcial(x) : null,
      x.origem === 'cobranca' ? el('div', { class: 'u-col' }, [el('b', { text: 'Comprovante' }), blocoAnexos({ contexto: 'comprovante', refId: x.id, aceita: 'ambos', rotulo: 'Anexar comprovante', max: 3 })]) : null]) });
  }
  function historicoParcial(x) {
    const ul = el('ul', { class: 'p-lista', dataset: { recebimentos: '' } }, [el('li', { class: 'p-sec', text: 'Carregando…' })]);
    api.recebimentosDaCobranca(x.id).then((r) => trocar(ul, ...r.recebimentos.map((y) => el('li', { text: `${formatarData(y.recebidoEm)}: ${formatarBRL(y.valorCentavos)} · registrado por ${y.por || '—'} em ${formatarInstante(y.em)}${y.observacao ? ` · ${y.observacao}` : ''}` }))))
      .catch((e) => trocar(ul, el('li', { class: 'p-erro', text: mensagemErro(e) })));
    return el('div', { class: 'u-col' }, [el('b', { text: 'Recebimentos parciais' }), ul]);
  }
  function recebimentoParcial(x) {
    const saldo = x.valorCentavos - (x.recebidoCentavos || 0);
    const valor = el('input', { inputmode: 'decimal', id: 'rp-parcial-valor' }); const data = el('input', { type: 'date', value: ctx.hoje || '' });
    const obs = el('textarea', { rows: '2', maxlength: '500' });
    const erro = el('p', { class: 'p-erro', role: 'alert', hidden: true });
    const c = (r, i) => el('label', { class: 'campo' }, [el('span', { class: 'campo-rotulo', text: r }), i]);
    const chave = crypto.randomUUID(); // a mesma chave em todas as tentativas desta janela: clicar duas vezes não duplica
    modal({ titulo: `Recebimento parcial: ${descricao(x)}`, corpo: el('div', { class: 'u-col' }, [
      el('p', { text: `Valor original: ${formatarBRL(x.valorCentavos)} · já recebido: ${formatarBRL(x.recebidoCentavos || 0)} · saldo: ${formatarBRL(saldo)}.` }),
      el('p', { class: 'p-sec', text: 'Registro excepcional. A cobrança continua em aberto até o saldo zerar e o recebimento parcial não libera a diária.' }),
      c('Valor recebido', valor), c('Data do recebimento', data), c('Observação', obs), erro]),
    botoes: (fechar) => [botao('Cancelar', { aoClicar: () => fechar() }), botao('Registrar', { tom: 'primario', aoClicar: async () => {
      erro.hidden = true;
      try { await api.registrarRecebimentoParcial(x.id, { valorCentavos: centavos(valor.value), recebidoEm: data.value, observacao: obs.value }, { chave }); fechar(); carregar(); } catch (e) { erro.textContent = mensagemErro(e); erro.hidden = false; }
    } })] });
  }
  function registrarEnvio(x) {
    const canal = el('select', {}, [['whatsapp', 'WhatsApp'], ['email', 'E-mail'], ['telefone', 'Telefone'], ['presencial', 'Presencial'], ['outro', 'Outro']].map(([v, t]) => el('option', { value: v, text: t })));
    const erro = el('p', { class: 'p-erro', role: 'alert', hidden: true });
    modal({ titulo: `Enviar cobrança: ${descricao(x)}`, corpo: el('div', { class: 'u-col' }, [
      el('p', { text: `${formatarBRL(x.valorCentavos)}${x.venceEm ? `, vencimento ${formatarData(x.venceEm)}` : ''}. Copie o Pix ou abra o WhatsApp e, depois de enviar, registre o envio. Copiar ou abrir não conta como envio.` }),
      x.brcode ? botao('Copiar Pix', { ic: 'copiar', aoClicar: () => copiar(x.brcode) }) : null,
      el('label', { class: 'campo' }, [el('span', { class: 'campo-rotulo', text: 'Canal' }), canal]), erro]),
    botoes: (fechar) => [botao('Cancelar', { aoClicar: () => fechar() }), botao('Registrar envio', { tom: 'primario', aoClicar: async () => {
      try { await api.registrarEnvioCobranca(x.id, { canal: canal.value }, { chave: crypto.randomUUID() }); fechar(); carregar(); } catch (e) { erro.textContent = mensagemErro(e); erro.hidden = false; }
    } })] });
  }
  function registrarPagamento(x) {
    const valor = el('input', { inputmode: 'decimal', value: (x.valorCentavos / 100).toFixed(2).replace('.', ',') });
    const data = el('input', { type: 'date', value: ctx.hoje || '' });
    const forma = el('select', {}, Object.entries(FORMA).filter(([k]) => k !== 'compensacao').map(([v, t]) => el('option', { value: v, selected: v === (x.formaPrevista || 'pix') || null, text: t })));
    const obs = el('textarea', { rows: '2', maxlength: '500' }); const comp = el('input', { type: 'checkbox' });
    const erro = el('p', { class: 'p-erro', role: 'alert', hidden: true });
    const c = (r, i) => el('label', { class: 'campo' }, [el('span', { class: 'campo-rotulo', text: r }), i]);
    modal({ titulo: `Registrar pagamento: ${descricao(x)}`, corpo: el('div', { class: 'u-col' }, [
      el('p', { text: `Valor da cobrança: ${formatarBRL(x.valorCentavos)}.` }), c('Valor recebido', valor), c('Data do pagamento', data), c('Forma de pagamento', forma), c('Observação', obs),
      el('label', { class: 'u-lin' }, [comp, ' Comprovante recebido']), erro]),
    botoes: (fechar) => [botao('Cancelar', { aoClicar: () => fechar() }), botao('Confirmar recebimento', { tom: 'primario', aoClicar: async () => {
      erro.hidden = true;
      try {
        await api.registrarPagamentoManual(x.id, { valorCentavos: centavos(valor.value), pagoEm: data.value, forma: forma.value, observacao: obs.value, comprovante: comp.checked }, { chave: crypto.randomUUID() });
        fechar(); carregar();
      } catch (e) { erro.textContent = mensagemErro(e); erro.hidden = false; }
    } })] });
  }
  function pagarLancamento(x) {
    const forma = el('select', {}, Object.entries(FORMA).filter(([k]) => k !== 'compensacao').map(([v, t]) => el('option', { value: v, text: t })));
    modal({ titulo: `Registrar pagamento: ${descricao(x)}`, corpo: el('div', { class: 'u-col' }, [el('p', { text: formatarBRL(x.valorCentavos) }), el('label', { class: 'campo' }, [el('span', { class: 'campo-rotulo', text: 'Forma de pagamento' }), forma])]),
      botoes: (fechar) => [botao('Cancelar', { aoClicar: () => fechar() }), botao('Confirmar recebimento', { tom: 'primario', acao: (k) => api.acaoLancamentoFinanceiro(x.id, { acao: 'registrar_pagamento', forma: forma.value }, { chave: k }), sucesso: 'Pagamento registrado.', aoSucesso: () => { fechar(); carregar(); } })] });
  }
  async function cancelarLancamento(x) {
    const m = el('input', { maxlength: '300' }); const erro = el('p', { class: 'p-erro', role: 'alert', hidden: true });
    modal({ titulo: 'Cancelar lançamento', corpo: el('div', { class: 'u-col' }, [el('label', { class: 'campo' }, [el('span', { class: 'campo-rotulo', text: 'Motivo' }), m]), erro]),
      botoes: (fechar) => [botao('Voltar', { aoClicar: () => fechar() }), botao('Cancelar lançamento', { tom: 'perigo', aoClicar: async () => { try { await api.acaoLancamentoFinanceiro(x.id, { acao: 'cancelar', motivo: m.value }, { chave: crypto.randomUUID() }); fechar(); carregar(); } catch (e) { erro.textContent = mensagemErro(e); erro.hidden = false; } } })] });
  }
  function novoLancamento(vinculo = {}) {
    const tipo = el('select', {}, [['', 'Tipo'], ...Object.entries(TIPO).filter(([k]) => !['diaria', 'pacote', 'parcela', 'faturamento', 'hora_extra'].includes(k))].map(([v, t]) => el('option', { value: v, text: t })));
    const valor = el('input', { inputmode: 'decimal', placeholder: '0,00' }); const venc = el('input', { type: 'date' });
    const desc = el('input', { maxlength: '120' }); const motivo = el('textarea', { rows: '2', maxlength: '500' });
    const erro = el('p', { class: 'p-erro', role: 'alert', hidden: true });
    const c = (r, i) => el('label', { class: 'campo' }, [el('span', { class: 'campo-rotulo', text: r }), i]);
    modal({ titulo: 'Novo lançamento', corpo: el('div', { class: 'u-col' }, [
      el('p', { class: 'p-sec', text: 'Para movimentações autorizadas que não foram geradas pelo sistema. Não use para repetir cobrança que já existe. O original fica preservado.' }),
      c('Tipo', tipo), c('Valor', valor), c('Vencimento (quando a receber)', venc), c('Descrição', desc), c('Motivo', motivo), erro]),
    botoes: (fechar) => [botao('Cancelar', { aoClicar: () => fechar() }), botao('Lançar', { tom: 'primario', aoClicar: async () => {
      try { await api.criarLancamentoFinanceiro(clienteId, { tipo: tipo.value, valorCentavos: centavos(valor.value), venceEm: venc.value, descricao: desc.value, motivo: motivo.value, ...vinculo }, { chave: crypto.randomUUID() }); fechar(); carregar(); } catch (e) { erro.textContent = mensagemErro(e); erro.hidden = false; }
    } })] });
  }
  function novaTratativa(pagamentoId = null, depois = carregar) {
    const tipo = el('select', {}, Object.entries(TRAT).map(([v, t]) => el('option', { value: v, text: t })));
    const desc = el('textarea', { rows: '3', maxlength: '1000' }); const prox = el('input', { maxlength: '300' }); const ret = el('input', { type: 'datetime-local' });
    const erro = el('p', { class: 'p-erro', role: 'alert', hidden: true });
    const c = (r, i) => el('label', { class: 'campo' }, [el('span', { class: 'campo-rotulo', text: r }), i]);
    modal({ titulo: 'Nova tratativa financeira', corpo: el('div', { class: 'u-col' }, [c('Tipo', tipo), c('Descrição', desc), c('Próxima providência', prox), c('Retorno (data e hora)', ret),
      el('p', { class: 'p-sec', text: 'Acordo que muda valor ou vencimento precisa de autorização e da ação própria na cobrança: a tratativa só registra.' }), erro]),
    botoes: (fechar) => [botao('Cancelar', { aoClicar: () => fechar() }), botao('Registrar', { tom: 'primario', aoClicar: async () => {
      try { await api.salvarTratativaFinanceira(clienteId, { tipo: tipo.value, descricao: desc.value, proximaProvidencia: prox.value, retornoEm: ret.value ? new Date(ret.value).toISOString() : null, pagamentoId }, { chave: crypto.randomUUID() }); fechar(); depois(); } catch (e) { erro.textContent = mensagemErro(e); erro.hidden = false; }
    } })] });
  }
  async function abrirTratativas() {
    let l;
    try { l = await api.tratativasFinanceiras(clienteId); } catch (e) { modal({ titulo: 'Tratativas financeiras', corpo: erroBloco(e) }); return; }
    const item = (t) => el('li', { dataset: { tratativa: t.id } }, [el('span', { class: 'p-texto-item' }, [el('b', { text: `${TRAT[t.tipo]}${t.retornoEm ? ` · retorno ${formatarInstante(t.retornoEm)}` : ''}` }),
      el('span', { text: t.descricao }), t.proximaProvidencia ? el('span', { class: 'p-sec', text: `Próxima providência: ${t.proximaProvidencia}` }) : null,
      el('small', { class: 'p-sec', text: `${t.criadoPorNome || 'Equipe'} · ${formatarInstante(t.criadoEm)}${t.historico.length ? ` · ${t.historico.length} atualização(ões)` : ''}` })]),
      t.situacao === 'pendente' ? el('span', { class: 'p-acoes-item' }, [
        botao('Concluir', { acao: (k) => api.acaoTratativaFinanceira(t.id, { acao: 'concluir' }, { chave: k }), sucesso: 'Tratativa concluída.', aoSucesso: () => { fecharJ(); abrirTratativas(); carregar(); } }),
        botao('Reagendar', { aoClicar: () => reagendar(t) }),
        botao('Cancelar', { acao: (k) => api.acaoTratativaFinanceira(t.id, { acao: 'cancelar' }, { chave: k }), sucesso: 'Tratativa cancelada.', aoSucesso: () => { fecharJ(); abrirTratativas(); carregar(); } })]) : el('span', { class: 'selo', text: t.situacao === 'concluida' ? 'Concluída' : 'Cancelada' })]);
    const pend = l.filter((t) => t.situacao === 'pendente'); const hist = l.filter((t) => t.situacao !== 'pendente');
    let fecharJ = () => {};
    fecharJ = modal({ titulo: 'Tratativas financeiras', corpo: el('div', { class: 'u-col fn-trat' }, [
      el('h3', { text: `Pendentes (${pend.length})` }), pend.length ? el('ul', { class: 'p-lista' }, pend.map(item)) : el('p', { class: 'p-sec', text: 'Nenhuma tratativa pendente.' }),
      el('details', {}, [el('summary', { text: `Histórico (${hist.length})` }), el('ul', { class: 'p-lista' }, hist.map(item))])]),
    botoes: (fechar) => [botao('Fechar', { aoClicar: () => fechar() }), botao('Nova tratativa', { tom: 'primario', ic: 'mais_sinal', aoClicar: () => { fechar(); novaTratativa(null, () => { abrirTratativas(); carregar(); }); } })] });
    function reagendar(t) {
      const ret = el('input', { type: 'datetime-local' });
      fecharJ();
      modal({ titulo: 'Reagendar retorno', corpo: el('label', { class: 'campo' }, [el('span', { class: 'campo-rotulo', text: 'Novo retorno' }), ret]),
        botoes: (fechar) => [botao('Cancelar', { aoClicar: () => { fechar(); abrirTratativas(); } }), botao('Reagendar', { tom: 'primario', acao: (k) => api.acaoTratativaFinanceira(t.id, { acao: 'reagendar', retornoEm: ret.value ? new Date(ret.value).toISOString() : '' }, { chave: k }), sucesso: 'Retorno reagendado.', aoSucesso: () => { fechar(); abrirTratativas(); carregar(); } })] });
    }
  }
  function abrirFiltros() {
    const f = { ...est.f };
    const s = (k, rot, ops) => seletor(rot, f[k] || '', ops, (v) => { f[k] = v || undefined; });
    modal({ titulo: 'Filtros do extrato', corpo: el('div', { class: 'u-col' }, [
      s('referencia', 'Período por', [['vencimento', 'Vencimento'], ['lancamento', 'Data do lançamento'], ['pagamento', 'Data do pagamento']]),
      s('tipo', 'Tipo de movimentação', Object.entries(TIPO).filter(([k]) => k !== 'pacote')), s('situacao', 'Situação financeira', Object.entries(SIT).map(([k, [t]]) => [k, t])),
      s('forma', 'Forma de pagamento', Object.entries(FORMA)), s('envio', 'Situação de envio', Object.entries(ENVIO)), s('vencidos', 'Valores', [['vencidos', 'Vencidos'], ['futuros', 'Futuros']]),
    ]), botoes: (fechar) => [botao('Limpar', { aoClicar: () => { est.f = {}; fechar(); est.pagina = 1; carregar(); } }), botao('Aplicar', { tom: 'primario', aoClicar: () => { est.f = { ...est.f, ...f }; fechar(); est.pagina = 1; carregar(); } })] });
  }
  async function exportarCsv() {
    const ok = await confirmar({ titulo: 'Exportar extrato', texto: 'Gera um arquivo CSV com as movimentações filtradas desta cliente, para uso interno. Contém dados financeiros: não envie a terceiros.', rotuloConfirmar: 'Exportar CSV' });
    if (!ok) return;
    const r = await api.perfilFinanceiro(clienteId, { ...est.f, rapido: est.rapido, busca: est.busca, exportar: true });
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const linhas = [['Descrição', 'Referência', 'Lançamento', 'Vencimento', 'Valor', 'Forma', 'Situação', 'Envio'].map(esc).join(';'),
      ...r.itens.map((x) => [descricao(x), x.referencia, x.lancadoEm ? String(x.lancadoEm).slice(0, 10) : '', x.venceEm, (x.valorCentavos / 100).toFixed(2).replace('.', ','), FORMA[x.formaEfetiva || x.formaPrevista] || '', (SIT[x.situacao] || [''])[0], ENVIO[x.envio?.situacao] || ''].map(esc).join(';'))];
    const a = el('a', { href: URL.createObjectURL(new Blob([`﻿${linhas.join('\n')}`], { type: 'text/csv;charset=utf-8' })), download: 'extrato-financeiro.csv' });
    document.body.append(a); a.click(); a.remove();
  }
  await carregar();
}
