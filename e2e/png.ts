import { deflateSync } from "node:zlib";

/**
 * Gera uma imagem PNG de teste (RGBA) sem depender de nenhuma biblioteca de imagem: um degradê colorido
 * com uma garrafa desenhada em cima e um canto TRANSPARENTE (para provar que a transparência vira o
 * fundo #F1F0EA). Usada pelos testes de envio de foto da gestão.
 */

const TABELA_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = TABELA_CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function bloco(tipo: string, dados: Uint8Array): Buffer {
  const saida = Buffer.alloc(12 + dados.length);
  saida.writeUInt32BE(dados.length, 0);
  saida.write(tipo, 4, "ascii");
  Buffer.from(dados).copy(saida, 8);
  saida.writeUInt32BE(crc32(saida.subarray(4, 8 + dados.length)), 8 + dados.length);
  return saida;
}

export function pngDeTeste(largura = 900, altura = 600): Buffer {
  const linhas = Buffer.alloc((largura * 4 + 1) * altura);
  for (let y = 0; y < altura; y++) {
    const inicio = y * (largura * 4 + 1);
    linhas[inicio] = 0; // sem filtro
    for (let x = 0; x < largura; x++) {
      const i = inicio + 1 + x * 4;
      // degradê + um pouco de textura (ruído determinístico), para a imagem não ser trivial
      const ruido = ((x * 7 + y * 13) % 17) - 8;
      let r = Math.round((x / largura) * 200 + 30 + ruido);
      let g = Math.round((y / altura) * 160 + 40 + ruido);
      let b = Math.round(((x + y) / (largura + altura)) * 120 + 60 + ruido);
      let a = 255;
      // "garrafa": retângulo escuro no centro
      const dx = Math.abs(x - largura / 2);
      if (dx < largura * 0.06 && y > altura * 0.12 && y < altura * 0.88) {
        r = 40;
        g = 70;
        b = 30;
      }
      // canto superior esquerdo totalmente transparente
      if (x < largura * 0.2 && y < altura * 0.2) a = 0;
      linhas[i] = Math.max(0, Math.min(255, r));
      linhas[i + 1] = Math.max(0, Math.min(255, g));
      linhas[i + 2] = Math.max(0, Math.min(255, b));
      linhas[i + 3] = a;
    }
  }
  const cabecalho = Buffer.alloc(13);
  cabecalho.writeUInt32BE(largura, 0);
  cabecalho.writeUInt32BE(altura, 4);
  cabecalho[8] = 8; // 8 bits por canal
  cabecalho[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    bloco("IHDR", cabecalho),
    bloco("IDAT", deflateSync(linhas)),
    bloco("IEND", Buffer.alloc(0)),
  ]);
}
