// Prints de aceite do turno (autoagendamento definitivo e módulo Clientes): cada tela nova em 1440 e 390, com seed
// fictício (mock), ao lado da imagem de referência da cliente. Saída: <Prime_Limpeza>/prints-turno/<fase>/.
// Uso: node scripts/prints-turno.mjs A   (a fase escolhe o roteiro; cada roteiro devolve [nome, referência, (p) => preparar a tela])
import { mkdirSync, existsSync, readFileSync } from 'node:fs';
const dataUrl = (f) => `data:image/png;base64,${readFileSync(f).toString('base64')}`;
import { abrirNavegador, subirServidor } from './pw.mjs';
import * as V3 from './lib-v3-pw.mjs';

const FASE = (process.argv[2] || 'A').toUpperCase();
const ONEDRIVE = '/mnt/c/Users/gabri/OneDrive/Área de Trabalho/Prime_Limpeza';
const SAIDA = `${ONEDRIVE}/prints-turno/${FASE}`;
const REF_AUTO = `${ONEDRIVE}/autoagendamento-definitivo`;
mkdirSync(SAIDA, { recursive: true });

const VIACEP = { 30130010: { logradouro: 'Rua Fictícia', bairro: 'Savassi', localidade: 'Belo Horizonte', uf: 'MG' }, 32010000: { logradouro: 'Avenida Exemplo', bairro: 'Centro', localidade: 'Contagem', uf: 'MG' }, 35400000: { logradouro: 'Rua Direita', bairro: 'Centro', localidade: 'Ouro Preto', uf: 'MG' } };
const { base, fechar } = await subirServidor();
const b = await abrirNavegador();

async function pagina(largura) {
  const ctx = await b.newContext({ viewport: { width: largura, height: 900 }, reducedMotion: 'reduce' });
  await ctx.route('https://viacep.com.br/**', (r) => r.fulfill({ json: VIACEP[r.request().url().match(/ws\/(\d{8})/)[1]] || { erro: true } }));
  await ctx.route('**/src/config/prime.js', (r) => r.fulfill({ path: 'src/config/prime.teste.js', contentType: 'text/javascript' }));
  const p = await ctx.newPage();
  p.erros = [];
  p.on('pageerror', (e) => p.erros.push(e.message));
  return p;
}
const pessoa = () => ({ nome: 'Ana Exemplo Fictícia', telefone: '31955554444', email: `print-${Date.now()}@exemplo.com`, cpf: '36192847509' });

