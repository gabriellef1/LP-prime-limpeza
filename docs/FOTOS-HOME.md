# Fotos da home

Lista oficial: `src/config/fotos-home.js` (este documento repete a origem e a licença de cada uma). Linha escolhida em 30/11/2026: natureza-morta de limpeza e ambientes limpos e claros, sem pessoa posando. Todas passam pela mesma correção de cor (menos saturação, sombras levantadas, leve puxada pro azul) em `scripts/home/gera-fotos.mjs`, pra parecerem do mesmo ensaio.

## Licença

Todas são do Pexels, sob a [Pexels License](https://www.pexels.com/license/): uso gratuito, inclusive comercial, sem atribuição obrigatória (a atribuição abaixo é cortesia). A licença não permite vender a foto sem alteração nem sugerir que pessoas ou marcas da foto endossam a Prime. Conferida na página de cada foto em 30/11/2026 (campo License: Free).

| Chave | Onde aparece | Autor | Origem |
|---|---|---|---|
| topo | topo (1ª dobra) | Castorly Stock | https://www.pexels.com/photo/blue-glass-bottle-beside-white-towel-3872899/ |
| problema | Você já passou por isso? | Jonathan Borba | https://www.pexels.com/photo/minimalist-cleaning-supplies-on-grey-background-28576626/ |
| sobre | Uma forma mais simples de contratar limpeza. | Lisa Anna | https://www.pexels.com/photo/gray-monochromatic-living-room-19836794/ |
| residencial | Serviços: Limpeza Residencial | Lisa Anna | https://www.pexels.com/photo/modern-living-room-19899071/ |
| empresarial | Serviços: Limpeza Empresarial e Comercial | Darina Belonogova | https://www.pexels.com/photo/workspace-inside-the-office-8373803/ |
| condominial | Serviços: Limpeza Condominial | Max Vakhtbovych | https://www.pexels.com/photo/lobby-of-contemporary-apartment-in-beige-color-7031907/ |
| mudanca | Serviços: Limpeza Pré e Pós-Mudança | Ketut Subiyanto | https://www.pexels.com/photo/empty-apartment-with-packed-carton-boxes-before-moving-4246119/ |
| eventos | Serviços: Limpeza Pré e Pós-Eventos | Masood Aslami | https://www.pexels.com/photo/table-set-with-white-plates-and-golden-cutlery-19351606/ |
| passadoria | Serviços: Passadoria de Roupas | Jonathan Borba | https://www.pexels.com/photo/neatly-pressed-white-shirts-and-modern-iron-28576623/ (recorte só das camisas, sem o ferro) |
| diaria | Como funciona a diária? | Curtis Adams | https://www.pexels.com/photo/modern-white-kitchen-interior-10099335/ |
| pacotes | Precisa de limpeza com frequência? | Kaboompics (perfil karola-g) | https://www.pexels.com/photo/round-wooden-table-with-decorative-vase-soaps-and-brush-4210336/ |

## Fotos antigas (removidas em outubro, commit a2a2224)

Não reaproveitadas: são de 660 px de largura (pequenas para a página atual), não têm origem nem licença registradas e quase todas mostram pessoas (diarista sorrindo, mãos com luva), fora da linha pedida.

## Como trocar pelas fotos próprias da Prime

1. Coloque as fotos originais (JPG ou PNG, 2400 px de largura ou mais) numa pasta fora do repositório.
2. Em `src/config/fotos-home.js`, mude `original`, `alt`, `origem`, `autor` e `licenca` da chave (a chave não muda, então o HTML continua igual). Ajuste `foco` se o recorte cortar o assunto.
3. Gere os arquivos (o sharp fica fora do repo, o site não tem build):

```
cd ~/projetos/LP-prime-limpeza
npm install --prefix ~/.claude/build/sharp sharp@0.34
SHARP_DIR=~/.claude/build/sharp/node_modules/sharp FOTOS_DIR=<pasta das originais> node scripts/home/gera-fotos.mjs
node scripts/home/monta-fotos-html.mjs
```

4. Atualize esta tabela. O teste da home (`testa-home-navegador`) falha se o HTML, o config e este documento não baterem.

Curvas marinho e dourado: `assets/home/curva-*.svg` (desenho próprio, cores = tokens marinho-700 e dourado-400).
