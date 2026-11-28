// Etapa 5, modalidade (definitivo 6, 24/11/2026). Cards compactos com ícone discreto, título, descrição, condição de pagamento
// e, quando há, os descontos (6.3 e 6.4: uma vez sobre o total). O pacote pede a forma de pagamento logo abaixo (6.4:
// "Pagamento em duas etapas — 50% + 50%" ou "Pagamento integral antecipado — 100%").
// Definitivo 5.2: endereço "Usar somente nesta contratação" não entra em pacote; a mensagem aparece só nessa tentativa.
import { iconeHTML } from '../../ds/icones.js';
import { el, trocar, cardsEscolha, moldura } from './ui.js';
import { ICONE_PESSOA } from '../../icones.js';
import { T3 } from '../../../config/agendamento-v3.js';
import { estado, salvar } from './estado.js';

const ORDEM = ['avulsa', 'multi_profissional', 'pacote'];
const ICONE = { avulsa: iconeHTML('calendario_ok'), multi_profissional: ICONE_PESSOA, pacote: iconeHTML('agenda') };

/** O endereço da etapa 3 é eventual (só nesta contratação)? Num pacote isso bloqueia (5.2). */
export function pacoteComEnderecoEventual() {
  const r = estado();
  return r.endereco.modo === 'novo' && r.endereco.uso === 'unico';
}

export function passoModalidade(ctx) {
  const r = estado();
  const avisoEventual = el('div', { class: 'aviso-eventual', 'aria-live': 'polite' });
  const forma = el('div', { class: 'bloco-forma-pagamento' });
  let grupoForma = null;
  const desenharPacote = () => {
    const eventual = r.modalidade === 'pacote' && pacoteComEnderecoEventual();
    trocar(avisoEventual, eventual ? el('p', { class: 'alerta alerta-aviso', role: 'alert', dataset: { aviso: 'endereco-eventual-pacote' }, text: T3.enderecoEventualPacote }) : null);
    if (r.modalidade !== 'pacote' || eventual) { trocar(forma); grupoForma = null; return; }
    grupoForma = cardsEscolha({
      nome: 'pagamentoPacote', legenda: T3.formaPagamentoPacote, valor: r.pagamentoPacote, colunas: 2, classe: 'cards-forma-pagamento',
      opcoes: ['duas_etapas', 'integral'].map((k) => ({ valor: k, titulo: T3.formasPagamentoPacote[k] })),
      aoMudar: (v) => { r.pagamentoPacote = v; salvar(); },
    });
    trocar(forma, grupoForma.raiz);
  };
  const g = cardsEscolha({
    nome: 'modalidade', legenda: T3.tituloModalidade, legendaVisivel: false, valor: r.modalidade, colunas: 3, classe: 'cards-modalidade',
    opcoes: ORDEM.map((k) => {
      const m = T3.modalidades[k];
      return {
        valor: k, titulo: m.titulo, icone: ICONE[k], sub: m.sub, linhas: m.desconto, rodape: m.pagamento,
      };
    }),
    aoMudar: (v) => {
      if (r.modalidade !== v) {
        // trocar de modalidade recomeça as datas e a configuração (avulsa e multi: uma data; pacote: várias)
        Object.assign(r, { modalidade: v, datas: r.datas.slice(0, 1), itens: {}, manterHorario: null, horarios: {}, frequencia: v === 'pacote' ? r.frequencia : '', cienteFinal: false });
        if (v === 'multi_profissional' && !(r.qtdProfissionais >= 2)) r.qtdProfissionais = 2;
      }
      salvar(); desenharPacote();
    },
  });
  desenharPacote();
  return moldura({
    passo: 'modalidade', titulo: T3.tituloModalidade, corpo: [g.raiz, avisoEventual, forma], aoVoltar: ctx.voltar, aoAvancar: ctx.avancar,
    validar: () => {
      if (!r.modalidade) { g.erro('Escolha a modalidade'); return false; }
      if (r.modalidade === 'pacote' && pacoteComEnderecoEventual()) { avisoEventual.querySelector('p')?.focus?.(); return T3.enderecoEventualPacote; }
      if (r.modalidade === 'pacote' && !r.pagamentoPacote) { grupoForma?.erro('Escolha a forma de pagamento do pacote'); return false; }
      return true;
    },
  });
}
