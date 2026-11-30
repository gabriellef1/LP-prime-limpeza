// Agendamento pela equipe (fase I): mesma cotação e mesmas regras do autoagendamento (preço, faixas de desconto,
// condição comercial, cobertura, duração recomendada), sem pedir aceite na hora: a solicitação nasce com o Termo pendente e
// a equipe gera o link de aceite pra cliente. A disponibilidade é confirmada depois em Solicitações, como sempre.
import { el, trocar } from '../dom.js';
import { url } from '../../config/app.js';
import { api } from '../../services/api.js';
import { mensagemErro } from '../acoes.js';
import { formatarData } from '../../domain/calendario.js';
import { formatarBRL } from '../../domain/dinheiro.js';
import { SERVICOS_AGENDAMENTO as SERVICOS } from '../../config/agendamento.js';
import { icone } from './icones.js';
import { botao, esqueleto, modal, erroBloco } from './componentes.js';

const campo = (r, i) => el('label', { class: 'campo' }, [el('span', { class: 'campo-rotulo', text: r }), i]);
const copiar = async (t) => { try { await navigator.clipboard.writeText(t); return true; } catch { return false; } };

/** Características do imóvel (formato da aba Endereços e Imóveis) no formato que a cotação usa. */
function caracteristicasDe(e) {
  const c = e?.caracteristicas || {};
  if (c.ambientes) return c; // já veio de uma diária (formato da cotação)
  const amb = Object.fromEntries([['quartos', c.quartos], ['banheiros', c.banheiros], ['salas', c.salas], ['cozinhas', c.cozinhas], ['areaServico', c.areaServico]].filter(([, v]) => Number(v) > 0).map(([k, v]) => [k, Number(v)]));
  // registro antigo só com o total de cômodos: vira quartos (a equipe ajusta no imóvel se precisar)
  if (!Object.keys(amb).length && Number(c.ambientesTotal) > 0) amb.quartos = Math.min(Number(c.ambientesTotal), 10);
  if (c.animais && typeof c.animais.tem === 'boolean') return { metragem: Number(c.metragem) || null, ambientes: Object.keys(amb).length ? amb : { quartos: 1 }, animais: c.animais };
  const caes = Number(c.animais?.caes) || 0; const gatos = Number(c.animais?.gatos) || 0;
  return { metragem: Number(c.metragem) || null, ambientes: Object.keys(amb).length ? amb : { quartos: 1 }, animais: { tem: caes + gatos > 0, caes, gatos, outros: 0 } };
}

/** Modal "Link de aceite": gera o link (um por vez; o anterior deixa de valer) com copiar e abrir o WhatsApp. */
export async function linkDeAceite(pedidoId, telefone, depois) {
  let r;
  try { r = await api.gerarLinkAceite(pedidoId); } catch (e) { modal({ titulo: 'Link de aceite', corpo: el('p', { text: mensagemErro(e) }) }); return; }
  const link = new URL(url(`aceite/?t=${r.token}`), location.href).href;
  const msg = `Olá! Para confirmar sua contratação com a Prime Limpeza, leia e aceite os Termos de Contratação neste link: ${link}`;
  const tel = String(telefone || '').replace(/\D/g, '');
  modal({ titulo: 'Link de aceite gerado', corpo: el('div', { class: 'u-col' }, [
    el('p', { text: 'Este link aparece uma vez só. Vale por 7 dias e só pode ser usado uma vez. Gerar outro invalida este.' }),
    el('pre', { class: 'pc-pre', text: link }),
    el('p', { class: 'p-sec', text: 'Copiar ou abrir o WhatsApp não confirma o aceite: a contratação fica pendente até a cliente aceitar.' })]),
  botoes: (fechar) => [botao('Copiar link', { ic: 'copiar', aoClicar: () => copiar(link) }),
    tel ? el('a', { class: 'btn btn-p btn-secundario', href: `https://wa.me/55${tel}?text=${encodeURIComponent(msg)}`, target: '_blank', rel: 'noopener' }, ['Abrir WhatsApp']) : null,
    botao('Fechar', { tom: 'primario', aoClicar: () => { fechar(); depois?.(); } })].filter(Boolean) });
}

