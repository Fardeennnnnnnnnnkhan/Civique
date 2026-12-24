/** Map pictures. OpenStreetMap is the default; Carto only with a key; Esri is the second look on the public map. */
const cartoKey = process.env.NEXT_PUBLIC_CARTO_API_KEY;
export const TILES = process.env.NEXT_PUBLIC_MAP_TILE_PROVIDER === 'carto' && cartoKey
  ? { url: `https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?api_key=${cartoKey}`, credit: '© OpenStreetMap © CARTO' }
  : { url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', credit: '© OpenStreetMap' };
export const OTHER_TILES = { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', credit: 'Tiles © Esri, DeLorme, NAVTEQ, USGS' };
