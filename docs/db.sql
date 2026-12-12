CREATE EXTENSION IF NOT EXISTS postgis;

-- ==========================================
-- 1. BASE DATA LAYERS (FR-10, UC018-UC020)
-- ==========================================

CREATE TABLE administrative_units (
    id              BIGSERIAL PRIMARY KEY,
    code            VARCHAR(20) NOT NULL UNIQUE,
    name            VARCHAR(150) NOT NULL,
    level           VARCHAR(10) NOT NULL CHECK (level IN ('PROVINCE', 'COMMUNE')),
    parent_id       BIGINT REFERENCES administrative_units(id) ON DELETE RESTRICT,
    area_ha         NUMERIC(12, 4) NOT NULL CHECK (area_ha > 0),
    geom            GEOMETRY(MultiPolygon, 4326) NOT NULL,
    CHECK (ST_IsValid(geom))
);

CREATE TABLE roads (
    id              BIGSERIAL PRIMARY KEY,
    name            VARCHAR(200) NOT NULL,
    road_type       VARCHAR(50) NOT NULL,
    geom            GEOMETRY(MultiLineString, 4326) NOT NULL,
    CHECK (ST_IsValid(geom))
);

CREATE TABLE facilities (
    id              BIGSERIAL PRIMARY KEY,
    name            VARCHAR(200) NOT NULL,
    facility_type   VARCHAR(50) NOT NULL, -- SCHOOL, HOSPITAL, GOVERNMENT, MARKET...
    geom            GEOMETRY(Geometry, 4326) NOT NULL,
    CHECK (ST_IsValid(geom)),
    CHECK (GeometryType(geom) IN ('POINT', 'POLYGON', 'MULTIPOLYGON'))
);

-- ==========================================
-- 2. USERS & AUTHORIZATION (FR-11, BR-09)
-- ==========================================

CREATE TABLE users (
    id              BIGSERIAL PRIMARY KEY,
    username        VARCHAR(50) NOT NULL UNIQUE CHECK (username ~ '^[A-Za-z0-9._-]+$'),
    full_name       VARCHAR(150) NOT NULL,
    password_hash   VARCHAR(255) NOT NULL,
    role            VARCHAR(20) NOT NULL CHECK (role IN ('ADMIN', 'OFFICER', 'CITIZEN')),
    status          VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'LOCKED')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Gán một hoặc nhiều đơn vị hành chính cho cán bộ (BR-09)
CREATE TABLE user_administrative_units (
    user_id                 BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    administrative_unit_id  BIGINT NOT NULL REFERENCES administrative_units(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, administrative_unit_id)
);

-- Lưu nguồn và ngày cập nhật cho từng lớp dữ liệu nền (FR-10)
CREATE TABLE base_layer_metadata (
    layer_code      VARCHAR(30) PRIMARY KEY CHECK (layer_code IN ('ADMINISTRATIVE_UNITS', 'ROADS', 'FACILITIES')),
    layer_name      VARCHAR(100) NOT NULL,
    data_source     VARCHAR(255) NOT NULL,
    updated_date    DATE NOT NULL CHECK (updated_date <= CURRENT_DATE),
    updated_by      BIGINT REFERENCES users(id)
);

-- ==========================================
-- 3. FLOOD MANAGEMENT (FR-01, FR-02, FR-07)
-- ==========================================

