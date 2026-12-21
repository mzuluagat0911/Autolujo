-- 0074 — Una visita de taller puede dejar varias actividades.
-- El tipo de la cita sigue siendo uno. Al registrar Llegó se marcan
-- mantenimiento, revisión, kit, ATF, cambio de aceite, chapistería u otros.

alter table registros_taller
  add column if not exists actividades jsonb not null default '[]'::jsonb;

alter table registros_taller drop constraint if exists registros_taller_tipo_check;
alter table registros_taller add constraint registros_taller_tipo_check
  check (tipo in (
    'revision_mensual',
    'mantenimiento_6000',
    'kit_tiempos',
    'atf',
    'mecanica',
    'cambio_aceite',
    'chapisteria',
    'otro'
  ));

comment on column registros_taller.actividades is
  'Actividades hechas en la misma visita. Cada una queda en la hoja de vida y ancla su control.';