/** Fluxo até a etapa 4 (residencial, cliente nova, endereço salvo). */
async function ateLocal(p, servico = 'residencial') {
  await V3.inicio(p, base, { servico }); await V3.cadastro(p, pessoa()); await p.waitForSelector('[data-passo=endereco]');
  await V3.enderecoNovo(p);
}
/** Pacote semanal de 3 diárias até a configuração (residencial, cliente nova). */
async function ateConfiguracao(p) {
  await ateLocal(p); await V3.local(p); await V3.marcar(p, 'modalidade', 'pacote'); await V3.marcar(p, 'pagamentoPacote', 'duas_etapas');
  await V3.continuar(p); await p.waitForSelector('[data-passo=datas]'); await V3.marcar(p, 'frequencia', 'semanal'); await V3.escolherData(p, V3.diaUtil(3));
  await p.getByRole('button', { name: 'Diminuir quantidade de diárias' }).click();
  await V3.horario(p, 'horario', '08', '00'); await V3.marcar(p, 'manterHorario', 'sim');
  await V3.continuar(p); await p.waitForSelector('[data-passo=configuracao]');
}
async function empresaPF(p, servico) {
  await V3.inicio(p, base, { segmento: 'empresa', servico }); await V3.marcar(p, 'identificacao', 'novo'); await V3.continuar(p); await p.waitForSelector('[data-passo=cadastro]');
  await V3.marcar(p, 'tipoCadastro', 'pf'); await p.waitForSelector('#cpf');
  const c = pessoa(); await p.fill('#nome', c.nome); await p.fill('#telefone', c.telefone); await p.fill('#email', c.email); await p.fill('#cpf', c.cpf); await p.fill('#dataNascimento', '1990-03-07');
  await V3.continuar(p); await p.waitForSelector('[data-passo=endereco]');
  await p.fill('#cep', '30130010'); await p.waitForSelector('[data-regiao=atendida]'); await p.fill('#numero', '500'); await p.selectOption('#tipoImovel', 'Escritório'); await p.fill('#complemento', 'Sala 4');
}
const ROTEIROS = {
  C: [
    ['01-cep-fora-codigo', 'visual-16-validacoes.png', async (p) => {
      await V3.inicio(p, base); await V3.cadastro(p, pessoa()); await p.waitForSelector('[data-passo=endereco]');
      await p.fill('#cep', '35400000'); await p.waitForSelector('[data-regiao=nao-atendida]');
      await p.getByRole('button', { name: 'Entrei em contato com a Prime' }).click(); await p.waitForSelector('input[id^=codigo-cep-]');
    }],
    ['02-rascunho-retomada', 'visual-14-rascunho.png', async (p) => {
      const c = { ...pessoa(), cpf: '71460163079' };
      await V3.inicio(p, base); await V3.cadastro(p, c); await p.waitForSelector('[data-passo=endereco]'); await V3.enderecoNovo(p);
      await p.evaluate(() => localStorage.removeItem('prime.rascunho.agendamento.v3'));
      await V3.inicio(p, base); await V3.entrarNoFluxo(p, c.email, '714601').catch(() => {});
      await p.waitForSelector('dialog[data-dialogo=retomada]');
    }],
  ],
  B: [
    ['01-pf-imovel-empresarial', 'visual-12-pf-imovel-empresarial.png', async (p) => { await empresaPF(p, 'empresarial'); await p.locator('[data-bloco=imovel-empresarial]').scrollIntoViewIfNeeded(); }],
    ['02-empresarial', 'visual-04a-empresarial-contadores.png', async (p) => {
      await empresaPF(p, 'empresarial'); await p.fill('#empresaRazaoSocial', 'Empresa Exemplo Ltda'); await p.fill('#empresaCnpj', '11222333000181');
      await V3.marcar(p, 'usoEndereco', 'salvar'); await V3.continuar(p); await p.waitForSelector('[data-passo=local]');
    }],
    ['03-condominial', 'visual-05-condominial.png', async (p) => { await empresaPF(p, 'condominial'); await V3.marcar(p, 'usoEndereco', 'salvar'); await V3.continuar(p); await p.waitForSelector('[data-passo=local]'); }],
    ['04-configuracao-diarias', 'visual-07-configuracao-diarias.png', async (p) => { await ateConfiguracao(p); }],
    ['05-meus-imoveis', 'visual-13-meus-imoveis.png', async (p) => {
      await ateConfiguracao(p); const c = p.locator('details.card-config').nth(1); await c.locator('summary').click(); await c.locator('.meus-imoveis').scrollIntoViewIfNeeded();
    }],
    ['06-revisao-enderecos', 'visual-15-revisao-pacote-enderecos.png', async (p) => {
      await ateConfiguracao(p);
      await V3.novoImovelNaDiaria(p, p.locator('details.card-config').nth(1), (await p.evaluate(() => JSON.parse(localStorage.getItem('prime.rascunho.agendamento.v3')).datas))[1], { metragem: '60' });
      await V3.continuar(p); await p.waitForSelector('[data-valor=total]');
    }],
  ],
  A: [
    ['01-servico', 'layout-1-etapa1-servico.png', async (p) => { await p.goto(`${base}autoagendamento/`); await p.waitForSelector('[data-passo=servico]'); }],
    ['02-whatsapp', 'layout-2b-etapa2-seus-dados.png', async (p) => {
      await V3.inicio(p, base); await V3.marcar(p, 'identificacao', 'novo'); await V3.continuar(p); await p.waitForSelector('[data-passo=cadastro]');
      await p.fill('#nome', 'Ana'); await p.locator('#nome').blur(); await p.fill('#telefone', '31955554444');
    }],
    ['03-endereco-uso', 'visual-01-uso-endereco.png', async (p) => {
      await V3.inicio(p, base); await V3.cadastro(p, pessoa()); await p.waitForSelector('[data-passo=endereco]');
      await p.fill('#cep', '30130010'); await p.waitForSelector('[data-regiao=atendida]'); await p.fill('#numero', '100'); await p.selectOption('#tipoImovel', 'Apartamento');
    }],
    ['04-duracao-compativel', 'visual-03a-duracao-compativel.png', async (p) => { await ateLocal(p); await p.fill('#metragem', '60'); await p.getByRole('button', { name: 'Aumentar quartos' }).click(); await p.getByRole('button', { name: 'Aumentar banheiros' }).click(); }],
    ['05-duracao-inferior', 'visual-03b-duracao-inferior.png', async (p) => { await ateLocal(p); await p.fill('#metragem', '100'); await p.getByRole('button', { name: 'Aumentar quartos' }).click(); await V3.marcar(p, 'duracaoHoras', '4'); }],
    ['06-acima-8h-mudanca', 'visual-03c-acima-de-8h.png', async (p) => {
      await ateLocal(p, 'pre_pos_mudanca'); await p.fill('#metragem', '100'); await p.getByRole('button', { name: 'Aumentar quartos' }).click();
      await V3.marcar(p, 'mobiliado', 'mobiliado'); await V3.marcar(p, 'condicao', 'moderada');
    }],
    ['07-passadoria', 'visual-17-passadoria.png', async (p) => {
      await ateLocal(p, 'passadoria');
      for (const [k, v] of [['diaADia', '30'], ['camaMesaBanho', '10'], ['sociais', '15'], ['complexas', '5']]) { await p.fill(`#pecas-${k}`, v); await p.locator(`#pecas-${k}`).blur(); }
    }],
    ['08-modalidade', 'visual-02-modalidades.png', async (p) => { await ateLocal(p); await V3.local(p); await V3.marcar(p, 'modalidade', 'pacote'); }],
    ['09-pacote-frequencia', 'visual-18-pacote-frequencia.png', async (p) => {
      await ateLocal(p); await V3.local(p); await V3.marcar(p, 'modalidade', 'pacote'); await V3.marcar(p, 'pagamentoPacote', 'duas_etapas');
      await V3.continuar(p); await p.waitForSelector('[data-passo=datas]'); await V3.marcar(p, 'frequencia', 'semanal'); await V3.escolherData(p, V3.diaUtil(3));
    }],
    ['10-revisao', 'visual-09-revisao-pagamento.png', async (p) => {
      await ateLocal(p); await V3.local(p); await V3.marcar(p, 'modalidade', 'pacote'); await V3.marcar(p, 'pagamentoPacote', 'duas_etapas');
      await V3.continuar(p); await p.waitForSelector('[data-passo=datas]'); await V3.marcar(p, 'frequencia', 'semanal'); await V3.escolherData(p, V3.diaUtil(3));
      await p.getByRole('button', { name: 'Aumentar quantidade de diárias' }).click();
      await V3.horario(p, 'horario', '08', '00'); await V3.marcar(p, 'manterHorario', 'sim');
      await V3.continuar(p); await p.waitForSelector('[data-passo=configuracao]'); await V3.continuar(p); await p.waitForSelector('[data-valor=total]');
    }],
    ['11-cupom-termos', 'visual-10-termos.png', async (p) => {
      await ateLocal(p); await V3.local(p); await V3.avulsa(p, V3.diaUtil(3));
      await p.getByRole('button', { name: '+ Adicionar cupom' }).click();
      await p.getByRole('button', { name: 'Ler Termos de Contratação' }).click(); await p.waitForSelector('#termos-inline .texto-modal h2');
      await p.locator('[data-bloco=termos]').scrollIntoViewIfNeeded();
    }],
    ['12-solicitacao-recebida', 'visual-11-solicitacao-recebida.png', async (p) => { await ateLocal(p); await V3.local(p); await V3.avulsa(p, V3.diaUtil(3)); await V3.aceitarEEnviar(p); }],
  ],
};

