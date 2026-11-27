import { describe, expect, it } from "vitest";
import {
  addUnits,
  buildOrderBody,
  checkAdd,
  clampNote,
  contentSignature,
  countDrinks,
  EMPTY_DRAFT,
  hasAlcohol,
  hasNoteChip,
  MAX_DISTINCT_DRINKS,
  MAX_QUANTITY,
  NOTE_CHIPS,
  NOTE_MAX_LENGTH,
  parseStoredDraft,
  quantityOf,
  reconcileDraft,
  removeLine,
  removeUnit,
  restoreLine,
  serializeDraft,
  soldOutLineIds,
  toggleNoteChip,
  totalCents,
  withNote,
  type Draft,
  type PricedProduct,
} from "./montagem";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [A, B, C] = [id(1), id(2), id(3)];

const catalog: Record<string, PricedProduct> = {
  [A]: { priceCents: 1400, soldOut: false, alcoholic: true },
  [B]: { priceCents: 750, soldOut: false, alcoholic: false },
  [C]: { priceCents: 1000, soldOut: true, alcoholic: true },
};

const draftOf = (...lines: [string, number][]): Draft => ({
  lines: lines.map(([productId, quantity]) => ({ productId, quantity })),
  note: "",
});

describe("adicionar e tirar unidades", () => {
  it("a primeira unidade cria a linha; as seguintes somam", () => {
    let draft = addUnits(EMPTY_DRAFT, A);
    expect(draft.lines).toEqual([{ productId: A, quantity: 1 }]);
    draft = addUnits(draft, A);
    draft = addUnits(draft, B);
    expect(draft.lines).toEqual([
      { productId: A, quantity: 2 },
      { productId: B, quantity: 1 },
    ]);
  });

  it("não muda o pedido original (imutável)", () => {
    const before = draftOf([A, 1]);
    addUnits(before, A);
    expect(before.lines).toEqual([{ productId: A, quantity: 1 }]);
  });

  it("tirar a última unidade tira a bebida (o cartão volta a '+ Adicionar')", () => {
    const draft = removeUnit(draftOf([A, 2], [B, 1]), B);
    expect(draft.lines).toEqual([{ productId: A, quantity: 2 }]);
    expect(quantityOf(draft, B)).toBe(0);
  });

  it("tirar de uma bebida que não está no pedido não faz nada", () => {
    const draft = draftOf([A, 1]);
    expect(removeUnit(draft, B)).toBe(draft);
  });
});

describe("limites: 1 a 20 unidades e até 15 bebidas diferentes", () => {
  it("20 é o teto por bebida: a 21ª unidade é recusada e o pedido não muda", () => {
    const full = draftOf([A, MAX_QUANTITY]);
    expect(checkAdd(full, A)).toBe("max_quantity");
    expect(addUnits(full, A)).toBe(full);
    expect(checkAdd(draftOf([A, 19]), A)).toBeNull();
    expect(addUnits(draftOf([A, 19]), A).lines[0].quantity).toBe(20);
  });

  it("somar várias de uma vez respeita o teto", () => {
    expect(checkAdd(draftOf([A, 18]), A, 3)).toBe("max_quantity");
    expect(addUnits(draftOf([A, 18]), A, 2).lines[0].quantity).toBe(20);
  });

  it("15 bebidas diferentes é o teto: a 16ª é recusada, mas as já presentes seguem somando", () => {
    const lines = Array.from({ length: MAX_DISTINCT_DRINKS }, (_, i): [string, number] => [
      id(100 + i),
      1,
    ]);
    const full = draftOf(...lines);
    expect(checkAdd(full, id(999))).toBe("max_distinct");
    expect(addUnits(full, id(999))).toBe(full);
    expect(checkAdd(full, id(100))).toBeNull();
    expect(addUnits(full, id(100)).lines).toHaveLength(MAX_DISTINCT_DRINKS);
  });

  it("quantidade inválida (0, negativa, fracionada) é ignorada", () => {
    const draft = draftOf([A, 1]);
    expect(addUnits(draft, A, 0)).toBe(draft);
    expect(addUnits(draft, A, -1)).toBe(draft);
    expect(addUnits(draft, A, 1.5)).toBe(draft);
  });
});

