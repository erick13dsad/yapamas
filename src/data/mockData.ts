import type { FoodCategory } from '../types/yapamas';

/**
 * Catálogo geográfico oficial de distritos de Lima Metropolitana (UBIGEO INEI)
 * y categorías de excedentes de Yapamas.
 * Sin datos de demostración ni registros ficticios.
 */
export const LIMA_DISTRICTS: Array<{
  name: string;
  ubigeo: string;
  lat: number;
  lng: number;
}> = [
  { name: 'Ancón', ubigeo: '150102', lat: -11.7736, lng: -77.1764 },
  { name: 'Ate', ubigeo: '150103', lat: -12.0265, lng: -76.9182 },
  { name: 'Barranco', ubigeo: '150104', lat: -12.1436, lng: -77.0209 },
  { name: 'Breña', ubigeo: '150105', lat: -12.0586, lng: -77.0517 },
  { name: 'Carabayllo', ubigeo: '150106', lat: -11.8892, lng: -77.0336 },
  { name: 'Chaclacayo', ubigeo: '150107', lat: -11.9766, lng: -76.7686 },
  { name: 'Chorrillos', ubigeo: '150108', lat: -12.1869, lng: -77.0144 },
  { name: 'Cieneguilla', ubigeo: '150109', lat: -12.1131, lng: -76.8147 },
  { name: 'Comas', ubigeo: '150110', lat: -11.9369, lng: -77.0489 },
  { name: 'El Agustino', ubigeo: '150111', lat: -12.0442, lng: -77.0003 },
  { name: 'Independencia', ubigeo: '150112', lat: -11.9903, lng: -77.0544 },
  { name: 'Jesús María', ubigeo: '150113', lat: -12.0752, lng: -77.0472 },
  { name: 'La Molina', ubigeo: '150114', lat: -12.0794, lng: -76.9422 },
  { name: 'La Victoria', ubigeo: '150115', lat: -12.0694, lng: -77.0225 },
  { name: 'Lima', ubigeo: '150101', lat: -12.0464, lng: -77.0428 },
  { name: 'Lince', ubigeo: '150116', lat: -12.0846, lng: -77.0338 },
  { name: 'Los Olivos', ubigeo: '150117', lat: -11.9698, lng: -77.0706 },
  { name: 'Lurigancho', ubigeo: '150118', lat: -11.9361, lng: -76.6978 },
  { name: 'Lurín', ubigeo: '150119', lat: -12.2736, lng: -76.8694 },
  { name: 'Magdalena del Mar', ubigeo: '150120', lat: -12.0914, lng: -77.0711 },
  { name: 'Miraflores', ubigeo: '150122', lat: -12.1211, lng: -77.0297 },
  { name: 'Pachacámac', ubigeo: '150123', lat: -12.2286, lng: -76.8592 },
  { name: 'Pucusana', ubigeo: '150124', lat: -12.4819, lng: -76.7972 },
  { name: 'Pueblo Libre', ubigeo: '150121', lat: -12.0764, lng: -77.0644 },
  { name: 'Puente Piedra', ubigeo: '150125', lat: -11.8669, lng: -77.0772 },
  { name: 'Punta Hermosa', ubigeo: '150126', lat: -12.3347, lng: -76.8233 },
  { name: 'Punta Negra', ubigeo: '150127', lat: -12.3653, lng: -76.7958 },
  { name: 'Rímac', ubigeo: '150128', lat: -12.0358, lng: -77.0347 },
  { name: 'San Bartolo', ubigeo: '150129', lat: -12.3886, lng: -76.7794 },
  { name: 'San Borja', ubigeo: '150130', lat: -12.0942, lng: -77.0028 },
  { name: 'San Isidro', ubigeo: '150131', lat: -12.0977, lng: -77.0365 },
  { name: 'San Juan de Lurigancho', ubigeo: '150132', lat: -12.0022, lng: -77.0075 },
  { name: 'San Juan de Miraflores', ubigeo: '150133', lat: -12.1597, lng: -76.9686 },
  { name: 'San Martín de Porres', ubigeo: '150135', lat: -12.0067, lng: -77.0819 },
  { name: 'San Miguel', ubigeo: '150136', lat: -12.0772, lng: -77.0928 },
  { name: 'Santa Anita', ubigeo: '150137', lat: -12.0439, lng: -76.9711 },
  { name: 'Santa Rosa', ubigeo: '150139', lat: -11.7972, lng: -77.1728 },
  { name: 'Santiago de Surco', ubigeo: '150140', lat: -12.1453, lng: -76.9912 },
  { name: 'Surquillo', ubigeo: '150141', lat: -12.1118, lng: -77.0125 },
  { name: 'Villa El Salvador', ubigeo: '150142', lat: -12.2128, lng: -76.9378 },
  { name: 'Villa María del Triunfo', ubigeo: '150143', lat: -12.1624, lng: -76.9437 },
];

export const CATEGORY_META: Array<{
  id: 'todos' | FoodCategory;
  label: string;
  icon: string;
}> = [
  { id: 'todos', label: 'Todos', icon: 'apps' },
  { id: 'panaderia', label: 'Panadería', icon: 'bakery_dining' },
  { id: 'frutas', label: 'Frutas', icon: 'nutrition' },
  { id: 'comidas', label: 'Comidas', icon: 'lunch_dining' },
  { id: 'lacteos', label: 'Lácteos', icon: 'egg' },
];
