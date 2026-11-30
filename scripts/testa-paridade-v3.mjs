// V1 do agendamento v3: paridade entre src/domain/agendamento-v3.js e privado.*_v3 (spec 2.5): mesma configuração dos dois
// lados (a vigente do banco, com variações), recomendação nos limites, horários, 1000 cotações aleatórias (taxas, cupom,
// condição especial, faturamento, faixas de CEP, feriados) e a configuração do arquivo igual à do banco.
// Uso: bash scripts/cli.sh node22 scripts/testa-paridade-v3.mjs            (homologação)
//      PARIDADE_LOCAL=1 bash scripts/cli.sh node22 scripts/testa-paridade-v3.mjs  (supabase start local)
import { createClient } from '@supabase/supabase-js';
import { criarSuite, assert } from './lib-teste.mjs';
import { cotarV3, recomendarDuracao, horariosPermitidos, calculoPassadoria } from '../src/domain/agendamento-v3.js';
import { CONFIG_PRECOS } from '../src/config/precos.js';
import { validarCadastroV3, validarEnderecoV3 } from '../src/domain/validacao.js';
import { normalizarEnderecoV3 } from '../src/app/casos-v3.js';
import { CONTEUDO_AGENDAMENTO_PADRAO, TIPOS_IMOVEL, TIPOS_COM_UNIDADE } from '../src/config/agendamento-v3.js';

const local = process.env.PARIDADE_LOCAL === '1';
const db = local
  ? createClient('http://127.0.0.1:54321', process.env.SUPABASE_LOCAL_SERVICE_KEY || '', { auth: { persistSession: false } })
  : (await import('./lib-supabase.mjs')).admin;
const t = criarSuite(`agendamento v3: paridade JS x SQL (${local ? 'local' : 'homologação'})`);
const HOJE = '2026-10-06';
let semente = 20261006;
const rnd = () => { semente = (semente * 1103515245 + 12345) % 2147483648; return semente / 2147483648; };
const um = (xs) => xs[Math.floor(rnd() * xs.length)];
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));

function onde(a, b, c = '') {
  if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b) || (a === null) !== (b === null)) return `${c}: ${JSON.stringify(a)} x ${JSON.stringify(b)}`;
  if (a && typeof a === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const r = onde(a[k], b[k], `${c}.${k}`); if (r) return r; }
    return '';
  }
  return a === b ? '' : `${c}: ${JSON.stringify(a)} x ${JSON.stringify(b)}`;
}

const { data: CFG_DB, error: eCfg } = await db.rpc('config_v3_servico');
if (eCfg) throw new Error(`config_v3_servico: ${eCfg.message}`);

const js = (p, ctx, cfg) => { try { return { ok: JSON.parse(JSON.stringify(cotarV3(p, ctx, cfg))) }; } catch (e) { return { erro: e.codigo || e.message, msg: e.message }; } };
async function sqlCot(p, ctx, cfg) {
  const { data, error } = await db.rpc('paridade_v3', { p_pedido: p, p_ctx: ctx, p_cfg: cfg });
  return error ? { erro: error.message, msg: error.details } : { ok: data };
}

t.teste('configuração do arquivo (src/config/precos.js) igual à vigente no banco: PRECOS.v3, horários e Nova Lima', () => {
  assert.deepEqual(CFG_DB.PRECOS.v3, CONFIG_PRECOS.PRECOS.v3);
  assert.deepEqual(CFG_DB.horariosTrabalho, CONFIG_PRECOS.horariosTrabalho);
  const nl = CFG_DB.regioesAtendidas.find((r) => r.cidade === 'Nova Lima');
  assert.equal(nl.taxaCentavos, 2000);
  assert.equal(nl.sobConsulta, false);
});

