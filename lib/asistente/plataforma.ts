// Qué hace cada pantalla. El asistente responde "dónde" y "cómo" desde aquí,
// no de memoria. Si una pantalla cambia, se cambia esta ficha.

import type { FichaId } from "./router";

export type PantallaPlataforma = {
  href: string;
  label: string;
  ficha: FichaId | "config";
  que: string;
};

export const PANTALLAS_PLATAFORMA: readonly PantallaPlataforma[] = [
  {
    href: "/admin",
    label: "Resumen",
    ficha: "cobro",
    que: "Pulso del mes: Meta 100% y 95%, recaudo (pagos conciliado y manual, cualquier concepto) e ideal por días hábiles. La meta se carga en Meta de cobranza.",
  },
  {
    href: "/cartera",
    label: "Panel de cartera",
    ficha: "cobro",
    que: "Recaudo del mes, quién no ha pagado e improductivos. Un monto de un carro sale de cobro_hoy, no de esta tabla.",
  },
  {
    href: "/cartera/estados-cuenta",
    label: "Estado de cuenta",
    ficha: "cobro",
    que: "Cada contrato y lo que se cobra hoy. Arriba se bajan el informe general y el informe diario. El total de hoy es cobro_hoy. La línea pagadas · debe es el avance por pagos, no las cuotas que faltan del plan: esas están en Clientes.",
  },
  {
    href: "/cartera/conversaciones",
    label: "Conversaciones",
    ficha: "cobro",
    que: "Chats de cobro por WhatsApp. No es el taller ni Lucía.",
  },
  {
    href: "/cartera/pagos",
    label: "Comprobantes",
    ficha: "cobro",
    que: "Comprobantes que llegaron por WhatsApp y siguen pendientes. Se anclan a un contrato o a un ex cliente.",
  },
  {
    href: "/cartera/extractos",
    label: "Conciliación",
    ficha: "cobro",
    que: "Cruce con el extracto de Banco General (PDF o Excel): carro o referencia, monto y fecha.",
  },
  {
    href: "/cartera/vehiculos",
    label: "Carros",
    ficha: "cobro",
    que: "Flota. Debajo del carro se ven color, chasis y motor. El número abre la ficha: placa, marca, modelo, año, color, tipo, chasis, motor y Panapass, y ahí se corrigen. La búsqueda también encuentra por chasis o por motor. El dato lo da ficha_carro. El mapa en vivo está en Rastreo.",
  },
  {
    href: "/cartera/rastreo",
    label: "Rastreo",
    ficha: "cobro",
    que: "Dónde está el carro y el km del día. No hay recorrido punto a punto.",
  },
  {
    href: "/cartera/clientes",
    label: "Clientes",
    ficha: "cobro",
    que: "Aquí se ve cuántas cuotas le faltan a un cliente. Al lado del nombre está el carro del contrato activo (AL · 94). Si tiene más de uno, salen todos. Se filtra por empresa (AL, KW, GD) y por carros activos: el carro en estado activo, sin taller, por entregar ni improductivo. Un clic en el encabezado ordena por esa columna; otro clic la invierte. La columna Cuotas del plan dice Faltan N y, debajo, cuántas van de las totales. Al abrir el nombre se repite junto al saldo. El filtro Por terminar deja a quien le quedan 60 letras o menos, o ya cumplió el plan. Es el calendario del contrato, de lunes a sábado desde que empezó la letra. No es el saldo de hoy ni el estado de cuenta. El número lo da plan_cuotas.",
  },
  {
    href: "/cartera/aprobaciones",
    label: "Aprobaciones",
    ficha: "cobro",
    que: "Solicitudes que manda comercial. Cartera las revisa y, si aprueba, recién ahí se crean el cliente y el contrato. Rechazar o cancelar no crea contrato. Vistas: pendientes, aprobadas, cerradas, todas.",
  },
  {
    href: "/cartera/ex-clientes",
    label: "Ex clientes",
    ficha: "cobro",
    que: "Cobro por WhatsApp de quien ya no tiene el carro. Estados: cobro, acuerdo, pausado, cerrado, baja. Origen excel, manual o archivo.",
  },
  {
    href: "/cartera/tarifario",
    label: "Tarifario",
    ficha: "cobro",
    que: "Letra diaria según modelo, año y kilometraje.",
  },
  {
    href: "/cartera/cobros-taller",
    label: "Cobros de taller",
    ficha: "cobro",
    que: "Lo que el taller cobra aparte de la letra (mantenimiento y trabajos). No es el inventario de piezas.",
  },
  {
    href: "/operaciones",
    label: "Operaciones",
    ficha: "operaciones",
    que: "Panel del taller: cola de mantenimiento, kit, ATF y lo hecho en el período. Las cifras de un carro salen de alertas_operaciones.",
  },
  {
    href: "/operaciones/agenda",
    label: "Agenda",
    ficha: "operaciones",
    que: "Citas de revisión, mantenimiento, kit o mecánica, en Juan Díaz o La Chorrera. Llegó abre el registro: se marcan una o varias actividades de esa visita. Hay que guardarlo con las fotos para anclar. Cada actividad queda en la hoja de vida. No llegó y cancelar no anclan.",
  },
  {
    href: "/operaciones/alistamiento",
    label: "Movimiento diario de vehículos",
    ficha: "operaciones",
    que: "Novedades y actividades de los carros que entran: revisión, mantenimiento, entrega, mecánica u otros. Se pueden marcar varias en el mismo ingreso. Queda en la hoja de vida. El aseo de $10 es una marca: no crea un cargo. No reemplaza el cierre de la cita.",
  },
  {
    href: "/operaciones/conversaciones",
    label: "Conversaciones del taller",
    ficha: "operaciones",
    que: "WhatsApp del taller, número +507 6623-6501. No es cartera ni Lucía.",
  },
  {
    href: "/operaciones/hoja-vida",
    label: "Hoja de vida",
    ficha: "operaciones",
    que: "Historial del carro: mantenimientos, chapistería y lo que se ancla al cerrar una cita.",
  },
  {
    href: "/operaciones/mantenimiento",
    label: "Mantenimiento",
    ficha: "operaciones",
    que: "Quién está cerca de los 6.000 km. No es la revisión mensual ni el kit.",
  },
  {
    href: "/operaciones/chapisteria",
    label: "Chapistería",
    ficha: "operaciones",
    que: "Carros en chapistería y el trabajo de lata y pintura.",
  },
  {
    href: "/operaciones/licencias",
    label: "Licencias",
    ficha: "operaciones",
    que: "Licencias de circulación por vencer. La lista la da alertas_operaciones con tipo licencias.",
  },
  {
    href: "/operaciones/placas",
    label: "Placas y revisado",
    ficha: "operaciones",
    que: "Placa y revisado vehicular. La lista la da alertas_operaciones con tipo revisado.",
  },
  {
    href: "/comercial",
    label: "Chats de comercial",
    ficha: "comercial",
    que: "Chats de venta de Lucía. El pulso (leads, vencidos, temperatura) sale de resumen_comercial, no de un conteo a mano.",
  },
  {
    href: "/comercial/citas",
    label: "Citas",
    ficha: "comercial",
    que: "Citas de visita comercial: fecha, hora y estado.",
  },
  {
    href: "/comercial/actividad",
    label: "Actividad",
    ficha: "comercial",
    que: "Qué hizo el equipo de ventas.",
  },
  {
    href: "/comercial/resultados",
    label: "Resultados",
    ficha: "comercial",
    que: "Embudo, temperatura y seguimientos vencidos. Vencido = chat abierto cuyo seguimiento_at ya pasó. No es la cola de envíos de Lucía.",
  },
  {
    href: "/comercial/contrato",
    label: "Crear solicitud",
    ficha: "comercial",
    que: "El vendedor arma la solicitud de contrato. No crea al cliente ni el contrato: eso pasa cuando cartera la aprueba en Aprobaciones.",
  },
  {
    href: "/comercial/contratos",
    label: "Contratos aprobados",
    ficha: "comercial",
    que: "Solicitudes que cartera ya aprobó. Desde aquí se imprime o se descarga el contrato.",
  },
  {
    href: "/comercial/clientes",
    label: "Datos del cliente",
    ficha: "comercial",
    que: "Ficha comercial de la persona, para la venta. No es el directorio de cartera.",
  },
  {
    href: "/seguros",
    label: "Choques",
    ficha: "seguros",
    que: "Cada caso de colisión y en qué sección va. El pulso sale de resumen_seguros. Quién cobró finiquito sale de pagos_choque.",
  },
  {
    href: "/seguros/nuevo",
    label: "Registrar choque",
    ficha: "seguros",
    que: "Alta de un choque nuevo.",
  },
  {
    href: "/seguros/polizas",
    label: "Pólizas",
    ficha: "seguros",
    que: "Cada carro renueva una vez al año. El aviso sale desde 30 días antes.",
  },
  {
    href: "/seguros/registros",
    label: "Registros vehiculares",
    ficha: "seguros",
    que: "Ver e imprimir el registro del carro y los pagos asociados.",
  },
  {
    href: "/seguros/registros-publicos",
    label: "Registros públicos",
    ficha: "seguros",
    que: "Registros públicos de la empresa.",
  },
  {
    href: "/administrativo",
    label: "Administrativo",
    ficha: "administrativo",
    que: "Entrada al inventario de piezas.",
  },
  {
    href: "/administrativo/inventario",
    label: "Inventario",
    ficha: "administrativo",
    que: "Un catálogo, dos sedes. La cantidad de Juan Díaz y la de La Chorrera son existencias distintas. Rubro mecánica o chapistería. La mano de obra está en el tarifario, no aquí.",
  },
  {
    href: "/cartera/empresas",
    label: "Empresas",
    ficha: "config",
    que: "Autolujo, Kowua y Gold. Código y nombre. No se editan cuentas bancarias desde el asistente.",
  },
  {
    href: "/admin/alcance",
    label: "Alcance de cartera",
    ficha: "config",
    que: "Qué empresas ve el módulo de cartera.",
  },
  {
    href: "/admin/metas",
    label: "Meta de cobranza",
    ficha: "config",
    que: "Meta 100% del mes y los cierres de mes. Quien tiene Configuración puede cargarla y modificarla. El Resumen la muestra.",
  },
  {
    href: "/usuarios",
    label: "Usuarios y roles",
    ficha: "config",
    que: "Accesos del equipo y qué módulos ve cada persona. No se muestran claves.",
  },
];

