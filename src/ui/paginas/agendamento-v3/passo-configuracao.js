// Etapa 5, configuração (item 21): no pacote, um card recolhível por diária ("Diária 1 · 08/10"); em várias profissionais,
// um por profissional ("Profissional 1") e "+ Adicionar profissional". Cada um com Serviço, Endereço, Duração e Horário,
// por seleção (sem formulário extenso); só o primeiro aberto. Endereço novo num card: CEP + número + tipo, validado
// pela área atendida (item 6). Pacote com endereço novo: "Novo endereço no pacote" (item 46); a Prime valida.
// Definitivo: cada card só oferece as durações do serviço dele (D1); endereço "Usar somente nesta contratação" num pacote
// bloqueia com a mensagem do 5.2; a duração insuficiente é conferida uma vez só, na revisão (8.5), sem alerta por card (G1).
import { el, trocar, cardsEscolha, moldura, svg, contador, contadorDigitavel, simNao } from './ui.js';
import { iconeHTML } from '../../ds/icones.js';
import { campo, aplicarErros } from '../../form.js';
import { seletorHorario } from './seletor-horario.js';
import { buscarCEP } from '../../../services/cep.js';
import { CONFIG_PRECOS as CFG } from '../../../config/precos.js';
import { SERVICOS_AGENDAMENTO as SERVICOS } from '../../../config/agendamento.js';
import { T3, TIPOS_COM_UNIDADE } from '../../../config/agendamento-v3.js';
import { regiaoV3, duracoesDoServico, recomendarDuracao, validarCaracteristicas, cfgAmbientes, SERVICOS_SEM_ANIMAIS } from '../../../domain/agendamento-v3.js';
import { caracteristicasPadrao, caracteristicasParaEnvio } from './passo-local.js';
import * as V from '../../../domain/validacao.js';
import { estado, salvar, logada, vazioEndereco, pfComImovelEmpresarial } from './estado.js';
import { linhas, resolverEndereco } from './pedido.js';
import { enderecoEmLinha, blocoCodigoCep } from './passo-endereco.js';
import { rotuloData, horariosDaData } from './passo-datas.js';

const P = CFG.PRECOS;
/** O imóvel novo da diária está pronto pra este serviço (endereço concluído e características do serviço conferidas)? */
const imovelPronto = (e, servico) => !!(e?.concluido && e.carOk?.[servico] && e.carPorServico?.[servico]);

/** Opções de endereço: o da etapa 3, os salvos (cliente logada), os novos já criados nos cards e "Outro endereço". */
function opcoesEndereco(ctx) {
  const r = estado();
  const princ = resolverEndereco('principal', ctx);
  const op = [['principal', princ ? (r.endereco.modo === 'salvo' && princ.endereco.apelido) || enderecoEmLinha(princ.endereco) : 'Endereço da etapa anterior']];
  for (const e of ctx.enderecos || []) if (!(r.endereco.modo === 'salvo' && e.id === r.endereco.id)) op.push([`salvo:${e.id}`, e.apelido || enderecoEmLinha(e)]);
  r.enderecosExtras.forEach((e, i) => { if (e.cidade) op.push([`extra:${i}`, enderecoEmLinha(e)]); });
  op.push(['outro', 'Outro endereço']);
  return op;
}

/** O pacote usa endereço que ainda não é do cadastro (item 46)? */
export function pacoteComEnderecoNovo(ctx) {
  const r = estado();
  if (r.modalidade !== 'pacote') return false;
  const refs = new Set(linhas().map((l) => l.endereco));
  if ([...refs].some((x) => x.startsWith('extra:'))) return true;
  return refs.has('principal') && r.endereco.modo === 'novo' && (r.endereco.uso === 'unico' || (logada() && (ctx.enderecos || []).length > 0));
}