t.teste('recomendação: todos os serviços nos limites de metragem, ambientes, peças, tipos e condição', async () => {
  const casos = [];
  const SEM = { tem: false };
  for (const seg of ['residencial', 'empresa']) {
    for (const metragem of [1, 10, 30, 31, 40, 41, 50, 51, 60, 70, 71, 90, 110, 111, 120, 121, 130, 131, 500]) {
      for (const n of [0, 1, 3, 4, 5, 6, 7, 8, 10, 11, 14]) {
        casos.push(['residencial', { metragem, ambientes: { quartos: Math.ceil(n / 2), banheiros: Math.floor(n / 2) }, animais: SEM }, seg]);
        casos.push(['pre_pos_evento', { metragem, ambientesTotal: n, momento: um(['antes', 'depois']), condicao: um(['leve', 'moderado', 'intenso']), animais: SEM }, seg]);
      }
      for (const c of ['leve', 'moderada', 'intensa', 'x']) casos.push(['pre_pos_mudanca', { metragem, ambientes: { cozinhas: 1, salas: 2 }, mobiliado: 'parcial', condicao: c, animais: SEM }, seg]);
    }
  }
  // definitivo D1 e 11: os serviços do segmento empresa (2h existe) e a mudança com a base em cada faixa
  for (const metragem of [10, 30, 40, 41, 60, 90, 130, 131]) for (const n of [0, 2, 4, 5, 9, 12]) {
    // definitivo 9 e 10: ambientes próprios (pesos sugeridos, meio ambiente nas circulações) e sem animais
    casos.push(['empresarial', { metragem, ambientes: { salasEscritorios: n, circulacao: n } }, 'empresa'], ['condominial', { metragem, ambientes: { corredores: n, salaoFestas: Math.ceil(n / 3) } }, 'empresa']);
    casos.push(['empresarial', { metragem, ambientes: { salas: n }, animais: SEM }, 'empresa'], ['condominial', { metragem, ambientes: { elevadores: n }, animais: { tem: true, caes: 0, gatos: 0, outros: 0 } }, 'empresa']);
    for (const c of ['leve', 'moderada', 'intensa']) casos.push(['pre_pos_mudanca', { metragem, ambientes: { salas: n }, mobiliado: 'vazio', condicao: c, animais: SEM }, um(['residencial', 'empresa'])]);
  }
  // passadoria nova: cada categoria nos limites das faixas com a margem de 10% e combinações
  for (const k of ['diaADia', 'camaMesaBanho', 'sociais', 'complexas']) for (const q of [0, 1, 9, 10, 12, 15, 16, 21, 22, 24, 31, 36, 37, 43, 44, 48, 62, 87, 88, 300]) casos.push(['passadoria', { pecasPorTipo: { [k]: q } }, 'residencial']);
  for (let i = 0; i < 60; i++) casos.push(['passadoria', { pecasPorTipo: { diaADia: int(0, 40), camaMesaBanho: int(0, 20), sociais: int(0, 20), complexas: int(0, 12) } }, 'residencial']);
  casos.push(['passadoria', { pecasPorTipo: {} }, 'residencial'], ['passadoria', { pecasPorTipo: 'x' }, 'residencial'], ['passadoria', { pecas: 20, tipoPecas: 'mistas' }, 'residencial'],
    ['passadoria', { pecasPorTipo: { diaADia: -3, sociais: 2.5, complexas: '4', outra: 9 } }, 'residencial']);
  casos.push(['residencial', null, 'residencial'], ['residencial', { metragem: 'x' }, 'residencial']);
  let dif = 0; let ex = '';
  for (const [s, car, seg] of casos) {
    const a = recomendarDuracao(s, car, seg, CFG_DB);
    const { data: b, error } = await db.rpc('paridade_v3_recomendar', { p_servico: s, p_car: car, p_segmento: seg, p_cfg: CFG_DB });
    if (error) throw new Error(error.message);
    const o = onde(a, b);
    if (o) { dif++; ex ||= `${s} ${JSON.stringify(car)} ${o}`; }
  }
  assert.equal(dif, 0, `${dif} de ${casos.length} divergem. Ex.: ${ex}`);
});

