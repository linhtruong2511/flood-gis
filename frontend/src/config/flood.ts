import type {
  FloodEventType,
  FloodZoneBoundaryType,
  FloodZoneDataSource,
  FloodZoneSeverity,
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
