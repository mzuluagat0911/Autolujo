-- Estados de flota: alistamiento y almacenamiento.
alter type estado_vehiculo add value if not exists 'alistamiento';
alter type estado_vehiculo add value if not exists 'almacenamiento';
