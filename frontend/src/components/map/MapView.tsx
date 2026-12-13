import L from 'leaflet';
import { useEffect, useMemo } from 'react';
import {
  LayersControl,
  MapContainer,
  ScaleControl,
  TileLayer,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import {
  BASEMAP_LAYERS,
  BASE_TILE_LAYERS,
  DEFAULT_MAP_CENTER,
  DEFAULT_MAP_ZOOM,
} from '../../config/layers';
import type {
  FloodZoneCollection,
  FloodZoneFeature,
  FocusGeoJsonTarget,
  LayerState,
} from '../../types/gis';
import FloodZonesLayer, { type FloodEventLookup } from './FloodZonesLayer';
import GeoJsonLayer from './GeoJsonLayer';

const noopOpenZoneDetail = () => {};

interface BboxWatcherProps {
  enabled: boolean;
  onBoundsChange: (bbox: string) => void;
}

function BboxWatcher({ enabled, onBoundsChange }: BboxWatcherProps) {
  const map = useMapEvents({
    moveend: () => {
      if (!enabled) return;
      const b = map.getBounds();
      onBoundsChange(`${b.getWest()},${b.getSouth()},${b.getEast()},${b.getNorth()}`);
    },
  });

  useEffect(() => {
    if (!enabled) return;
    const b = map.getBounds();
    onBoundsChange(`${b.getWest()},${b.getSouth()},${b.getEast()},${b.getNorth()}`);
  }, [enabled, map, onBoundsChange]);

  return null;
}

interface BoundsControllerProps {
  focusedZone?: FloodZoneFeature | null;
  focusGeoJson?: FocusGeoJsonTarget | null;
}

function fitMapToGeoJson(map: L.Map, geoJson: GeoJSON.GeoJsonObject): void {
  try {
    const bounds = L.geoJSON(geoJson).getBounds();
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [32, 32], maxZoom: 16 });
    }
  } catch {
    // Bỏ qua nếu geometry không hợp lệ
  }
}

function BoundsController({ focusedZone = null, focusGeoJson = null }: BoundsControllerProps) {
  const map = useMap();

  useEffect(() => {
    if (!focusedZone?.geometry) return;
    fitMapToGeoJson(map, focusedZone);
  }, [focusedZone, map]);

  useEffect(() => {
    if (!focusGeoJson?.data?.features?.length) return;
    fitMapToGeoJson(map, focusGeoJson.data);
  }, [focusGeoJson, map]);

  return null;
}

export interface MapViewProps {
  floodZones?: FloodZoneCollection | FloodZoneFeature[] | null;
  selectedEventId?: number | null;
  focusedZone?: FloodZoneFeature | null;
  focusedZoneId?: number | null;
  eventsById?: FloodEventLookup;
  onOpenZoneDetail?: (zoneId: number) => void;
  // Props basemap cũ giữ tạm dạng optional để tương thích ngược trước T008
  activeBaseTile?: string;
  visibleLayers?: Record<string, boolean>;
  layerStates?: Record<string, LayerState>;
  useBboxFilter?: boolean;
  onBoundsChange?: (bbox: string) => void;
  focusGeoJson?: FocusGeoJsonTarget | null;
}

export default function MapView({
  floodZones = null,
  selectedEventId = null,
  focusedZone = null,
  focusedZoneId = null,
  eventsById,
  onOpenZoneDetail,
  activeBaseTile,
  visibleLayers,
  layerStates,
  useBboxFilter = false,
  onBoundsChange,
  focusGeoJson = null,
}: MapViewProps) {
  const defaultBaseTileId = useMemo(() => {
    if (activeBaseTile && BASE_TILE_LAYERS.some((tile) => tile.id === activeBaseTile)) {
      return activeBaseTile;
    }
    return BASE_TILE_LAYERS[0]?.id;
  }, [activeBaseTile]);

  return (
    <div className="map-wrapper">
      <MapContainer
        center={DEFAULT_MAP_CENTER}
        zoom={DEFAULT_MAP_ZOOM}
        className="leaflet-root"
        preferCanvas
      >
        <LayersControl position="topright">
          {BASE_TILE_LAYERS.map((tile) => (
            <LayersControl.BaseLayer
              key={tile.id}
              name={tile.name}
              checked={tile.id === defaultBaseTileId}
            >
              <TileLayer url={tile.url} attribution={tile.attribution} />
            </LayersControl.BaseLayer>
          ))}
        </LayersControl>

        <ScaleControl position="bottomright" imperial={false} />
        {onBoundsChange && (
          <BboxWatcher enabled={useBboxFilter} onBoundsChange={onBoundsChange} />
        )}
        <BoundsController focusedZone={focusedZone} focusGeoJson={focusGeoJson} />

        <FloodZonesLayer
          data={floodZones}
          selectedEventId={selectedEventId}
          focusedZoneId={focusedZoneId ?? focusedZone?.id ?? null}
          focusedZone={focusedZone}
          eventsById={eventsById}
          onOpenZoneDetail={onOpenZoneDetail ?? noopOpenZoneDetail}
        />

        {visibleLayers &&
          layerStates &&
          BASEMAP_LAYERS.map((layerConfig) => {
            if (!visibleLayers[layerConfig.key]) return null;
            const state = layerStates[layerConfig.key];
            if (!state?.data) return null;
            return (
              <GeoJsonLayer
                key={layerConfig.key}
                layerConfig={layerConfig}
                data={state.data}
                version={state.version ?? 0}
              />
            );
          })}
      </MapContainer>
    </div>
  );
}
