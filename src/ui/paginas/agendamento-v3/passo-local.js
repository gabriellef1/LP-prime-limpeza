// Etapa 4 (itens 10 a 20 do v3, com o documento definitivo de 24/11/2026).
// - Limpezas: metragem obrigatória, ambientes com − / +; mudança: mobiliado e condição; eventos: antes/após, metragem do
//   espaço, ambientes utilizados e, após, a condição. G1: sem o aviso isolado dos 120 m² e sem o card "Precisa de uma
//   limpeza mais detalhada?".
// - Passadoria (definitivo 13, resposta 1 da Isa, visual-17): quatro categorias com quantidade (digitar ou − e +), total
//   estimado automático e o rodapé; a cliente não vê minutos nem margem, só o selo RECOMENDADO.
// - Animais e local para a refeição em Sim/Não ("Não" com o texto do 7.1).
// - Duração (definitivo 8): cards só com as durações do serviço (D1: 2 horas só em empresarial, condominial e passadoria),
//   a recomendada pré-selecionada com o selo e, ABAIXO dos cards, um quadro único: compatível ("Tempo recomendado: N horas"),
//   inferior (alerta, pergunta, campo opcional e o checkbox de ciência, obrigatório só nesse caso) e acima de 8 horas
//   ("Recomendação da Prime"). Mudar qualquer característica recalcula e invalida a ciência dada antes (23.2).
import { iconeHTML } from '../../ds/icones.js';
import { el, trocar, svg, cardsEscolha, simNao, contador, contadorDigitavel, moldura } from './ui.js';
import { campo } from '../../form.js';
import { ICONE_LAMPADA } from '../../icones.js';
import { CONFIG_PRECOS as CFG } from '../../../config/precos.js';
import { T3 } from '../../../config/agendamento-v3.js';
import { recomendarDuracao, validarCaracteristicas, duracoesDoServico, cfgAmbientes, SERVICOS_SEM_ANIMAIS } from '../../../domain/agendamento-v3.js';
import { estado, salvar, passadoria } from './estado.js';

const P = CFG.PRECOS;
const V3 = P.v3;
const ICONE_ALERTA = iconeHTML('alerta');

/** Características iniciais do serviço (o que muda de serviço zera, ctx.servicoMudou). */
export function caracteristicasPadrao(servico) {
  const animais = { tem: null, caes: 0, gatos: 0, outros: 0, outrosQual: '' };
  if (servico === 'passadoria') return { pecasPorTipo: Object.fromEntries(V3.passadoria.categorias.map((k) => [k, 0])), animais };
  if (servico === 'pre_pos_evento') return { metragem: '', momento: '', ambientesTotal: 0, condicao: '', animais };
  // definitivo 9 e 10: empresarial e condominial com os ambientes próprios e sem animais
  if (SERVICOS_SEM_ANIMAIS.includes(servico)) return { metragem: '', ambientes: Object.fromEntries(cfgAmbientes(servico, CFG).PRECOS.v3.ambientes.tipos.map((k) => [k, 0])) };
  const c = { metragem: '', ambientes: { quartos: 0, banheiros: 0, salas: 0, cozinhas: 0, areaExterna: 0 }, animais };
  if (servico === 'pre_pos_mudanca') Object.assign(c, { mobiliado: '', condicao: '' });
  return c;
}

/** As características no formato do servidor (números, animais só com "tem"). */
export function caracteristicasParaEnvio(servico, c) {
  if (!c) return undefined;
  const a = c.animais || {};
  const animais = a.tem === true ? { tem: true, caes: a.caes || 0, gatos: a.gatos || 0, outros: a.outros || 0, ...(a.outros > 0 ? { outrosQual: a.outrosQual || '' } : {}) } : { tem: a.tem === false ? false : null };
  const n = (v) => (v === '' || v === null || v === undefined ? undefined : Number(v));
  if (servico === 'passadoria') return { pecasPorTipo: { ...(c.pecasPorTipo || {}) }, animais };
  if (servico === 'pre_pos_evento') return { metragem: n(c.metragem), momento: c.momento, ambientesTotal: c.ambientesTotal, ...(c.momento === 'depois' ? { condicao: c.condicao } : {}), animais };
  if (SERVICOS_SEM_ANIMAIS.includes(servico)) return { metragem: n(c.metragem), ambientes: { ...c.ambientes } };
  const r = { metragem: n(c.metragem), ambientes: { ...c.ambientes }, animais };
  if (servico === 'pre_pos_mudanca') Object.assign(r, { mobiliado: c.mobiliado, condicao: c.condicao });
  return r;
}

