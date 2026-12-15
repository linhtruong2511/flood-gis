import type {
  Feature,
  FeatureCollection,
  GeoJsonProperties,
  Geometry,
  MultiPolygon,
  Point,
} from 'geojson';
import type { CircleMarkerOptions, PathOptions } from 'leaflet';

export type UserRole = 'ADMIN' | 'OFFICER' | 'CITIZEN';
export type UserStatus = 'ACTIVE' | 'LOCKED';

export interface AssignedAdminUnitItem {
  id: number;
  scope_level: 'PROVINCE' | 'COMMUNE';
  province_code: string | null;
  province_name: string | null;
  commune_gid: number | null;
  commune_code: string | null;
  commune_name: string | null;
}

export interface AuthUser {
  id?: number;
  username: string;
  email?: string;
  role?: UserRole;
  status?: UserStatus;
  is_staff?: boolean;
  is_superuser?: boolean;
  assigned_admin_units?: AssignedAdminUnitItem[];
}

export interface AdminUserItem {
  id: number;
  username: string;
  email: string;
  first_name: string;
  last_name: string;
  role: UserRole;
  status: UserStatus;
  is_active: boolean;
  is_staff: boolean;
  is_superuser: boolean;
  date_joined: string;
  assigned_admin_units: AssignedAdminUnitItem[];
}

export interface AdminUserCreatePayload {
  username: string;
  email: string;
  first_name?: string;
  last_name?: string;
  role: UserRole;
  password: string;
  password2: string;
  province_codes?: string[];
  commune_ids?: number[];
}

export interface AdminUserUpdatePayload {
  email?: string;
  first_name?: string;
  last_name?: string;
  role?: UserRole;
  password?: string;
  password2?: string;
}

export interface LoginPayload {
  username: string;
  password: string;
}

