// Lo mismo que muestra Operaciones: mantenimiento por km, kit, licencias y revisado.
// Sin el contacto del cliente.

import {
  evaluarKitTiempo,
  kitTiempoKm,
  licenciasSemaforo,
  mantenimientoKm,
  revisadoSemaforo,
} from "@/lib/operaciones/alertas";
import { avanceGpsDesde, evaluarMarcaInforme } from "@/lib/operaciones/km-servicio";
import { siglaEmpresa } from "@/lib/cartera/empresa";
import { createServerSupabase } from "@/lib/supabase/server";
import { pistaDeCarro } from "./cobro";

export type TipoAlerta = "mantenimiento" | "kit" | "licencias" | "revisado";

const TOPE = 40;

async function kitDeCarro(carro: string) {
  const pista = pistaDeCarro(carro);
  const sb = createServerSupabase();
  const { data, error } = await sb
    .from("vehiculos")
    .select("id, numero, km_actual, empresa:empresas(codigo)")
    .in("numero", pista.numeros);
  if (error) return { error: "No pude buscar el carro." };
  const vehs = ((data ?? []) as unknown as { id: string; numero: string; km_actual: number | null; empresa: { codigo: string } | null }[])
    .filter((v) => !pista.empresa || v.empresa?.codigo?.toUpperCase() === pista.empresa);
  if (vehs.length === 0) return { error: `No encontré el carro ${carro}.` };
  const ids = vehs.map((v) => v.id);
  const [{ data: marcas }, { data: fotos }] = await Promise.all([
    sb.from("vehiculo_eventos").select("vehiculo_id, km").eq("origen", "informe").eq("titulo", "Próximo kit").in("vehiculo_id", ids),
    sb.from("vehiculo_eventos").select("vehiculo_id, fecha, km").eq("origen", "informe").eq("titulo", "Tablero informe").in("vehiculo_id", ids),
  ]);
  const marcaDe = new Map((marcas ?? []).map((r) => [String((r as { vehiculo_id: string }).vehiculo_id), Number((r as { km: number }).km)]));
  const fotoDe = new Map(
    (fotos ?? []).map((r) => [String((r as { vehiculo_id: string }).vehiculo_id), r as { fecha: string; km: number }]),
  );
  const carros = [];
  for (const v of vehs) {
    const etiqueta = `${siglaEmpresa(v.empresa?.codigo ?? null)} ${v.numero}`.trim();
    if (v.km_actual == null) {
      carros.push({ carro: etiqueta, error: "Sin km del odómetro." });
      continue;
    }
    let km = Math.round(Number(v.km_actual));
    const foto = fotoDe.get(v.id);
    if (foto && Math.abs(Number(foto.km) - km) <= 1) {
      const { data: gps } = await sb
        .from("gps_dias")
        .select("fecha, odometro_fin")
        .eq("vehiculo_id", v.id)
        .gte("fecha", foto.fecha);
      const lecturas = ((gps ?? []) as { fecha: string; odometro_fin: number | null }[])
        .filter((g) => Number(g.odometro_fin) > 0)
        .map((g) => ({ fecha: g.fecha, odometro: Number(g.odometro_fin) }));
      km += avanceGpsDesde(lecturas, foto.fecha);
    }
    const marca = marcaDe.get(v.id);
    const delInforme = marca != null ? evaluarMarcaInforme(km, marca) : null;
    carros.push({
      carro: etiqueta,
      kmActual: km,
      kit: delInforme && delInforme !== "usar_escala" ? delInforme : evaluarKitTiempo(km),
    });
  }
  return {
    tipo: "kit",
    regla:
      "Si el informe trae marca para ese carro, esa manda. Si no, el primer kit es a los 100.000 km y después cada 60.000. Se cita 5.000 km antes y hasta 5.000 km después.",
    carros,
  };
}

