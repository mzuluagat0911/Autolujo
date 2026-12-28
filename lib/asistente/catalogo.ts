// Qué tablas puede leer el asistente. Lee todos los módulos del equipo.
// No escribe. Las cuentas bancarias, los teléfonos de WhatsApp y las
// posiciones crudas del GPS no entran.

import type { ModuloId } from "@/lib/equipo/modulos";

export type TablaAsistente = {
  nombre: string;
  modulos: readonly ModuloId[];
  uso: string;
};

const TABLAS: readonly TablaAsistente[] = [
  { nombre: "empresas", modulos: ["resumen", "cartera", "operaciones", "comercial", "seguros", "configuracion"], uso: "Autolujo, Kowua y Gold. codigo, nombre." },
  { nombre: "vehiculos", modulos: ["resumen", "cartera", "operaciones", "comercial", "seguros"], uso: "Carro: numero, placa, panapass (el número del tag: sí se dice), marca, modelo, anio, color, tipo, chasis, numero_motor, km_actual, estado, empresa_id. Para la ficha usa ficha_carro, no esta tabla." },
  { nombre: "contratos", modulos: ["resumen", "cartera", "operaciones", "comercial", "seguros"], uso: "Contrato: letra_diaria, fecha_inicio, fecha_inicio_letra, num_cuotas_total, estado, saldo_inicial, vehiculo_id, cliente_id. Las cuotas que faltan no se calculan aquí: usa plan_cuotas." },
  { nombre: "vw_saldo_contrato", modulos: ["resumen", "cartera"], uso: "Saldo del libro por contrato (contrato_id, saldo_actual). No es el 'a pagar hoy'." },
  { nombre: "metas_cobranza", modulos: ["resumen", "configuracion"], uso: "Meta de cobranza mensual (mes = día 1, meta_100). El Resumen la usa como Meta 100%." },
  { nombre: "clientes", modulos: ["cartera", "comercial"], uso: "Nombre, notas y fecha_nacimiento (cumpleaños). Cédula, teléfono y dirección no se devuelven." },
  { nombre: "acuerdos", modulos: ["cartera"], uso: "Planes: abono inicial o acuerdo de pago. descripcion, saldo, cuota_diaria, cuota_domingo, activo." },
  { nombre: "cargos", modulos: ["cartera"], uso: "Lo que se cargó: fecha, tipo, concepto, monto, contrato_id." },
  { nombre: "pagos", modulos: ["cartera"], uso: "Lo que pagó: fecha, monto, estado_conciliacion, asignaciones, numero_carro." },
  { nombre: "tarifas", modulos: ["cartera", "comercial"], uso: "Letra diaria según modelo, año y km." },
  { nombre: "conversaciones", modulos: ["cartera"], uso: "Chats de cobro: etiqueta, modo, estado." },
  { nombre: "mensajes", modulos: ["cartera"], uso: "Mensajes del chat de cobro. Pide pocos y recientes." },
  { nombre: "ex_clientes", modulos: ["cartera"], uso: "Ex clientes: nombre, carro, saldo, motivo, estado (cobro|acuerdo|pausado|cerrado|baja), origen (excel|manual|archivo), contrato_id." },
  { nombre: "solicitudes_contrato", modulos: ["cartera", "comercial"], uso: "Solicitud de comercial que cartera aprueba. estado: pendiente, aprobada, rechazada, cancelada. carro_numero, empresa_codigo, letra_diaria, sucursal, fecha_inicio. Aprobar crea el cliente y el contrato. No leas teléfono ni WhatsApp." },
  { nombre: "recordatorios", modulos: ["cartera"], uso: "Recordatorios de cartera." },
  { nombre: "salidas_autorizadas", modulos: ["cartera", "operaciones"], uso: "Salidas al interior autorizadas." },
  { nombre: "salidas_alertas", modulos: ["cartera", "operaciones"], uso: "Alertas de salida." },
  { nombre: "conceptos_cargo", modulos: ["cartera"], uso: "Catálogo de conceptos de cargo." },
  { nombre: "estados_cuenta", modulos: ["cartera"], uso: "Estados de cuenta guardados." },
  { nombre: "vehiculo_eventos", modulos: ["operaciones", "seguros"], uso: "Hoja de vida, mantenimiento, chapistería, alistamiento (origen alistamiento) y choques. Choque: origen=seguros, titulo=Colisión; el detalle JSON trae seccion, via, montoFiniquito, fechaPago, destinoCarro. Préstamo: origen=prestamo." },
  { nombre: "citas_taller", modulos: ["operaciones"], uso: "Agenda. tipo: revision_mensual, mantenimiento_6000, kit_tiempos, mecanica. estado: programada, llego, no_llego, cancelada, hecha. sucursal: juan_diaz o chorrera (la de entrega del contrato)." },
  { nombre: "inventario_items", modulos: ["administrativo", "operaciones"], uso: "Catálogo. rubro chapisteria o mecanica, codigo, descripcion, precio_unitario, proveedor, activo." },
  { nombre: "inventario_stock", modulos: ["administrativo", "operaciones"], uso: "Existencia por sede (juan_diaz o chorrera) e item_id. El mismo código puede tener cantidad distinta en cada sede." },
  { nombre: "gps_dias", modulos: ["operaciones"], uso: "Kilometraje por día. No hay posiciones punto a punto." },
  { nombre: "conversaciones_comercial", modulos: ["comercial"], uso: "Chats de venta. etapa, temperatura, seguimiento_at (fecha de volver a escribirle), cerrado_at, intentos_seguimiento, resultado, anuncio, asesor_id. Seguimiento vencido = cerrado_at vacío y seguimiento_at ya pasó." },
  { nombre: "mensajes_comercial", modulos: ["comercial"], uso: "Mensajes de venta. Pide pocos y recientes. cobro_categoria y cobro_usd son el cobro que Meta reporta por mensaje." },
  { nombre: "citas_comercial", modulos: ["comercial"], uso: "Citas de comercial: fecha, hora, estado." },
  { nombre: "eventos_comercial", modulos: ["comercial"], uso: "Actividad comercial: tipo, actor_id, created_at." },
  { nombre: "seguimientos_comercial", modulos: ["comercial"], uso: "Envíos automáticos de Lucía. estado: pendiente, enviando, enviado, cancelado, fallido. programado_at es cuándo sale el mensaje. No es el seguimiento vencido de Resultados." },
  { nombre: "cartera_alcance", modulos: ["configuracion"], uso: "Qué empresas ve cartera." },
  { nombre: "config_reglas", modulos: ["configuracion"], uso: "Reglas globales por empresa." },
  { nombre: "equipo", modulos: ["equipo"], uso: "Usuarios del equipo: nombre, correo, rol, activo. Sin claves." },
];

/** Tablas que el asistente no abre aunque pidan el nombre. */
export const TABLAS_CERRADAS = [
  "cuentas_bancarias",
  "wa_vinculos",
  "gps_posiciones",
  "movimientos_extracto",
  "conciliacion_huellas",
  "conciliacion_pesos",
] as const;

export function tablasDe(_modulos: readonly ModuloId[]): TablaAsistente[] {
  return [...TABLAS];
}

export function puedeTabla(_modulos: readonly ModuloId[], nombre: string): boolean {
  const n = nombre.trim().toLowerCase();
  if ((TABLAS_CERRADAS as readonly string[]).includes(n)) return false;
  return TABLAS.some((t) => t.nombre === n);
}

export function textoCatalogo(modulos: readonly ModuloId[]): string {
  return tablasDe(modulos)
    .map((t) => `- ${t.nombre}: ${t.uso}`)
    .join("\n");
}