export interface LoginResponse {
  token: string;
  user?: AuthUser;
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

export interface FocusedImpactFeature {
  key: string;
  geometry: Geometry;
  ts: number;
}

export type FloodEventType = 'RAIN' | 'STORM' | 'HIGH_TIDE' | 'FLOOD';
export type FloodEventStatus = 'VISIBLE' | 'HIDDEN';

export interface FloodEventSummary {
  id: number;
  code: string;
  name: string;
  event_type: FloodEventType;
  started_at: string;
  ended_at: string | null;
  status: FloodEventStatus;
}

export interface FloodEvent extends FloodEventSummary {
  description: string | null;
  created_by: number;
  created_at: string;
  zone_count: number;
  has_zones?: boolean;
  total_area_ha?: string | number;
}

export interface FloodEventWritePayload {
  name: string;
  event_type: FloodEventType;
  started_at: string;
  ended_at?: string | null;
  description?: string | null;
  confirm_out_of_range?: boolean;
}

export interface OutOfRangeFloodZoneItem {
  id: number;
  code: string;
  started_at: string;
  ended_at: string | null;
  reasons: string[];
}

export interface FloodEventOutOfRangeError {
  code: 'ZONES_OUT_OF_EVENT_RANGE';
  detail: string;
  out_of_range_zones: OutOfRangeFloodZoneItem[];
}

export interface FloodEventDeleteBlockedError {
  code: 'EVENT_HAS_ZONES';
  detail: string;
  can_hide: boolean;
  zone_count: number;
  total_zone_records: number;
}

export type FloodEventLookupValue =
  | string
  | Pick<FloodEvent | FloodEventSummary, 'name'>;

export type FloodEventLookup =
  | Record<number, FloodEventLookupValue>
  | Map<number, FloodEventLookupValue>;

export type FloodZoneSeverity = 'LIGHT' | 'MODERATE' | 'SEVERE' | 'EXTREME';
export type FloodZoneBoundaryType = 'SURVEYED' | 'ESTIMATED';
export type FloodZoneDataSource = 'SURVEY' | 'CITIZEN_REPORT' | 'PHOTO' | 'SENSOR';

export interface FloodZoneProperties {
  code: string;
  flood_event: number | null;
  boundary_type: FloodZoneBoundaryType;
  severity_level: FloodZoneSeverity;
  max_depth_cm: number;
  avg_depth_cm: number | null;
  area_ha: string | number;
  started_at: string;
  ended_at: string | null;
  is_active: boolean;
}

export interface FloodZoneFeature extends Feature<MultiPolygon, FloodZoneProperties> {
  id: number;
}

export interface FloodZoneCollection
  extends FeatureCollection<MultiPolygon, FloodZoneProperties> {
  features: FloodZoneFeature[];
}

export interface FloodZoneCreator {
  id: number;
  username: string;
}

export interface FloodZoneDetailProperties {
  code: string;
  flood_event: FloodEventSummary | null;
  boundary_type: FloodZoneBoundaryType;
  center_point: Point | null;
  estimated_radius_m: string | number | null;
  started_at: string;
  ended_at: string | null;
  is_active: boolean;
  max_depth_cm: number;
  avg_depth_cm: number | null;
  severity_level: FloodZoneSeverity;
  area_ha: string | number;
  data_source: FloodZoneDataSource | null;
  note: string | null;
  photos: string[];
  created_by: FloodZoneCreator;
  can_edit?: boolean;
  version_count?: number;
  is_cancelled: boolean;
  created_at: string;
  updated_at: string;
}

export interface FloodZoneVersionItem {
  id: string;
  version_number: number | null;
  is_baseline: boolean;
  is_current: boolean;
  is_peak: boolean;
  is_live_unversioned: boolean;
  label: string;
  boundary_type: FloodZoneBoundaryType;
  center_point: Point | null;
  estimated_radius_m: number | null;
  geometry: MultiPolygon | null;
  bbox: [number, number, number, number] | null;
  started_at: string;
  ended_at: string | null;
  is_active: boolean;
  max_depth_cm: number;
  avg_depth_cm: number | null;
  severity_level: FloodZoneSeverity;
  area_ha: number;
  data_source: FloodZoneDataSource | null;
  note: string | null;
  photos: string[];
  recorded_at: string;
  change_note: string;
  created_by: FloodZoneCreator;
  created_at: string;
  area_diff_prev_ha: number | null;
  depth_diff_prev_cm: number | null;
  area_diff_from_peak_ha: number | null;
}

export interface FloodZoneHistoryResponse {
  zone_id: number;
  zone_code: string;
  has_versions: boolean;
  version_count: number;
  peak_item_id: string;
  current_item_id: string;
  current_geometry: MultiPolygon | null;
  items: FloodZoneVersionItem[];
}

export interface FloodZoneHistoryOverlayData {
  zoneId: number;
  zoneCode?: string;
  selectedVersion: FloodZoneVersionItem;
  currentGeometry: MultiPolygon | null;
  showCurrentComparison: boolean;
}

export interface FloodZoneDetail extends Feature<MultiPolygon, FloodZoneDetailProperties> {
  id: number;
}

export interface FclassRoadStat {
  count: number;
  total_length_m: number;
}

export interface FclassBuildingStat {
  count: number;
  total_area_m2: number;
}

export interface FclassPoiStat {
  count: number;
}

export interface FloodZoneImpactByFclass {
  roads: Record<string, FclassRoadStat>;
  buildings: Record<string, FclassBuildingStat>;
  pois: Record<string, FclassPoiStat>;
}

export interface FloodZoneImpactSummary {
  total_affected_roads: number;
  total_flooded_roads_length_m: number;
  elevated_warning_roads?: number;
  total_affected_buildings: number;
  total_flooded_buildings_area_m2: number;
  total_affected_pois: number;
  total_affected_admin_units?: number;
  total_affected_provinces?: number;
  buffer_m?: number;
  total_nearby_buildings?: number;
  total_nearby_pois?: number;
  by_fclass?: FloodZoneImpactByFclass;
}

export interface AffectedRoad {
  id: string | null;
  code: number | null;
  bridge: string | null;
  tunnel: string | null;
  layer?: number | null;
  is_elevated_warning?: boolean;
  fclass: string | null;
  name: string | null;
  oneway: string | null;
  maxspeed: number | null;
  flooded_length_m: number;
  flooded_segment_geojson: Geometry | null;
}

export interface AffectedBuilding {
  id: string | null;
  code: number | null;
  fclass: string | null;
  name: string | null;
  type: string | null;
  flooded_area_m2: number;
  flooded_part_geojson: Geometry | null;
}

export interface AffectedPoi {
  id: string | null;
  code: number | null;
  fclass: string | null;
  name: string | null;
  source: 'poins' | 'poins_a' | string;
  geom_geojson?: Geometry | null;
}

export interface AffectedAdminUnit {
  id: number;
  province_code: string | null;
  province_name: string | null;
  commune_code: string | null;
  commune_name: string | null;
  population: string | null;
  commune_area_ha: number;
  flooded_area_m2: number;
  flooded_area_ha: number;
  flooded_ratio_pct: number;
  flooded_part_geojson?: Geometry | null;
  unflooded_part_geojson?: Geometry | null;
}

export interface NearbyBuilding {
  id: string | null;
  code: number | null;
  fclass: string | null;
  name: string | null;
  type: string | null;
  distance_m: number;
  geom_geojson?: Geometry | null;
}

export interface NearbyPoi {
  id: string | null;
  code: number | null;
  fclass: string | null;
  name: string | null;
  source: 'poins' | 'poins_a' | string;
  distance_m: number;
  geom_geojson?: Geometry | null;
}

export interface FloodZoneImpact {
  summary: FloodZoneImpactSummary;
  affected_roads: AffectedRoad[];
  affected_buildings: AffectedBuilding[];
  affected_pois: AffectedPoi[];
  affected_admin_units?: AffectedAdminUnit[];
  nearby_buildings?: NearbyBuilding[];
  nearby_pois?: NearbyPoi[];
  buffer_geojson?: Geometry | null;
}

export interface FloodZoneImpactOptions {
  includeGeom?: boolean;
  include_geom?: boolean;
  limit?: number;
  offset?: number;
  bufferM?: number;
  buffer_m?: number;
}

export interface FloodImpactOverlayVisibility {
  adminUnits: boolean;
  roads: boolean;
  buildings: boolean;
  pois: boolean;
  nearby: boolean;
}

export interface FloodImpactOverlayData {
  zoneId: number;
  zoneCode?: string;
  adminUnits?: AffectedAdminUnit[];
  roads: AffectedRoad[];
  buildings: AffectedBuilding[];
  pois?: AffectedPoi[];
  nearbyBuildings?: NearbyBuilding[];
  nearbyPois?: NearbyPoi[];
  bufferGeoJson?: Geometry | null;
  bufferM?: number;
  visible: FloodImpactOverlayVisibility;
}

export type EventListSortBy = 'newest' | 'largest_area';
export type SidebarPanelTab = 'list' | 'search';
export type FloodSearchStatus = 'ALL' | 'ACTIVE' | 'RECEDED';
export type FloodSearchSpatialMode = 'NONE' | 'POLYGON' | 'POINT_RADIUS';
export type FloodSearchSortBy =
  | 'started_at'
  | 'area_ha'
  | 'max_depth_cm'
  | 'code'
  | 'severity_level';
export type SortDirection = 'asc' | 'desc';
export type BottomPanelTabKey = 'zones' | 'events' | 'admin_units';

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface AdminUnitOption {
  id: number;
  province_code: string | null;
  province_name: string | null;
  commune_code: string | null;
  commune_name: string | null;
  population: string | null;
  geom_geojson?: Geometry | null;
}

export interface FloodZoneSearchCommuneRef {
  id: number;
  commune_code: string | null;
  commune_name: string | null;
  province_name: string | null;
}

export interface FloodZoneSearchItem {
  id: number;
  code: string;
  flood_event: FloodEventSummary | null;
  communes: FloodZoneSearchCommuneRef[];
  area_ha: number;
  max_depth_cm: number;
  avg_depth_cm: number | null;
  severity_level: FloodZoneSeverity;
  started_at: string;
  ended_at: string | null;
  is_active: boolean;
  boundary_type: FloodZoneBoundaryType;
  bbox: [number, number, number, number] | null;
}

export interface FloodZoneSearchEventSummary {
  id: number | null;
  code: string;
  name: string;
  event_type: FloodEventType | null;
  started_at: string | null;
  ended_at: string | null;
  matched_zone_count: number;
  matched_total_area_ha: number;
  matched_max_depth_cm: number;
  bbox: [number, number, number, number] | null;
  matched_zone_ids: number[];
}

export interface FloodZoneSearchAdminSummary {
  id: number;
  commune_code: string | null;
  commune_name: string | null;
  province_name: string | null;
  matched_zone_count: number;
  matched_total_area_ha: number;
  matched_max_depth_cm: number;
  bbox: [number, number, number, number] | null;
  matched_zone_ids: number[];
}

export interface FloodZoneSearchPayload {
  q?: string;
  flood_event_ids?: number[];
  include_standalone?: boolean;
  severities?: FloodZoneSeverity[];
  status?: FloodSearchStatus;
  date_from?: string;
  date_to?: string;
  depth_min?: number;
  depth_max?: number;
  admin_unit_ids?: number[];
  commune_codes?: string[];
  spatial_mode?: FloodSearchSpatialMode;
  polygon?: GeoJSON.Polygon | null;
  point?: LatLngPoint | null;
  radius_m?: number | null;
  sort_by?: FloodSearchSortBy;
  sort_dir?: SortDirection;
  page?: number;
  page_size?: number;
  include_matched_geojson?: boolean;
}

export interface FloodZoneSearchResponse {
  count: number;
  page: number;
  page_size: number;
  total_pages: number;
  applied_radius_m: number | null;
  search_area_geojson: Geometry | null;
  matched_zone_ids: number[];
  matched_geojson: FloodZoneCollection | null;
  results: FloodZoneSearchItem[];
  events_summary: FloodZoneSearchEventSummary[];
  admin_units_summary: FloodZoneSearchAdminSummary[];
}

export interface FloodSearchFormState {
  q: string;
  floodEventId: string;
  severities: FloodZoneSeverity[];
  status: FloodSearchStatus;
  dateFrom: string;
  dateTo: string;
  depthMin: string;
  depthMax: string;
  adminUnitId: string;
  spatialMode: FloodSearchSpatialMode;
  drawnVertices: LatLngPoint[];
  isPolygonClosed: boolean;
  selectedPoint: LatLngPoint | null;
  radiusM: string;
}

export interface MapFitBboxTarget {
  key: string;
  bbox: [number, number, number, number];
  ts: number;
}

export type ExportFormat = 'geojson' | 'shapefile' | 'kml' | 'csv';
export type SearchExportTarget = 'zones' | 'events' | 'admin_units';
export type ZoneDetailExportScope =
  | 'all'
  | 'zone'
  | 'admin_units'
  | 'roads'
  | 'buildings'
  | 'pois'
  | 'nearby'
  | 'summary_by_fclass';

export interface FloodZoneSearchExportPayload extends FloodZoneSearchPayload {
  format: ExportFormat;
  target: SearchExportTarget;
}

export interface FloodZoneDetailExportPayload {
  format: ExportFormat;
  scope: ZoneDetailExportScope;
  buffer_m?: number;
}

export interface ExportScopeOption {
  value: ZoneDetailExportScope;
  label: string;
  description?: string;
  spatial: boolean;
  count?: number;
}

export type AuditEntityType =
  | 'FLOOD_EVENT'
  | 'FLOOD_ZONE'
  | 'USER'
  | 'BASE_LAYER'
  | 'FINALIZED_REPORT';

export type AuditAction =
  | 'CREATE'
  | 'UPDATE'
  | 'CANCEL'
  | 'RESTORE'
  | 'HIDE'
  | 'UNHIDE'
  | 'DELETE'
  | 'LOCK'
  | 'UNLOCK'
  | 'FINALIZE';

export interface AuditLogItem {
  id: number;
  entity_type: AuditEntityType;
  entity_id: number;
  entity_label: string;
  action: AuditAction;
  changed_fields: string[];
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
  performed_by: number;
  performed_by_username: string;
  performed_by_role: UserRole;
  performed_at: string;
}

export interface AuditLogListParams {
  entity_type?: AuditEntityType | '';
  action?: AuditAction | '';
  q?: string;
  date_from?: string;
  date_to?: string;
  page?: number;
  page_size?: number;
}

export interface AuditLogListResponse {
  count: number;
  page: number;
  page_size: number;
  total_pages: number;
  results: AuditLogItem[];
}

export interface FloodZoneAffectedCommuneSummary {
  id: number;
  province_code: string | null;
  province_name: string | null;
  commune_code: string | null;
  commune_name: string | null;
  commune_area_ha: number;
  flooded_area_m2: number;
  flooded_area_ha: number;
  flooded_ratio_pct: number;
}

export interface FloodZoneWritePayload {
  code?: string;
  flood_event_id?: number | null;
  boundary_type: FloodZoneBoundaryType;
  geom?: GeoJSON.Polygon | GeoJSON.MultiPolygon | null;
  center_point?: LatLngPoint | null;
  estimated_radius_m?: number | null;
  started_at: string;
  ended_at?: string | null;
  max_depth_cm: number;
  avg_depth_cm?: number | null;
  data_source?: FloodZoneDataSource | null;
  note?: string | null;
  photos?: string[];
  confirm_out_of_event_range?: boolean;
  confirm_duplicate_new?: boolean;
  save_mode?: 'NORMAL' | 'VERSION';
  recorded_at?: string;
  change_note?: string;
}

export interface FloodZoneWriteResponse {
  zone: FloodZoneDetail;
  saved_version_number?: number | null;
  affected_admin_units: FloodZoneAffectedCommuneSummary[];
  was_clipped: boolean;
  clipping_notice: string | null;
  encroached_units: FloodZoneAffectedCommuneSummary[];
  notifications_sent_count: number;
}

export interface FloodZoneOutOfEventRangeError {
  code: 'ZONE_OUT_OF_EVENT_RANGE';
  detail: string;
  reasons: string[];
  flood_event?: FloodEventSummary;
}

export interface OverlappingFloodZoneCandidate {
  id: number;
  code: string;
  overlap_pct: number;
  started_at: string;
  ended_at: string | null;
  is_active: boolean;
  max_depth_cm: number;
  avg_depth_cm: number | null;
  severity_level: FloodZoneSeverity;
  area_ha: number;
  boundary_type: FloodZoneBoundaryType;
  flood_event_id: number | null;
  flood_event_name: string | null;
  can_update: boolean;
}

export interface FloodZoneDuplicateConflictError {
  code: 'DUPLICATE_FLOOD_ZONE';
  detail: string;
  overlapping_zones: OverlappingFloodZoneCandidate[];
}

export interface FloodZonePhotoUploadResult {
  url: string;
  name: string;
  size: number;
}

export interface FloodZoneManageItem {
  id: number;
  code: string;
  flood_event: {
    id: number;
    code: string;
    name: string;
    status: FloodEventStatus;
  } | null;
  boundary_type: FloodZoneBoundaryType;
  severity_level: FloodZoneSeverity;
  max_depth_cm: number;
  avg_depth_cm: number | null;
  area_ha: number;
  started_at: string;
  ended_at: string | null;
  is_active: boolean;
  is_cancelled: boolean;
  can_edit?: boolean;
  data_source: FloodZoneDataSource | null;
  photos_count: number;
  created_by: FloodZoneCreator;
  communes: Array<{
    id: number;
    commune_name: string | null;
    province_name: string | null;
    flooded_area_ha: number;
    flooded_ratio_pct: number;
  }>;
  bbox: [number, number, number, number] | null;
  created_at: string;
  updated_at: string;
}

export interface FloodZoneManageListResponse {
  count: number;
  page: number;
  page_size: number;
  total_pages: number;
  results: FloodZoneManageItem[];
}

export interface FloodNotificationItem {
  id: number;
  flood_zone: number;
  flood_zone_code: string;
  flood_zone_severity: FloodZoneSeverity;
  flood_zone_is_cancelled: boolean;
  encroached_commune_gid: number;
  encroached_commune_code: string | null;
  encroached_commune_name: string | null;
  encroached_province_name: string | null;
  reporter: number;
  reporter_username: string;
  event_kind: 'CREATE' | 'UPDATE';
  created_at: string;
  is_read: boolean;
  read_at: string | null;
}

export interface FloodNotificationListResponse {
  unread_count: number;
  count: number;
  page: number;
  page_size: number;
  total_pages: number;
  results: FloodNotificationItem[];
}

export type FloodReportType =
  | 'BY_ADMIN_UNIT'
  | 'BY_FLOOD_EVENT'
  | 'REPEATED_FLOOD'
  | 'MONTHLY_TREND';

export type ReportAdminLevel = 'COMMUNE' | 'PROVINCE';

export interface FloodReportRequestPayload {
  report_type: FloodReportType;
  flood_event_id?: number | null;
  date_from?: string | null;
  date_to?: string | null;
  admin_level?: ReportAdminLevel;
  province_codes?: string[];
  admin_unit_ids?: number[];
  repeated_min_events?: number | null;
}

export interface ReportParametersDisplay {
  report_type_label: string;
  flood_event_label: string | null;
  date_from: string | null;
  date_to: string | null;
  admin_level_label: string;
  scope_summary: string;
  repeated_min_events: number | null;
}

export interface FloodReportByAdminRow {
  unit_id: number | null;
  unit_code: string | null;
  unit_name: string | null;
  province_code: string | null;
  province_name: string | null;
  commune_count: number;
  unit_area_ha: number;
  zone_count: number;
  flooded_area_ha: number;
  flooded_ratio_pct: number;
  max_depth_cm: number;
  total_flood_hours: number;
  severity_counts: Record<FloodZoneSeverity, number>;
}

export interface FloodReportByEventRow {
  flood_event_id: number | null;
  event_code: string;
  event_name: string;
  event_type: FloodEventType | null;
  started_at: string | null;
  ended_at: string | null;
  zone_count: number;
  max_depth_cm: number;
  total_area_ha: number;
  affected_communes_count: number;
  affected_roads_count: number;
  flooded_roads_km: number;
  affected_buildings_count: number;
  affected_pois_count: number;
}

export interface FloodReportRepeatedRow {
  unit_id: number | null;
  unit_code: string | null;
  unit_name: string | null;
  province_code: string | null;
  province_name: string | null;
  unit_area_ha: number;
  repeated_area_ha: number;
  repeated_ratio_pct: number;
  max_overlap_events: number;
}

export interface FloodReportMonthlyRow {
  month: string;
  month_label: string;
  zone_count: number;
  event_count: number;
  max_depth_cm: number;
  flooded_area_ha: number;
}

export type FloodReportRow =
  | FloodReportByAdminRow
  | FloodReportByEventRow
  | FloodReportRepeatedRow
  | FloodReportMonthlyRow;

export interface FloodReportPeakZoneRow {
  zone_id: number;
  code: string;
  flood_event_name: string;
  has_versions: boolean;
  version_count: number;
  is_active: boolean;
  peak_label: string;
  peak_recorded_at: string | null;
  peak_area_ha: number;
  peak_max_depth_cm: number;
  peak_severity_level: FloodZoneSeverity;
  current_recorded_at: string | null;
  current_area_ha: number;
  current_max_depth_cm: number;
  current_severity_level: FloodZoneSeverity;
  area_change_ha: number;
  area_change_pct: number;
  depth_change_cm: number;
  is_same_as_current: boolean;
}

export interface FloodReportPeakOverview {
  total_zones: number;
  zones_with_versions_count: number;
  zones_changed_from_peak_count: number;
  active_zones_count: number;
  receded_zones_count: number;
  peak_total_area_ha: number;
  current_total_area_ha: number;
  area_change_ha: number;
  area_change_pct: number;
  peak_max_depth_cm: number;
  current_max_depth_cm: number;
  rows: FloodReportPeakZoneRow[];
}

export interface FloodReportPreviewResponse {
  report_type: FloodReportType;
  parameters: {
    report_type: FloodReportType;
    flood_event_id: number | null;
    date_from: string | null;
    date_to: string | null;
    admin_level: ReportAdminLevel;
    scope_commune_ids: number[] | null;
    repeated_min_events: number | null;
  };
  parameters_hash: string;
  parameters_display: ReportParametersDisplay;
  generated_at: string;
  has_data: boolean;
  empty_message: string | null;
  summary: Record<string, unknown>;
  rows: FloodReportRow[];
  peak_overview?: FloodReportPeakOverview | null;
  notice: string | null;
}

export interface FinalizedReportListItem {
  id: number;
  code: string;
  report_type: FloodReportType;
  report_type_label: string;
  parameters: FloodReportPreviewResponse['parameters'];
  parameters_hash: string;
  parameters_display: ReportParametersDisplay;
  version_number: number;
  summary: Record<string, unknown>;
  finalized_by: number;
  finalized_by_username: string;
  finalized_at: string;
}

export interface FinalizedReportDetailItem extends FinalizedReportListItem {
  result_snapshot: {
    report_type: FloodReportType;
    parameters_display: ReportParametersDisplay;
    generated_at: string;
    summary: Record<string, unknown>;
    rows: FloodReportRow[];
    peak_overview?: FloodReportPeakOverview | null;
    notice?: string | null;
  };
}

export interface FinalizedReportListResponse {
  count: number;
  page: number;
  page_size: number;
  total_pages: number;
  results: FinalizedReportListItem[];
}

export interface FinalizedReportFinalizeResponse {
  detail: string;
  report: FinalizedReportDetailItem;
}

export interface FinalizedReportListParams {
  report_type?: FloodReportType | '';
  parameters_hash?: string;
  q?: string;
  date_from?: string;
  date_to?: string;
  page?: number;
  page_size?: number;
}

export type BasemapLayerKey =
  | 'administrative_boundary'
  | 'roads'
  | 'buildings'
  | 'pois'
  | 'pois_a'
  | 'water';

export type BasemapImportMode = 'REPLACE' | 'APPEND';

export type BasemapFileFormat =
  | 'SHP_ZIP'
  | 'SHP_MULTI'
  | 'SHP_SINGLE'
  | 'KML'
  | 'GEOJSON'
  | 'CSV';

export interface BasemapColumnSpec {
  name: string;
  label: string;
  data_type: 'text' | 'smallint' | 'float';
  max_length: number | null;
}

export interface BasemapImportLogItem {
  id: number;
  import_mode: BasemapImportMode;
  file_format: BasemapFileFormat;
  file_name: string;
  file_size_bytes: number;
  data_source: string;
  source_crs: string;
  source_feature_count: number;
  imported_feature_count: number;
  skipped_feature_count: number;
  previous_feature_count: number;
  column_mapping: Record<string, string>;
  warnings: string[];
  imported_by_username: string | null;
  imported_at: string;
}

export interface BasemapDatasetItem {
  id: number;
  layer_key: BasemapLayerKey;
  name: string;
  description: string;
  db_table: string;
  geometry_type: 'MultiPolygon' | 'MultiLineString' | 'Point';
  geom_family: 'POLYGON' | 'LINE' | 'POINT';
  data_source: string;
  feature_count: number;
  bbox: [number, number, number, number] | null;
  updated_by_username: string | null;
  updated_at: string | null;
  latest_import: BasemapImportLogItem | null;
}

export interface BasemapDatasetDetail extends BasemapDatasetItem {
  breakdown_label: string;
  breakdown: Array<{ label: string; count: number }>;
  columns: BasemapColumnSpec[];
  import_logs: BasemapImportLogItem[];
}

export interface BasemapDatasetFeaturesMeta {
  layer_key: BasemapLayerKey;
  geometry_type: string;
  bbox: [number, number, number, number];
  zoom: number | null;
  limit: number;
  total_in_bbox: number;
  returned_count: number;
  truncated: boolean;
}

export interface BasemapDatasetFeaturesResponse extends GeoJsonData {
  meta: BasemapDatasetFeaturesMeta;
}

export interface BasemapInspectAdminImpact {
  total_officer_assignments: number;
  commune_assignments: number;
  province_assignments: number;
  matched_commune_assignments: number;
  unmatched_commune_assignments: number;
  note: string;
}

export interface BasemapInspectResponse {
  layer_key: BasemapLayerKey;
  dataset_name: string;
  target_geometry_type: string;
  detected_format: BasemapFileFormat;
  file_name: string;
  file_size_bytes: number;
  source_layer_name: string;
  source_geometry_types: string[];
  source_feature_count: number;
  source_crs_name: string | null;
  detected_srid: number | null;
  effective_srid: number;
  has_explicit_crs: boolean;
  extent: [number, number, number, number] | null;
  source_fields: Array<{ name: string; type: string }>;
  target_columns: BasemapColumnSpec[];
  suggested_mapping: Record<string, string | null>;
  sample_rows: Array<Record<string, unknown>>;
  warnings: string[];
  admin_impact: BasemapInspectAdminImpact | null;
}

export interface BasemapImportResponse {
  dataset: BasemapDatasetItem;
  import_log_id: number;
  import_mode: BasemapImportMode;
  file_format: BasemapFileFormat;
  source_feature_count: number;
  imported_feature_count: number;
  skipped_feature_count: number;
  warnings: string[];
}

export interface ReportDocumentMapOptions {
  show_water: boolean;
  show_roads: boolean;
  show_labels: boolean;
  show_zone_labels: boolean;
}

export interface ReportDocumentPayload {
  parent_agency: string;
  issuing_agency: string;
  doc_number: string;
  location_name: string;
  issued_date: string | null;
  doc_title: string;
  subject: string;
  recipient_to: string;
  opening_text: string;
  summary_comment: string;
  recommendations: string;
  recipients_list: string;
  signer_title: string;
  signer_name: string;
  include_map: boolean;
  map_options: ReportDocumentMapOptions;
  landscape_table: boolean;
  include_chart: boolean;
}

export interface ReportDocumentProfile {
  id?: number;
  parent_agency: string;
  issuing_agency: string;
  location_name: string;
  default_recipients: string;
  signer_title: string;
  signer_name: string;
  updated_at?: string;
}

export interface FinalizedReportDocumentDraft extends ReportDocumentPayload {
  id?: number;
  updated_at?: string;
  updated_by_username?: string | null;
}

export interface PreviousReportDocumentDraft extends ReportDocumentPayload {
  source_report_id?: number;
  source_report_code: string;
  source_version_number?: number;
  version_number?: number;
  updated_at?: string;
}

export interface ReportDocumentSuggestedFields {
  doc_title?: string;
  doc_number?: string;
  issued_date: string | null;
  subject: string;
  opening_text: string;
  summary_comment: string;
  recommendations: string;
  recipients_list?: string;
}

export interface ReportDocumentEditorResponse {
  report: FinalizedReportDetailItem;
  profile: ReportDocumentProfile | null;
  draft: FinalizedReportDocumentDraft | null;
  previous_draft: PreviousReportDocumentDraft | null;
  suggested_fields: ReportDocumentSuggestedFields;
}

export interface ReportDocumentSavePayload extends ReportDocumentPayload {
  save_profile?: boolean;
}

export interface ReportDocumentSaveResponse {
  detail: string;
  draft: FinalizedReportDocumentDraft;
  profile: ReportDocumentProfile | null;
}

export interface ReportMapRenderPayload extends ReportDocumentMapOptions {
  map_title?: string;
}

export interface ReportMapRenderResponse {
  image_data_url: string;
  scale_text: string;
  zone_count: number;
  snapshot_zone_count: number | null;
  data_drift_warning: string | null;
  has_peak_difference?: boolean;
  peak_map?: {
    image_data_url: string;
    scale_text: string;
    zone_count: number;
    has_peak_difference: boolean;
  } | null;
}

export interface ReportExportWordPayload extends ReportDocumentPayload {
  save_draft?: boolean;
  save_profile?: boolean;
  chart_image_base64?: string | null;
}