export function recomendacao() {
  const r = estado();
  return recomendarDuracao(r.servico, caracteristicasParaEnvio(r.servico, r.caracteristicas), r.segmento, CFG);
}

/** A carga que recebe o selo RECOMENDADO: a recomendada ou, acima de 8 horas, a maior que o serviço oferece. */
export function cargaRecomendada(rec, servico) {
  if (rec.horas) return rec.horas;
  return rec.excedente ? duracoesDoServico(servico, CFG).at(-1) : null;
}

/** Total de peças da passadoria (o "Total estimado de peças"). */
export const totalPecas = (c) => Object.values(c?.pecasPorTipo || {}).reduce((s, v) => s + (Number.isInteger(v) && v > 0 ? v : 0), 0);

/** O que falta na tela (guarda de navegação e Continuar). */
export function faltaLocal() {
  const r = estado();
  const e = validarCaracteristicas(r.servico, caracteristicasParaEnvio(r.servico, r.caracteristicas), CFG);
  if (e.length) return e[0];
  if (typeof r.localRefeicao !== 'boolean') return 'Responda sobre o local para a refeição';
  if (!duracoesDoServico(r.servico, CFG).includes(Number(r.duracaoHoras))) return 'Escolha a duração da diária';
  const lim2 = P.duracoes[2]?.metragemMaxima;
  if (Number(r.duracaoHoras) === 2 && !passadoria() && lim2 && Number(r.caracteristicas.metragem) > lim2) return `A diária de 2 horas é só para locais até ${lim2} m²`;
  const rc = cargaRecomendada(recomendacao(), r.servico);
  if (rc && r.duracaoHoras < rc && !r.cienteMenor) return 'Confirme que está ciente da duração escolhida';
  return null;
}

