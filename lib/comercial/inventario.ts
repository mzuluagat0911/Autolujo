// Lo que se puede ofrecer: carros en estado por entregar.
// La ficha con fotos llega cuando definan los criterios. Hasta entonces no se manda foto.

import { createServerSupabase } from "@/lib/supabase/server";

type ContratoMini = { estado: string; letra_diaria: number | null; fecha_inicio: string | null };

function letraDe(contratos: ContratoMini[]): number | null {
  const activo = contratos.find((c) => c.estado === "activo" && c.letra_diaria != null);
  if (activo?.letra_diaria != null) return Number(activo.letra_diaria);
  const ordenados = [...contratos].sort((a, b) => (b.fecha_inicio ?? "").localeCompare(a.fecha_inicio ?? ""));
  const letra = ordenados.find((c) => c.letra_diaria != null)?.letra_diaria;
  return letra == null ? null : Number(letra);
}

let inventarioMemo: { at: number; texto: string } | null = null;
const INVENTARIO_TTL_MS = 90_000;

export async function textoInventario(): Promise<string> {
  if (inventarioMemo && Date.now() - inventarioMemo.at < INVENTARIO_TTL_MS) {
    return inventarioMemo.texto;
  }
  const sb = createServerSupabase();
  const { data, error } = await sb
    .from("vehiculos")
    .select("numero, marca, modelo, anio, contratos(estado, letra_diaria, fecha_inicio)")
    .eq("estado", "por_entregar")
    .order("numero");
  if (error) return "DISPONIBLES: no pude leer el inventario. No inventes carros.";
  const filas = (data ?? []) as {
    numero: string;
    marca: string | null;
    modelo: string | null;
    anio: number | null;
    contratos: ContratoMini[] | null;
  }[];
  const texto = filas.length === 0
    ? "DISPONIBLES: no hay una lista para nombrar. No inventes un carro y NUNCA digas que no tenemos carros ni que no hay carros por entregar. Di que el carro depende de disponibilidad y que en la visita confirman el modelo y el año. Los carros llegan todos los días."
    : [
      "DISPONIBLES (referencia interna; NO digas que ese carro ya está en la sede ni que lo tenemos apartado):",
      ...filas.map((v) => {
        const nombre = [v.marca, v.modelo].filter(Boolean).join(" ") || "sedán";
        const anio = v.anio ?? "año por confirmar";
        const letra = letraDe(v.contratos ?? []);
        const precio = letra != null ? `letra $${Math.round(letra)}` : "letra según el carro, entre $25 y $35";
        return `- ${v.numero}: ${nombre} ${anio}, ${precio}`;
      }),
      "Da los valores. El vehículo depende de disponibilidad y se confirma en la visita. Los carros llegan todos los días.",
      "Si preguntan por otro modelo, no digas que no lo tenemos. Di que manejamos Hyundai Grand i10 y Kia Soluto, según disponibilidad, y que en la visita le confirman el carro.",
      "Todavía no hay fotos cargadas. No prometas ni describas una foto.",
    ].join("\n");
  inventarioMemo = { at: Date.now(), texto };
  return texto;
}
