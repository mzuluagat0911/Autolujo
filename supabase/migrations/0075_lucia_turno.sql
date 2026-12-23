-- 0075 — El candado de Lucía no estaba en la base. Sin estas columnas
-- dos mensajes seguidos del mismo chat salen los dos.

alter table conversaciones_comercial
  add column if not exists lucia_turno text,
  add column if not exists lucia_turno_hasta timestamptz;
