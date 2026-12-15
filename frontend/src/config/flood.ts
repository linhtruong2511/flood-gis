import type {
  AuditAction,
  AuditEntityType,
  FloodEventType,
  FloodReportType,
  FloodZoneBoundaryType,
  FloodZoneDataSource,
  FloodZoneSeverity,
  ReportAdminLevel,
} from '../types/gis';

export interface FloodSeverityStyleConfig {
  label: string;
  color: string;
  fillColor: string;
}

export const FLOOD_SEVERITY_STYLES: Record<FloodZoneSeverity, FloodSeverityStyleConfig> = {
  LIGHT: {
    label: 'Nhẹ',
    color: '#0284c7',
    fillColor: '#38bdf8',
  },
  MODERATE: {
    label: 'Trung bình',
    color: '#ca8a04',
    fillColor: '#facc15',
  },
  SEVERE: {
    label: 'Nặng',
    color: '#ea580c',
    fillColor: '#f97316',
  },
  EXTREME: {
    label: 'Rất nặng',
    color: '#b91c1c',
    fillColor: '#ef4444',
  },
};

export const DEFAULT_SEVERITY_STYLE: FloodSeverityStyleConfig = {
  label: 'Không xác định',
  color: '#0369a1',
  fillColor: '#0ea5e9',
};

export const SEVERITY_FILTER_OPTIONS: Array<{
  value: FloodZoneSeverity;
  label: string;
  shortLabel: string;
  color: string;
  fillColor: string;
}> = [
  {
    value: 'LIGHT',
    label: FLOOD_SEVERITY_STYLES.LIGHT.label,
    shortLabel: 'Nhẹ',
    color: FLOOD_SEVERITY_STYLES.LIGHT.color,
    fillColor: FLOOD_SEVERITY_STYLES.LIGHT.fillColor,
  },
  {
    value: 'MODERATE',
    label: FLOOD_SEVERITY_STYLES.MODERATE.label,
    shortLabel: 'Trung bình',
    color: FLOOD_SEVERITY_STYLES.MODERATE.color,
    fillColor: FLOOD_SEVERITY_STYLES.MODERATE.fillColor,
  },
  {
    value: 'SEVERE',
    label: FLOOD_SEVERITY_STYLES.SEVERE.label,
    shortLabel: 'Nặng',
    color: FLOOD_SEVERITY_STYLES.SEVERE.color,
    fillColor: FLOOD_SEVERITY_STYLES.SEVERE.fillColor,
  },
  {
    value: 'EXTREME',
    label: 'Đặc biệt nghiêm trọng',
    shortLabel: 'ĐB nghiêm trọng',
    color: FLOOD_SEVERITY_STYLES.EXTREME.color,
    fillColor: FLOOD_SEVERITY_STYLES.EXTREME.fillColor,
  },
];

export const LEGEND_SEVERITY_ITEMS: ReadonlyArray<{
  key: FloodZoneSeverity;
  label: string;
  color: string;
  fillColor: string;
}> = SEVERITY_FILTER_OPTIONS.map(({ value, label, color, fillColor }) => ({
  key: value,
  label,
  color,
  fillColor,
}));

export const EVENT_TYPE_LABELS: Record<FloodEventType, string> = {
  RAIN: 'Mưa lớn',
  STORM: 'Bão',
  HIGH_TIDE: 'Triều cường',
  FLOOD: 'Lũ lụt',
};

export const EVENT_TYPE_OPTIONS: ReadonlyArray<{
  value: FloodEventType;
  label: string;
}> = [
  { value: 'RAIN', label: 'Mưa' },
  { value: 'STORM', label: 'Bão' },
  { value: 'HIGH_TIDE', label: 'Triều cường' },
  { value: 'FLOOD', label: 'Lũ' },
];

export const AUDIT_ENTITY_TYPE_LABELS: Record<AuditEntityType, string> = {
  FLOOD_EVENT: 'Đợt ngập',
  FLOOD_ZONE: 'Vùng ngập',
  USER: 'Tài khoản',
  BASE_LAYER: 'Dữ liệu nền',
  FINALIZED_REPORT: 'Báo cáo chốt',
};

export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  CREATE: 'Thêm mới',
  UPDATE: 'Cập nhật',
  CANCEL: 'Hủy',
  RESTORE: 'Khôi phục',
  HIDE: 'Ẩn',
  UNHIDE: 'Hiện lại',
  DELETE: 'Xóa',
  LOCK: 'Khóa',
  UNLOCK: 'Mở khóa',
  FINALIZE: 'Chốt báo cáo',
};

export const AUDIT_FIELD_LABELS: Record<string, string> = {
  id: 'Mã số',
  code: 'Mã',
  name: 'Tên',
  event_type: 'Loại đợt',
  started_at: 'Thời điểm bắt đầu',
  ended_at: 'Thời điểm kết thúc',
  description: 'Mô tả',
  status: 'Trạng thái',
  username: 'Tên đăng nhập',
  role: 'Vai trò',
  geom: 'Ranh giới hình học',
};

export const BOUNDARY_TYPE_LABELS: Record<FloodZoneBoundaryType, string> = {
  SURVEYED: 'Khảo sát thực địa',
  ESTIMATED: 'Ước lượng bán kính',
};

