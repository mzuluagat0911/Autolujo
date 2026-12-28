-- 0076 — Cobro que Meta reporta en cada mensaje de Lucía.
-- cobro_meta guarda el bloque pricing tal cual. cobro_usd aplica la tarifa publicada a esa categoría.

alter table mensajes_comercial
  add column if not exists cobro_meta jsonb,
  add column if not exists cobro_categoria text,
  add column if not exists cobro_usd numeric(10, 4);
