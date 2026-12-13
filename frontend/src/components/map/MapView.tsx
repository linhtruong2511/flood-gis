import L from 'leaflet';
import { useEffect, useMemo, useRef } from 'react';
import {
  LayersControl,
  MapContainer,
  ScaleControl,
  TileLayer,
  useMap,
} from 'react-leaflet';
import {
  BASE_TILE_LAYERS,
  DEFAULT_MAP_CENTER,
  DEFAULT_MAP_ZOOM,
} from '../../config/layers';
import type { FloodZoneCollection, FloodZoneFeature } from '../../types/gis';
import FloodZonesLayer, { type FloodEventLookup } from './FloodZonesLayer';

const noopOpenZoneDetail = () => {};

interface BoundsControllerProps {
  floodZones: FloodZoneCollection | null;
  focusedZone?: FloodZoneFeature | null;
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

function BoundsController({ floodZones, focusedZone = null }: BoundsControllerProps) {
  const map = useMap();
  const hasAutoFittedRef = useRef(false);

  useEffect(() => {
    if (!focusedZone?.geometry) return;
    hasAutoFittedRef.current = true;
    fitMapToGeoJson(map, focusedZone);
  }, [focusedZone, map]);

  useEffect(() => {
    if (hasAutoFittedRef.current || focusedZone) return;
    if (!floodZones?.features?.length) return;
    hasAutoFittedRef.current = true;
    fitMapToGeoJson(map, floodZones);
  }, [floodZones, focusedZone, map]);

  return null;
}

export interface MapViewProps {
  floodZones?: FloodZoneCollection | FloodZoneFeature[] | null;
  selectedEventId?: number | null;
  focusedZone?: FloodZoneFeature | null;
  focusedZoneId?: number | null;
  eventsById?: FloodEventLookup;
  onOpenZoneDetail?: (zoneId: number) => void;
}

export default function MapView({
  floodZones = null,
  selectedEventId = null,
  focusedZone = null,
  focusedZoneId = null,
  eventsById,
  onOpenZoneDetail,
}: MapViewProps) {
  const floodZoneCollection = useMemo<FloodZoneCollection | null>(() => {
    if (!floodZones) return null;
    if (Array.isArray(floodZones)) {
      return {
        type: 'FeatureCollection',
        features: floodZones,
      };
    }
    return floodZones;
  }, [floodZones]);

  return (
    <div className="map-wrapper">
      <MapContainer
        center={DEFAULT_MAP_CENTER}
        zoom={DEFAULT_MAP_ZOOM}
        className="leaflet-root"
        preferCanvas
      >
        <LayersControl position="topright">
          {BASE_TILE_LAYERS.map((tile, index) => (
            <LayersControl.BaseLayer
              key={tile.id}
              name={tile.name}
              checked={index === 0}
            >
              <TileLayer url={tile.url} attribution={tile.attribution} />
            </LayersControl.BaseLayer>
          ))}
        </LayersControl>

        <ScaleControl position="bottomright" imperial={false} />
        <BoundsController floodZones={floodZoneCollection} focusedZone={focusedZone} />

        <FloodZonesLayer
          data={floodZoneCollection}
          selectedEventId={selectedEventId}
          focusedZoneId={focusedZoneId ?? focusedZone?.id ?? null}
          focusedZone={focusedZone}
          eventsById={eventsById}
          onOpenZoneDetail={onOpenZoneDetail ?? noopOpenZoneDetail}
        />
      </MapContainer>
    </div>
  );
}