export const DATA_SOURCE_LABELS: Record<FloodZoneDataSource, string> = {
  SURVEY: 'Khảo sát thực địa',
  CITIZEN_REPORT: 'Người dân phản ánh',
  PHOTO: 'Hình ảnh hiện trường',
  SENSOR: 'Cảm biến',
};

export const MAX_BUFFER_METERS = 5000;
export const DEFAULT_SEARCH_RADIUS_METERS = 500;
export const MAX_SEARCH_RADIUS_METERS = 5000;
export const MAX_ESTIMATED_RADIUS_METERS = 1000;
export const SEARCH_DEFAULT_PAGE_SIZE = 20;

export const BOUNDARY_TYPE_OPTIONS: ReadonlyArray<{
  value: FloodZoneBoundaryType;
  label: string;
}> = [
  { value: 'SURVEYED', label: 'Đo đạc (Vẽ đa giác)' },
  { value: 'ESTIMATED', label: 'Ước tính (Tâm & bán kính)' },
];

export const DATA_SOURCE_OPTIONS: ReadonlyArray<{
  value: FloodZoneDataSource;
  label: string;
}> = [
  { value: 'SURVEY', label: 'Khảo sát thực địa' },
  { value: 'CITIZEN_REPORT', label: 'Người dân báo' },
  { value: 'PHOTO', label: 'Ảnh chụp' },
  { value: 'SENSOR', label: 'Cảm biến' },
];

export function computeSeverityFromDepth(maxDepthCm: number): FloodZoneSeverity {
  if (maxDepthCm < 15) return 'LIGHT';
  if (maxDepthCm < 30) return 'MODERATE';
  if (maxDepthCm < 50) return 'SEVERE';
  return 'EXTREME';
}

export interface SearchQuickPreset {
  id: string;
  label: string;
  description: string;
  patch: {
    q?: string;
    severities?: FloodZoneSeverity[];
    status?: 'ALL' | 'ACTIVE' | 'RECEDED';
    depthMin?: string;
    depthMax?: string;
    dateFrom?: string;
    dateTo?: string;
    radiusM?: string;
    spatialMode?: 'NONE' | 'POLYGON' | 'POINT_RADIUS';
  };
}

export const SEARCH_QUICK_PRESETS: ReadonlyArray<SearchQuickPreset> = [
  {
    id: 'active-now',
    label: 'Đang ngập',
    description: 'Điền trạng thái: Đang ngập',
    patch: { status: 'ACTIVE' },
  },
  {
    id: 'severe-extreme',
    label: 'Nặng & ĐB nghiêm trọng',
    description: 'Chọn mức ngập Nặng và Đặc biệt nghiêm trọng',
    patch: { severities: ['SEVERE', 'EXTREME'] },
  },
  {
    id: 'depth-50-plus',
    label: 'Độ sâu ≥ 50 cm',
    description: 'Điền độ sâu tối thiểu 50 cm',
    patch: { depthMin: '50', depthMax: '' },
  },
  {
    id: 'kw-yagi',
    label: 'Bão YAGI',
    description: 'Điền từ khóa: YAGI',
    patch: { q: 'YAGI' },
  },
  {
    id: 'kw-hong-ha',
    label: 'Phường Hồng Hà',
    description: 'Điền từ khóa: Hồng Hà',
    patch: { q: 'Hồng Hà' },
  },
  {
    id: 'kw-copernicus',
    label: 'Copernicus 2024',
    description: 'Điền từ khóa Copernicus và năm 2024',
    patch: { q: 'Copernicus', dateFrom: '2024-09-01', dateTo: '2024-09-30' },
  },
];

export const REPORT_TYPE_LABELS: Record<FloodReportType, string> = {
  BY_ADMIN_UNIT: 'Thống kê theo đơn vị hành chính',
  BY_FLOOD_EVENT: 'Thống kê theo đợt ngập',
  REPEATED_FLOOD: 'Khu vực ngập lặp lại',
  MONTHLY_TREND: 'Biểu đồ diện tích ngập theo tháng',
};

export const REPORT_TYPE_OPTIONS: ReadonlyArray<{
  value: FloodReportType;
  label: string;
  description: string;
}> = [
  {
    value: 'BY_ADMIN_UNIT',
    label: REPORT_TYPE_LABELS.BY_ADMIN_UNIT,
    description: 'Số vùng ngập, diện tích & tỷ lệ ngập, độ sâu tối đa, giờ ngập, phân mức.',
  },
  {
    value: 'BY_FLOOD_EVENT',
    label: REPORT_TYPE_LABELS.BY_FLOOD_EVENT,
    description: 'Tổng diện tích ngập, số xã, số km đường và công trình bị ngập theo đợt.',
  },
  {
    value: 'REPEATED_FLOOD',
    label: REPORT_TYPE_LABELS.REPEATED_FLOOD,
    description: 'Phần diện tích bị ngập lặp lại từ N đợt trở lên trong kỳ.',
  },
  {
    value: 'MONTHLY_TREND',
    label: REPORT_TYPE_LABELS.MONTHLY_TREND,
    description: 'Biểu đồ diễn biến diện tích ngập đã gộp qua từng tháng.',
  },
];

export const REPORT_ADMIN_LEVEL_OPTIONS: ReadonlyArray<{
  value: ReportAdminLevel;
  label: string;
}> = [
  { value: 'COMMUNE', label: 'Cấp Xã/Phường' },
  { value: 'PROVINCE', label: 'Cấp Tỉnh/Thành phố' },
];

