import type { CircleMarkerOptions, PathOptions } from 'leaflet';

export const ADMIN_UNFLOODED_STYLE: PathOptions = {
  color: '#334155',
  weight: 2.2,
  dashArray: '6 4',
  opacity: 0.7,
  fillColor: '#475569',
  fillOpacity: 0.08,
};

export const ADMIN_FLOODED_STYLE: PathOptions = {
  color: '#e11d48',
  weight: 2,
  opacity: 0.9,
  fillColor: '#fb7185',
  fillOpacity: 0.34,
};

export const FLOODED_ROAD_STYLE: PathOptions = {
  color: '#9333ea',
  weight: 4.5,
  opacity: 0.95,
};

export const FLOODED_ROAD_POINT_STYLE: CircleMarkerOptions = {
  radius: 4,
  color: '#9333ea',
  weight: 1.5,
  fillColor: '#c084fc',
  fillOpacity: 0.85,
};

export const FLOODED_BUILDING_STYLE: PathOptions = {
  color: '#0f766e',
  weight: 2,
  opacity: 0.95,
  fillColor: '#14b8a6',
  fillOpacity: 0.6,
};

export const FLOODED_BUILDING_POINT_STYLE: CircleMarkerOptions = {
  radius: 5,
  color: '#0f766e',
  weight: 1.5,
  fillColor: '#14b8a6',
  fillOpacity: 0.75,
};

export const FLOODED_POI_STYLE: PathOptions = {
  color: '#1d4ed8',
  weight: 2,
  opacity: 0.95,
  fillColor: '#3b82f6',
  fillOpacity: 0.45,
};

export const FLOODED_POI_POINT_STYLE: CircleMarkerOptions = {
  radius: 6,
  color: '#1d4ed8',
  weight: 2,
  fillColor: '#60a5fa',
  fillOpacity: 0.9,
};

export const NEARBY_BUFFER_STYLE: PathOptions = {
  color: '#d97706',
  weight: 2,
  dashArray: '6 5',
  opacity: 0.9,
  fillColor: '#fef3c7',
  fillOpacity: 0.16,
};

export const NEARBY_OBJECT_STYLE: PathOptions = {
  color: '#b45309',
  weight: 2,
  opacity: 0.95,
  fillColor: '#f59e0b',
  fillOpacity: 0.55,
};

export const NEARBY_OBJECT_POINT_STYLE: CircleMarkerOptions = {
  radius: 6,
  color: '#b45309',
  weight: 2,
  fillColor: '#fbbf24',
  fillOpacity: 0.9,
};

export const FLASH_PEAK_STYLE: PathOptions = {
  color: '#ef4444',
  weight: 7,
  opacity: 1,
  fillColor: '#fde047',
  fillOpacity: 0.78,
};

export const FLASH_DIM_STYLE: PathOptions = {
  color: '#facc15',
  weight: 4,
  opacity: 0.45,
  fillColor: '#fef08a',
  fillOpacity: 0.25,
};

export const SEARCH_AREA_STYLE: PathOptions = {
  color: '#0284c7',
  weight: 2.5,
  dashArray: '6 4',
  opacity: 0.95,
  fillColor: '#38bdf8',
  fillOpacity: 0.14,
};

export const SEARCH_DRAWING_LINE_STYLE: PathOptions = {
  color: '#0369a1',
  weight: 2.5,
  dashArray: '5 5',
  opacity: 0.9,
};

export const ASSIGNED_SCOPE_STYLE: PathOptions = {
  color: '#0f766e',
  weight: 2.4,
  dashArray: '8 5',
  opacity: 0.85,
  fillColor: '#14b8a6',
  fillOpacity: 0.05,
};

export const ASSIGNED_SCOPE_EDITOR_STYLE: PathOptions = {
  color: '#0f766e',
  weight: 3,
  dashArray: '8 5',
  opacity: 0.95,
  fillOpacity: 0,
};

export const ASSIGNED_SCOPE_OUTSIDE_MASK_STYLE: PathOptions = {
  stroke: false,
  fillColor: '#0f172a',
  fillOpacity: 0.24,
  fillRule: 'evenodd',
};

export const HISTORY_COMPARE_CURRENT_STYLE: PathOptions = {
  color: '#0f172a',
  weight: 2.2,
  dashArray: '6 5',
  opacity: 0.9,
  fillColor: '#94a3b8',
  fillOpacity: 0.08,
};

export const EDITOR_COMPARE_OLD_STYLE: PathOptions = {
  color: '#7c3aed',
  weight: 2.5,
  dashArray: '7 5',
  opacity: 0.92,
  fillColor: '#a78bfa',
  fillOpacity: 0.16,
};
