import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import jsQR from "jsqr";
import { describe, expect, it } from "vitest";
import {
  desenharQr,
  enderecoDaMesa,
  MARGEM_EM_MODULOS,
  medidasDoQr,
  qrEmSvg,
  type QrDesenhado,
} from "./qr";

/** Pinta a matriz de volta num bitmap (preto sobre branco, com a margem) e lê com o jsQR. */
function lerDeVolta(qr: QrDesenhado, pixelsPorModulo = 8): string | null {
  const lado = qr.ladoComMargem;
  const tamanho = lado * pixelsPorModulo;
  const dados = new Uint8ClampedArray(tamanho * tamanho * 4).fill(255);
  for (let y = 0; y < tamanho; y += 1) {
    for (let x = 0; x < tamanho; x += 1) {
      const linha = Math.floor(y / pixelsPorModulo) - MARGEM_EM_MODULOS;
      const coluna = Math.floor(x / pixelsPorModulo) - MARGEM_EM_MODULOS;
      const preto = qr.matriz[linha]?.[coluna] === true;
      if (preto) {
        const i = (y * tamanho + x) * 4;
        dados[i] = dados[i + 1] = dados[i + 2] = 0;
      }
    }
  }
  return jsQR(dados, tamanho, tamanho, { inversionAttempts: "dontInvert" })?.data ?? null;
}

/**
 * O nível de correção gravado no símbolo (os 2 primeiros bits da informação de formato, 15 bits
 * mascarados com 101010000010010). Q = 11 na norma ISO 18004.
 */
function nivelGravado(qr: QrDesenhado): "M" | "L" | "H" | "Q" {
  const n = qr.modulos;
  // bits 14 e 13 da informação de formato, na coluna 8 (cópia perto do canto de baixo à esquerda)
  const b14 = qr.matriz[n - 1][8] ? 1 : 0;
  const b13 = qr.matriz[n - 2][8] ? 1 : 0;
  const bits = ((b14 << 1) | b13) ^ 0b10; // desfaz a máscara (os dois primeiros bits dela: 10)
  return ({ 0: "M", 1: "L", 2: "H", 3: "Q" } as const)[bits as 0 | 1 | 2 | 3];
}

const TOKEN = "AbCdEfGhJkMn";

describe("desenharQr", () => {
  it("decodifica de volta para o endereço da mesa (https://<domínio>/m/<token>)", () => {
    const endereco = enderecoDaMesa("https://cardapio.vieiras.com.br", TOKEN);
    expect(endereco).toBe(`https://cardapio.vieiras.com.br/m/${TOKEN}`);
    expect(lerDeVolta(desenharQr(endereco))).toBe(endereco);
  });

  it("vale também para endereços de prévia (127.0.0.1 com porta) e para domínios longos", () => {
    for (const origem of [
      "http://127.0.0.1:3000",
      "http://192.168.0.10:3200",
      "https://pedidos.restaurante-do-vieira-e-familia.com.br",
    ]) {
      const endereco = enderecoDaMesa(origem, TOKEN);
      expect(lerDeVolta(desenharQr(endereco)), endereco).toBe(endereco);
    }
  });

  it("usa correção de erro nível Q e a menor versão que cabe", () => {
    const curto = desenharQr(enderecoDaMesa("https://a.bc", TOKEN));
    expect(nivelGravado(curto)).toBe("Q");
    // versão 2 (25 módulos) cabe até 20 bytes no nível Q; "https://a.bc/m/<12>" tem 25: versão 3 (29)
    expect(curto.modulos).toBe(29);
    const longo = desenharQr(
      enderecoDaMesa("https://pedidos.restaurante-do-vieira-e-familia.com.br", TOKEN),
    );
    expect(nivelGravado(longo)).toBe("Q");
    expect(longo.modulos).toBeGreaterThan(curto.modulos);
    expect((longo.modulos - 17) % 4).toBe(0); // 21 + 4 * (versão - 1)
  });

  it("a margem é de 4 módulos e o desenho é preto sobre branco", () => {
    const qr = desenharQr(enderecoDaMesa("https://cardapio.vieiras.com.br", TOKEN));
    expect(MARGEM_EM_MODULOS).toBe(4);
    expect(qr.ladoComMargem).toBe(qr.modulos + 8);
    const svg = qrEmSvg(qr);
    expect(svg).toContain(`viewBox="0 0 ${qr.ladoComMargem} ${qr.ladoComMargem}"`);
    expect(svg).toContain('fill="#ffffff"');
    expect(svg).toContain('fill="#000000"');
    // nenhum quadrado preto fora do símbolo: a margem fica toda branca
    const numeros = [...qr.caminho.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)].map((m) => ({
      x: Number(m[1]),
      y: Number(m[2]),
      largura: Number(m[3]),
    }));
    expect(numeros.length).toBeGreaterThan(50);
    for (const n of numeros) {
      expect(n.x).toBeGreaterThanOrEqual(MARGEM_EM_MODULOS);
      expect(n.y).toBeGreaterThanOrEqual(MARGEM_EM_MODULOS);
      expect(n.x + n.largura).toBeLessThanOrEqual(MARGEM_EM_MODULOS + qr.modulos);
      expect(n.y).toBeLessThan(MARGEM_EM_MODULOS + qr.modulos);
    }
  });

  it("o caminho do SVG reproduz a matriz módulo a módulo", () => {
    const qr = desenharQr(enderecoDaMesa("https://cardapio.vieiras.com.br", TOKEN));
    const pintado = qr.matriz.map((linha) => linha.map(() => false));
    for (const m of qr.caminho.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
      const x = Number(m[1]) - MARGEM_EM_MODULOS;
      const y = Number(m[2]) - MARGEM_EM_MODULOS;
      for (let i = 0; i < Number(m[3]); i += 1) pintado[y][x + i] = true;
    }
    expect(pintado).toEqual(qr.matriz);
  });

  it("recusa caracteres que não cabem num endereço", () => {
    expect(() => desenharQr("https://exemplo.com/m/café")).toThrow();
    expect(() => desenharQr("com espaço")).toThrow();
  });
});