export function passoLocal(ctx) {
  const r = estado();
  if (!r.caracteristicas || r.caracteristicas._servico !== r.servico) { r.caracteristicas = { ...caracteristicasPadrao(r.servico), _servico: r.servico }; salvar(); }
  const c = r.caracteristicas;
  const blocos = [];
  const duracoes = el('div', { id: 'duracoes' });
  const quadro = el('div', { class: 'quadro-recomendacao', id: 'quadro-recomendacao', 'aria-live': 'polite' });
  // 23.2 e resposta 1 da Isa: qualquer mudança nas características recalcula e invalida a ciência dada antes
  const mudou = () => { r.cienteMenor = false; r.cienteFinal = false; salvar(); desenharDuracao(); };

  // ---------- campos por serviço ----------
  if (passadoria()) {
    const total = el('p', { class: 'total-pecas', 'aria-live': 'polite', dataset: { total: '' } });
    const desenharTotal = () => { const n = totalPecas(c); trocar(total, el('span', { text: T3.totalPecas }), el('strong', { text: `${n} ${n === 1 ? 'peça' : 'peças'}` })); };
    blocos.push(
      el('div', { class: 'cabeca-passadoria' }, [el('h3', { class: 'subtitulo-passo', text: T3.passadoriaTitulo }), el('p', { class: 'sub-passo', text: T3.passadoriaSub })]),
      el('p', { class: 'pergunta', id: 'pergunta-pecas', text: T3.passadoriaPergunta }), el('p', { class: 'ajuda', text: T3.passadoriaApoio }),
      el('div', { class: 'categorias-pecas', role: 'group', 'aria-labelledby': 'pergunta-pecas' }, V3.passadoria.categorias.map((k) => contadorDigitavel({
        id: `pecas-${k}`, rotulo: T3.categoriasPecas[k][0], sub: T3.categoriasPecas[k][1], valor: c.pecasPorTipo[k] || 0, min: 0, max: V3.passadoria.maximoPorCategoria,
        aoMudar: (v) => { c.pecasPorTipo[k] = v; desenharTotal(); mudou(); },
      }))),
      total,
    );
    desenharTotal();
  } else {
    if (r.servico === 'pre_pos_evento') {
      blocos.push(cardsEscolha({
        nome: 'momento', legenda: T3.momentoEvento, valor: c.momento, colunas: 2,
        opcoes: ['antes', 'depois'].map((k) => ({ valor: k, titulo: T3.momentos[k] })),
        aoMudar: (v) => { c.momento = v; if (v === 'antes') c.condicao = ''; mudou(); desenharCondicaoEvento(); },
      }).raiz);
    }
    const semAnimais = SERVICOS_SEM_ANIMAIS.includes(r.servico);
    if (semAnimais) {
      blocos.push(el('div', { class: 'cabeca-passadoria', dataset: { formulario: r.servico } }, [
        el('h3', { class: 'subtitulo-passo', text: r.servico === 'condominial' ? T3.condominialTitulo : T3.empresarialTitulo }), el('p', { class: 'sub-passo', text: T3.espacosDescricao })]));
    }
    const condominial = r.servico === 'condominial';
    const m = campo({
      id: 'metragem', rotulo: r.servico === 'pre_pos_evento' ? T3.metragemEspaco : condominial ? T3.metragemCondominial : T3.metragem,
      ajuda: condominial ? T3.metragemCondominialAjuda : T3.metragemAjuda, tipo: 'number', valor: c.metragem,
      attrs: { min: P.metragem.minimo, max: P.metragem.maximo, step: 1, inputmode: 'numeric' },
    });
    m.input.addEventListener('input', () => { c.metragem = m.input.value; mudou(); });
    blocos.push(m.raiz);
    if (r.servico === 'pre_pos_evento') {
      blocos.push(contador({ id: 'ambientesTotal', rotulo: T3.ambientesEvento, valor: c.ambientesTotal, min: 0, max: V3.ambientes.maximoTotalEventos, aoMudar: (v) => { c.ambientesTotal = v; mudou(); } }));
    } else if (semAnimais) {
      const tipos = cfgAmbientes(r.servico, CFG).PRECOS.v3.ambientes.tipos;
      blocos.push(el('div', { class: 'contadores contadores-2' }, tipos.map((k) => contador({
        id: `ambiente-${k}`, rotulo: T3.ambientesServico[r.servico][k], valor: c.ambientes[k] || 0, max: V3.ambientes.maximoPorTipo,
        aoMudar: (v) => { c.ambientes[k] = v; mudou(); },
      }))));
    } else {
      blocos.push(el('p', { class: 'pergunta', text: 'Quantidade de ambientes' }),
        el('div', { class: 'contadores' }, V3.ambientes.tipos.map((k) => contador({
          id: `ambiente-${k}`, rotulo: T3.ambientes[k], valor: c.ambientes[k] || 0, max: V3.ambientes.maximoPorTipo,
          aoMudar: (v) => { c.ambientes[k] = v; mudou(); },
        }))));
    }
    if (r.servico === 'pre_pos_mudanca') {
      blocos.push(cardsEscolha({
        nome: 'mobiliado', legenda: T3.imovelEsta, valor: c.mobiliado, colunas: 3,
        opcoes: Object.entries(T3.mobiliado).map(([k, v]) => ({ valor: k, titulo: v })),
        aoMudar: (v) => { c.mobiliado = v; mudou(); },
      }).raiz);
      blocos.push(cardsEscolha({
        nome: 'condicao', legenda: T3.condicaoMudanca, valor: c.condicao, colunas: 3,
        opcoes: Object.entries(T3.opcoesCondicaoMudanca).map(([k, [t, s]]) => ({ valor: k, titulo: t, sub: s })),
        aoMudar: (v) => { c.condicao = v; mudou(); },
      }).raiz);
    }
  }
  const condEvento = el('div', { class: 'condicao-evento' });
  const desenharCondicaoEvento = () => {
    if (r.servico !== 'pre_pos_evento' || c.momento !== 'depois') { trocar(condEvento); return; }
    trocar(condEvento, cardsEscolha({
      nome: 'condicao', legenda: T3.condicaoEvento, valor: c.condicao, colunas: 3,
      opcoes: Object.entries(T3.opcoesCondicaoEvento).map(([k, [t, s]]) => ({ valor: k, titulo: t, sub: s })),
      aoMudar: (v) => { c.condicao = v; mudou(); },
    }).raiz);
  };
  if (r.servico === 'pre_pos_evento') { blocos.push(condEvento); desenharCondicaoEvento(); }

  // ---------- animais ----------
  const qtdAnimais = el('div', { class: 'animais-quantidades' });
  const desenharAnimais = () => {
    if (c.animais.tem !== true) { trocar(qtdAnimais); return; }
    const qual = el('div', { class: 'animal-qual' });
    const desenharQual = () => {
      if (!(c.animais.outros > 0)) { trocar(qual); return; }
      const q = campo({ id: 'outrosQual', rotulo: T3.animalQual, valor: c.animais.outrosQual, attrs: { maxlength: 60 } });
      q.input.addEventListener('input', () => { c.animais.outrosQual = q.input.value; salvar(); });
      trocar(qual, q.raiz);
    };
    trocar(qtdAnimais, el('div', { class: 'contadores' }, ['caes', 'gatos', 'outros'].map((k) => contador({
      id: `animal-${k}`, rotulo: T3.animaisTipos[k], valor: c.animais[k] || 0, max: 20,
      aoMudar: (v) => { c.animais[k] = v; salvar(); if (k === 'outros') desenharQual(); },
    }))), qual);
    desenharQual();
  };
  const semAnimaisSrv = SERVICOS_SEM_ANIMAIS.includes(r.servico);
  if (!c.animais) c.animais = { tem: null, caes: 0, gatos: 0, outros: 0, outrosQual: '' };
  const animais = simNao({ nome: 'animais', legenda: T3.animais, valor: c.animais.tem, aoMudar: (v) => { c.animais.tem = v; salvar(); desenharAnimais(); } });
  desenharAnimais();

  // ---------- refeição (7.1) ----------
  const refeicao = cardsEscolha({
    nome: 'localRefeicao', legenda: T3.refeicao, colunas: 2, valor: r.localRefeicao === null ? '' : r.localRefeicao ? 'sim' : 'nao',
    opcoes: [{ valor: 'sim', titulo: 'Sim' }, { valor: 'nao', titulo: 'Não', sub: T3.refeicaoNaoSub }],
    aoMudar: (v) => { r.localRefeicao = v === 'sim'; salvar(); },
  });

  // ---------- duração e quadro único de recomendação (8) ----------
  function desenharDuracao() {
    const rec = recomendacao();
    const permitidas = duracoesDoServico(r.servico, CFG);
    const recCard = cargaRecomendada(rec, r.servico);
    const lim2 = P.duracoes[2]?.metragemMaxima;
    const doisBloqueado = !passadoria() && lim2 && Number(c.metragem) > lim2;
    // a recomendada vem pré-selecionada (enquanto a cliente não escolheu outra); duração que o serviço não tem sai
    if (recCard && !r.duracaoManual) r.duracaoHoras = recCard;
    if (!permitidas.includes(Number(r.duracaoHoras)) || (doisBloqueado && Number(r.duracaoHoras) === 2)) { r.duracaoHoras = recCard || 0; r.duracaoManual = false; }
    salvar();
    const g = cardsEscolha({
      nome: 'duracaoHoras', legenda: T3.duracao, valor: String(r.duracaoHoras || ''), colunas: permitidas.length,
      opcoes: permitidas.map((h) => ({
        valor: String(h), titulo: `${h} horas`, selo: recCard === h ? T3.recomendado : null,
        sub: h === 2 && !passadoria() && lim2 ? `até ${lim2} m²` : null, desabilitado: h === 2 && doisBloqueado,
      })),
      aoMudar: (v) => { r.duracaoHoras = Number(v); r.duracaoManual = true; r.cienteMenor = false; salvar(); desenharQuadro(); },
    });
    trocar(duracoes, g.raiz);
    desenharQuadro();
  }
  function desenharQuadro() {
    const rec = recomendacao();
    const recCard = cargaRecomendada(rec, r.servico);
    const partes = [];
    if (rec.excedente) {
      // 8.4 (e 11/12: a mudança mostra a estimativa real, "10 horas estimadas")
      partes.push(el('div', { class: 'recomendacao-prime', dataset: { recomendacao: 'acima-8h' } }, [
        el('p', { class: 'recomendacao-titulo' }, [svg(ICONE_LAMPADA), ` ${T3.recPrimeTitulo}`]),
        rec.estimadaHoras ? el('p', { class: 'forte', dataset: { estimadas: String(rec.estimadaHoras) }, text: T3.horasEstimadas(rec.estimadaHoras) }) : null,
        el('p', { text: T3.recPrime1 }), el('p', { class: 'forte', text: T3.recPrime2 }), el('p', { class: 'recomendacao-onde', text: T3.recPrime3 }),
      ]));
    }
    const menor = recCard && r.duracaoHoras && r.duracaoHoras < recCard;
    if (menor) {
      // 8.3: alerta, pergunta, campo opcional e a ciência (obrigatória só aqui)
      const j = campo({ id: 'justificativa', rotulo: T3.alertaPergunta, tipo: 'textarea', valor: r.justificativa, attrs: { maxlength: 500, rows: 2, placeholder: T3.alertaEx } });
      j.input.addEventListener('input', () => { r.justificativa = j.input.value; salvar(); });
      const chk = el('input', { type: 'checkbox', id: 'ciente-duracao', checked: !!r.cienteMenor });
      chk.addEventListener('change', () => { r.cienteMenor = chk.checked; salvar(); erroCiente.textContent = ''; });
      const erroCiente = el('p', { class: 'erro-campo', id: 'ciente-erro', 'aria-live': 'polite' });
      chk.setAttribute('aria-describedby', 'ciente-erro');
      partes.push(el('div', { class: 'alerta-inferior', dataset: { alerta: 'duracao-menor' } }, [
        el('p', { class: 'alerta-titulo' }, [svg(ICONE_ALERTA), ` ${T3.alertaMenor}`]), j.raiz,
        el('label', { class: 'check-ciente', for: 'ciente-duracao' }, [chk, el('span', { text: T3.ciente })]), erroCiente,
      ]));
    } else if (rec.horas && !passadoria()) {
      // 8.2: compatível
      partes.push(el('div', { class: 'recomendacao-compativel', dataset: { sugestao: String(rec.horas) } }, [
        el('p', { class: 'sugestao-texto', text: T3.tempoRecomendado(rec.horas) }), el('p', { class: 'sugestao-aviso', text: T3.estimativaBase }),
      ]));
    }
    if (passadoria()) partes.push(el('p', { class: 'nota-discreta rodape-passadoria', text: T3.passadoriaRodape }));
    trocar(quadro, ...partes);
    quadro.hidden = !partes.length;
  }
  desenharDuracao();

  return moldura({
    passo: 'local', titulo: T3.tituloLocal, aoVoltar: ctx.voltar, aoAvancar: ctx.avancar,
    corpo: [el('div', { class: 'bloco-medida' }, blocos), semAnimaisSrv ? null : animais.raiz, semAnimaisSrv ? null : qtdAnimais, refeicao.raiz, el('hr', { class: 'divisoria' }), duracoes, quadro],
    validar: () => {
      const f = faltaLocal();
      if (!f) return true;
      // 23.1: a mensagem fica junto do campo e a tela vai até ele
      if (/refeição/.test(f)) { refeicao.erro(f); return false; }
      if (/animais|animal/.test(f) && c.animais.tem === null) { animais.erro(f); return false; }
      if (/ciente/.test(f)) {
        const chk = document.getElementById('ciente-duracao');
        document.getElementById('ciente-erro').textContent = f;
        chk?.scrollIntoView?.({ block: 'center' }); chk?.focus();
        return false;
      }
      if (/peças/.test(f)) { document.getElementById(`pecas-${V3.passadoria.categorias[0]}`)?.focus(); return f; }
      if (/metragem|Metragem/.test(f)) { document.getElementById('metragem')?.focus(); return f; }
      if (/duração/.test(f)) { duracoes.querySelector('input:not(:disabled)')?.focus(); return f; }
      return f;
    },
  });
}
