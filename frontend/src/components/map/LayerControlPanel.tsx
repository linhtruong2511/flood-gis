import {
  AlertCircle,
  Crosshair,
  Globe,
  Layers,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { BASEMAP_LAYERS, BASE_TILE_LAYERS } from '../../config/layers';
import type { LayerState } from '../../types/gis';

interface LayerControlPanelProps {
  activeBaseTile: string;
  onSelectBaseTile: (tileId: string) => void;
  visibleLayers: Record<string, boolean>;
  layerStates: Record<string, LayerState>;
  onToggleLayer: (layerKey: string) => void;
  onFocusLayer: (layerKey: string) => void;
  useBboxFilter: boolean;
  onToggleBboxFilter: (checked: boolean) => void;
  onReloadVisible: () => void;
}

export default function LayerControlPanel({
  activeBaseTile,
  onSelectBaseTile,
  visibleLayers,
  layerStates,
  onToggleLayer,
  onFocusLayer,
  useBboxFilter,
  onToggleBboxFilter,
  onReloadVisible,
}: LayerControlPanelProps) {
  return (
    <aside className="sidebar">
      <div className="sidebar-section">
        <div className="sidebar-section-header">
          <Globe size={16} />
          <h2>Bản đồ nền</h2>
        </div>
        <div className="tile-grid">
          {BASE_TILE_LAYERS.map((tile) => (
            <button
              key={tile.id}
              type="button"
              className={`tile-chip ${activeBaseTile === tile.id ? 'selected' : ''}`}
              onClick={() => onSelectBaseTile(tile.id)}
            >
              {tile.name}
            </button>
          ))}
        </div>
      </div>

      <div className="sidebar-section sidebar-layers">
        <div className="sidebar-section-header between">
          <div className="header-title-group">
            <Layers size={16} />
            <h2>Các lớp Basemap</h2>
          </div>
          <button
            type="button"
            className="icon-btn icon-btn-sm"
            onClick={onReloadVisible}
            title="Tải lại các lớp đang bật"
            aria-label="Tải lại các lớp đang bật"
          >
            <RefreshCw size={14} />
          </button>
        </div>

        <label className="bbox-toggle">
          <input
            type="checkbox"
            checked={useBboxFilter}
            onChange={(e) => onToggleBboxFilter(e.target.checked)}
          />
          <span>Chỉ tải dữ liệu trong khung nhìn (in_bbox)</span>
        </label>

        <ul className="layer-list">
          {BASEMAP_LAYERS.map((layer) => {
            const isChecked = Boolean(visibleLayers[layer.key]);
            const state = layerStates[layer.key];
            const featureCount = state?.data?.features?.length ?? null;

            return (
              <li key={layer.key} className={`layer-item ${isChecked ? 'active' : ''}`}>
                <label className="layer-label">
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => onToggleLayer(layer.key)}
                  />
                  <span
                    className={`layer-swatch ${layer.geometryType}`}
                    style={{ backgroundColor: layer.color }}
                  />
                  <span className="layer-name">{layer.name}</span>
                </label>

                <div className="layer-meta">
                  {state?.loading && <Loader2 size={14} className="spin text-muted" />}
                  {!state?.loading && state?.error && (
                    <span className="layer-error" title={state.error}>
                      <AlertCircle size={14} />
                    </span>
                  )}
                  {!state?.loading && !state?.error && isChecked && featureCount !== null && (
                    <>
                      <span className="feature-badge">{featureCount}</span>
                      {featureCount > 0 && (
                        <button
                          type="button"
                          className="icon-btn icon-btn-xs"
                          onClick={() => onFocusLayer(layer.key)}
                          title="Phóng tới lớp này"
                          aria-label={`Phóng tới ${layer.name}`}
                        >
                          <Crosshair size={13} />
                        </button>
                      )}
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </aside>
  );
}
