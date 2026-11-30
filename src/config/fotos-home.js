// Fotos da home: lista única (origem, licença, recorte, larguras e texto alternativo).
// Para trocar pelas fotos próprias da Prime: põe o arquivo novo na pasta de originais, muda `original`, `origem`,
// `autor` e `licenca` da chave e roda `SHARP_DIR=<pasta com sharp> FOTOS_DIR=<originais> node scripts/home/gera-fotos.mjs`.
// A chave dá o nome dos arquivos (assets/home/<chave>-<largura>.avif|webp|jpg), então o HTML não muda.
// Detalhes e licenças: docs/FOTOS-HOME.md. Este arquivo não é carregado pelo navegador.

const PEXELS = 'Pexels License (uso gratuito, comercial inclusive, sem atribuição obrigatória): https://www.pexels.com/license/';

/** proporcao = largura/altura do recorte; foco = posição do recorte (sharp: centre, attention, north...); brilho = ajuste fino opcional;
 *  extrair = [x, y, largura, altura] em fração da original, recorte manual antes do redimensionamento (opcional). */
export const FOTOS_HOME = [
  { chave: 'topo', original: 'pexels-3872899.jpg', proporcao: [6, 5], foco: 'attention', brilho: 1.24, larguras: [640, 960, 1280, 1600],
    alt: 'Toalhas brancas dobradas sobre a bancada do banheiro, ao lado de um frasco azul, em luz natural.',
    origem: 'https://www.pexels.com/photo/blue-glass-bottle-beside-white-towel-3872899/', autor: 'Castorly Stock', licenca: PEXELS },
  { chave: 'problema', original: 'pexels-28576626.jpg', proporcao: [4, 5], foco: 'centre', larguras: [400, 640, 900],
    alt: 'Borrifador transparente e esponja azul sobre uma superfície clara.',
    origem: 'https://www.pexels.com/photo/minimalist-cleaning-supplies-on-grey-background-28576626/', autor: 'Jonathan Borba', licenca: PEXELS },
  { chave: 'sobre', original: 'pexels-19836794.jpg', proporcao: [4, 5], foco: 'centre', larguras: [400, 640, 900],
    alt: 'Sala de estar clara e arrumada, com sofá cinza, plantas e luz entrando pela janela.',
    origem: 'https://www.pexels.com/photo/gray-monochromatic-living-room-19836794/', autor: 'Lisa Anna', licenca: PEXELS },
  { chave: 'residencial', original: 'pexels-19899071.jpg', proporcao: [4, 3], foco: 'centre', larguras: [400, 640, 800],
    alt: 'Sala e área de jantar de um apartamento limpo e iluminado.',
    origem: 'https://www.pexels.com/photo/modern-living-room-19899071/', autor: 'Lisa Anna', licenca: PEXELS },
  { chave: 'empresarial', original: 'pexels-8373803.jpg', proporcao: [4, 3], foco: 'centre', larguras: [400, 640, 800],
    alt: 'Escritório arrumado com mesa de madeira, cadeira e plantas junto à janela.',
    origem: 'https://www.pexels.com/photo/workspace-inside-the-office-8373803/', autor: 'Darina Belonogova', licenca: PEXELS },
  { chave: 'condominial', original: 'pexels-7031907.jpg', proporcao: [4, 3], foco: 'centre', larguras: [400, 640, 800],
    alt: 'Hall de entrada de prédio residencial limpo, com escada larga e elevador.',
    origem: 'https://www.pexels.com/photo/lobby-of-contemporary-apartment-in-beige-color-7031907/', autor: 'Max Vakhtbovych', licenca: PEXELS },
  { chave: 'mudanca', original: 'pexels-4246119.jpg', proporcao: [4, 3], foco: 'centre', larguras: [400, 640, 800],
    alt: 'Caixas de mudança fechadas em uma sala clara, iluminada pelo sol.',
    origem: 'https://www.pexels.com/photo/empty-apartment-with-packed-carton-boxes-before-moving-4246119/', autor: 'Ketut Subiyanto', licenca: PEXELS },
  { chave: 'eventos', original: 'pexels-19351606.jpg', proporcao: [4, 3], foco: 'centre', larguras: [400, 640, 800],
    alt: 'Mesa posta com toalha branca, pratos, taças e talheres dourados.',
    origem: 'https://www.pexels.com/photo/table-set-with-white-plates-and-golden-cutlery-19351606/', autor: 'Masood Aslami', licenca: PEXELS },
  { chave: 'passadoria', original: 'pexels-28576623.jpg', proporcao: [4, 3], foco: 'centre', extrair: [0, 0.05, 0.62, 0.6975], larguras: [400, 640, 800],
    alt: 'Camisas brancas passadas, com cabides, sobre uma superfície clara.',
    origem: 'https://www.pexels.com/photo/neatly-pressed-white-shirts-and-modern-iron-28576623/', autor: 'Jonathan Borba', licenca: PEXELS },
  { chave: 'diaria', original: 'pexels-10099335.jpg', proporcao: [4, 3], foco: 'centre', larguras: [480, 800, 1200],
    alt: 'Cozinha branca e iluminada, com bancada central limpa.',
    origem: 'https://www.pexels.com/photo/modern-white-kitchen-interior-10099335/', autor: 'Curtis Adams', licenca: PEXELS },
  { chave: 'pacotes', original: 'pexels-4210336.jpg', proporcao: [4, 5], foco: 'centre', larguras: [400, 640, 900],
    alt: 'Sabonetes, escova de madeira e vaso com eucalipto sobre uma mesa de madeira.',
    origem: 'https://www.pexels.com/photo/round-wooden-table-with-decorative-vase-soaps-and-brush-4210336/', autor: 'Kaboompics (perfil karola-g)', licenca: PEXELS },
];

/** Largura do arquivo de fallback (JPG) e altura correspondente, usadas no width/height do <img>. */
export function medidas(f) {
  const w = f.larguras.at(-1);
  return { w, h: Math.round((w * f.proporcao[1]) / f.proporcao[0]) };
}
