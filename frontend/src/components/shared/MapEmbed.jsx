import React, { useState, useMemo, useEffect, useRef } from 'react';
import Map, { Marker, Popup, NavigationControl, FullscreenControl, Source, Layer } from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useStore } from '../../hooks/useStore';

// OpenStreetMap raster tiles — no API key or account needed.
// Usage policy (attribution required, no heavy/bulk use): https://operations.osmfoundation.org/policies/tiles/
// For production traffic, point VITE_MAP_TILE_URL at a self-hosted or commercial
// tile server (same {z}/{x}/{y} format) — no code change needed.
const OSM_TILE_URL =
  import.meta.env.VITE_MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

const MAP_STYLE = {
  version: 8,
  sources: {
    osm: {
      type: 'raster',
      tiles: [OSM_TILE_URL],
      tileSize: 256,
      maxzoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
    },
  },
  layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
};

function getDistance(lat1, lon1, lat2, lon2) {
  const p = 0.017453292519943295;
  const c = Math.cos;
  const a = 0.5 - c((lat2 - lat1) * p) / 2 +
    c(lat1 * p) * c(lat2 * p) * (1 - c((lon2 - lon1) * p)) / 2;
  return 12742 * Math.asin(Math.sqrt(a)); 
}

export default function MapEmbed({ targetHospitalId, height = '100%', showAllHospitals = true, follow = false }) {
  const hospitals = useStore(s => s.hospitals);
  const ambulances = useStore(s => s.ambulances);
  const patients = useStore(s => s.patients);
  const roadblocks = useStore(s => s.roadblocks); // Twist 2
  const center = useMemo(() => ({ lat: 18.5204, lng: 73.8567 }), []);

  const [popupInfo, setPopupInfo] = useState(null);

  const [viewState, setViewState] = useState({
    longitude: center.lng,
    latitude: center.lat,
    zoom: 12,
    pitch: 0, // flat map: OSM raster tiles have no building geometry to extrude
    bearing: 0,
  });

  // Driver view: keep the active ambulance centred and zoomed in so its movement is visible.
  const activeAmbId = useStore(s => s.activeAmbulanceId);
  const followAmb = ambulances.find(a => a.id === activeAmbId);
  const zoomedRef = useRef(false);
  useEffect(() => {
    if (!follow || !followAmb || followAmb.current_lat == null) return;
    setViewState(v => ({
      ...v,
      longitude: Number(followAmb.current_lng),
      latitude: Number(followAmb.current_lat),
      zoom: zoomedRef.current ? v.zoom : 14.5,
    }));
    zoomedRef.current = true;
  }, [follow, followAmb?.current_lat, followAmb?.current_lng]); // eslint-disable-line react-hooks/exhaustive-deps

  const displayHospitals = useMemo(() => {
    // If showAllHospitals is on, limits don't apply
    if (showAllHospitals) return hospitals;

    // Filter for active ambulances that are routing to a hospital
    const activeRouteHosps = new Set(
      ambulances
        .filter(a => ['en_route_to_hospital', 'en_route'].includes(a.status) && a.assigned_hospital_id)
        .map(a => a.assigned_hospital_id)
    );
    
    if (activeRouteHosps.size > 0 && targetHospitalId) {
      // Focus strictly on the target OR the active routing ones
      return hospitals.filter(h => activeRouteHosps.has(h.id) || h.id === targetHospitalId);
    }
    else if (activeRouteHosps.size > 0) {
      // Focus strictly on the active routing node
      return hospitals.filter(h => activeRouteHosps.has(h.id));
    }
    else if (targetHospitalId) {
      // Focus just on the selected one
      return hospitals.filter(h => h.id === targetHospitalId);
    }

    // Default: Limit to 15 important hospitals if no routing/target is happening
    return hospitals.slice(0, 15);
  }, [hospitals, showAllHospitals, targetHospitalId, ambulances]);

  return (
    <div style={{ height, width: '100%', position: 'relative' }}>
      <Map
        {...viewState}
        onMove={evt => setViewState(evt.viewState)}
        style={{ width: '100%', height: '100%' }}
        mapStyle={MAP_STYLE}
        maxZoom={19}
      >
        <NavigationControl position="top-right" />
        <FullscreenControl position="top-right" />

        {/* Dynamic Roadblocks */}
        {roadblocks?.map((rb, i) => (
          <Marker
              key={`rb-${i}`}
              longitude={rb.lng}
              latitude={rb.lat}
              anchor="center"
          >
            <div className="relative flex items-center justify-center">
              <div 
                className="absolute bg-rose-500 opacity-30 rounded-full animate-pulse pointer-events-none" 
                style={{ width: `${rb.radius_km * 20}px`, height: `${rb.radius_km * 20}px` }} 
              />
              <div className="text-2xl bg-white rounded-full p-1 shadow-lg z-10 border-2 border-rose-500">
                🚧
              </div>
            </div>
          </Marker>
        ))}

        {/* Hospitals */}
        {displayHospitals.map(h => {
          const isTarget = h.id === targetHospitalId;
          const pts = patients.filter(p => p.assigned_hospital_id === h.id);

          return (
            <Marker
              key={h.id}
              longitude={h.lng}
              latitude={h.lat}
              anchor="center"
              onClick={e => {
                e.originalEvent.stopPropagation();
                setPopupInfo({ type: 'hospital', data: h, patients: pts });
              }}
            >
              <div
                style={{
                  width: isTarget ? '24px' : '16px',
                  height: isTarget ? '24px' : '16px',
                  borderRadius: '50%',
                    backgroundColor: '#10b981', // green dot
                  border: isTarget ? '3px solid white' : '2px solid white',
                  cursor: 'pointer',
                  boxShadow: '0 0 10px rgba(0,0,0,0.3)',
                }}
              />
            </Marker>
          );
        })}

        
        {/* Ambulance Routes */}
        {ambulances.map(a => {
          if (a.assigned_hospital_id) {
            const h = hospitals.find(h => h.id === a.assigned_hospital_id);
            if (h) {
              const data = {
                type: 'Feature',
                geometry: {
                  type: 'LineString',
                  coordinates: a.route ? a.route : [[a.current_lng, a.current_lat], [h.lng, h.lat]]
                }
              };
              return (
                <Source key={'src-'+a.id} id={'src-'+a.id} type="geojson" data={data}>
                  <Layer
                    id={'route-'+a.id}
                    type="line"
                    paint={{
                      'line-color': '#0ea5e9',
                      'line-width': 4,
                      'line-dasharray': [2, 2]
                    }}
                  />
                </Source>
              );
            }
          }
          return null;
        })}

        {/* Ambulances */}
        {ambulances.map(a => (
          <Marker
            key={a.id}
            longitude={a.current_lng}
            latitude={a.current_lat}
            anchor="center"
            onClick={e => {
              e.originalEvent.stopPropagation();
              setPopupInfo({ type: 'ambulance', data: a });
            }}
          >
            <div
              style={{
                width: '18px',
                height: '18px',
                backgroundColor: '#ef4444', // red ambulance
                  animation: 'bounce-pulse 1.5s infinite',
                borderRadius: '50%',
                border: '2px solid white',
                cursor: 'pointer',
                boxShadow: '0 0 8px rgba(0,0,0,0.4)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '10px'
              }}
              title={a.call_sign}
            >
              🚑
            </div>
          </Marker>
        ))}

        {popupInfo && (
          <Popup
            longitude={popupInfo.type === 'hospital' ? popupInfo.data.lng : popupInfo.data.current_lng}
            latitude={popupInfo.type === 'hospital' ? popupInfo.data.lat : popupInfo.data.current_lat}
            anchor="bottom"
            onClose={() => setPopupInfo(null)}
            closeOnClick={false}
          >
            {popupInfo.type === 'hospital' ? (
              <div style={{ fontFamily: 'Inter, sans-serif', color: '#1f2937' }}>
                <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>{popupInfo.data.name}</div>
                <div style={{ fontSize: 11, lineHeight: 1.6 }}>
                  <div>ICU: <b>{popupInfo.data.avail_icu_beds}/{popupInfo.data.total_icu_beds}</b></div>
                  <div>Load: <b style={{ color: popupInfo.data.current_load_pct >= 90 ? '#e84545' : popupInfo.data.current_load_pct >= 70 ? '#f59e0b' : '#10b981' }}>{popupInfo.data.current_load_pct}%</b></div>
                  {popupInfo.patients?.length > 0 && <div className="text-rose-600 mt-1">⚡ {popupInfo.patients.length} incoming</div>}
                </div>
              </div>
            ) : (
              <div style={{ fontFamily: 'Inter, sans-serif', color: '#1f2937' }}>
                <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 6 }}>{popupInfo.data.call_sign}</div>
                <div style={{ fontSize: 11, lineHeight: 1.6 }}>
                  <div>Driver: <b>{popupInfo.data.driver_name}</b></div>
                  <div>Status: <b className="capitalize">{popupInfo.data.status.replace(/_/g, ' ')}</b></div>
                </div>
              </div>
            )}
          </Popup>
        )}
      </Map>
    </div>
  );
}


