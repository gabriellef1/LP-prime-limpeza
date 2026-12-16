// Telas da rodada visual fiel (03/12/2026) e onde cada uma fica na imagem da cliente.
// area: [x, y, largura, altura] na imagem, sem o menu lateral e sem o cabeçalho (padronizados, ficam fora da conta).
// menuImg: largura do menu lateral na imagem (a escala é a largura do nosso menu sobre ela); sem menu, `escala` fixa.
// ancora: elemento nosso cujo canto superior esquerdo corresponde a ancoraImg na imagem (padrão: o canto da área).
import * as V3 from '../lib-v3-pw.mjs';

const OD = '/mnt/c/Users/gabri/OneDrive/Área de Trabalho/Prime_Limpeza';
const CLI = `${OD}/clientes-modulo`;
const PAC = `${OD}/pacotes-modulo`;
const AUTO = `${OD}/autoagendamento-definitivo`;
// seed da demonstração com a camada que reproduz as imagens (SEED_DEMO=visual); VF_SEED=agenda mostra o "como estava"
const SEED = () => process.env.VF_SEED || 'visual';

export async function painel(p, base, q, extra = {}) {
  await p.goto(base);
  await p.evaluate(([s, ex, seed]) => { localStorage.setItem('prime.seedDemo', seed); localStorage.setItem('prime.sessao', JSON.stringify(s)); for (const [k, v] of Object.entries(ex)) localStorage.setItem(k, v); },
    [{ ator: 'prime', id: '00000000-0000-4000-8000-0000000p0001', nome: 'Isa', papel: 'prime_admin' }, extra, SEED()]);
  await p.goto(`${base}painel/?${q}`); await p.waitForSelector('.p-casca');
  await p.waitForFunction(() => !document.querySelector('.esqueleto'), null, { timeout: 20000 }).catch(() => {});
}
async function clientePorNome(p, base, nome) {
  await painel(p, base, 'tela=clientes'); await p.waitForSelector('table.cl-tabela tbody tr');
  await p.fill('.cl-barra input[type=search]', nome);
  await p.waitForFunction((n) => [...document.querySelectorAll('table.cl-tabela tbody tr')].some((tr) => tr.textContent.includes(n)), nome);
  return p.locator('table.cl-tabela tbody tr', { hasText: nome }).first().getAttribute('data-cliente');
}
const PERFIL = () => (process.env.VF_SEED === 'agenda' ? 'Camila Duarte' : 'Ana Silva');
const perfil = (sec) => async (p, base) => {
  const id = await clientePorNome(p, base, PERFIL());
  await painel(p, base, `tela=clientes&cliente=${id}&sec=${sec}`); await p.waitForTimeout(1200);
};

