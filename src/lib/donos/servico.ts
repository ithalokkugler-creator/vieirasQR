import type { SupabaseClient } from "@supabase/supabase-js";
import type { z } from "zod";
import type { Database } from "@/lib/database.types";
import {
  changeTeamMemberResultSchema,
  createTeamMemberResultSchema,
  getTeamMemberResultSchema,
  listTeamResultSchema,
  setStaffDelegationResultSchema,
  updateSettingsResultSchema,
  type DelegationArea,
  type Papel,
} from "./contratos";

/**
 * Cliente das funções de banco da equipe e das configurações. Cada método chama UMA função (RPC) COM A
 * SESSÃO DO DONO (cliente do usuário, nunca a chave secret: a auditoria grava quem fez e `service_role`
 * nem tem permissão de executá-las) e devolve o resultado já validado pelo contrato. Mesmo desenho de
 * src/lib/gestao/servico.ts: recusa de negócio volta como valor; qualquer outra coisa (erro do banco,
 * rede, resposta fora do contrato) lança DonosInternalError depois de registrar o detalhe no log (sem
 * dado de ninguém: nada de e-mail nem senha).
 */

export type DonosRpcName =
  | "list_team"
  | "get_team_member"
  | "create_team_member"
  | "set_team_member_role"
  | "set_team_member_active"
  | "update_restaurant_settings"
  | "set_staff_delegation";

export type DonosRpcCall = (
  fn: DonosRpcName,
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: { message: string; code?: string } | null }>;

export class DonosInternalError extends Error {
  constructor(
    message: string,
    readonly fn: DonosRpcName,
  ) {
    super(message);
    this.name = "DonosInternalError";
  }
}

export type ConfiguracoesParaSalvar = {
  name: string;
  businessDayCutoff: string;
  warnAfterS: number;
  lateAfterS: number;
  simpleMode: boolean;
};

export function createDonosService(call: DonosRpcCall) {
  async function run<S extends z.ZodType>(
    fn: DonosRpcName,
    args: Record<string, unknown>,
    schema: S,
  ): Promise<z.output<S>> {
    let response: Awaited<ReturnType<DonosRpcCall>>;
    try {
      response = await call(fn, args);
    } catch (error) {
      console.error(`[donos] ${fn}: falha ao chamar o banco`, error);
      throw new DonosInternalError("falha ao chamar o banco", fn);
    }
    if (response.error) {
      console.error(
        `[donos] ${fn}: erro do banco (${response.error.code ?? "sem código"}): ${response.error.message}`,
      );
      throw new DonosInternalError("erro do banco", fn);
    }
    const parsed = schema.safeParse(response.data);
    if (!parsed.success) {
      const problems = parsed.error.issues.map((i) => `${i.path.join(".") || "(raiz)"}: ${i.code}`);
      console.error(`[donos] ${fn}: resposta fora do contrato (${problems.join("; ")})`);
      throw new DonosInternalError("resposta fora do contrato", fn);
    }
    return parsed.data;
  }

  return {
    listTeam: () => run("list_team", {}, listTeamResultSchema),
    getTeamMember: (id: string) => run("get_team_member", { p_id: id }, getTeamMemberResultSchema),
    createTeamMember: (userId: string, fullName: string, role: Papel) =>
      run(
        "create_team_member",
        { p_user_id: userId, p_full_name: fullName, p_role: role },
        createTeamMemberResultSchema,
      ),
    setTeamMemberRole: (id: string, role: Papel) =>
      run("set_team_member_role", { p_id: id, p_role: role }, changeTeamMemberResultSchema),
    setTeamMemberActive: (id: string, active: boolean) =>
      run("set_team_member_active", { p_id: id, p_active: active }, changeTeamMemberResultSchema),
    updateRestaurantSettings: (c: ConfiguracoesParaSalvar) =>
      run(
        "update_restaurant_settings",
        {
          p_name: c.name,
          p_business_day_cutoff: c.businessDayCutoff,
          p_warn_after_s: c.warnAfterS,
          p_late_after_s: c.lateAfterS,
          p_simple_mode: c.simpleMode,
        },
        updateSettingsResultSchema,
      ),
    setStaffDelegation: (
      area: DelegationArea,
      enabled: boolean,
      durationMinutes: 60 | 240 | null = null,
    ) =>
      run(
        "set_staff_delegation",
        {
          p_area: area,
          p_enabled: enabled,
          p_duration_minutes: enabled ? durationMinutes : null,
        },
        setStaffDelegationResultSchema,
      ),
  };
}

export type DonosService = ReturnType<typeof createDonosService>;

/** Liga o serviço a um cliente Supabase do USUÁRIO (servidor). */
export function rpcDoDono(client: SupabaseClient<Database>): DonosRpcCall {
  return async (fn, args) => {
    const { data, error } = await client.rpc(fn as never, args as never);
    return { data, error: error ? { message: error.message, code: error.code } : null };
  };
}
