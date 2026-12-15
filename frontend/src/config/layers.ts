import type { LatLngTuple } from 'leaflet';
import type { BasemapLayerConfig, BaseTileLayerConfig } from '../types/gis';

export const DEFAULT_MAP_CENTER: LatLngTuple = [21.0285, 105.8542];
export const DEFAULT_MAP_ZOOM = 6;

export const BASE_TILE_LAYERS: BaseTileLayerConfig[] = [
  {
    id: 'osm',
    name: 'OpenStreetMap',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  },
  {
    id: 'carto-light',
    name: 'CartoDB Sáng',
    url: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png',
    attribution: '&copy; OpenStreetMap &copy; CARTO',
  },
  {
    id: 'carto-dark',
    name: 'CartoDB Tối',
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    attribution: '&copy; OpenStreetMap &copy; CARTO',
  },
  {
    id: 'esri-satellite',
    name: 'Vệ tinh (Esri)',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{x}/{y}',
    attribution: 'Tiles &copy; Esri',
  },
];

/**
 * 8 lớp dữ liệu GeoJSON khớp trực tiếp với các ViewSet trong basemap/urls.py
 */
export const BASEMAP_LAYERS: BasemapLayerConfig[] = [
  {
    key: 'administrative-boundaries',
    name: 'Ranh giới hành chính',
    endpoint: '/basemap/administrative-boundaries/',
    geometryType: 'polygon',
    defaultVisible: true,
    color: '#6366f1',
    style: {
      color: '#4f46e5',
      weight: 1.8,
      dashArray: '4 4',
      fillColor: '#6366f1',
      fillOpacity: 0.08,
    },
    popupFields: [
      { key: 'province_name', label: 'Tỉnh / Thành phố' },
      { key: 'province_code', label: 'Mã tỉnh' },
      { key: 'commune_name', label: 'Xã / Phường' },
      { key: 'commune_code', label: 'Mã xã' },
      { key: 'population', label: 'Dân số' },
      { key: 'area', label: 'Diện tích' },
      { key: 'note', label: 'Ghi chú' },
    ],
  },
  {
    key: 'areas-of-interest',
    name: 'Vùng quan tâm (AOI)',
    endpoint: '/basemap/areas-of-interest/',
    geometryType: 'polygon',
    defaultVisible: true,
    color: '#f59e0b',
    style: {
      color: '#d97706',
      weight: 2.5,
      fillColor: '#f59e0b',
      fillOpacity: 0.12,
    },
    popupFields: [
      { key: 'locality', label: 'Khu vực' },
      { key: 'area_id', label: 'Mã vùng' },
      { key: 'emsr_id', label: 'EMSR ID' },
      { key: 'glide_no', label: 'GLIDE No' },
      { key: 'map_type', label: 'Loại bản đồ' },
    ],
  },
  {
    key: 'floods',
    name: 'Vùng ngập lụt (Floods)',
    endpoint: '/basemap/floods/',
    geometryType: 'polygon',
    defaultVisible: true,
    color: '#0284c7',
    style: {
      color: '#0369a1',
      weight: 1.5,
      fillColor: '#0ea5e9',
      fillOpacity: 0.45,
    },
    popupFields: [
      { key: 'reg_name', label: 'Tên vùng' },
      { key: 'region_id', label: 'Mã vùng' },
      { key: 'avg_depth', label: 'Độ sâu TB' },
      { key: 'area', label: 'Diện tích' },
      { key: 'start_time', label: 'Bắt đầu' },
      { key: 'end_time', label: 'Kết thúc' },
      { key: 'source', label: 'Nguồn' },
    ],
  },
  {
    key: 'water',
    name: 'Mặt nước (Water)',
    endpoint: '/basemap/water/',
    geometryType: 'polygon',
    defaultVisible: false,
    color: '#06b6d4',
    style: {
      color: '#0891b2',
      weight: 1.2,
      fillColor: '#22d3ee',
      fillOpacity: 0.35,
    },
    popupFields: [
      { key: 'name', label: 'Tên' },
      { key: 'fclass', label: 'Phân loại' },
      { key: 'osm_id', label: 'Mã đối tượng' },
    ],
  },
  {
    key: 'roads',
    name: 'Giao thông (Roads)',
    endpoint: '/basemap/roads/',
    geometryType: 'line',
    defaultVisible: false,
    color: '#ea580c',
    style: {
      color: '#ea580c',
      weight: 2,
      opacity: 0.85,
    },
    popupFields: [
      { key: 'name', label: 'Tên đường' },
      { key: 'fclass', label: 'Loại đường' },
      { key: 'ref', label: 'Ký hiệu' },
      { key: 'maxspeed', label: 'Tốc độ tối đa' },
      { key: 'oneway', label: 'Một chiều' },
      { key: 'bridge', label: 'Cầu' },
      { key: 'tunnel', label: 'Hầm' },
    ],
  },
  {
    key: 'buildings',
    name: 'Công trình (Buildings)',
    endpoint: '/basemap/buildings/',
    geometryType: 'polygon',
    defaultVisible: false,
    color: '#64748b',
    style: {
      color: '#475569',
      weight: 1,
      fillColor: '#94a3b8',
      fillOpacity: 0.5,
    },
    popupFields: [
      { key: 'name', label: 'Tên công trình' },
      { key: 'type', label: 'Loại' },
      { key: 'fclass', label: 'Phân loại' },
      { key: 'osm_id', label: 'Mã đối tượng' },
    ],
  },
  {
    key: 'points-polygon',
    name: 'Địa điểm tiện ích (dạng vùng)',
    endpoint: '/basemap/points-polygon/',
    geometryType: 'polygon',
    defaultVisible: false,
    color: '#10b981',
    style: {
      color: '#059669',
      weight: 1.5,
      fillColor: '#34d399',
      fillOpacity: 0.35,
    },
    popupFields: [
      { key: 'name', label: 'Tên địa điểm' },
      { key: 'fclass', label: 'Phân loại' },
      { key: 'osm_id', label: 'Mã đối tượng' },
    ],
  },
  {
    key: 'points',
    name: 'Địa điểm tiện ích (dạng điểm)',
    endpoint: '/basemap/points/',
    geometryType: 'point',
    defaultVisible: false,
    color: '#e11d48',
    pointStyle: {
      radius: 5,
      color: '#ffffff',
      weight: 1.5,
      fillColor: '#e11d48',
      fillOpacity: 0.9,
    },
    popupFields: [
      { key: 'name', label: 'Tên địa điểm' },
      { key: 'fclass', label: 'Phân loại' },
      { key: 'osm_id', label: 'Mã đối tượng' },
    ],
  },
];
