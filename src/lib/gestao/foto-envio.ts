import { BUCKET_DE_FOTOS, caminhosDaFoto, FOTO, type CaminhosDaFoto } from "./foto";
import { MENSAGENS_GESTAO } from "./mensagens";

/**
 * O envio dos dois arquivos da foto ao Storage, direto do navegador do funcionário e com a SESSÃO dele
 * (as policies de storage.objects decidem quem pode). Só o envio e a limpeza; quem grava a foto na
 * bebida é a Server Action `definirFotoDaBebidaAction`, depois. O cliente entra por parâmetro
 * (estrutural), para testar sem rede.
 */

type ErroDoStorage = { message: string; statusCode?: string | number; status?: number };

export type ClienteDeStorage = {
  storage: {
    from(bucket: string): {
      upload(
        caminho: string,
        corpo: Blob,
        opcoes: { contentType: string; cacheControl: string; upsert: boolean },
      ): Promise<{ error: ErroDoStorage | null }>;
      remove(caminhos: string[]): Promise<{ error: ErroDoStorage | null }>;
    };
  };
};

export type ResultadoDoEnvio =
  { ok: true; caminhos: CaminhosDaFoto } | { ok: false; mensagem: string };

/** Frase simples para o erro do Storage (nunca o texto técnico). */
export function mensagemDoErroDeEnvio(erro: ErroDoStorage): string {
  const codigo = Number(erro.statusCode ?? erro.status);
  if (codigo === 413) return MENSAGENS_GESTAO.fotoMuitoGrande;
  if (codigo === 401 || codigo === 403) return MENSAGENS_GESTAO.semPermissao;
  return MENSAGENS_GESTAO.fotoFalhaEnvio;
}

export async function enviarFotoAoStorage(
  cliente: ClienteDeStorage,
  restauranteId: string,
  bebidaId: string,
  foto: { miniatura: Blob; cheia: Blob },
): Promise<ResultadoDoEnvio> {
  const balde = cliente.storage.from(BUCKET_DE_FOTOS);
  const caminhos = caminhosDaFoto(restauranteId, bebidaId);
  const opcoes = {
    contentType: FOTO.tipo,
    cacheControl: String(FOTO.cacheControlSegundos),
    upsert: false,
  };

  try {
    const a = await balde.upload(caminhos.miniatura, foto.miniatura, opcoes);
    if (a.error) return { ok: false, mensagem: mensagemDoErroDeEnvio(a.error) };

    const b = await balde.upload(caminhos.cheia, foto.cheia, opcoes);
    if (b.error) {
      await apagarEnviados(cliente, [caminhos.miniatura]); // não deixa a metade solta
      return { ok: false, mensagem: mensagemDoErroDeEnvio(b.error) };
    }
    return { ok: true, caminhos };
  } catch {
    // Rede caiu no meio: o que já subiu não vale nada sem a outra metade.
    await apagarEnviados(cliente, [caminhos.miniatura, caminhos.cheia]);
    return { ok: false, mensagem: MENSAGENS_GESTAO.fotoFalhaEnvio };
  }
}

/** "No que der": a foto nova não foi gravada na bebida, então os arquivos enviados ficam sobrando. */
export async function apagarEnviados(cliente: ClienteDeStorage, caminhos: string[]): Promise<void> {
  try {
    await cliente.storage.from(BUCKET_DE_FOTOS).remove(caminhos);
  } catch {
    // Arquivo solto custa quase nada; a tela não precisa saber.
  }
}
