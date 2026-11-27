/**
 * De onde vem o endereço que vai dentro do QR code (seção 14.2: domínio PRÓPRIO, para o QR impresso
 * continuar valendo se a hospedagem mudar). A variável `NEXT_PUBLIC_SITE_URL` guarda o endereço do
 * site (por exemplo `https://cardapio.vieiras.com.br`). Sem ela (computador local, prévia), vale a
 * origem da página que o dono está vendo, e a tela de impressão mostra um aviso bem visível.
 */

export type OrigemDoSite = {
  /** Endereço sem barra no fim, por exemplo `https://cardapio.vieiras.com.br`. */
  origem: string;
  /** Veio de `NEXT_PUBLIC_SITE_URL` (e é um endereço válido)? */
  configurada: boolean;
  /** Frase de atenção para a tela de impressão; nulo quando está tudo certo. */
  aviso: string | null;
};

/** Endereço que só funciona neste computador ou na rede de casa (localhost, 127.x, 192.168.x...). */
export function ehEnderecoLocal(origem: string): boolean {
  let host: string;
  try {
    host = new URL(origem).hostname.toLowerCase();
  } catch {
    return false;
  }
  host = host.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host === "::1" || host.endsWith(".localhost")) return true;
  if (host.endsWith(".local") || host.endsWith(".test") || host.endsWith(".internal")) return true;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4) return false;
  const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
  return (
    a === 127 ||
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254)
  );
}

function origemValida(valor: string | undefined): string | null {
  const texto = valor?.trim();
  if (!texto) return null;
  try {
    const url = new URL(texto);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

const FRASE_DOMINIO = "Antes de imprimir para o salão, configure o domínio próprio.";

export function resolverOrigemDoSite(entrada: {
  /** Valor de `NEXT_PUBLIC_SITE_URL` (pode faltar). */
  siteUrl: string | undefined;
  /** Origem da página atual (`https://host`), como o servidor a enxerga. */
  origemAtual: string;
}): OrigemDoSite {
  const configurada = origemValida(entrada.siteUrl);

  if (!configurada) {
    const origem = entrada.origemAtual.replace(/\/+$/, "");
    return {
      origem,
      configurada: false,
      aviso: ehEnderecoLocal(origem)
        ? `Atenção: este QR aponta para ${origem}, que só funciona neste computador. ${FRASE_DOMINIO}`
        : `Atenção: este QR aponta para ${origem}, o endereço desta página, porque o domínio próprio ainda não foi configurado (variável NEXT_PUBLIC_SITE_URL). ${FRASE_DOMINIO}`,
    };
  }

  if (ehEnderecoLocal(configurada)) {
    return {
      origem: configurada,
      configurada: true,
      aviso: `Atenção: este QR aponta para ${configurada}, que só funciona neste computador. ${FRASE_DOMINIO}`,
    };
  }
  if (new URL(configurada).hostname.endsWith(".vercel.app")) {
    return {
      origem: configurada,
      configurada: true,
      aviso: `Atenção: este QR aponta para ${configurada}, um endereço provisório da hospedagem. Se ela mudar, o QR impresso para de funcionar. Use o domínio próprio.`,
    };
  }
  if (configurada.startsWith("http://")) {
    return {
      origem: configurada,
      configurada: true,
      aviso: `Atenção: este QR aponta para ${configurada}, que não usa https. Use o endereço com https.`,
    };
  }
  return { origem: configurada, configurada: true, aviso: null };
}

/** A origem da página atual a partir dos cabeçalhos da requisição (atrás de proxy, vale o repassado). */
export function origemDosCabecalhos(cabecalhos: { get(nome: string): string | null }): string {
  const host = (cabecalhos.get("x-forwarded-host") ?? cabecalhos.get("host") ?? "localhost")
    .split(",")[0]
    .trim();
  const repassado = cabecalhos.get("x-forwarded-proto")?.split(",")[0].trim();
  const protocolo =
    repassado === "http" || repassado === "https"
      ? repassado
      : ehEnderecoLocal(`http://${host}`)
        ? "http"
        : "https";
  return `${protocolo}://${host}`;
}
