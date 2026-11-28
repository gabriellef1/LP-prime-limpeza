// Resumo financeiro (definitivo 19.1, 24/11/2026): um conjunto só, com a origem de cada adicional e desconto. Cada diária é
// calculada à parte (a cotação já traz os itens de cada uma); aqui só se agrupa por origem: valor dos serviços (diária +
// acréscimo do serviço), adicionais (sábado, feriado, deslocamento por cidade), adicional de refeição, descontos (por
// profissionais ou do pacote, cupom, especial) e o total estimado. Usado na revisão e no painel. PURO.
import { formatarBRL } from '../../../domain/dinheiro.js';

const brl = (c) => formatarBRL(c).replace('R$ ', 'R$');
const ADICIONAIS = [['sabado', 'Adicional de sábado'], ['feriado', 'Adicional de feriado']];

/** [rótulo, valor formatado, código] na ordem do 19.1. O total fica fora (quem desenha põe "Total estimado"). */
export function linhasDeValor(cot) {
  const ls = [];
  const ats = cot.atendimentos;
  const soma = (pred) => ats.reduce((s, a) => s + a.itens.filter(pred).reduce((t, i) => t + i.centavos, 0), 0);
  const conta = (pred) => ats.reduce((s, a) => s + a.itens.filter(pred).length, 0);
  const vezes = (n) => (n > 1 ? ` (${n}×)` : '');
  const nome = cot.modalidade === 'multi_profissional' ? ['profissional', 'profissionais'] : ['diária', 'diárias'];
  const servicos = soma((i) => i.codigo === 'diaria');
  ls.push([ats.length > 1 ? `Valor dos serviços (${ats.length} ${nome[1]})` : 'Valor dos serviços', brl(servicos), 'servicos']);
  // 19.1: o adicional de cada serviço (empresarial, condominial, mudança, evento) com a origem, separado do valor das diárias
  const porServico = new Map();
  for (const a of ats) for (const i of a.itens) if (i.codigo.startsWith('servico:')) { const d = porServico.get(i.descricao) || [0, 0]; porServico.set(i.descricao, [d[0] + i.centavos, d[1] + 1]); }
  for (const [d, [c, n]] of porServico) ls.push([`Adicional do serviço, ${d}${vezes(n)}`, `+ ${brl(c)}`, 'servico']);
  for (const [cod, rotulo] of ADICIONAIS) {
    const v = soma((i) => i.codigo === cod);
    if (v) ls.push([`${rotulo}${vezes(conta((i) => i.codigo === cod))}`, `+ ${brl(v)}`, cod]);
  }
  const desl = new Map();
  for (const a of ats) for (const i of a.itens) if (i.codigo === 'deslocamento') { const d = desl.get(i.descricao) || [0, 0]; desl.set(i.descricao, [d[0] + i.centavos, d[1] + 1]); }
  for (const [d, [c, n]] of desl) ls.push([`Adicional de deslocamento, ${d.replace(/^Deslocamento \((.*)\)$/, '$1')}${vezes(n)}`, `+ ${brl(c)}`, 'deslocamento']);
  const ref = soma((i) => i.codigo === 'sem_refeicao');
  if (ref) ls.push([`Adicional de refeição${vezes(conta((i) => i.codigo === 'sem_refeicao'))}`, `+ ${brl(ref)}`, 'sem_refeicao']);
  for (const d of cot.descontos) ls.push([d.descricao, `– ${brl(d.centavos)}`, `desconto-${d.codigo}`]);
  return ls;
}
