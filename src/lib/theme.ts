/**
 * Escolha manual de tema (para o painel do balcão; o cardápio do cliente não usa isto).
 *
 * "system" remove o atributo e deixa valer prefers-color-scheme.
 * "light" e "dark" gravam data-theme no <html>, que sobrepõe o sistema (veja src/styles/tokens.css).
 */
export type ThemeChoice = "system" | "light" | "dark";

export const THEME_CHOICES: readonly ThemeChoice[] = ["system", "light", "dark"];

/** Parte mínima do <html> de que precisamos (facilita testar sem DOM). */
export type ThemeRoot = {
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
};

export function applyTheme(choice: ThemeChoice, root: ThemeRoot): void {
  if (choice === "system") {
    root.removeAttribute("data-theme");
  } else {
    root.setAttribute("data-theme", choice);
  }
}

// ---------------------------------------------------------------------------------------
// Tema do painel do balcão: lembrado entre visitas (localStorage) e aplicado antes da primeira
// pintura, para a tela não piscar do claro para o escuro.
// ---------------------------------------------------------------------------------------

/** Chave do tema escolhido no painel. Só "light" e "dark" são gravados ("system" apaga a escolha). */
export const THEME_STORAGE_KEY = "vqr-tema";

/** O pedaço do localStorage de que precisamos (facilita testar e tratar falhas). */
export type ThemeStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Tema guardado; qualquer valor estranho, ausente ou um armazenamento que falha vira "system". */
export function readStoredTheme(storage: Pick<Storage, "getItem"> | null | undefined): ThemeChoice {
  try {
    const value = storage?.getItem(THEME_STORAGE_KEY);
    return value === "light" || value === "dark" ? value : "system";
  } catch {
    return "system";
  }
}

/** Guarda a escolha. Devolve false se o navegador não deixou (modo privado, dados bloqueados). */
export function storeTheme(storage: ThemeStorage | null | undefined, choice: ThemeChoice): boolean {
  try {
    if (!storage) return false;
    if (choice === "system") storage.removeItem(THEME_STORAGE_KEY);
    else storage.setItem(THEME_STORAGE_KEY, choice);
    return true;
  } catch {
    return false;
  }
}

/**
 * Script que roda antes da primeira pintura (`next/script` com `beforeInteractive` no layout raiz):
 * lê a escolha e grava data-theme no <html>. Só vale nas áreas da equipe (/balcao e /dono): o
 * cardápio do cliente nunca recebe o atributo e segue sempre o tema do aparelho, mesmo num celular
 * onde a equipe já escolheu um tema. Tudo dentro de try/catch: se o armazenamento falhar, vale o
 * sistema.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var p=location.pathname.split("/")[1];if(p!=="balcao"&&p!=="dono")return;var t=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});if(t==="light"||t==="dark"){document.documentElement.setAttribute("data-theme",t)}}catch(e){}})();`;
