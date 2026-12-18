// Letras del informe: entra todo carro de la flota, no solo el que está activo hoy.

export type ContratoLetra = {
  estado: string;
  fecha_inicio: string | null;
  letra_diaria: number | null;
};

/**
 * Letra con la que el carro entra al cuadro.
 * Si el contrato sigue activo, esa letra. Si ya no, la del último contrato.
 * Sin contrato, 0: el carro cuenta igual.
 */
export function letraInformeDeCarro(contratos: ContratoLetra[] | null | undefined): number {
  const lista = contratos ?? [];
  const activo = lista.find((c) => c.estado === "activo");
  const viva = Number(activo?.letra_diaria) || 0;
  if (viva > 0) return viva;
  const ultima = [...lista].sort((a, b) =>
    String(b.fecha_inicio ?? "").localeCompare(String(a.fecha_inicio ?? "")),
  )[0];
  return Number(ultima?.letra_diaria) || 0;
}