describe("remover e desfazer", () => {
  it("remover devolve o que saiu e a posição", () => {
    const { draft, removed } = removeLine(draftOf([A, 2], [B, 1], [C, 3]), B);
    expect(draft.lines.map((l) => l.productId)).toEqual([A, C]);
    expect(removed).toEqual({ line: { productId: B, quantity: 1 }, index: 1 });
  });

  it("desfazer põe a bebida de volta na mesma posição, com a mesma quantidade", () => {
    const original = draftOf([A, 2], [B, 5], [C, 3]);
    const { draft, removed } = removeLine(original, B);
    expect(restoreLine(draft, removed!)).toEqual(original);
  });

  it("desfazer depois de remover a última bebida", () => {
    const { draft, removed } = removeLine(draftOf([A, 4]), A);
    expect(draft.lines).toHaveLength(0);
    expect(restoreLine(draft, removed!).lines).toEqual([{ productId: A, quantity: 4 }]);
  });

  it("desfazer não duplica se a bebida já voltou por outro caminho", () => {
    const { draft, removed } = removeLine(draftOf([A, 2]), A);
    const again = addUnits(draft, A);
    expect(restoreLine(again, removed!)).toBe(again);
  });

  it("desfazer respeita o limite de 15 bebidas diferentes", () => {
    const { removed } = removeLine(draftOf([A, 1]), A);
    const full = draftOf(
      ...Array.from({ length: MAX_DISTINCT_DRINKS }, (_, i): [string, number] => [id(200 + i), 1]),
    );
    expect(restoreLine(full, removed!)).toBe(full);
  });

  it("remover o que não está no pedido não faz nada", () => {
    const draft = draftOf([A, 1]);
    expect(removeLine(draft, B)).toEqual({ draft, removed: null });
  });
});

describe("observação", () => {
  it("corta em 140 caracteres e tira quebras de linha", () => {
    expect(clampNote("a".repeat(200))).toHaveLength(NOTE_MAX_LENGTH);
    expect(clampNote("sem gelo\ncom limão")).toBe("sem gelo com limão");
  });

  it("conta por caractere, como o banco (um emoji conta 1)", () => {
    const text = "😀".repeat(140);
    expect(Array.from(clampNote(text))).toHaveLength(140);
    expect(Array.from(clampNote(text + "😀"))).toHaveLength(140);
  });

  it("withNote devolve o mesmo pedido quando nada muda", () => {
    const draft = withNote(EMPTY_DRAFT, "sem gelo");
    expect(draft.note).toBe("sem gelo");
    expect(withNote(draft, "sem gelo")).toBe(draft);
  });
});

describe("chips de observação", () => {
  it("expõe os 4 chips padrão", () => {
    expect(NOTE_CHIPS).toEqual(["Sem gelo", "Com limão", "Copo extra", "Bem gelado"]);
  });

  it("hasNoteChip detecta o chip por item separado por vírgula (case-insensitive/trimado)", () => {
    expect(hasNoteChip("", "Sem gelo")).toBe(false);
    expect(hasNoteChip("Sem gelo", "Sem gelo")).toBe(true);
    expect(hasNoteChip("  sem gelo , Com limão ", "Sem gelo")).toBe(true);
    expect(hasNoteChip("sem gelo, copo extra", "COM LIMÃO")).toBe(false);
    expect(hasNoteChip("Sem gelo extra", "Sem gelo")).toBe(false);
    expect(hasNoteChip("Sem gelo", "   ")).toBe(false);
  });

  it("toggleNoteChip adiciona e remove preservando os demais itens e normalizando espaços/vírgulas", () => {
    let note = toggleNoteChip("", "Sem gelo");
    expect(note).toBe("Sem gelo");

    note = toggleNoteChip(note, "Com limão");
    expect(note).toBe("Sem gelo, Com limão");

    note = toggleNoteChip("  sem gelo , ,  tirar canudo , ", "Sem gelo");
    expect(note).toBe("tirar canudo");

    expect(toggleNoteChip("sem gelo, Sem gelo", "Sem gelo")).toBe("");
    expect(toggleNoteChip("sem gelo,", "Copo extra")).toBe("sem gelo, Copo extra");
  });

  it("toggleNoteChip respeita o limite de 140 caracteres (clampNote)", () => {
    const base = "a".repeat(136);
    const updated = toggleNoteChip(base, "Sem gelo");
    expect(Array.from(updated).length).toBe(NOTE_MAX_LENGTH);

    const emojis = "😀".repeat(138);
    expect(Array.from(toggleNoteChip(emojis, "Sem gelo")).length).toBe(NOTE_MAX_LENGTH);

    expect(toggleNoteChip("sem gelo\n, bem gelado", "Sem gelo")).toBe("bem gelado");
  });
});

describe("reconciliação com o cardápio atual", () => {
  it("tira as bebidas que saíram do cardápio e devolve quais foram", () => {
    const gone = id(50);
    const result = reconcileDraft(draftOf([A, 1], [gone, 2], [B, 3]), catalog);
    expect(result.removedIds).toEqual([gone]);
    expect(result.draft.lines.map((l) => l.productId)).toEqual([A, B]);
  });

  it("não mexe quando tudo continua no cardápio (mesmo objeto)", () => {
    const draft = draftOf([A, 1], [B, 3]);
    const result = reconcileDraft(draft, catalog);
    expect(result.draft).toBe(draft);
    expect(result.removedIds).toEqual([]);
  });

  it("esgotadas ficam no pedido (a tela as marca) e não entram na conta", () => {
    const draft = draftOf([A, 2], [C, 3]);
    expect(reconcileDraft(draft, catalog).draft).toBe(draft);
    expect(soldOutLineIds(draft, catalog)).toEqual([C]);
    expect(countDrinks(draft, catalog)).toBe(2);
    expect(totalCents(draft, catalog)).toBe(2800);
  });

  it("o total usa SEMPRE o preço atual do cardápio, nunca um guardado", () => {
    const draft = draftOf([A, 2], [B, 1]);
    expect(totalCents(draft, catalog)).toBe(2 * 1400 + 750);
    const repriced = { ...catalog, [A]: { ...catalog[A], priceCents: 1500 } };
    expect(totalCents(draft, repriced)).toBe(2 * 1500 + 750);
  });

  it("sabe se há bebida alcoólica no pedido", () => {
    expect(hasAlcohol(draftOf([A, 1]), catalog)).toBe(true);
    expect(hasAlcohol(draftOf([B, 1]), catalog)).toBe(false);
  });
});