export async function alertasOperaciones(tipo: TipoAlerta, soloPendientes = true, carro?: string) {
  if (tipo === "kit" && carro) return kitDeCarro(carro);
  if (tipo === "mantenimiento") {
    const r = await mantenimientoKm();
    if (!r.disponible) return { error: "El mantenimiento por km no está disponible." };
    if (carro) {
      const pista = pistaDeCarro(carro);
      const hits = r.items.filter(
        (i) => pista.numeros.includes(i.vehiculoNumero) && (!pista.empresa || i.empresa?.toUpperCase() === pista.empresa),
      );
      if (hits.length === 0) return { error: `El carro ${carro} no tiene fecha de último mantenimiento cargada.` };
      return {
        tipo,
        regla: "Básico cada 6.000 km: odómetro del tablero menos el del último servicio, más lo que avanzó el GPS desde esa foto. Pronto desde 5.000. kmDesdeUltimo = km recorridos desde el último mantenimiento, no es atraso. atrasoKm = km que ya pasó de los 6.000.",
        carros: hits.map((i) => ({
          carro: `${siglaEmpresa(i.empresa)} ${i.vehiculoNumero}`.trim(),
          estado: i.estado,
          kmDesdeUltimo: i.kmDesde,
          ...(i.faltan >= 0 ? { faltanPara6000: i.faltan } : { atrasoKm: -i.faltan }),
          desde: i.desde,
        })),
      };
    }
    const todos = r.items.filter((i) => !soloPendientes || i.estado !== "ok");
    return {
      tipo,
      regla: "Pantalla de hoy: básico cada 6.000 km. Odómetro del tablero menos el del último servicio, más lo que avanzó el GPS desde esa foto. Pronto desde 5.000. kmDesdeUltimo = km recorridos desde el último mantenimiento, no es atraso. atrasoKm = km que ya pasó de los 6.000.",
      total: todos.length,
      vencidos: todos.filter((i) => i.estado === "vencido").length,
      pronto: todos.filter((i) => i.estado === "pronto").length,
      recortado: todos.length > TOPE,
      carros: todos.slice(0, TOPE).map((i) => ({
        carro: `${siglaEmpresa(i.empresa)} ${i.vehiculoNumero}`.trim(),
        estado: i.estado,
        kmDesdeUltimo: i.kmDesde,
        ...(i.faltan >= 0 ? { faltanPara6000: i.faltan } : { atrasoKm: -i.faltan }),
        desde: i.desde,
      })),
    };
  }
  if (tipo === "kit") {
    const r = await kitTiempoKm();
    if (!r.disponible) return { error: "El kit de tiempos no está disponible." };
    return {
      tipo,
      regla:
        "Primer kit a los 100.000 km y después cada 60.000. Se cita 5.000 km antes y hasta 5.000 km después. No hay registro de si el kit ya se hizo.",
      total: r.items.length,
      recortado: r.items.length > TOPE,
      carros: r.items.slice(0, TOPE).map((i) => ({
        carro: `${siglaEmpresa(i.empresa)} ${i.vehiculoNumero}`.trim(),
        estado: i.estado,
        kmActual: i.kmActual,
        marcaKm: i.marcaKm,
        faltan: i.faltan,
      })),
    };
  }
  if (tipo === "licencias") {
    const r = await licenciasSemaforo();
    if (!r.disponible) return { error: "Las licencias no están disponibles." };
    const todos = r.items.filter((i) => !soloPendientes || i.nivel !== "verde");
    return {
      tipo,
      regla: "Vencido = ya pasó. Rojo = 30 días o menos. Amarillo = 90 días o menos.",
      total: todos.length,
      vencidas: todos.filter((i) => i.nivel === "vencido").length,
      recortado: todos.length > TOPE,
      licencias: todos.slice(0, TOPE).map((i) => ({
        carro: i.carro,
        nivel: i.nivel,
        vence: i.fecha,
        dias: i.dias,
      })),
    };
  }
  const r = await revisadoSemaforo();
  if (!r.disponible) return { error: "El revisado no está disponible." };
  const todos = r.items.filter((i) => !soloPendientes || i.nivel !== "verde");
  return {
    tipo,
    regla: "Vencido = ya pasó. Rojo = 30 días o menos. Amarillo = 90 días o menos.",
    total: todos.length,
    recortado: todos.length > TOPE,
    carros: todos.slice(0, TOPE).map((i) => ({
      carro: `${siglaEmpresa(i.empresa)} ${i.vehiculoNumero}`.trim(),
      nivel: i.nivel,
      vence: i.fecha,
      dias: i.dias,
    })),
  };
}
