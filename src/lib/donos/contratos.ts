import { z } from "zod";

/**
 * Contratos das funções de banco da equipe e das configurações (migração 20261120110000). Todas devolvem
 * jsonb: `{ ok: true, ... }` ou `{ ok: false, code }`. Mesmo padrão de src/lib/gestao/contratos.ts: o que
 * fugir destes schemas é erro INTERNO (servico.ts), nunca algo que a tela mostre. Sem "strict": campo a
 * mais que o banco passe a devolver não quebra a tela.
 *
 * Os limites de negócio ficam no banco, que é quem manda; as constantes abaixo só os espelham para a
 * tela mostrar contador e para o servidor recusar cedo (antes de criar uma conta no Auth, por exemplo).
 */

const uuid = z.guid();

export const LIMITES_DONOS = {
  nome: 60,
  nomeDoBar: 60,
  /** "Atenção" e "atrasado", em minutos (no banco, em segundos). */
  atencaoMinMin: 1,
  atencaoMaxMin: 60,
  atrasoMinMin: 1,
  atrasoMaxMin: 120,
  /** Virada do dia de operação: de 00:00 a 12:00. */
  viradaMaxHora: 12,
} as const;

export const CODIGOS_RECUSA_DONOS = [
  "sem_permissao",
  "somente_dono",
  "parametros_ausentes",
  "nao_encontrado",
  "nome_vazio",
  "nome_longo",
  "papel_invalido",
  "usuario_invalido",
  "ultimo_dono",
  "proprio_papel",
  "proprio_status",
  "virada_invalida",
  "atencao_invalida",
  "atraso_invalido",
  "atraso_menor_que_atencao",
  "area_invalida",
  "duracao_invalida",
] as const;
export type CodigoRecusaDonos = (typeof CODIGOS_RECUSA_DONOS)[number];

export const recusaSchema = z.object({
  ok: z.literal(false),
  code: z.enum(CODIGOS_RECUSA_DONOS),
});
export type RecusaDonos = z.infer<typeof recusaSchema>;

function resultado<S extends z.ZodType>(sucesso: S) {
  return z.union([sucesso, recusaSchema]);
}

export const PAPEIS = ["owner", "staff"] as const;
export type Papel = (typeof PAPEIS)[number];

export const membroSchema = z.object({
  id: uuid,
  full_name: z.string(),
  email: z.string().nullable(),
  role: z.enum(PAPEIS),
  active: z.boolean(),
  is_me: z.boolean(),
});
export type MembroDaEquipe = z.infer<typeof membroSchema>;

export const listTeamResultSchema = resultado(
  z.object({ ok: z.literal(true), members: z.array(membroSchema) }),
);
export const getTeamMemberResultSchema = resultado(
  z.object({ ok: z.literal(true), id: uuid, full_name: z.string(), active: z.boolean() }),
);
export const createTeamMemberResultSchema = resultado(
  z.object({ ok: z.literal(true), id: uuid, full_name: z.string(), role: z.enum(PAPEIS) }),
);
export const changeTeamMemberResultSchema = resultado(
  z.object({
    ok: z.literal(true),
    changed: z.boolean(),
    id: uuid,
    full_name: z.string(),
    role: z.enum(PAPEIS),
    active: z.boolean(),
  }),
);
export const updateSettingsResultSchema = resultado(
  z.object({
    ok: z.literal(true),
    changed: z.boolean(),
    name: z.string(),
    business_day_cutoff: z.string(),
    warn_after_s: z.number().int(),
    late_after_s: z.number().int(),
    simple_mode: z.boolean(),
  }),
);

export const DELEGATION_AREAS = ["menu", "tables_qr"] as const;
export type DelegationArea = (typeof DELEGATION_AREAS)[number];

export const setStaffDelegationResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    changed: z.boolean(),
    area: z.enum(DELEGATION_AREAS),
    enabled: z.boolean(),
    access_until: z.string().min(1).nullable(),
  }),
  z.object({
    ok: z.literal(false),
    code: z.enum([
      "sem_permissao",
      "somente_dono",
      "parametros_ausentes",
      "area_invalida",
      "duracao_invalida",
    ]),
  }),
]);

export type ListTeamResult = z.infer<typeof listTeamResultSchema>;
export type ChangeTeamMemberResult = z.infer<typeof changeTeamMemberResultSchema>;
export type UpdateSettingsResult = z.infer<typeof updateSettingsResultSchema>;
export type SetStaffDelegationResult = z.infer<typeof setStaffDelegationResultSchema>;