describe("assinatura do conteúdo (chave de envio)", () => {
  it("é a mesma para o mesmo conteúdo, em qualquer ordem", () => {
    expect(contentSignature(draftOf([A, 2], [B, 1]))).toBe(
      contentSignature(draftOf([B, 1], [A, 2])),
    );
  });

  it("muda com bebida, quantidade ou observação, mas não com espaços nas pontas da observação", () => {
    const base = draftOf([A, 2]);
    expect(contentSignature(draftOf([A, 3]))).not.toBe(contentSignature(base));
    expect(contentSignature(draftOf([A, 2], [B, 1]))).not.toBe(contentSignature(base));
    expect(contentSignature(withNote(base, "sem gelo"))).not.toBe(contentSignature(base));
    expect(contentSignature(withNote(base, " sem gelo "))).toBe(
      contentSignature(withNote(base, "sem gelo")),
    );
  });
});

describe("o que está guardado no aparelho", () => {
  it("vai e volta sem perder nada", () => {
    const draft = withNote(draftOf([A, 2], [B, 1]), "sem gelo");
    const key = { id: id(77), sig: contentSignature(draft) };
    expect(parseStoredDraft(serializeDraft(draft, key))).toEqual({ draft, key });
  });

  it("texto quebrado, vazio ou de outra versão vira pedido vazio", () => {
    for (const raw of [null, undefined, "", "não é json", "[]", "null", '{"v":2,"lines":[]}']) {
      expect(parseStoredDraft(raw).draft).toBe(EMPTY_DRAFT);
    }
  });

  it("descarta linhas ruins, repetidas e acima do limite, e ajusta quantidades", () => {
    const raw = JSON.stringify({
      v: 1,
      lines: [
        { p: A, q: 3 },
        { p: A, q: 9 }, // repetida
        { p: "não-uuid", q: 1 },
        { p: B, q: 0 },
        { p: B, q: 99 }, // acima do teto: vira 20
        { p: 5, q: 1 },
        null,
        { p: C, q: "2" },
      ],
      note: "x".repeat(300),
      key: { id: "ruim", sig: "s" },
    });
    const { draft, key } = parseStoredDraft(raw);
    expect(draft.lines).toEqual([
      { productId: A, quantity: 3 },
      { productId: B, quantity: 20 },
    ]);
    expect(draft.note).toHaveLength(NOTE_MAX_LENGTH);
    expect(key).toBeNull();
  });

  it("não aceita mais de 15 bebidas diferentes", () => {
    const lines = Array.from({ length: 30 }, (_, i) => ({ p: id(300 + i), q: 1 }));
    expect(parseStoredDraft(JSON.stringify({ v: 1, lines, note: "" })).draft.lines).toHaveLength(
      15,
    );
  });
});

describe("corpo do POST /api/pedidos", () => {
  const draft = withNote(draftOf([A, 2], [B, 1]), "  sem gelo  ");
  const build = (d: Draft) =>
    buildOrderBody({ token: "AbCdEfGh2345", clientId: id(8), idempotencyKey: id(9), draft: d });

  it("leva só token, aparelho, chave, ids e quantidades, e a observação sem espaços nas pontas", () => {
    expect(build(draft)).toEqual({
      token: "AbCdEfGh2345",
      client_id: id(8),
      idempotency_key: id(9),
      items: [
        { product_id: A, quantity: 2 },
        { product_id: B, quantity: 1 },
      ],
      note: "sem gelo",
    });
  });

  it("NUNCA leva preço, nome nem total", () => {
    const body = build(draft);
    const text = JSON.stringify(body).toLowerCase();
    for (const forbidden of ["price", "preco", "preço", "total", "cents", "name", "nome"]) {
      expect(text).not.toContain(forbidden);
    }
    for (const item of body.items) {
      expect(Object.keys(item).sort()).toEqual(["product_id", "quantity"]);
    }
  });

  it("observação vazia vai como nulo", () => {
    expect(build(draftOf([A, 1])).note).toBeNull();
    expect(build(withNote(draftOf([A, 1]), "   ")).note).toBeNull();
  });
});