t.teste('passadoria: limites exatos em minutos (margem 0, 1 min por peça: 120, 121, 240, 241, 360, 361, 480, 481, 600, 601), parâmetros alterados e o cálculo que o pedido guarda', async () => {
  const variacoes = [];
  const exata = structuredClone(CFG_DB); exata.PRECOS.v3.passadoria.margemPercentual = 0; exata.PRECOS.v3.passadoria.minutosPorPeca.diaADia = 1;
  for (const q of [1, 119, 120, 121, 239, 240, 241, 360, 361, 479, 480, 481, 600, 601, 1200]) variacoes.push([exata, { pecasPorTipo: { diaADia: q } }]);
  const outra = structuredClone(CFG_DB); Object.assign(outra.PRECOS.v3.passadoria, { margemPercentual: 25, minutosPorPeca: { diaADia: 4, camaMesaBanho: 11, sociais: 13, complexas: 30 } });
  for (let i = 0; i < 40; i++) variacoes.push([um([CFG_DB, outra]), { pecasPorTipo: { diaADia: int(0, 60), camaMesaBanho: int(0, 15), sociais: int(0, 15), complexas: int(0, 8) }, animais: { tem: false } }]);
  variacoes.push([CFG_DB, { pecasPorTipo: {} }], [CFG_DB, { pecasPorTipo: { diaADia: 30, camaMesaBanho: 10, sociais: 15, complexas: 5 } }]);
  for (const [cfg, car] of variacoes) {
    const a = recomendarDuracao('passadoria', car, 'residencial', cfg);
    const { data: b, error } = await db.rpc('paridade_v3_recomendar', { p_servico: 'passadoria', p_car: car, p_segmento: 'residencial', p_cfg: cfg });
    if (error) throw new Error(error.message);
    assert.equal(onde(a, b), '', `recomendação ${JSON.stringify(car)}`);
    const { data: c, error: e2 } = await db.rpc('paridade_v3_passadoria', { p_car: car, p_cfg: cfg });
    if (e2) throw new Error(e2.message);
    assert.equal(onde(JSON.parse(JSON.stringify(calculoPassadoria(car, cfg))), c), '', `cálculo guardado ${JSON.stringify(car)}`);
  }
  const { data: v17 } = await db.rpc('paridade_v3_passadoria', { p_car: { pecasPorTipo: { diaADia: 30, camaMesaBanho: 10, sociais: 15, complexas: 5 } }, p_cfg: CFG_DB });
  assert.deepEqual([v17.pecas, v17.minutosCalculados, v17.horasRecomendadas], [60, 457, 8]); // exemplo do visual-17
});

t.teste('horários permitidos: 2, 4, 6 e 8 h em dia útil e sábado, com e sem expediente de sábado', async () => {
  for (const sab of [null, '13:00']) {
    const cfg = structuredClone(CFG_DB); cfg.horariosTrabalho.fimExpedienteSabado = sab;
    for (const h of [2, 4, 6, 8]) {
      for (const d of ['2026-10-13', '2026-10-17']) {
        const { data, error } = await db.rpc('paridade_v3_horarios', { p_horas: h, p_data: d, p_cfg: cfg });
        if (error) throw new Error(error.message);
        assert.deepEqual(data, horariosPermitidos(h, d, cfg), `${h}h ${d} sábado=${sab}`);
      }
    }
  }
});

// ---------- 1000 cotações aleatórias ----------
const CIDADES = [
  { cep: '30140071', cidade: 'Belo Horizonte', uf: 'MG' }, { cep: '32600000', cidade: 'Betim', uf: 'MG' }, { cep: '32000000', cidade: 'contagem', uf: 'mg' },
  { cep: '34000000', cidade: 'Nova Lima', uf: 'MG' }, { cep: '34006100', cidade: 'Nova Lima', uf: 'MG' }, { cep: '33200000', cidade: 'Vespasiano', uf: 'MG' },
  { cep: '01000000', cidade: 'São Paulo', uf: 'SP' },
];
const datasAte = (n) => Array.from({ length: n }, (_, i) => { const d = new Date(Date.UTC(2026, 9, 7 + i)); return d.toISOString().slice(0, 10); });
const DATAS = datasAte(60);
const HORAS = ['08:00', '08:15', '09:30', '10:30', '10:45', '12:30', '13:00', '14:30', '14:45', '16:30', '17:00', '7:00'];

let R = false; // ruído: valores inválidos de propósito (20% dos casos)
const ou = (bom, ruim) => (R && rnd() < 0.3 ? um(ruim) : um(bom));

