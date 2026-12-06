-- Avisos de WhatsApp de taller y la propuesta que el cliente confirma.
-- Las citas que ya existían al aplicar esto no se vuelven a escribir.

alter table citas_taller
  add column if not exists aviso_vispera_at timestamptz,
  add column if not exists aviso_dia_at timestamptz;

comment on column citas_taller.aviso_vispera_at is
  'Cuándo se mandó el recordatorio del día anterior. Lleno = no volver a mandarlo.';
comment on column citas_taller.aviso_dia_at is
  'Cuándo se mandó el recordatorio del mismo día. Lleno = no volver a mandarlo.';

create index if not exists citas_taller_aviso_vispera_idx
  on citas_taller (fecha)
  where estado = 'programada' and aviso_vispera_at is null;

create index if not exists citas_taller_aviso_dia_idx
  on citas_taller (fecha)
  where estado = 'programada' and aviso_dia_at is null;

create table if not exists propuestas_cita_taller (
  id            uuid primary key default gen_random_uuid(),
  vehiculo_id   uuid not null references vehiculos(id) on delete cascade,
  cliente_id    uuid references clientes(id) on delete set null,
  wa_numero     text not null,
  tipo          text not null
    check (tipo in ('revision_mensual', 'mantenimiento_6000', 'kit_tiempos', 'atf', 'mecanica')),
  fecha         date not null,
  hora_texto    text,
  sucursal      text,
  trabajo       text,
  monto_cliente numeric(12, 2),
  estado        text not null default 'enviada'
    check (estado in ('enviada', 'confirmada', 'rechazada', 'vencida')),
  cita_id       uuid references citas_taller(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists propuestas_cita_abierta_idx
  on propuestas_cita_taller (wa_numero, created_at desc)
  where estado = 'enviada';

comment on table propuestas_cita_taller is
  'Cita ofrecida por WhatsApp. Pasa a la agenda cuando el cliente confirma.';

alter table propuestas_cita_taller enable row level security;

-- Solo la primera vez: si ya hay alguna marca, no se tocan las citas nuevas.
do $$
begin
  if not exists (select 1 from citas_taller where aviso_vispera_at is not null) then
    update citas_taller
    set aviso_vispera_at = now(),
        aviso_dia_at = now()
    where aviso_vispera_at is null;
  end if;
end $$;