export function faltaConfiguracao(ctx) {
  const r = estado();
  if (!['pacote', 'multi_profissional'].includes(r.modalidade)) return null;
  const servicos = P.servicosPorTipoCliente[r.segmento] || [];
  const tipos = ctx.conteudo.tiposImovel[r.segmento === 'empresa' ? 'empresa' : 'residencial'];
  for (const l of linhas()) {
    if (!servicos.includes(l.servico)) return `${l.rotulo}: escolha o serviço`;
    if (!duracoesDoServico(l.servico, CFG).includes(Number(l.duracaoHoras))) return `${l.rotulo}: escolha a duração`;
    if (Number(l.duracaoHoras) === 2 && l.servico !== 'passadoria' && l.servico === r.servico && Number(r.caracteristicas?.metragem) > P.duracoes[2].metragemMaxima) return `${l.rotulo}: a diária de 2 horas é só para locais até ${P.duracoes[2].metragemMaxima} m²`;
    if (!horariosDaData(ctx, l.duracaoHoras, l.data).includes(l.horaInicio)) return `${l.rotulo}: escolha o horário`;
    if (l.endereco === 'outro') return `${l.rotulo}: informe o outro endereço`;
    if (l.endereco.startsWith('extra:')) {
      const e = r.enderecosExtras[Number(l.endereco.slice(6))];
      const er = e ? V.validarEnderecoV3(e, tipos, ctx.conteudo.tiposComUnidade || TIPOS_COM_UNIDADE) : { cep: 'Informe o CEP' };
      if (Object.keys(er).length) return `${l.rotulo}: ${Object.values(er)[0]}`;
      const reg = regiaoV3(e, CFG);
      if ((!reg || reg.sobConsulta) && !e.autorizada) return `${l.rotulo}: ${T3.foraArea}`;
      if (!e.uso) return `${l.rotulo}: escolha como deseja utilizar este endereço`;
      if (r.modalidade === 'pacote' && e.uso === 'unico') return `${l.rotulo}: ${T3.enderecoEventualPacote}`;
      if (!imovelPronto(e, l.servico)) return `${l.rotulo}: conclua o cadastro do imóvel (${T3.concluirImovel})`;
    }
    if (!resolverEndereco(l.endereco, ctx)) return `${l.rotulo}: escolha o endereço`;
  }
  return null;
}