describe("enderecoDaMesa", () => {
  it("tira a barra do fim da origem", () => {
    expect(enderecoDaMesa("https://exemplo.com.br/", "abc")).toBe("https://exemplo.com.br/m/abc");
  });
});

describe("medidasDoQr", () => {
  it("plaquinha A6: o símbolo tem 5 cm e o desenho com a margem cabe na largura de 10,5 cm", () => {
    for (const modulos of [25, 29, 33, 37, 45, 57]) {
      const m = medidasDoQr("a6", modulos);
      expect(m.simboloMm).toBe(50);
      expect(m.moduloMm * modulos).toBeCloseTo(50, 6);
      expect(m.caixaMm).toBeCloseTo(m.moduloMm * (modulos + 8), 6);
      expect(m.caixaMm).toBeLessThan(105 - 16); // sobra 8 mm de cada lado
      expect(m.moduloMm).toBeGreaterThanOrEqual(0.85); // módulo legível em qualquer versão
    }
  });

  it("etiqueta 7 x 7 cm: o desenho inteiro tem 5 cm e o símbolo fica entre 4 e 5 cm", () => {
    for (const modulos of [29, 33, 37]) {
      const m = medidasDoQr("etiqueta", modulos);
      expect(m.caixaMm).toBe(50);
      expect(m.simboloMm).toBeGreaterThanOrEqual(36);
      expect(m.simboloMm).toBeLessThan(50);
    }
    expect(medidasDoQr("etiqueta", 33).simboloMm).toBeGreaterThanOrEqual(40);
  });
});

describe("o gerador de QR fica só no servidor", () => {
  it("nenhum arquivo de navegador importa lib/gestao/qr nem a biblioteca qrcode-generator", () => {
    const raiz = path.resolve(__dirname, "../..");
    const arquivos: string[] = [];
    const varrer = (pasta: string) => {
      for (const item of readdirSync(pasta, { withFileTypes: true })) {
        const caminho = path.join(pasta, item.name);
        if (item.isDirectory()) varrer(caminho);
        else if (/\.tsx?$/.test(item.name) && !/\.test\./.test(item.name)) arquivos.push(caminho);
      }
    };
    varrer(raiz);
    const donos: string[] = [];
    for (const arquivo of arquivos) {
      const texto = readFileSync(arquivo, "utf8");
      const ehCliente = /^\s*["']use client["']/m.test(texto.slice(0, 200));
      if (ehCliente && /lib\/gestao\/qr["']|qrcode-generator/.test(texto)) donos.push(arquivo);
    }
    expect(donos).toEqual([]);
  });
});
