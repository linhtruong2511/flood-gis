import L from 'leaflet';
import { useEffect, useMemo } from 'react';
import { MapContainer, ScaleControl, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import {
  BASEMAP_LAYERS,
  BASE_TILE_LAYERS,
  DEFAULT_MAP_CENTER,
  DEFAULT_MAP_ZOOM,
} from '../../config/layers';
import type { FocusGeoJsonTarget, LayerState } from '../../types/gis';
import GeoJsonLayer from './GeoJsonLayer';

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
  focusGeoJson: FocusGeoJsonTarget | null;
}

function BoundsController({ focusGeoJson }: BoundsControllerProps) {
  const map = useMap();

  useEffect(() => {
    if (!focusGeoJson?.data?.features?.length) return;
    try {
      const bounds = L.geoJSON(focusGeoJson.data).getBounds();
      if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [32, 32], maxZoom: 16 });
      }
    } catch {
      // Bỏ qua nếu geometry không hợp lệ
    }
  }, [focusGeoJson, map]);

  return null;
}

interface MapViewProps {
  activeBaseTile: string;
  visibleLayers: Record<string, boolean>;
  layerStates: Record<string, LayerState>;
  useBboxFilter: boolean;
  onBoundsChange: (bbox: string) => void;
  focusGeoJson: FocusGeoJsonTarget | null;
}

export default function MapView({
  activeBaseTile,
  visibleLayers,
  layerStates,
  useBboxFilter,
  onBoundsChange,
  focusGeoJson,
}: MapViewProps) {
  const selectedTile = useMemo(
    () => BASE_TILE_LAYERS.find((t) => t.id === activeBaseTile) || BASE_TILE_LAYERS[0],
    [activeBaseTile]
  );

  return (
    <div className="map-wrapper">
      <MapContainer
        center={DEFAULT_MAP_CENTER}
        zoom={DEFAULT_MAP_ZOOM}
        className="leaflet-root"
        preferCanvas
      >
        <TileLayer
          key={selectedTile.id}
          url={selectedTile.url}
          attribution={selectedTile.attribution}
        />
        <ScaleControl position="bottomright" imperial={false} />
        <BboxWatcher enabled={useBboxFilter} onBoundsChange={onBoundsChange} />
        <BoundsController focusGeoJson={focusGeoJson} />

        {BASEMAP_LAYERS.map((layerConfig) => {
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