function sinTilde(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
}

/** Fichas de las pantallas que toca esta pregunta, más la pantalla abierta y Configuración. */
export function textoPlataforma(fichas: readonly FichaId[], ruta?: string | null): string {
  const activas = new Set(fichas);
  const path = (ruta ?? "").split(/[?#]/)[0]?.replace(/\/$/, "") || "";
  const elegidas = PANTALLAS_PLATAFORMA.filter(
    (p) => p.ficha === "config" || activas.has(p.ficha as FichaId) || (path && (p.href === path || path.startsWith(p.href + "/"))),
  );
  return elegidas.map((p) => `- ${p.label} (${p.href}): ${p.que}`).join("\n");
}

const RUIDO = new Set([
  "donde", "como", "para", "saber", "sabes", "sabia", "ver", "puedo", "puede",
  "hacer", "hace", "funciona", "pantalla", "cual", "cuales", "esto", "esta", "este",
]);

/** Dónde o cómo: las pantallas que hay que citar, con la de cuotas primero si preguntan cuántas faltan. */
export function pantallasDeUso(pregunta: string): PantallaPlataforma[] {
  const t = sinTilde(pregunta);
  const forzadas: PantallaPlataforma[] = [];
  if (/\bcuotas?\b/.test(t) && /\b(falt|qued|rest|plan|termin)/.test(t)) {
    const clientes = PANTALLAS_PLATAFORMA.find((p) => p.href === "/cartera/clientes");
    if (clientes) forzadas.push(clientes);
  }
  const vistas = new Set(forzadas.map((p) => p.href));
  for (const p of buscarPantallas(pregunta)) {
    if (vistas.has(p.href)) continue;
    vistas.add(p.href);
    forzadas.push(p);
  }
  return forzadas.slice(0, 4);
}

/** Busca pantallas por nombre, ruta o palabras de la pregunta. */
export function buscarPantallas(tema: string): PantallaPlataforma[] {
  const q = sinTilde(tema.trim());
  if (!q) return [];
  const path = q.split(/[?#]/)[0]?.replace(/\/$/, "") ?? "";
  const exacta = PANTALLAS_PLATAFORMA.filter((p) => sinTilde(p.href) === path || sinTilde(p.label) === q);
  if (exacta.length) return exacta;
  const palabras = q.split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !RUIDO.has(w));
  const puntos = PANTALLAS_PLATAFORMA.map((p) => {
    const bolsa = sinTilde(`${p.label} ${p.href} ${p.que}`);
    let n = 0;
    if (bolsa.includes(q)) n += 5;
    for (const w of palabras) if (bolsa.includes(w)) n += 1;
    return { p, n };
  })
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n);
  return puntos.slice(0, 3).map((x) => x.p);
}
