-- Foto y nota de voz en el chat de mantenimiento, igual que en cartera.

alter table mensajes_mantenimiento
  add column if not exists tipo text not null default 'text';

alter table mensajes_mantenimiento
  add column if not exists media_path text;

alter table mensajes_mantenimiento
  drop constraint if exists mensajes_mantenimiento_tipo_check;

alter table mensajes_mantenimiento
  add constraint mensajes_mantenimiento_tipo_check
  check (tipo in ('text', 'audio', 'image', 'system'));
