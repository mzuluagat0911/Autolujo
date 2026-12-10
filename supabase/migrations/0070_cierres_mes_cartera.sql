-- Cierres mensuales de cartera: hora de corte extendida por empresa
-- (normalmente el día 1 del mes siguiente o el último día del mes).
-- Todo pago en fecha_corte hasta la hora configurada de esa empresa entra
-- en el último día del mes cerrado.

create table if not exists cierres_mes_cartera (
  mes date primary key,
  fecha_corte date not null,
  hora_autolujo text not null default '12:00',
  hora_kowua text not null default '12:00',
  hora_gold text not null default '12:00',
  nota text,
  creado_por uuid references equipo_usuarios(id) on delete set null,
  updated_at timestamptz not null default now()
);

comment on table cierres_mes_cartera is
  'Cierre manual de fin de mes por empresa. Extiende el corte de mediodía en fecha_corte.';

-- Cierre de noviembre 2026 (corte el 1 de diciembre de 2026).
insert into cierres_mes_cartera (mes, fecha_corte, hora_autolujo, hora_kowua, hora_gold, nota)
values ('2026-11-01', '2026-12-01', '18:09', '18:02', '18:05', 'Cierre noviembre 2026')
on conflict (mes) do nothing;