const roteiro = ROTEIROS[FASE];
if (!roteiro) throw new Error(`fase sem roteiro: ${FASE}`);
const feitos = [];
for (const [nome, ref, preparar] of roteiro) {
  for (const largura of [1440, 390]) {
    const p = await pagina(largura);
    try {
      await preparar(p);
      await p.waitForTimeout(300);
      const arq = `${SAIDA}/${nome}-${largura}.png`;
      await p.screenshot({ path: arq, fullPage: true });
      // lado a lado: referência da cliente | tela atual
      const refArq = `${ref.startsWith('/') ? '' : `${REF_AUTO}/`}${ref}`;
      if (existsSync(refArq)) {
        const c = await b.newContext({ viewport: { width: largura === 390 ? 1000 : 2200, height: 900 } });
        const q = await c.newPage();
        await q.setContent(`<html><body style="margin:0;font:14px sans-serif;display:flex;gap:16px;align-items:flex-start;background:#fff">
          <figure style="margin:8px;flex:0 0 ${largura === 390 ? 560 : 900}px"><figcaption>Referência: ${ref}</figcaption><img src="${dataUrl(refArq)}" style="width:100%"></figure>
          <figure style="margin:8px;flex:1"><figcaption>Atual (${largura}px)</figcaption><img src="${dataUrl(arq)}" style="width:${largura === 390 ? 390 : 1200}px;max-width:100%"></figure></body></html>`);
        await q.waitForTimeout(300);
        await q.screenshot({ path: `${SAIDA}/${nome}-${largura}-lado-a-lado.png`, fullPage: true });
        await c.close();
      }
      feitos.push(`${nome}-${largura}${p.erros.length ? ` (erros: ${p.erros.join('; ')})` : ''}`);
    } catch (e) { feitos.push(`${nome}-${largura} FALHOU: ${e.message.split('\n')[0]}`); }
    await p.context().close();
  }
}
await b.close(); await fechar();
console.log(feitos.join('\n'));
console.log(`prints em ${SAIDA}`);