export const TELAS = {
  clientes: [
    { nome: 'clientes-1-lista-geral', ref: `${CLI}/clientes-1-lista-geral.png`, menuImg: 140, area: [148, 58, 992, 594], ancora: '.p-conteudo',
      preparar: async (p, base) => { await painel(p, base, 'tela=clientes'); await p.waitForSelector('table.cl-tabela tbody tr'); } },
    { nome: 'clientes-2-recuperacao', ref: `${CLI}/clientes-2-recuperacao.png`, menuImg: 131, area: [133, 46, 997, 592], ancora: '.p-conteudo',
      preparar: async (p, base) => { await painel(p, base, 'tela=clientes&aba=recuperacao'); await p.waitForTimeout(1200); } },
    { nome: 'perfil-1-resumo', ref: `${CLI}/perfil-1-resumo.png`, menuImg: 113, area: [116, 0, 844, 630], mascara: [[670, 0, 290, 46]], ancora: '.p-conteudo', preparar: perfil('resumo') },
    { nome: 'perfil-2-atendimentos', ref: `${CLI}/perfil-2-atendimentos.png`, menuImg: 139, area: [143, 0, 992, 632], mascara: [[845, 0, 290, 46]], ancora: '.p-conteudo', preparar: perfil('atendimentos') },
    { nome: 'perfil-3-enderecos-imoveis', ref: `${CLI}/perfil-3-enderecos-imoveis.png`, menuImg: 116, area: [116, 0, 839, 640], mascara: [[665, 0, 290, 46]], ancora: '.p-conteudo', preparar: perfil('imoveis') },
    { nome: 'perfil-4-pacotes', ref: `${CLI}/perfil-4-pacotes.png`, menuImg: 112, area: [112, 0, 834, 640], mascara: [[656, 0, 290, 46]], ancora: '.p-conteudo', preparar: perfil('pacotes') },
    { nome: 'perfil-5-financeiro', ref: `${CLI}/perfil-5-financeiro.png`, menuImg: 138, area: [141, 0, 990, 620], mascara: [[841, 0, 290, 46]], ancora: '.p-conteudo', preparar: perfil('financeiro') },
    { nome: 'perfil-6-contratos', ref: `${CLI}/perfil-6-contratos.png`, menuImg: 111, area: [118, 0, 780, 605], mascara: [[608, 0, 290, 46]], ancora: '.p-conteudo', preparar: perfil('contratos') },
    { nome: 'perfil-7-reclamacoes', ref: `${CLI}/perfil-7-reclamacoes.png`, menuImg: 111, area: [120, 0, 775, 570], mascara: [[605, 0, 290, 46]], ancora: '.p-conteudo', preparar: perfil('reclamacoes') },
  ],
  pacotes: [
    { nome: 'pacotes-1-cards', ref: `${PAC}/pacotes-1-cards.png`, painel: true, escala: 1.27, area: [0, 0, 1031, 629], ancora: '.p-conteudo',
      preparar: async (p, base) => { await painel(p, base, 'tela=pacotes', { 'prime.painel.pacotes.vista': 'cards' }); await p.waitForSelector('[data-pacote]'); } },
    { nome: 'pacotes-2-tabela', ref: `${PAC}/pacotes-2-tabela.png`, painel: true, escala: 1.27, area: [0, 0, 1086, 678], ancora: '.p-conteudo',
      preparar: async (p, base) => { await painel(p, base, 'tela=pacotes', { 'prime.painel.pacotes.vista': 'tabela' }); await p.waitForSelector('[data-pacote]'); } },
    { nome: 'pacotes-3-detalhes', ref: `${PAC}/pacotes-3-detalhes.png`, painel: true, escala: 1.27, area: [0, 0, 654, 631], ancora: '.p-conteudo',
      preparar: async (p, base) => {
        await painel(p, base, 'tela=pacotes', { 'prime.painel.pacotes.vista': 'cards' });
        const id = await p.locator('[data-pacote]', { hasText: 'Empresa Almeida' }).first().getAttribute('data-pacote').catch(() => null)
          || await p.locator('[data-pacote]').first().getAttribute('data-pacote');
        await p.goto(`${base}painel/?tela=pacotes&pacote=${id}`); await p.waitForSelector('.pc-parcela, [data-detalhe-pacote]');
      } },
  ],
  // autoagendamento: tela pública (sem menu); a escala vem da largura do cartão de etapas (nosso / da imagem)
  auto: [
    { nome: 'layout-1-etapa1-servico', ref: `${AUTO}/layout-1-etapa1-servico.png`, vw: 1440, area: [40, 55, 500, 505], ancora: '.progresso-circulos', ancoraImg: [50, 142], larguraImg: 475,
      preparar: async (p, base) => { await p.goto(`${base}autoagendamento/`); await p.waitForSelector('[data-passo=servico]'); await V3.marcar(p, 'segmento', 'residencial'); await V3.marcar(p, 'servico', 'pre_pos_mudanca'); } },
    { nome: 'referencia-azul-celular', ref: `${AUTO}/referencia-azul-celular.png`, vw: 390, area: [30, 80, 350, 500], ancora: '.progresso-circulos', ancoraImg: [52, 196], larguraImg: 300,
      preparar: async (p, base) => { await p.goto(`${base}autoagendamento/`); await p.waitForSelector('[data-passo=servico]'); await V3.marcar(p, 'segmento', 'residencial'); await V3.marcar(p, 'servico', 'pre_pos_mudanca'); } },
  ],
};
export { V3, AUTO };
