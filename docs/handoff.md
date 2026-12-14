# Handoff - Phiên làm việc gần nhất

## Thời gian: 2026-12-14 (tái cấu trúc `config/` & `utils/` cho Frontend)

## Những gì đã thực hiện
- Rà soát toàn bộ `frontend/src/pages/` và `frontend/src/components/` để tách hằng số/cấu hình domain sang `frontend/src/config/` và hàm dùng chung sang `frontend/src/utils/` (đồng thời xóa thư mục `frontend/src/core/` trống theo thống nhất với người dùng):
  - **`frontend/src/config/`**:
    - `flood.ts`: `FLOOD_SEVERITY_STYLES`, `DEFAULT_SEVERITY_STYLE`, `SEVERITY_FILTER_OPTIONS`, `LEGEND_SEVERITY_ITEMS`, `EVENT_TYPE_LABELS`, `BOUNDARY_TYPE_LABELS`, `DATA_SOURCE_LABELS`, `MAX_BUFFER_METERS`.
    - `mapStyles.ts`: toàn bộ `PathOptions` và `CircleMarkerOptions` cho lớp tác động & hiệu ứng nhấp nháy (`ADMIN_UNFLOODED_STYLE`, `ADMIN_FLOODED_STYLE`, `FLOODED_ROAD_*`, `FLOODED_BUILDING_*`, `FLOODED_POI_*`, `NEARBY_*`, `FLASH_*`).
    - `validation.ts`: `USERNAME_REGEX`.
  - **`frontend/src/utils/`**:
    - `format.ts`: `formatNumber`, `formatMetric`, `formatAreaHa`, `formatDateTime`, `formatCenterPoint`, `formatPopulation`, `formatPoiSource`, `formatRoadMeta`, `formatFclassLabel`, `escapeHtml`.
    - `flood.ts`: `getSeverityConfig`, `resolveEventName`, `resolveZoneId`, `isFloodZoneActive`, `isElevatedRoadWarning`, `normalizeFloodZoneCollection`, `getFloodZoneStyle`.
    - `error.ts`: `extractErrorMessage` (hỗ trợ cả `detail` và lỗi theo field như `buffer_m`).
    - `leaflet.ts`: `fitMapToGeoJson`, `fitMapToImpactGeometry`, `appendPopupRow`, `buildImpactPopupElement`.
  - **`frontend/src/types/gis.ts`**: bổ sung `FloodEventLookupValue` và `FloodEventLookup` để tránh component import type chéo.
  - **Refactor các page/component**: `RegisterPage.tsx`, `MapPage.tsx`, `GeoJsonLayer.tsx`, `FloodZonesLayer.tsx`, `LayerControlPanel.tsx`, `FloodZoneDetailModal.tsx`, `AffectedAreaPanel.tsx`, `MapView.tsx`.
  - **Kiểm tra**: `npm --prefix frontend run build` (`tsc --noEmit && vite build`) pass hoàn toàn (exit code 0, `dist/assets/index-BnS--F0j.js` built in 5.39s).

## Lưu ý cho phiên tiếp theo
- Hệ thống hiện còn bảng `administrative_units` (66 dòng theo `docs/db.sql`); khi triển khai **UC006 (Tra cứu vùng ngập theo đơn vị hành chính)** cần thống nhất dùng `administrative_boundary` hoặc đồng bộ nguồn dữ liệu.
- Các UC tiếp theo ở frontend nên tái sử dụng trực tiếp `config/{flood,mapStyles,validation}.ts` và `utils/{format,flood,error,leaflet}.ts` thay vì khai báo lại cục bộ.
