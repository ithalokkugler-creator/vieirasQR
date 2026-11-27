import { expect, type Page } from "@playwright/test";

/** Ajudantes de qualidade compartilhados pelas suítes de tela (larguras e contraste). */

export async function semRolagemHorizontal(page: Page) {
  const medidas = await page.evaluate(() => ({
    largura: document.documentElement.clientWidth,
    conteudo: document.documentElement.scrollWidth,
    corpo: document.body.scrollWidth,
  }));
  expect(
    medidas.conteudo,
    `conteúdo ${medidas.conteudo} > janela ${medidas.largura}`,
  ).toBeLessThanOrEqual(medidas.largura);
  expect(medidas.corpo).toBeLessThanOrEqual(medidas.largura);
}

type Falha = { texto: string; razao: number; cor: string; fundo: string };

/**
 * Procura texto "invisível": todo texto visível precisa de contraste mínimo de 4,5:1 com o fundo
 * que de fato aparece atrás dele (compõe as camadas de fundo, de dentro para fora).
 */
export async function textosSemContraste(page: Page): Promise<Falha[]> {
  return page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const rgba = (css: string): [number, number, number, number] => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "#000";
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2], d[3] / 255];
    };
    const over = (top: number[], bottom: number[]) => {
      const a = top[3] + bottom[3] * (1 - top[3]);
      const mix = (i: number) =>
        (top[i] * top[3] + bottom[i] * bottom[3] * (1 - top[3])) / (a || 1);
      return [mix(0), mix(1), mix(2), a];
    };
    const luminancia = (c: number[]) => {
      const f = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
    };
    const fundoDe = (el: Element) => {
      const camadas: number[][] = [];
      for (let n: Element | null = el; n; n = n.parentElement) {
        const c = rgba(getComputedStyle(n).backgroundColor);
        if (c[3] > 0) camadas.push(c);
        if (c[3] === 1) break;
      }
      let fundo: number[] = rgba(getComputedStyle(document.body).backgroundColor);
      if (fundo[3] < 1) fundo = over(fundo, [255, 255, 255, 1]);
      for (const camada of camadas.reverse()) fundo = over(camada, fundo);
      return fundo;
    };

    const falhas: { texto: string; razao: number; cor: string; fundo: string }[] = [];
    for (const el of document.body.querySelectorAll("*")) {
      const temTexto = [...el.childNodes].some(
        (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "",
      );
      if (!temTexto) continue;
      const estilo = getComputedStyle(el);
      const caixa = el.getBoundingClientRect();
      if (caixa.width < 2 || caixa.height < 2) continue; // sr-only
      if (estilo.visibility === "hidden" || estilo.display === "none") continue;
      if ((el as HTMLButtonElement).disabled) continue; // desabilitado não precisa de contraste (WCAG)
      let oculto = false;
      for (let n: Element | null = el; n; n = n.parentElement) {
        if (getComputedStyle(n).opacity === "0" || n.getAttribute("aria-hidden") === "true")
          oculto = true;
      }
      if (oculto) continue;

      const fundo = fundoDe(el);
      const cor = over(rgba(estilo.color), fundo);
      const l1 = luminancia(cor);
      const l2 = luminancia(fundo);
      const razao = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      if (razao < 4.5) {
        falhas.push({
          texto: (el.textContent ?? "").trim().slice(0, 40),
          razao: Math.round(razao * 100) / 100,
          cor: estilo.color,
          fundo: `rgb(${fundo.slice(0, 3).map(Math.round).join(",")})`,
        });
      }
    }
    return falhas;
  });
}