function caracteristicas(servico) {
  const animais = ou([{ tem: false }, { tem: false }, { tem: true, caes: int(1, 2), gatos: int(0, 1), outros: 0 }, { tem: true, caes: 0, gatos: 0, outros: 1, outrosQual: 'Calopsita' }],
    [{}, { tem: true, caes: 0, gatos: 0, outros: 0 }, { tem: true, caes: 0, gatos: 0, outros: 1 }]);
  if (servico === 'passadoria') return { pecasPorTipo: ou([{ diaADia: int(0, 30), camaMesaBanho: int(0, 12), sociais: int(0, 12), complexas: int(0, 6) }, { diaADia: int(1, 20) }], [{}, { diaADia: 400 }, { mistas: 2 }, 'x']), animais };
  const metragem = ou([int(10, 140)], [5, 1200]);
  if (servico === 'pre_pos_evento') {
    const momento = ou(['antes', 'depois'], ['x']);
    return { metragem, ambientesTotal: ou([int(1, 12)], [0]), momento, condicao: ou(['leve', 'moderado', 'intenso'], [undefined]), animais };
  }
  if (servico === 'empresarial') return { metragem, ambientes: ou([{ salasEscritorios: int(1, 6), banheiros: int(0, 3), copasCozinhas: int(0, 2), recepcao: int(0, 1), circulacao: int(0, 4), outros: int(0, 2) }], [{ quartos: 2 }, { salasEscritorios: 0 }]), ...(rnd() < 0.3 ? { animais } : {}) };
  if (servico === 'condominial') return { metragem, ambientes: ou([{ hallRecepcao: int(0, 2), corredores: int(1, 8), escadarias: int(0, 4), elevadores: int(0, 3), banheirosComuns: int(0, 2), salaoFestas: int(0, 1), outras: int(0, 2) }], [{ salas: 1 }, {}]), ...(rnd() < 0.3 ? { animais } : {}) };
  const c = { metragem, ambientes: { quartos: int(1, 5), banheiros: int(0, 3), salas: int(0, 2), cozinhas: int(0, 2), areaExterna: int(0, 1) }, animais };
  if (R && rnd() < 0.2) c.ambientes = { quartos: 0 };
  if (servico === 'pre_pos_mudanca') Object.assign(c, { mobiliado: ou(['vazio', 'parcial', 'mobiliado'], ['x']), condicao: ou(['leve', 'moderada', 'intensa'], [undefined]) });
  return c;
}