export function passoConfiguracao(ctx) {
  const r = estado();
  const lista = el('div', { class: 'lista-config' });
  const avisoNovo = el('div', { class: 'aviso-novo-endereco', 'aria-live': 'polite' });
  const servicos = P.servicosPorTipoCliente[r.segmento] || [];
  const tipos = ctx.conteudo.tiposImovel[r.segmento === 'empresa' ? 'empresa' : 'residencial'];
  // definitivo 14.3: orientação ÚNICA quando todas as diárias estão no mesmo endereço
  const avisoMesmo = el('div', { class: 'aviso-mesmo-endereco', 'aria-live': 'polite' });
  const atualizarMesmo = () => { const refs = new Set(linhas().map((l) => l.endereco)); trocar(avisoMesmo, r.modalidade === 'pacote' && linhas().length > 1 && refs.size === 1 ? el('p', { class: 'nota-discreta', dataset: { aviso: 'mesmo-endereco' }, text: T3.mesmoEndereco }) : null); };
  const atualizarAviso = () => trocar(avisoNovo, pacoteComEnderecoNovo(ctx)
    ? el('div', { class: 'alerta alerta-info', dataset: { aviso: 'pacote-endereco-novo' } }, [el('p', { class: 'forte', text: T3.novoEnderecoPacote }), el('p', { text: T3.novoEnderecoPacoteTexto })]) : null);
  const ls = linhas();
  // cards abertos sobrevivem ao redesenho (mudar um campo não fecha o card em que a pessoa está)
  const abertos = new Set([ls[0]?.chave]);
  const desenhar = () => {
    // o evento toggle chega depois: o estado aberto vem do DOM na hora de redesenhar
    lista.querySelectorAll('details.card-config').forEach((d) => { if (d.open) abertos.add(d.dataset.linha); else abertos.delete(d.dataset.linha); });
    const ls2 = linhas();
    trocar(lista, ...ls2.map((l, i) => cardLinha(l, i, ls2)));
    atualizarAviso(); atualizarMesmo();
  };
  /** Nome do imóvel no card: o apelido (Minha casa) ou o endereço em linha. */
  const nomeImovel = (ref) => {
    const e = resolverEndereco(ref, ctx);
    if (!e) return ref.startsWith('extra:') ? T3.novoImovel : 'Escolha o imóvel';
    return e.endereco.apelido || (e.novo?.uso === 'salvar' && e.novo.apelido) || enderecoEmLinha(e.endereco);
  };
  function cardLinha(l, i, todas) {
    const x = (r.itens[l.chave] ||= {});
    const titulo = r.modalidade === 'pacote' ? `${l.rotulo} · ${rotuloData(l.data, todas.map((y) => y.data))}` : l.rotulo; // usado nos rótulos dos campos
    // definitivo 14.1 (visual-07): número, endereço em destaque, serviço e duração, data e horário e o lápis
    const resumo = el('span', { class: 'config-resumo', text: `${SERVICOS[l.servico]?.nome || 'Serviço'} · ${l.duracaoHoras} horas` });
    const quando = el('span', { class: 'config-quando', text: `${rotuloData(l.data, todas.map((y) => y.data))}${l.horaInicio ? ` às ${l.horaInicio}` : ''}` });
    const det = el('details', { class: 'card-config', dataset: { linha: l.chave }, open: abertos.has(l.chave) }, [el('summary', { 'aria-label': `Editar ${l.rotulo.toLowerCase()}` }, [
      el('span', { class: 'config-topo' }, [el('strong', { text: l.rotulo }), el('span', { class: 'config-lapis', 'aria-hidden': 'true' }, [svg(iconeHTML('editar'))])]),
      el('span', { class: 'config-local' }, [svg(iconeHTML('local')), ` ${nomeImovel(l.endereco)}`]), resumo, quando,
    ])]);
    det.addEventListener('toggle', () => { if (det.open) abertos.add(l.chave); else abertos.delete(l.chave); });
    const corpo = el('div', { class: 'card-config-corpo' });
    const sServ = campo({ id: `serv-${l.chave}`, rotulo: 'Serviço', tipo: 'select', valor: l.servico, opcoes: servicos.map((k) => [k, SERVICOS[k].nome]) });
    sServ.input.addEventListener('change', () => {
      x.servico = sServ.input.value;
      // D1: a duração que o novo serviço não oferece cai pra menor que ele tem
      if (!duracoesDoServico(x.servico, CFG).includes(Number(l.duracaoHoras))) x.duracaoHoras = duracoesDoServico(x.servico, CFG).find((h) => h >= l.duracaoHoras) || duracoesDoServico(x.servico, CFG)[0];
      // o imóvel novo desta diária refaz as características no serviço novo
      // o imóvel novo guarda as características por serviço: no serviço novo a parte 2 volta (as do outro ficam)
      r.cienteFinal = false; salvar(); desenhar();
    });
    // definitivo 15.1: Meus imóveis (os já cadastrados e os novos deste pedido) e "+ Cadastrar novo imóvel"
    const opcoes = opcoesEndereco(ctx).filter(([v]) => v !== 'outro' && !(v.startsWith('extra:') && !r.enderecosExtras[Number(v.slice(6))]?.concluido));
    const extraAtual = l.endereco.startsWith('extra:') && !imovelPronto(r.enderecosExtras[Number(l.endereco.slice(6))], l.servico);
    const imoveis = cardsEscolha({
      nome: `imovel-${l.chave}`, legenda: T3.meusImoveis, valor: extraAtual ? '' : l.endereco, colunas: 1, classe: 'cards-imoveis',
      opcoes: opcoes.map(([v, rot]) => ({ valor: v, titulo: rot })),
      aoMudar: (v) => { x.endereco = v; r.cienteFinal = false; salvar(); desenhar(); },
    });
    const novoImovel = el('button', { type: 'button', class: 'btn btn-secundario btn-bloco', dataset: { acao: 'novo-imovel' }, text: T3.cadastrarNovoImovel, on: { click: () => {
      r.enderecosExtras.push({ ...vazioEndereco(), uso: '', parte: 1 });
      x.endereco = `extra:${r.enderecosExtras.length - 1}`; abertos.add(l.chave); salvar(); desenhar();
      lista.querySelector(`#cep-${l.chave}`)?.focus();
    } } });
    const blocoImoveis = el('div', { class: 'meus-imoveis', role: 'group', 'aria-labelledby': `meus-imoveis-${l.chave}` }, [
      el('p', { class: 'rotulo-campo', id: `meus-imoveis-${l.chave}`, text: T3.meusImoveis }), el('p', { class: 'ajuda', text: T3.meusImoveisTexto }),
      imoveis.raiz, extraAtual ? null : novoImovel, el('p', { class: 'nota-discreta', text: T3.meusImoveisOrientacao }),
    ]);
    imoveis.raiz.querySelector('legend')?.classList.add('visualmente-oculto');
    const sDur = campo({ id: `dur-${l.chave}`, rotulo: 'Duração', tipo: 'select', valor: String(l.duracaoHoras), opcoes: duracoesDoServico(l.servico, CFG).map((h) => [String(h), `${h} horas`]) });
    sDur.input.addEventListener('change', () => { x.duracaoHoras = Number(sDur.input.value); r.cienteFinal = false; salvar(); desenhar(); });
    const individual = r.modalidade === 'pacote' ? r.manterHorario === false : (r.manterHorario === false && i > 0);
    // horário: individual (escolhido aqui) ou o mesmo de todas (só leitura; muda na tela de datas)
    const hora = individual ? seletorHorario({
      id: `hora-${l.chave}`, rotulo: `Horário (${titulo})`, duracaoHoras: l.duracaoHoras, data: l.data, quando: ctx.quando(), valor: l.horaInicio,
      aoMudar: (v) => { if (r.modalidade === 'pacote') r.horarios[l.data] = v; else x.horaInicio = v; salvar(); quando.textContent = `${rotuloData(l.data, todas.map((y) => y.data))}${v ? ` às ${v}` : ''}`; },
    }) : { raiz: el('p', { class: 'mudo', text: horariosDaData(ctx, l.duracaoHoras, l.data).includes(l.horaInicio) ? `${l.horaInicio} (o mesmo em todas)` : `O horário ${l.horaInicio} não cabe com ${l.duracaoHoras} horas: escolha horários individuais na etapa anterior.` }) };
    const extra = extraAtual ? formularioExtra(Number(l.endereco.slice(6)), l) : null;
    // recomendação do imóvel novo desta diária (15.3): recalculada com as características dele
    const e2 = l.endereco.startsWith('extra:') ? r.enderecosExtras[Number(l.endereco.slice(6))] : null;
    const rec = imovelPronto(e2, l.servico) ? recomendarDuracao(l.servico, caracteristicasParaEnvio(l.servico, e2.carPorServico[l.servico]), r.segmento, CFG) : null;
    const recLinha = rec?.horas ? el('p', { class: 'nota-discreta', dataset: { recomendacaoDiaria: String(rec.horas) }, text: T3.tempoRecomendado(rec.horas) }) : null;
    corpo.append(sServ.raiz, blocoImoveis, ...(extra ? [extra] : []), sDur.raiz, ...(recLinha ? [recLinha] : []),
      el('div', { class: 'campo' }, [el('span', { class: 'rotulo-campo', text: 'Horário' }), hora.raiz]));
    if (r.modalidade === 'multi_profissional' && i >= 2) {
      corpo.append(el('button', { type: 'button', class: 'btn-terciario', text: `Remover ${l.rotulo.toLowerCase()}`, on: { click: () => {
        // tira esta e renumera as seguintes
        const novos = {}; let j = 0;
        for (let k = 0; k < r.qtdProfissionais; k++) { if (k === i) continue; if (r.itens[`p${k}`]) novos[`p${j}`] = r.itens[`p${k}`]; j++; }
        for (const k of Object.keys(r.itens)) if (/^p\d+$/.test(k)) delete r.itens[k];
        Object.assign(r.itens, novos); r.qtdProfissionais -= 1; salvar(); desenhar();
      } } }));
    }
    det.append(corpo);
    return det;
  }
  /**
   * Definitivo 15.2: cadastro do imóvel novo DENTRO da diária, em duas partes. Parte 1: endereço (CEP validado, rua, número,
   * complemento/unidade, bairro, ponto de referência, tipo e, quando cabe, razão social e CNPJ). Parte 2: características do
   * serviço da diária e o uso (Salvar em Meus endereços / Usar somente nesta contratação). "Concluir e usar nesta diária"
   * volta pra mesma diária com o imóvel selecionado (15.3); as outras diárias não mudam.
   */
  function formularioExtra(k, l) {
    const chaveLinha = l.chave;
    const e = r.enderecosExtras[k];
    const caixa = el('div', { class: 'endereco-extra', dataset: { parte: String(e.parte || 1) } });
    const cancelar = el('button', { type: 'button', class: 'btn-terciario', text: 'Cancelar o cadastro', on: { click: () => {
      const x = r.itens[chaveLinha]; if (x) x.endereco = 'principal'; salvar(); desenhar();
    } } });
    if ((e.parte || 1) === 2 || e.concluido) { trocar(caixa, ...parte2(e, l, chaveLinha, cancelar)); return caixa; }
    const status = el('div', { class: 'status-cep', 'aria-live': 'polite' });
    const cep = campo({ id: `cep-${chaveLinha}`, rotulo: 'CEP', valor: V.mascaraCEP(e.cep), mascara: V.mascaraCEP, attrs: { inputmode: 'numeric', maxlength: 9 } });
    let ultimo = '';
    cep.input.addEventListener('input', async () => {
      const d = V.soDigitos(cep.input.value);
      if (d.length !== 8 || d === ultimo) return;
      ultimo = d; e.cep = d; trocar(status, el('p', { class: 'ajuda', text: 'Verificando…' }));
      const res = await buscarCEP(d);
      if (V.soDigitos(cep.input.value) !== d) return;
      if (!res || res.naoExiste) { trocar(status, el('p', { class: 'erro-campo', text: res?.naoExiste ? T3.cepNaoLocalizado : 'Não conseguimos consultar o CEP agora.' })); return; }
      Object.assign(e, { logradouro: res.logradouro, bairro: res.bairro, cidade: res.cidade, uf: res.uf || 'MG' });
      salvar();
      const reg = regiaoV3(e, CFG);
      e.autorizada = false;
      if (!reg || reg.sobConsulta) {
        // 3.2 também no imóvel novo do pacote: cada endereço passa pela própria validação
        trocar(status, el('div', { class: 'alerta alerta-info', dataset: { regiao: 'nao-atendida' } }, [el('p', { text: `${T3.foraArea} ${T3.foraAreaContato}` }),
          blocoCodigoCep(ctx, e, () => { e.autorizada = true; salvar(); desenhar(); })]));
        return;
      }
      desenhar();
    });
    const partes = [cep.raiz, status];
    const cobertura = (x) => x.autorizada || (regiaoV3(x, CFG) && !regiaoV3(x, CFG).sobConsulta);
    if (e.cidade && cobertura(e)) {
      const c = {
        logradouro: campo({ id: `rua-${chaveLinha}`, rotulo: 'Rua', valor: e.logradouro, attrs: { maxlength: 120 } }),
        numero: campo({ id: `num-${chaveLinha}`, rotulo: 'Número', valor: e.numero, attrs: { maxlength: 10 } }),
        complemento: campo({ id: `comp-${chaveLinha}`, rotulo: 'Complemento', ajuda: T3.ajudaComplemento, valor: e.complemento, attrs: { maxlength: 60 } }),
        bairro: campo({ id: `bairro-${chaveLinha}`, rotulo: 'Bairro', valor: e.bairro, attrs: { maxlength: 80 } }),
        pontoReferencia: campo({ id: `ref-${chaveLinha}`, rotulo: T3.pontoReferencia, valor: e.pontoReferencia, attrs: { maxlength: 120 } }),
        tipoImovel: campo({ id: `tipo-${chaveLinha}`, rotulo: T3.tipoImovel, tipo: 'select', valor: e.tipoImovel, opcoes: [['', 'Escolha o tipo do imóvel'], ...tipos.map((t) => [t, t])] }),
      };
      if (pfComImovelEmpresarial(ctx) && l.servico === 'empresarial') {
        c.empresaRazaoSocial = campo({ id: `emp-rz-${chaveLinha}`, rotulo: 'Razão social', valor: e.empresaRazaoSocial || '', attrs: { maxlength: 120 } });
        c.empresaCnpj = campo({ id: `emp-cnpj-${chaveLinha}`, rotulo: 'CNPJ da empresa', valor: e.empresaCnpj || '', mascara: V.mascaraCNPJ, attrs: { maxlength: 18 } });
      }
      for (const kk of Object.keys(c)) if (kk !== 'tipoImovel') c[kk].input.addEventListener('input', () => { e[kk] = c[kk].input.value; salvar(); });
      c.tipoImovel.input.addEventListener('change', () => { e.tipoImovel = c.tipoImovel.input.value; salvar(); desenhar(); });
      partes.push(e.autorizada ? el('p', { class: 'alerta alerta-ok', dataset: { regiao: 'autorizada' }, text: T3.cepAutorizado }) : el('p', { class: 'alerta alerta-ok', dataset: { regiao: 'atendida' }, text: T3.cepAtendido }), ...Object.values(c).map((x) => x.raiz));
      if (e.tipoImovel === 'Outro') {
        const o = campo({ id: `tipo-outro-${chaveLinha}`, rotulo: T3.tipoImovelOutro, valor: e.tipoImovelOutro, attrs: { maxlength: 40 } });
        o.input.addEventListener('input', () => { e.tipoImovelOutro = o.input.value; salvar(); });
        partes.push(o.raiz); c.tipoImovelOutro = o;
      }
      const continuar = el('button', { type: 'button', class: 'btn btn-primario', dataset: { acao: 'continuar-caracteristicas' }, text: T3.continuarCaracteristicas, on: { click: () => {
        const er = V.validarEnderecoV3(e, tipos, ctx.conteudo.tiposComUnidade || TIPOS_COM_UNIDADE);
        if (c.empresaCnpj && !V.soDigitos(e.empresaCnpj || '') && !er.empresaCnpj) er.empresaCnpj = 'Informe o CNPJ';
        if (c.empresaRazaoSocial && !String(e.empresaRazaoSocial || '').trim() && !er.empresaRazaoSocial) er.empresaRazaoSocial = 'Informe a razão social';
        if (Object.keys(er).length) { aplicarErros(er, c); return; }
        e.parte = 2; salvar(); desenhar();
      } } });
      partes.push(el('div', { class: 'acoes-parte' }, [continuar]));
      if (ctx.errosExtra?.[k]) queueMicrotask(() => aplicarErros(ctx.errosExtra[k], c));
    }
    trocar(caixa, el('p', { class: 'subtitulo-passo', text: T3.parteEndereco }), ...partes, cancelar);
    return caixa;
  }
  /** Parte 2: características do imóvel para o serviço da diária, o uso e "Concluir e usar nesta diária". */
  function parte2(e, l, chaveLinha, cancelar) {
    const srv = l.servico;
    // características por serviço (o mesmo imóvel pode servir a diárias de serviços diferentes)
    const car = ((e.carPorServico ||= {})[srv] ||= caracteristicasPadrao(srv));
    const campos = [];
    if (srv === 'passadoria') {
      for (const k of CFG.PRECOS.v3.passadoria.categorias) {
        campos.push(contadorDigitavel({ id: `pecas-${chaveLinha}-${k}`, rotulo: T3.categoriasPecas[k][0], sub: T3.categoriasPecas[k][1], valor: car.pecasPorTipo?.[k] || 0, min: 0, max: CFG.PRECOS.v3.passadoria.maximoPorCategoria, aoMudar: (v) => { car.pecasPorTipo[k] = v; salvar(); } }));
      }
    } else {
      const m = campo({ id: `met-${chaveLinha}`, rotulo: srv === 'condominial' ? T3.metragemCondominial : srv === 'pre_pos_evento' ? T3.metragemEspaco : T3.metragem, tipo: 'number', valor: car.metragem, attrs: { min: 1, max: 2000, step: 1, inputmode: 'numeric' } });
      m.input.addEventListener('input', () => { car.metragem = m.input.value; salvar(); });
      campos.push(m.raiz);
      if (srv === 'pre_pos_evento') {
        campos.push(cardsEscolha({ nome: `momento-${chaveLinha}`, legenda: T3.momentoEvento, valor: car.momento, colunas: 2, opcoes: ['antes', 'depois'].map((k) => ({ valor: k, titulo: T3.momentos[k] })),
          aoMudar: (v) => { car.momento = v; if (v === 'antes') car.condicao = ''; salvar(); desenhar(); } }).raiz);
        campos.push(contador({ id: `amb-${chaveLinha}`, rotulo: T3.ambientesEvento, valor: car.ambientesTotal || 0, max: CFG.PRECOS.v3.ambientes.maximoTotalEventos, aoMudar: (v) => { car.ambientesTotal = v; salvar(); } }));
        if (car.momento === 'depois') campos.push(cardsEscolha({ nome: `condicao-${chaveLinha}`, legenda: T3.condicaoEvento, valor: car.condicao, colunas: 3, opcoes: Object.entries(T3.opcoesCondicaoEvento).map(([k, [t, sb]]) => ({ valor: k, titulo: t, sub: sb })), aoMudar: (v) => { car.condicao = v; salvar(); } }).raiz);
      } else {
        const tiposAmb = cfgAmbientes(srv, CFG).PRECOS.v3.ambientes.tipos;
        const rot = SERVICOS_SEM_ANIMAIS.includes(srv) ? T3.ambientesServico[srv] : T3.ambientes;
        campos.push(el('div', { class: 'contadores' }, tiposAmb.map((kk) => contador({ id: `amb-${chaveLinha}-${kk}`, rotulo: rot[kk], valor: car.ambientes?.[kk] || 0, max: CFG.PRECOS.v3.ambientes.maximoPorTipo, aoMudar: (v) => { car.ambientes[kk] = v; salvar(); } }))));
        if (srv === 'pre_pos_mudanca') {
          campos.push(cardsEscolha({ nome: `mobiliado-${chaveLinha}`, legenda: T3.imovelEsta, valor: car.mobiliado, colunas: 3, opcoes: Object.entries(T3.mobiliado).map(([k, v]) => ({ valor: k, titulo: v })), aoMudar: (v) => { car.mobiliado = v; salvar(); } }).raiz);
          campos.push(cardsEscolha({ nome: `condicao-${chaveLinha}`, legenda: T3.condicaoMudanca, valor: car.condicao, colunas: 3, opcoes: Object.entries(T3.opcoesCondicaoMudanca).map(([k, [t, sb]]) => ({ valor: k, titulo: t, sub: sb })), aoMudar: (v) => { car.condicao = v; salvar(); } }).raiz);
        }
      }
    }
    if (!SERVICOS_SEM_ANIMAIS.includes(srv)) {
      car.animais ||= { tem: null, caes: 0, gatos: 0, outros: 0, outrosQual: '' };
      campos.push(simNao({ nome: `animais-${chaveLinha}`, legenda: T3.animais, valor: car.animais.tem, aoMudar: (v) => { car.animais.tem = v; if (!v) Object.assign(car.animais, { caes: 0, gatos: 0, outros: 0, outrosQual: '' }); salvar(); desenhar(); } }).raiz);
      if (car.animais.tem === true) {
        campos.push(el('div', { class: 'contadores' }, ['caes', 'gatos', 'outros'].map((k) => contador({ id: `animal-${chaveLinha}-${k}`, rotulo: T3.animaisTipos[k], valor: car.animais[k] || 0, max: 20, aoMudar: (v) => { car.animais[k] = v; salvar(); if (k === 'outros') desenhar(); } }))));
        if (car.animais.outros > 0) {
          const q = campo({ id: `qual-${chaveLinha}`, rotulo: T3.animalQual, valor: car.animais.outrosQual, attrs: { maxlength: 60 } });
          q.input.addEventListener('input', () => { car.animais.outrosQual = q.input.value; salvar(); });
          campos.push(q.raiz);
        }
      }
    }
    const eventual = el('div', { class: 'aviso-eventual', 'aria-live': 'polite' }); // 5.2 e 15.4
    const avisarEventual = () => trocar(eventual, e.uso === 'unico' && r.modalidade === 'pacote' ? el('p', { class: 'alerta alerta-aviso', role: 'alert', dataset: { aviso: 'endereco-eventual-pacote' }, text: T3.enderecoEventualPacote }) : null);
    const uso = cardsEscolha({
      nome: `uso-${chaveLinha}`, legenda: T3.usoEndereco, valor: e.uso, colunas: 2,
      opcoes: [{ valor: 'salvar', titulo: T3.salvar, sub: T3.salvarSub }, { valor: 'unico', titulo: T3.unico, sub: T3.unicoSub }],
      aoMudar: (v) => { e.uso = v; salvar(); atualizarAviso(); avisarEventual(); },
    });
    avisarEventual();
    const erro = el('p', { class: 'erro-campo', 'aria-live': 'polite' });
    const voltar = el('button', { type: 'button', class: 'btn btn-secundario', text: 'Voltar', on: { click: () => { e.parte = 1; salvar(); desenhar(); } } });
    const concluir = el('button', { type: 'button', class: 'btn btn-primario', dataset: { acao: 'concluir-imovel' }, text: T3.concluirImovel, on: { click: () => {
      const env = caracteristicasParaEnvio(srv, { ...car, animais: car.animais || { tem: null } });
      const f = validarCaracteristicas(srv, env, CFG);
      if (f.length) { erro.textContent = f[0]; return; }
      if (!e.uso) { uso.erro('Escolha como deseja utilizar este endereço'); return; }
      if (e.uso === 'unico' && r.modalidade === 'pacote') { erro.textContent = T3.enderecoEventualPacote; return; }
      // 15.3: volta pra mesma diária com o imóvel selecionado e a duração recalculada; as demais ficam como estavam
      const rec = recomendarDuracao(srv, env, r.segmento, CFG);
      const x = (r.itens[chaveLinha] ||= {});
      if (rec.horas && duracoesDoServico(srv, CFG).includes(rec.horas)) x.duracaoHoras = rec.horas;
      (e.carOk ||= {})[srv] = true; e.concluido = true; e.parte = 2; r.cienteFinal = false; salvar(); desenhar();
      lista.querySelector(`[data-linha="${chaveLinha}"] summary`)?.focus();
    } } });
    return [el('p', { class: 'subtitulo-passo', text: T3.parteCaracteristicas }), ...campos, uso.raiz, eventual, erro,
      el('div', { class: 'acoes-parte' }, [voltar, concluir]), cancelar];
  }
  const adicionar = r.modalidade === 'multi_profissional'
    ? el('button', { type: 'button', class: 'btn btn-secundario', dataset: { acao: 'adicionar-profissional' }, text: T3.adicionarProfissional, on: { click: () => {
      if (r.qtdProfissionais >= CFG.PRECOS.v3.limites.maximoProfissionais) return;
      r.qtdProfissionais += 1; salvar(); desenhar();
      abertos.clear(); abertos.add(`p${r.qtdProfissionais - 1}`);
      lista.querySelectorAll('details').forEach((d) => { d.open = abertos.has(d.dataset.linha); });
      lista.querySelector(`[data-linha="p${r.qtdProfissionais - 1}"] summary`)?.focus();
    } } })
    : null;
  desenhar();
  const titulo = r.modalidade === 'pacote' ? T3.configureDiarias : 'Configure as profissionais';
  return moldura({
    passo: 'configuracao', titulo, sub: r.modalidade === 'pacote' ? T3.configureDiariasSub : 'Toque em cada uma para mudar serviço, endereço, duração ou horário.',
    corpo: [lista, avisoMesmo, adicionar, avisoNovo], aoVoltar: ctx.voltar, aoAvancar: ctx.avancar,
    validar: () => {
      const f = faltaConfiguracao(ctx);
      if (f) { const l = linhas().find((x) => f.startsWith(x.rotulo)); if (l) { abertos.add(l.chave); const d = lista.querySelector(`[data-linha="${l.chave}"]`); if (d) d.open = true; } }
      return f || true;
    },
  });
}

