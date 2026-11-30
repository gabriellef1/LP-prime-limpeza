// Compressão de foto no navegador antes do envio (fechamento, item 1): lado maior até 1600 px, JPEG 0,82. Só reduz: se o
// resultado ficar maior que o original, manda o original. PDF e outros tipos passam direto (o servidor confere tudo).
export async function comprimirFoto(arquivo, { lado = 1600, qualidade = 0.82 } = {}) {
  if (!arquivo || !['image/jpeg', 'image/png'].includes(arquivo.type)) return arquivo;
  try {
    const bmp = await createImageBitmap(arquivo);
    const escala = Math.min(1, lado / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * escala); const h = Math.round(bmp.height * escala);
    const tela = Object.assign(document.createElement('canvas'), { width: w, height: h });
    const ctx = tela.getContext('2d');
    ctx.fillStyle = 'white'; ctx.fillRect(0, 0, w, h); // PNG com transparência vira JPEG com fundo branco
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close?.();
    const blob = await new Promise((ok) => { tela.toBlob(ok, 'image/jpeg', qualidade); });
    if (!blob || blob.size >= arquivo.size) return arquivo;
    return new File([blob], 'foto.jpg', { type: 'image/jpeg' });
  } catch { return arquivo; }
}