const HORAS_BOAS = ['08:00', '08:15', '09:30', '10:00', '10:30'];
function aleatorio() {
  R = rnd() < 0.2;
  const segmento = ou(['residencial', 'residencial', 'empresa'], ['x']);
  const modalidade = ou(['avulsa', 'pacote', 'pacote', 'multi_profissional'], ['x']);
  const servs = CONFIG_PRECOS.PRECOS.servicosPorTipoCliente[segmento] || ['residencial'];
  const n = modalidade === 'avulsa' ? ou([1], [2]) : int(2, 7);
  // definitivo: hoje também pode (16.1) e o pacote cabe em 30 dias a partir da primeira data (6.4); com ruído, datas espalhadas
  const TODAS = [HOJE, ...DATAS];
  const diaMulti = um(TODAS.slice(0, 20));
  const inicio = int(0, 20);
  const datas = (modalidade === 'pacote' && !(R && rnd() < 0.5) ? TODAS.slice(inicio, inicio + um([15, 29, 31, 32])) : TODAS).sort(() => rnd() - 0.5).slice(0, n);
  const atendimentos = Array.from({ length: n }, (_, i) => {
    const servico = ou(servs, ['pos_obra']);
    const a = {
      servico, duracaoHoras: ou([4, 4, 6, 8, 8, 2], [3]), data: modalidade === 'multi_profissional' ? ou([diaMulti], [datas[i]]) : ou([datas[i]], [datas[0]]),
      horaInicio: ou(HORAS_BOAS, HORAS), endereco: ou(CIDADES.slice(0, 6), CIDADES), localRefeicao: ou([true, true, false], [undefined]),
    };
    if (i === 0 || rnd() < 0.3) a.caracteristicas = caracteristicas(servico);
    if (rnd() < 0.1) a.justificativa = 'Somente alguns cômodos';
    return a;
  });
  const p = { segmento, modalidade, atendimentos };
  if (modalidade === 'pacote') { p.frequencia = ou(['semanal', 'datas', 'datas'], ['quinzenal', 'mensal', 'x']); p.pagamentoPacote = ou(['duas_etapas', 'integral'], ['x', undefined, 3]); }
  if (rnd() < 0.3) p.cienteDuracao = ou([true, false], ['sim', 1]);
  if (rnd() < 0.4) p.cupom = um(['prime10', 'BEMVINDA', 'NADA']);
  const ctx = { hoje: HOJE };
  if (rnd() < 0.6) ctx.agora = um(['07:00', '08:15', '09:40', '10:00', '10:30', '14:31', '23:59', 'x']);
  if (p.cupom && rnd() < 0.8) {
    ctx.cupom = { codigo: p.cupom.toUpperCase(), tipo: um(['valor', 'percentual']), valor: um([5, 10, 50, 3000, 99999]), modalidades: um([[], [], ['pacote'], ['avulsa', 'multi_profissional']]),
      primeiraContratacao: rnd() < 0.3, validoAte: um([null, null, '2026-10-01', '2026-12-31']), ativo: rnd() < 0.9, esgotado: rnd() < 0.1, acumula: rnd() < 0.3 };
    if (ctx.cupom.tipo === 'percentual') ctx.cupom.valor = int(1, 100);
  }
  if (rnd() < 0.3) ctx.primeiraContratacao = rnd() < 0.5;
  if (rnd() < 0.3) {
    ctx.condicao = { tipo: um(['valor', 'percentual']), valor: um([10, 25, 10000, 50000]), modalidades: um([[], ['pacote']]), quantidadeMinima: um([null, 2, 5]),
      validade: um(['uso_unico', 'recorrente', 'periodo']), validoAte: um([null, '2026-10-01', '2026-12-31']), acumula: rnd() < 0.4, consumida: rnd() < 0.2, ativa: rnd() < 0.95 };
    if (ctx.condicao.tipo === 'percentual') ctx.condicao.valor = int(1, 50);
  }
  if (rnd() < 0.1) ctx.faturamento = { prazoDias: int(0, 30) };
  // definitivo 3.2: CEP fora da cobertura com autorização excepcional (e às vezes de um CEP atendido, que não muda nada)
  if (rnd() < 0.3) ctx.autorizacoesCep = { [um(['01000000', '30140071', '99999999'])]: um([0, 1500, 3000]) };
  return { p, ctx };
}

