// Módulo Pacotes (spec-modulo-pacotes.md): regras puras usadas pelo painel, pelo mock e conferidas contra o SQL
// (datas do próximo ciclo em testa-pacotes-homolog). Sem acesso a dado nem a relógio: tudo entra por parâmetro.
import { formatarBRL as brl } from './dinheiro.js';

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const DIAS = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
const p2 = (n) => String(n).padStart(2, '0');
const diaSemana = (iso) => new Date(`${iso}T12:00:00Z`).getUTCDay();
const ddmm = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const hh = (hm) => { const [h, m] = String(hm || '').split(':'); return m && m !== '00' ? `${Number(h)}h${m}` : `${p2(Number(h))}h`; };
const fimDe = (hm, min) => { const [h, m] = String(hm).split(':').map(Number); const t = h * 60 + m + min; return `${p2(Math.floor(t / 60) % 24)}:${p2(t % 60)}`; };
const cargaH = (min) => (min % 60 ? `${Math.floor(min / 60)}h${p2(min % 60)}` : `${min / 60}h`);

export const codigoPacote = (numero) => (numero == null ? 'PCT' : `PCT-${String(numero).padStart(5, '0')}`);

/** Próximo ciclo (mês seguinte) de um mês 1..12. Dezembro vira janeiro do ano seguinte. */
export function proximoCiclo(ano, mes) { return mes === 12 ? { ano: ano + 1, mes: 1 } : { ano, mes: mes + 1 }; }

/**
 * Datas do mês inteiro (dia 1 ao último) para cada item do modelo de recorrência ({ diaSemana: 0..6, ... }), em ordem.
 * Ex.: toda segunda num mês com cinco segundas dá cinco datas. Os outros campos do item seguem junto (horário, imóvel...).
 */
