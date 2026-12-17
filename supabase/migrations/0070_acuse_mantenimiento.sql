-- Acuse de los avisos del taller. WhatsApp manda sent, delivered, read o failed.
-- aceptado = la API lo tomó y todavía no llegó el acuse del celular.

alter table mensajes_mantenimiento
  add column if not exists entrega text,
  add column if not exists entrega_at timestamptz,
  add column if not exists entrega_error text;

alter table conversaciones_mantenimiento
  add column if not exists ultima_entrega text;

update mensajes_mantenimiento
set entrega = 'aceptado', entrega_at = created_at
where direccion = 'out' and entrega is null;

update conversaciones_mantenimiento c
set ultima_entrega = 'aceptado'
where ultima_entrega is null
  and exists (
    select 1 from mensajes_mantenimiento m
    where m.conversacion_id = c.id and m.direccion = 'out'
  );