CREATE TABLE flood_events (
    id              BIGSERIAL PRIMARY KEY,
    code            VARCHAR(30) NOT NULL UNIQUE,
    name            VARCHAR(200) NOT NULL,
    event_type      VARCHAR(20) NOT NULL CHECK (event_type IN ('RAIN', 'STORM', 'HIGH_TIDE', 'FLOOD')),
    started_at      TIMESTAMPTZ NOT NULL,
    ended_at        TIMESTAMPTZ,
    description     TEXT,
    status          VARCHAR(20) NOT NULL DEFAULT 'VISIBLE' CHECK (status IN ('VISIBLE', 'HIDDEN')),
    created_by      BIGINT NOT NULL REFERENCES users(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (ended_at IS NULL OR ended_at > started_at)
);

CREATE TABLE flood_zones (
    id                  BIGSERIAL PRIMARY KEY,
    code                VARCHAR(30) NOT NULL UNIQUE,
    flood_event_id      BIGINT REFERENCES flood_events(id) ON DELETE RESTRICT,
    boundary_type       VARCHAR(20) NOT NULL CHECK (boundary_type IN ('SURVEYED', 'ESTIMATED')),
    -- Lưu tâm và bán kính khi chưa khảo sát được đa giác (BR-04)
    center_point        GEOMETRY(Point, 4326),
    estimated_radius_m  NUMERIC(10, 2) CHECK (estimated_radius_m IS NULL OR estimated_radius_m > 0),
    geom                GEOMETRY(MultiPolygon, 4326) NOT NULL,

    started_at          TIMESTAMPTZ NOT NULL,
    ended_at            TIMESTAMPTZ, -- NULL nghĩa là đang ngập (BR-01)
    max_depth_cm        INTEGER NOT NULL CHECK (max_depth_cm > 0 AND max_depth_cm <= 300),
    avg_depth_cm        INTEGER CHECK (avg_depth_cm IS NULL OR (avg_depth_cm > 0 AND avg_depth_cm <= max_depth_cm)),

    -- Tự động tính mức ngập theo BR-03
    severity_level      VARCHAR(20) GENERATED ALWAYS AS (
        CASE
            WHEN max_depth_cm < 15 THEN 'LIGHT'
            WHEN max_depth_cm < 30 THEN 'MODERATE'
            WHEN max_depth_cm < 50 THEN 'SEVERE'
            ELSE 'EXTREME'
        END
    ) STORED,

    -- Diện tích (ha) tính trên EPSG:3405, tối thiểu 100 m2 = 0.01 ha (BR-04)
    area_ha             NUMERIC(12, 4) NOT NULL CHECK (area_ha >= 0.01),

    data_source         VARCHAR(30) CHECK (data_source IN ('SURVEY', 'CITIZEN_REPORT', 'PHOTO', 'SENSOR')),
    note                TEXT,
    photos              JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_by          BIGINT NOT NULL REFERENCES users(id),
    is_cancelled        BOOLEAN NOT NULL DEFAULT FALSE, -- Hủy mềm theo BR-08
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CHECK (ST_IsValid(geom)),
    CHECK (ended_at IS NULL OR ended_at > started_at),
    CHECK (
        (boundary_type = 'SURVEYED')
        OR (boundary_type = 'ESTIMATED' AND center_point IS NOT NULL AND estimated_radius_m IS NOT NULL)
    )
);

-- Thông báo khi vùng ngập lấn sang đơn vị hành chính khác (BR-10, UC025)
CREATE TABLE notifications (
    id                      BIGSERIAL PRIMARY KEY,
    flood_zone_id           BIGINT NOT NULL REFERENCES flood_zones(id) ON DELETE CASCADE,
    encroached_unit_id      BIGINT NOT NULL REFERENCES administrative_units(id) ON DELETE RESTRICT,
    recipient_id            BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reporter_id             BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    is_read                 BOOLEAN NOT NULL DEFAULT FALSE,
    read_at                 TIMESTAMPTZ
);

-- Báo cáo thiệt hại đã chốt theo phiên bản, bất biến (FR-07, BR-11)
CREATE TABLE finalized_reports (
    id                  BIGSERIAL PRIMARY KEY,
    code                VARCHAR(40) NOT NULL UNIQUE,
    report_type         VARCHAR(30) NOT NULL CHECK (report_type IN ('BY_ADMIN_UNIT', 'BY_FLOOD_EVENT', 'REPEATED_FLOOD', 'MONTHLY_TREND')),
    parameters          JSONB NOT NULL,
    parameters_hash     CHAR(64) NOT NULL, -- SHA-256 của parameters để quản lý version 1, 2, 3...
    version_number      INTEGER NOT NULL CHECK (version_number >= 1),
    result_snapshot     JSONB NOT NULL,
    finalized_by        BIGINT NOT NULL REFERENCES users(id),
    finalized_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (report_type, parameters_hash, version_number)
);

-- Nhật ký thao tác hệ thống, lưu cả GeoJSON ranh giới cũ/mới (FR-11)
CREATE TABLE audit_logs (
    id                  BIGSERIAL PRIMARY KEY,
    entity_type         VARCHAR(30) NOT NULL CHECK (entity_type IN ('FLOOD_EVENT', 'FLOOD_ZONE', 'USER', 'BASE_LAYER', 'FINALIZED_REPORT')),
    entity_id           BIGINT NOT NULL,
    action              VARCHAR(20) NOT NULL CHECK (action IN ('CREATE', 'UPDATE', 'CANCEL', 'RESTORE', 'HIDE', 'UNHIDE', 'DELETE', 'LOCK', 'UNLOCK', 'FINALIZE')),
    old_values          JSONB,
    new_values          JSONB,
    performed_by        BIGINT NOT NULL REFERENCES users(id),
    performed_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ==========================================
-- 4. VIEW FOR DYNAMIC STATUS & DURATION (BR-01)
-- ==========================================

CREATE OR REPLACE VIEW v_active_flood_zones AS
SELECT
    fz.*,
    CASE WHEN fz.ended_at IS NULL THEN 'FLOODING' ELSE 'RECEDED' END AS flood_status,
    ROUND(EXTRACT(EPOCH FROM (COALESCE(fz.ended_at, NOW()) - fz.started_at)) / 3600.0, 2) AS duration_hours
FROM flood_zones fz
WHERE fz.is_cancelled = FALSE;

-- ==========================================
-- 5. SPATIAL (GIST) & ATTRIBUTE INDEXES
-- ==========================================

-- Chỉ mục không gian gốc trên EPSG:4326
CREATE INDEX idx_admin_units_geom ON administrative_units USING GIST (geom);
CREATE INDEX idx_roads_geom ON roads USING GIST (geom);
CREATE INDEX idx_facilities_geom ON facilities USING GIST (geom);
CREATE INDEX idx_flood_zones_geom ON flood_zones USING GIST (geom);

-- Chỉ mục hàm trên EPSG:3405 (tăng tốc ST_DWithin theo mét cho FR-03, FR-05)
CREATE INDEX idx_facilities_geom_3405 ON facilities USING GIST (ST_Transform(geom, 3405));
CREATE INDEX idx_flood_zones_geom_3405 ON flood_zones USING GIST (ST_Transform(geom, 3405));

-- Chỉ mục thuộc tính phục vụ tra cứu và thông báo
CREATE INDEX idx_flood_zones_active_time ON flood_zones (started_at, ended_at) WHERE is_cancelled = FALSE;
CREATE INDEX idx_flood_zones_event ON flood_zones (flood_event_id) WHERE is_cancelled = FALSE;
CREATE INDEX idx_flood_zones_severity ON flood_zones (severity_level) WHERE is_cancelled = FALSE;
CREATE INDEX idx_notifications_unread ON notifications (recipient_id, is_read, created_at DESC);