export async function agendarInterno(alvo, clienteId, ctx) {
  trocar(alvo, esqueleto(5));
  let perfil; let imoveis;
  try { [perfil, imoveis] = await Promise.all([api.perfilCliente(clienteId), api.perfilImoveis(clienteId)]); } catch (e) { trocar(alvo, erroBloco(e, () => agendarInterno(alvo, clienteId, ctx))); return; }
  // imóveis salvos; sem nenhum, o endereço do cadastro entra como imóvel novo salvo (mesmo caminho do autoagendamento)
  const salvos = imoveis.imoveis.filter((e) => e.ativo && !e.usoUnico);
  const empresa = perfil.cabecalho.tipo === 'empresa';
  const servicos = Object.entries(SERVICOS).filter(([k]) => (empresa ? ['empresarial', 'condominial', 'pre_pos_mudanca', 'pre_pos_evento'] : ['residencial', 'pre_pos_mudanca', 'pre_pos_evento', 'passadoria', 'empresarial']).includes(k));
  const servico = el('select', {}, servicos.map(([k, v]) => el('option', { value: k, text: v.titulo })));
  const modalidade = el('select', {}, [['avulsa', 'Avulsa'], ['pacote', 'Pacote']].map(([v, t]) => el('option', { value: v, text: t })));
  const imovel = el('select', {}, salvos.length ? salvos.map((e) => el('option', { value: e.id, text: `${e.apelido || 'Imóvel'} · ${[e.bairro, e.cidade].filter(Boolean).join(', ')}` })) : [el('option', { value: '', text: 'Cadastre um imóvel salvo primeiro' })]);
  const duracao = el('select', {}, [2, 3, 4, 5, 6, 7, 8].map((h) => el('option', { value: String(h), selected: h === 4 || null, text: `${h} horas` })));
  const pagamento = el('select', {}, [['integral', 'Integral antecipado'], ['duas_etapas', 'Parcelado (50% + 50%)']].map(([v, t]) => el('option', { value: v, text: t })));
  const frequencia = el('select', {}, [['semanal', 'Semanal'], ['quinzenal', 'Quinzenal'], ['mensal', 'Mensal']].map(([v, t]) => el('option', { value: v, text: t })));
  const datas = el('div', { class: 'u-col ai-datas' });
  const linhaData = (d = '', h = '08:00') => {
    const di = el('input', { type: 'date', value: d, 'aria-label': 'Data' }); const hi = el('input', { type: 'time', value: h, step: '1800', 'aria-label': 'Horário de início' });
    const rm = botao('Remover', { ic: 'fechar', soIcone: true, rotulo: 'Remover data', aoClicar: () => { li.remove(); invalidar(); } });
    const li = el('div', { class: 'u-fila ai-data' }, [di, hi, rm]);
    di.addEventListener('change', invalidar); hi.addEventListener('change', invalidar);
    return li;
  };
  datas.append(linhaData());
  const ciente = el('input', { type: 'checkbox' });
  ciente.addEventListener('change', () => { if (cotacao) cotar(); });
  const extraPacote = el('div', { class: 'u-col', hidden: true }, [campo('Frequência', frequencia), campo('Pagamento do pacote', pagamento)]);
  const resultado = el('div', { class: 'u-col', 'aria-live': 'polite' });
  const erro = el('p', { class: 'p-erro', role: 'alert', hidden: true });
  let cotacao = null;
  const criar = botao('Criar solicitação', { tom: 'primario', aoClicar: () => enviar() });
  criar.disabled = true;
  function invalidar() { cotacao = null; criar.disabled = true; trocar(resultado); }
  for (const x of [servico, modalidade, imovel, duracao, pagamento, frequencia]) x.addEventListener('change', () => { extraPacote.hidden = modalidade.value !== 'pacote'; invalidar(); });
  function pedido() {
    const e = salvos.find((x) => x.id === imovel.value);
    const ats = [...datas.querySelectorAll('.ai-data')].map((li) => { const [d, h] = li.querySelectorAll('input'); return { d: d.value, h: h.value }; }).filter((x) => x.d)
      .map((x) => ({ servico: servico.value, caracteristicas: caracteristicasDe(e), duracaoHoras: Number(duracao.value), data: x.d, horaInicio: x.h || '08:00', endereco: { ref: `salvo:${imovel.value}` }, localRefeicao: true }));
    const p = { segmento: empresa || servico.value === 'empresarial' ? 'empresa' : 'residencial', modalidade: modalidade.value, atendimentos: ats, cienteDuracao: ciente.checked };
    if (modalidade.value === 'pacote') Object.assign(p, { frequencia: frequencia.value, pagamentoPacote: pagamento.value });
    if (String(imovel.value).startsWith('principal-')) {
      for (const a of ats) a.endereco = { ref: 'novo:0' };
      const n = { cep: String(e.cep || '').replace(/\D/g, ''), logradouro: e.logradouro, numero: e.numero || 'S/N', complemento: e.complemento || '', bairro: e.bairro, cidade: e.cidade, uf: e.uf,
        tipoImovel: e.tipoImovel || 'Casa', uso: 'salvar', apelido: e.apelido || 'Endereço principal' };
      return { pedido: p, enderecosNovos: { 'novo:0': n } };
    }
    return { pedido: p };
  }
  async function cotar() {
    erro.hidden = true;
    if (!imovel.value) { erro.textContent = 'A cliente não tem imóvel salvo. Cadastre na aba Endereços e Imóveis.'; erro.hidden = false; return; }
    try { cotacao = await api.cotarInterno(clienteId, pedido()); } catch (e) { erro.textContent = mensagemErro(e); erro.hidden = false; return; }
    const c = cotacao;
    trocar(resultado, el('div', { class: 'p-bloco ai-cot' }, [
      el('h3', { text: 'Cotação' }),
      el('ul', { class: 'p-lista' }, (c.atendimentos || []).map((a) => el('li', { text: `${formatarData(a.data)} · ${a.horaInicio} · ${a.duracaoMinutos / 60}h · ${formatarBRL(a.valorCentavos)}` }))),
      ...(c.descontos || []).map((d) => el('p', { class: 'p-sec', text: `${d.descricao || d.codigo}: - ${formatarBRL(d.centavos)}` })),
      el('p', {}, [el('b', { text: `Total: ${formatarBRL(c.totalCentavos)}` })]),
      (c.parcelas || []).length ? el('p', { class: 'p-sec', text: `Pagamento: ${c.parcelas.map((x) => `${x.parcela === 'metade_1' ? '1ª parcela' : x.parcela === 'metade_2' ? '2ª parcela' : 'Integral'} ${formatarBRL(x.valorCentavos)}${x.venceEm ? ` até ${formatarData(x.venceEm)}` : ''}`).join(' · ')}` }) : null,
      c.duracao?.insuficiente ? el('label', { class: 'u-lin' }, [ciente, ` A duração escolhida está abaixo da estimada${c.duracao.estimadaHoras ? ` (${c.duracao.estimadaHoras}h)` : ''}. A cliente está ciente.`]) : null,
    ]));
    criar.disabled = false;
  }
  async function enviar() {
    if (!cotacao) return;
    erro.hidden = true;
    let r;
    try { r = await api.solicitarInterno(clienteId, { ...pedido(), valorEsperadoCentavos: cotacao.totalCentavos }, { chave: crypto.randomUUID() }); } catch (e) { erro.textContent = mensagemErro(e); erro.hidden = false; return; }
    trocar(alvo, el('section', { class: 'p-bloco p-bloco-solto u-col' }, [
      el('h2', {}, [icone('ok'), ` Solicitação nº ${r.pedido.numero} criada`]),
      el('p', { text: `Total ${formatarBRL(r.totalCentavos)}. Próximos passos: gerar o link de aceite do Termo para a cliente e confirmar a disponibilidade em Solicitações (a cobrança sai na confirmação).` }),
      el('div', { class: 'u-fila' }, [botao('Gerar link de aceite', { tom: 'primario', ic: 'enviar', aoClicar: () => linkDeAceite(r.pedido.id, perfil.dados.telefone) }),
        el('a', { class: 'btn btn-p btn-secundario', href: url('painel/', { tela: 'solicitacoes', estado: 'todas', pedido: r.pedido.id }) }, ['Abrir solicitação']),
        el('a', { class: 'btn btn-p btn-secundario', href: url('painel/', { tela: 'clientes', cliente: clienteId, sec: 'contratos' }) }, ['Ver contratos'])]),
    ]));
  }
  trocar(alvo, el('section', { class: 'p-bloco p-bloco-solto u-col ai' }, [
    el('h2', {}, [icone('mais_sinal'), ' Novo agendamento pela equipe']),
    el('p', { class: 'p-sec', text: 'Mesmos preços, descontos, condição especial e regras do autoagendamento. A cliente aceita o Termo pelo link.' }),
    el('div', { class: 'pf-grade pf-grade-2' }, [
      el('div', { class: 'u-col' }, [campo('Serviço', servico), campo('Modalidade', modalidade), extraPacote, campo('Imóvel', imovel), campo('Carga horária', duracao)]),
      el('div', { class: 'u-col' }, [el('span', { class: 'campo-rotulo', text: 'Datas e horários' }), datas, botao('Adicionar data', { ic: 'mais_sinal', aoClicar: () => { datas.append(linhaData()); invalidar(); } })]),
    ]),
    el('div', { class: 'u-fila pc-acoes-fim' }, [botao('Cotar', { ic: 'dolar', aoClicar: () => cotar() }), criar]),
    erro, resultado,
  ]));
}
