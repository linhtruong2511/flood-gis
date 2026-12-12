import type { FeatureCollection, GeoJsonProperties, Geometry } from 'geojson';
import type { CircleMarkerOptions, PathOptions } from 'leaflet';

export interface AuthUser {
  username: string;
}

export interface LoginPayload {
  username: string;
  password: string;
}

export interface LoginResponse {
  token: string;
}

export interface RegisterPayload {
  username: string;
  email: string;
  password: string;
  password2: string;
}

export interface RegisterResponse {
  message: string;
}

export type LayerGeometryType = 'polygon' | 'line' | 'point';

export interface PopupFieldConfig {
  key: string;
  label: string;
}

export interface BaseTileLayerConfig {
  id: string;
  name: string;
  url: string;
  attribution: string;
}

export interface BasemapLayerConfig {
  key: string;
  name: string;
  endpoint: string;
  geometryType: LayerGeometryType;
  defaultVisible: boolean;
  color: string;
  style?: PathOptions;
  pointStyle?: CircleMarkerOptions;
  popupFields: PopupFieldConfig[];
}

export type GeoJsonData = FeatureCollection<Geometry, GeoJsonProperties>;

export interface LayerState {
  loading: boolean;
  error: string | null;
  data?: GeoJsonData;
  version?: number;
}

export interface FocusGeoJsonTarget {
  key: string;
  data: GeoJsonData;
  ts: number;
}
