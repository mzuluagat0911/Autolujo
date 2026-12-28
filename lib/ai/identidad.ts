/** Nombre con el que se presenta al cliente. Archivo chico a propósito: lo importa el cliente. */
export const NOMBRE_AGENTE = "Claudia";

/** Lo que recibe el cliente cuando el agente no pudo armar la respuesta. */
export const MENSAJE_FALLA_AGENTE = "Deme un momento, le escribo ya.";

export const MOTIVO_FALLA_AGENTE = "El agente no pudo responder (falla técnica).";

/** Nota interna con el error real. No se le reenvía al agente. */
export const NOTA_FALLA_AGENTE = "⚠️ FALLA DEL AGENTE";

/** Chats con falla técnica en las últimas horas a partir de los cuales se avisa en el panel. */
export const FALLAS_PARA_AVISAR = 5;
export const HORAS_FALLAS_AGENTE = 3;