t.teste('casos de borda: campos ausentes, tipos errados, datas impossíveis (mesma mensagem nos dois lados)', async () => {
  const A = { servico: 'residencial', duracaoHoras: 4, data: '2026-10-13', horaInicio: '08:00', endereco: CIDADES[0], localRefeicao: true,
    caracteristicas: { metragem: 45, ambientes: { quartos: 2 }, animais: { tem: false } } };
  const sem = (k) => { const x = { ...A }; delete x[k]; return x; };
  const P = (at, extra = {}) => ({ segmento: 'residencial', modalidade: 'avulsa', atendimentos: at, ...extra });
  const casos = [
    null, 'x', {}, P([]), P('x'), P([null]), P(['x']), P([sem('servico')]), P([sem('duracaoHoras')]), P([sem('data')]), P([sem('horaInicio')]),
    P([sem('endereco')]), P([sem('localRefeicao')]), P([sem('caracteristicas')]), P([{ ...A, duracaoHoras: '4' }]), P([{ ...A, horaInicio: 800 }]),
    P([{ ...A, data: '2026-02-30' }]), P([{ ...A, endereco: 'Rua X' }]), P([{ ...A, caracteristicas: [] }]), P([{ ...A, localRefeicao: 'sim' }]),
    P([{ ...A, caracteristicas: { metragem: 45, ambientes: { quartos: 2, sotao: 1 }, animais: { tem: true } } }]),
    P([{ ...A, caracteristicas: { metragem: 45.5, ambientes: { quartos: -1 }, animais: { tem: 'sim' } } }]),
    P([{ ...A, servico: 'passadoria', caracteristicas: { pecas: 10, tipoPecas: 3, animais: { tem: false } } }]),
    P([{ ...A, servico: 'passadoria', caracteristicas: { pecasPorTipo: { diaADia: 0, sociais: 0 }, animais: { tem: false } } }]),
    P([{ ...A, servico: 'passadoria', duracaoHoras: 2, caracteristicas: { pecasPorTipo: { diaADia: 10 }, animais: { tem: false } } }]),
    // D1: 2h onde não existe; F1 e 6.4: frequência, forma e validade; ciência de tipo errado; 16.1: hoje com e sem hora
    P([{ ...A, duracaoHoras: 2, caracteristicas: { ...A.caracteristicas, metragem: 25 } }]),
    P([{ ...A, servico: 'pre_pos_evento', duracaoHoras: 2, caracteristicas: { metragem: 25, ambientesTotal: 1, momento: 'antes', animais: { tem: false } } }]),
    P([A, { ...A, data: '2026-10-20' }], { modalidade: 'pacote', frequencia: 'quinzenal', pagamentoPacote: 'duas_etapas' }),
    P([A, { ...A, data: '2026-10-20' }], { modalidade: 'pacote', frequencia: 'semanal', pagamentoPacote: 'cartao' }),
    P([A, { ...A, data: '2026-10-20' }], { modalidade: 'pacote', frequencia: 'semanal', pagamentoPacote: 'integral' }),
    P([A, { ...A, data: '2026-11-12' }], { modalidade: 'pacote', frequencia: 'datas', pagamentoPacote: 'duas_etapas' }),
    P([{ ...A, data: '2026-11-13' }, A], { modalidade: 'pacote', frequencia: 'datas', pagamentoPacote: 'duas_etapas' }),
    P([A, { ...A, data: '2026-11-13' }, { ...A, data: 'x' }], { modalidade: 'pacote', frequencia: 'datas', pagamentoPacote: 'integral' }),
    P([A], { cienteDuracao: 'sim' }), P([{ ...A, duracaoHoras: 4, caracteristicas: { ...A.caracteristicas, metragem: 100 } }], { cienteDuracao: true }),
    P([{ ...A, data: HOJE }]), P([{ ...A, data: HOJE, horaInicio: '14:30' }]),
    P([{ ...A, servico: 'pre_pos_evento', caracteristicas: { metragem: 45, ambientesTotal: '3', momento: 'depois', animais: { tem: false } } }]),
    P([{ ...A, justificativa: 'x'.repeat(501), duracaoHoras: 2, caracteristicas: { ...A.caracteristicas, metragem: 31 } }]),
    P([A, A], { modalidade: 'pacote' }), P([A, A], { modalidade: 'pacote', frequencia: 'semanal' }), P([A], { modalidade: 'multi_profissional' }),
    P([A, { ...A, data: null }], { modalidade: 'multi_profissional' }), P([A], { segmento: null, modalidade: null }),
    P([A], { cupom: '' }), P([A], { cupom: 'abc' }),
  ];
  let dif = 0; let ex = '';
  for (const p of casos) for (const ctx of [{ hoje: HOJE }, { hoje: HOJE, agora: '09:10' }, { hoje: HOJE, agora: '14:30' }]) {
    const a = js(p, ctx, CFG_DB);
    const b = await sqlCot(p, ctx, CFG_DB);
    const o = a.erro || b.erro ? (a.erro === b.erro && a.msg === b.msg ? '' : `erro ${a.erro}: ${a.msg} x ${b.erro}: ${b.msg}`) : onde(a.ok, b.ok);
    if (o) { dif++; ex ||= `${JSON.stringify(p).slice(0, 200)}: ${o}`; }
  }
  assert.equal(dif, 0, `${dif} de ${casos.length * 3} divergem. Ex.: ${ex}`);
});

t.teste('V2: conteúdo do agendamento (tipos de imóvel e "Ver mais") igual ao padrão do arquivo', async () => {
  const { data, error } = await db.rpc('conteudo_agendamento');
  if (error) throw new Error(error.message);
  // os tipos com unidade (definitivo 4.1) são fixos no banco (privado.tipos_com_unidade), conferidos na paridade do endereço
  assert.deepEqual({ tiposImovel: data.tiposImovel, verMais: data.verMais }, { tiposImovel: CONTEUDO_AGENDAMENTO_PADRAO.tiposImovel, verMais: CONTEUDO_AGENDAMENTO_PADRAO.verMais });
});