export function datasRecorrencia(modelo, ano, mes, { frequencia = 'semanal' } = {}) {
  const ultimo = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  const out = [];
  const usados = new Set();
  const dias = (a, b2) => Math.round((Date.parse(`${b2}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);
  for (let d = 1; d <= ultimo; d++) {
    const iso = `${ano}-${p2(mes)}-${p2(d)}`;
    const dow = diaSemana(iso);
    modelo.forEach((m, i) => {
      if (m.diaSemana !== dow) return;
      // quinzenal: mantém o passo de 14 dias a partir da última diária do item; mensal: só a primeira do mês
      if (frequencia === 'quinzenal' && (m.ultima ? dias(m.ultima, iso) % 14 !== 0 : usados.has(`${i}|${Math.floor((d - 1) / 14)}`))) return;
      if (frequencia === 'mensal' && usados.has(`${i}`)) return;
      usados.add(frequencia === 'mensal' ? `${i}` : `${i}|${Math.floor((d - 1) / 14)}`);
      out.push({ ...m, data: iso });
    });
  }
  return out.sort((a, b) => (a.data + (a.horaInicio || '')).localeCompare(b.data + (b.horaInicio || '')));
}

/** Modelo de recorrência a partir das diárias de um pacote (uma entrada por dia da semana + imóvel; vale a última). */
export function modeloRecorrencia(diarias) {
  const m = new Map();
  for (const d of [...diarias].filter((x) => x.status !== 'cancelado').sort((a, b) => a.data.localeCompare(b.data))) {
    const dow = diaSemana(d.data);
    m.set(`${dow}|${d.enderecoId || ''}`, { diaSemana: dow, horaInicio: d.horaInicio, duracaoMinutos: d.duracaoMinutos, enderecoId: d.enderecoId || null, servico: d.servico || null, ultima: d.data });
  }
  return [...m.values()].sort((a, b) => a.diaSemana - b.diaSemana);
}

/**
 * 5.2 Texto da programação pra conferência da cliente: SÓ rua, bairro, data, dia da semana, horário e carga. Agrupa por
 * imóvel (rua + bairro), cada grupo em ordem cronológica. Nada de número, complemento, CEP, profissional, valor ou nota interna.
 */
export function programacaoTexto(diarias) {
  const vivas = diarias.filter((d) => d.status !== 'cancelado' && d.data).sort((a, b) => (a.data + (a.horaInicio || '')).localeCompare(b.data + (b.horaInicio || '')));
  if (!vivas.length) return '';
  const meses = [...new Set(vivas.map((d) => d.data.slice(0, 7)))].map((k) => `${MESES[Number(k.slice(5, 7)) - 1]}/${k.slice(0, 4)}`);
  const grupos = new Map();
  for (const d of vivas) {
    const rua = String(d.endereco?.logradouro || '').trim() || 'Endereço';
    const bairro = String(d.endereco?.bairro || '').trim();
    const k = `${rua}|${bairro}`;
    if (!grupos.has(k)) grupos.set(k, { titulo: bairro ? `${rua} - ${bairro}` : rua, linhas: [] });
    const fim = d.horaInicio && d.duracaoMinutos ? fimDe(d.horaInicio, d.duracaoMinutos) : null;
    grupos.get(k).linhas.push([ddmm(d.data), DIAS[diaSemana(d.data)], d.horaInicio ? `${hh(d.horaInicio)}${fim ? ` às ${hh(fim)}` : ''}` : 'Horário a definir', d.duracaoMinutos ? cargaH(d.duracaoMinutos) : null].filter(Boolean).join(' - '));
  }
  return [`Programação de atendimentos: ${meses.join(' e ')}`, ...[...grupos.values()].flatMap((g) => ['', g.titulo, ...g.linhas])].join('\n');
}

const lista = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} e ${xs.at(-1)}`);

/**
 * 8.2 Dados para o contador: razão social/nome, documento, endereço fiscal, período, datas lado a lado e valor total líquido.
 * Sem serviço, carga, horário, profissional, endereço dos atendimentos, bruto, desconto ou vencimento. Datas ainda não
 * realizadas saem separadas como previstas (não se declara como feito o que não foi).
 */
export function dadosContador({ cliente, enderecoFiscal, diarias, totalLiquidoCentavos, hoje }) {
  const vivas = diarias.filter((d) => d.status !== 'cancelado' && d.data).map((d) => d.data).sort();
  const feitas = diarias.filter((d) => d.status !== 'cancelado' && d.data && (['finalizado', 'avaliado'].includes(d.status) || (hoje && d.data < hoje && d.status !== 'agendado'))).map((d) => d.data).sort();
  const previstas = vivas.filter((x) => !feitas.includes(x));
  const doc = String(cliente.documento || '').replace(/\D/g, '');
  const docFmt = doc.length === 14 ? `${doc.slice(0, 2)}.${doc.slice(2, 5)}.${doc.slice(5, 8)}/${doc.slice(8, 12)}-${doc.slice(12)}` : doc.length === 11 ? `${doc.slice(0, 3)}.${doc.slice(3, 6)}.${doc.slice(6, 9)}-${doc.slice(9)}` : (cliente.documento || '');
  const e = enderecoFiscal || {};
  const end = [[e.logradouro, e.numero].filter(Boolean).join(', '), e.complemento, e.bairro, [e.cidade, e.uf].filter(Boolean).join('/'), e.cep ? `CEP ${e.cep}` : null].filter(Boolean).join(' - ');
  const per = vivas.length ? `${ddmm(vivas[0])} a ${ddmm(vivas.at(-1))}/${vivas.at(-1).slice(0, 4)}` : 'A definir';
  return [
    `${doc.length === 14 ? 'Razão social' : 'Nome'}: ${cliente.razaoSocial || cliente.nome}`,
    `${doc.length === 14 ? 'CNPJ' : 'CPF'}: ${docFmt || 'não informado'}`,
    `Endereço fiscal: ${end || 'não informado'}`,
    `Período: ${per}`,
    feitas.length ? `Datas: ${lista(feitas.map(ddmm))}` : null,
    previstas.length ? `Datas previstas: ${lista(previstas.map(ddmm))}` : null,
    `Valor total: ${brl(totalLiquidoCentavos)}`,
  ].filter(Boolean).join('\n');
}

export const SITUACOES_RENOVACAO = {
  a_confirmar: 'A confirmar datas', aguardando: 'Aguardando confirmação', atendimento_solicitado: 'Atendimento solicitado', confirmada: 'Programação confirmada',
  renovado: 'Renovado', pausada: 'Renovação pausada', nao_renovado: 'Não renovado',
};
export const COBRANCA_NF = {
  a_enviar: 'Cobrança a enviar', programada: 'Cobrança programada', enviada: 'Cobrança enviada', atraso: 'Pagamento em atraso',
  nf_a_emitir: 'NF a emitir', nf_pendente_envio: 'NF pendente de envio', nf_enviada: 'NF enviada', sem_pendencias: 'Sem pendências',
};

/**
 * Rodada 30/11 (item 8, complemento 1): validade do pacote. 31 dias corridos (configurável) contados da primeira diária
 * quando o pacote foi montado (inicio = âncora; remarcar a primeira diária não move); prorrogação autorizada substitui o
 * fim. Sem diária: sem validade ainda. Igual a privado.pacote_validade. datas = diárias não canceladas (AAAA-MM-DD).
 */
export function validadePacote({ inicio = null, dias = 31, prorrogadaAte = null, datas = [] }) {
  const ini = inicio || [...datas].sort()[0] || null;
  if (!ini) return { inicio: null, dias, ate: null, prorrogadaAte, foraDaValidade: 0 };
  const d = new Date(`${ini}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + dias);
  const ate = prorrogadaAte || d.toISOString().slice(0, 10);
  return { inicio: ini, dias, ate, prorrogadaAte, foraDaValidade: datas.filter((x) => x > ate).length };
}