t.teste('V2: validação do cadastro (nome completo, CPF, maioridade pela data inteira, WhatsApp, empresa) igual no banco', async () => {
  const HOJE_C = '2026-10-06';
  const base = { tipo: 'residencial', nome: 'Isabela Souza', telefone: '(31) 98888-7777', email: 'Teste@Example.com', cpf: '529.982.247-25', dataNascimento: '1990-05-10' };
  const emp = { tipo: 'empresa', responsavel: 'Carlos Lima', razaoSocial: 'Empresa X Ltda', cnpj: '11.222.333/0001-81', telefone: '31988887777', email: 'x@example.com' };
  const casos = [
    base, { ...base, nome: 'Isabela' }, { ...base, nome: 'Isabela S' }, { ...base, nome: 'Zé Lô' }, { ...base, nome: '  Ana   Maria  ' }, { ...base, nome: 'Jo' },
    { ...base, nome: 'Ana <b>' }, { ...base, cpf: '529.982.247-24' }, { ...base, cpf: '' }, { ...base, cpf: '111.111.111-11' },
    { ...base, dataNascimento: '2008-10-06' }, { ...base, dataNascimento: '2008-10-07' }, { ...base, dataNascimento: '2008-02-29' }, { ...base, dataNascimento: '2026-10-07' },
    { ...base, dataNascimento: '1899-12-31' }, { ...base, dataNascimento: '2001-02-30' }, { ...base, dataNascimento: '' }, { ...base, telefone: '(31) 8888-777' },
    { ...base, telefone: '(00) 98888-7777' }, { ...base, telefone: '' }, { ...base, telefone: '(31) 78888-7777' }, { ...base, email: 'sem-arroba' },
    { ...base, tipo: 'x' }, emp, { ...emp, responsavel: 'Carlos' }, { ...emp, cnpj: '11222333000180' }, { ...emp, razaoSocial: '' },
  ];
  for (const c of casos) {
    const { erros, cliente } = validarCadastroV3(c, HOJE_C);
    const { data, error } = await db.rpc('paridade_cadastro_v3', { p_dados: c, p_hoje: HOJE_C });
    if (error) throw new Error(error.message);
    const label = JSON.stringify(c).slice(0, 90);
    if (Object.keys(erros).length) assert.deepEqual(data.campos, erros, label);
    else assert.deepEqual(data.ok, cliente, label);
  }
});

t.teste('V2: validação do endereço novo (campos do item 7, ponto de referência, tipo do imóvel por segmento, "Outro") igual no banco', async () => {
  const e = { cep: '30140-071', logradouro: ' Rua  A ', numero: '10', complemento: 'Ap 2', bairro: 'Centro', cidade: 'Belo Horizonte', uf: 'mg', pontoReferencia: 'Perto da praça', tipoImovel: 'Apartamento' };
  const casos = [
    [e, 'residencial'], [{ ...e, tipoImovel: 'Galpão' }, 'residencial'], [{ ...e, tipoImovel: 'Galpão' }, 'empresa'], [{ ...e, tipoImovel: 'Outro', tipoImovelOutro: 'Sítio' }, 'residencial'],
    [{ ...e, tipoImovel: 'Outro', tipoImovelOutro: 'x' }, 'residencial'], [{ ...e, tipoImovel: '' }, 'residencial'], [{ ...e, pontoReferencia: 'x'.repeat(121) }, 'residencial'],
    [{ ...e, cep: '123' }, 'residencial'], [{ ...e, numero: '' }, 'empresa'], [{ ...e, uf: 'XX' }, 'residencial'], [{}, 'residencial'],
    [{ ...e, tipoImovel: 'Apartamento', tipoImovelOutro: 'sobra' }, 'residencial'],
    // definitivo 4.1: identificação da unidade obrigatória nos tipos com unidade; casa e os demais seguem opcionais
    ...TIPOS_COM_UNIDADE.flatMap((tipoImovel) => ['residencial', 'empresa'].map((seg) => [{ ...e, tipoImovel, complemento: '   ' }, seg])),
    ...TIPOS_COM_UNIDADE.map((tipoImovel) => [{ ...e, tipoImovel, complemento: 'Sala 4' }, TIPOS_IMOVEL.residencial.includes(tipoImovel) ? 'residencial' : 'empresa']),
    [{ ...e, tipoImovel: 'Casa', complemento: '' }, 'residencial'], [{ ...e, tipoImovel: 'Loja', complemento: undefined }, 'empresa'], [{ ...e, tipoImovel: 'Condomínio residencial', complemento: '' }, 'residencial'],
    [{ ...e, tipoImovel: 'Apartamento', complemento: 'x'.repeat(61) }, 'residencial'], [{ ...e, tipoImovel: 'Apartamento', complemento: '', numero: '' }, 'residencial'],
    // definitivo 2.4: razão social e CNPJ da empresa do imóvel (opcionais; quando vêm, validados)
    [{ ...e, tipoImovel: 'Escritório', empresaRazaoSocial: ' Empresa  Exemplo Ltda ', empresaCnpj: '11.222.333/0001-81' }, 'empresa'],
    [{ ...e, tipoImovel: 'Escritório', empresaRazaoSocial: 'Empresa Exemplo', empresaCnpj: '11222333000182' }, 'empresa'],
    [{ ...e, tipoImovel: 'Escritório', empresaRazaoSocial: '', empresaCnpj: '11222333000181' }, 'empresa'],
    [{ ...e, tipoImovel: 'Escritório', empresaRazaoSocial: 'X', empresaCnpj: '' }, 'empresa'],
  ];
  for (const [end, seg] of casos) {
    const n = normalizarEnderecoV3(end);
    const erros = validarEnderecoV3(n, TIPOS_IMOVEL[seg], TIPOS_COM_UNIDADE);
    const { data, error } = await db.rpc('paridade_endereco_v3', { p_end: end, p_segmento: seg });
    if (error) throw new Error(error.message);
    const label = `${seg} ${JSON.stringify(end).slice(0, 80)}`;
    if (Object.keys(erros).length) assert.deepEqual(data.campos, Object.fromEntries(Object.entries(erros).map(([k, v]) => [`endereco.${k}`, v])), label);
    else assert.deepEqual(data.ok, n, label);
  }
});

t.teste('1000 cotações aleatórias: mesmo resultado (ou o mesmo código de erro) nos dois lados', async () => {
  const cfgs = [CFG_DB];
  const c2 = structuredClone(CFG_DB); c2.faixasCep = [{ nome: 'Vila da Serra', cepInicio: '34006000', cepFim: '34006999', taxaCentavos: 1000, ativa: true }];
  c2.feriados = [...c2.feriados, '2026-10-17', '2026-10-21']; c2.PRECOS.v3.taxas.acumulaSabadoFeriado = true; c2.horariosTrabalho.fimExpedienteSabado = '14:00';
  cfgs.push(c2);
  let dif = 0; let ex = ''; const codigos = {};
  for (let i = 0; i < 1000; i++) {
    const { p, ctx } = aleatorio();
    const cfg = cfgs[i % 2];
    const a = js(p, ctx, cfg);
    const b = await sqlCot(p, ctx, cfg);
    codigos[a.erro || 'ok'] = (codigos[a.erro || 'ok'] || 0) + 1;
    const o = a.erro || b.erro ? (a.erro === b.erro && a.msg === b.msg ? '' : `erro ${a.erro}: ${a.msg} x ${b.erro}: ${b.msg}`) : onde(a.ok, b.ok);
    if (o) { dif++; ex ||= `${o}\n  pedido ${JSON.stringify(p)}\n  ctx ${JSON.stringify(ctx)}`; }
  }
  console.log(`  resultados: ${JSON.stringify(codigos)}`);
  assert.ok((codigos.ok || 0) >= 150, `poucas cotações válidas (${codigos.ok}): o gerador precisa cobrir o caminho feliz`);
  assert.equal(dif, 0, `${dif} divergem. Primeiro: ${ex}`);
});

await t.fim();
