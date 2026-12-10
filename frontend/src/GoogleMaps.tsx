import { useEffect, useMemo, useRef, useState } from "react";
import { KeyRound, MapPin, Search, ShieldCheck } from "lucide-react";
import type { CampusItem, Coordinates } from "./App";

const STORAGE_KEY = "campusfind-gmaps-key";
export const envMapsKey = String(import.meta.env.VITE_GOOGLE_MAPS_API_KEY || "").trim();

export function loadStoredMapsKey(): string {
  try {
    return (localStorage.getItem(STORAGE_KEY) || "").trim();
  } catch {
    return "";
  }
}

export function saveStoredMapsKey(key: string) {
  try {
    const trimmed = key.trim();
    if (trimmed) localStorage.setItem(STORAGE_KEY, trimmed);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore browser storage errors.
  }
}

type LatLngLiteral = { lat: number; lng: number };

interface GoogleMapInstance {
  setCenter: (center: LatLngLiteral) => void;
  setZoom: (zoom: number) => void;
  panTo: (center: LatLngLiteral) => void;
  fitBounds: (bounds: GoogleLatLngBounds) => void;
  getZoom: () => number | undefined;
  addListener: (event: string, handler: (event: { latLng?: { lat: () => number; lng: () => number } }) => void) => { remove: () => void };
}

interface GoogleMarker {
  setMap: (map: GoogleMapInstance | null) => void;
  setPosition: (pos: LatLngLiteral) => void;
  addListener: (event: string, handler: (event?: { latLng?: { lat: () => number; lng: () => number } }) => void) => { remove: () => void };
}

interface GoogleCircle {
  setMap: (map: GoogleMapInstance | null) => void;
  addListener: (event: string, handler: () => void) => { remove: () => void };
}

interface GoogleInfoWindow {
  setContent: (content: string | Node) => void;
  open: (options: { map: GoogleMapInstance; anchor?: GoogleMarker } | GoogleMapInstance) => void;
  setPosition: (pos: LatLngLiteral) => void;
  close: () => void;
}

interface GoogleLatLngBounds {
  extend: (point: LatLngLiteral) => void;
}

interface GeocoderResult {
  formatted_address?: string;
  address_components?: Array<{ long_name: string; short_name: string; types: string[] }>;
  geometry?: { location?: { lat: () => number; lng: () => number } };
}

interface GoogleMapsNamespace {
  Map: new (element: HTMLElement, options: Record<string, unknown>) => GoogleMapInstance;
  Marker: new (options: Record<string, unknown>) => GoogleMarker;
  Circle: new (options: Record<string, unknown>) => GoogleCircle;
  InfoWindow: new () => GoogleInfoWindow;
  LatLngBounds: new () => GoogleLatLngBounds;
  Geocoder: new () => {
    geocode: (
      request: { location?: LatLngLiteral; address?: string },
      callback: (results: GeocoderResult[] | null, status: string) => void,
    ) => void;
  };
  event: {
    addListenerOnce: (instance: unknown, event: string, handler: () => void) => void;
  };
}

declare global {
  interface Window {
    google?: { maps?: GoogleMapsNamespace };
    gm_authFailure?: () => void;
  }
}

let loadedKey = "";
let loadPromise: Promise<GoogleMapsNamespace> | null = null;
const authListeners = new Set<() => void>();

function loadGoogleMaps(apiKey: string): Promise<GoogleMapsNamespace> {
  if (!apiKey) return Promise.reject(new Error("Google Maps API key is missing."));
  if (window.google?.maps && loadedKey === apiKey) {
    return Promise.resolve(window.google.maps);
  }
  if (loadedKey && loadedKey !== apiKey) {
    return Promise.reject(new Error("Maps key updated. Refresh the page to apply the new key."));
  }
  if (loadPromise) return loadPromise;

  loadedKey = apiKey;
  window.gm_authFailure = () => {
    for (const notify of authListeners) notify();
  };

  loadPromise = new Promise<GoogleMapsNamespace>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-campusfind-gmaps="true"]');
    if (existing && window.google?.maps) {
      resolve(window.google.maps);
      return;
    }
    const script = document.createElement("script");
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}`;
    script.async = true;
    script.defer = true;
    script.dataset.campusfindGmaps = "true";
    script.onload = () => {
      if (window.google?.maps) resolve(window.google.maps);
      else reject(new Error("Google Maps failed to initialize."));
    };
    script.onerror = () => {
      loadPromise = null;
      loadedKey = "";
      script.remove();
      reject(new Error("Could not load Google Maps script. Check your network or API key."));
    };
    document.head.appendChild(script);
  });
  return loadPromise;
}

export function useGoogleMaps(apiKey: string) {
  const [ready, setReady] = useState(Boolean(apiKey && window.google?.maps && loadedKey === apiKey));
  const [error, setError] = useState("");

  useEffect(() => {
    if (!apiKey) {
      setReady(false);
      setError("");
      return;
    }
    let active = true;
    const onAuthFail = () => {
      if (!active) return;
      setReady(false);
      setError("Google Maps rejected this API key. Make sure Maps JavaScript API and billing are enabled.");
    };
    authListeners.add(onAuthFail);
    setError("");

    loadGoogleMaps(apiKey)
      .then(() => {
        if (active) setReady(true);
      })
      .catch((loadError: unknown) => {
        if (!active) return;
        setReady(false);
        setError(loadError instanceof Error ? loadError.message : "Could not load Google Maps.");
      });

    return () => {
      active = false;
      authListeners.delete(onAuthFail);
    };
  }, [apiKey]);

  return { ready, error };
}

function formatGeocoderResult(result?: GeocoderResult): string {
  if (!result) return "";
  const components = result.address_components || [];
  const pick = (types: string[]) =>
    components.find((entry) => types.some((type) => entry.types.includes(type)))?.long_name;
  const primary = pick(["premise", "point_of_interest", "establishment", "neighborhood", "sublocality_level_1", "route"]);
  const city = pick(["locality", "administrative_area_level_2"]);
  const parts = [primary, city].filter(Boolean);
  if (parts.length > 0) return parts.join(", ").slice(0, 80);
  if (result.formatted_address) {
    return result.formatted_address.split(",").slice(0, 2).join(",").trim().slice(0, 80);
  }
  return "";
}

export function reverseGeocode(lat: number, lng: number): Promise<string> {
  const maps = window.google?.maps;
  if (!maps) return Promise.resolve("");
  return new Promise((resolve) => {
    const geocoder = new maps.Geocoder();
    geocoder.geocode({ location: { lat, lng } }, (results, status) => {
      if (status === "OK" && results && results.length > 0) {
        resolve(formatGeocoderResult(results[0]));
      } else {
        resolve("");
      }
    });
  });
}

function forwardGeocode(address: string): Promise<{ lat: number; lng: number; label: string } | null> {
  const maps = window.google?.maps;
  if (!maps || !address.trim()) return Promise.resolve(null);
  return new Promise((resolve) => {
    const geocoder = new maps.Geocoder();
    geocoder.geocode({ address: address.trim() }, (results, status) => {
      const first = results?.[0];
      const loc = first?.geometry?.location;
      if (status === "OK" && loc) {
        resolve({
          lat: Number(loc.lat().toFixed(6)),
          lng: Number(loc.lng().toFixed(6)),
          label: formatGeocoderResult(first) || address.trim().slice(0, 80),
        });
      } else {
        resolve(null);
      }
    });
  });
}

export function approximateItemZone(item: CampusItem): { latitude: number; longitude: number; radiusMeters: number } | null {
  if (item.approxGeo) return item.approxGeo;
  if (!item.geo) return null;
  return {
    latitude: Number((Math.round(item.geo.latitude * 500) / 500).toFixed(4)),
    longitude: Number((Math.round(item.geo.longitude * 500) / 500).toFixed(4)),
    radiusMeters: 250,
  };
}

function buildInfoContent(item: CampusItem, onClaim: (entry: CampusItem) => void): HTMLElement {
  const box = document.createElement("div");
  box.className = "map-info-window";

  const meta = document.createElement("div");
  meta.className = "map-info-meta";
  meta.textContent = `${item.category} · ${item.color}`;
  box.appendChild(meta);

  const title = document.createElement("strong");
  title.className = "map-info-title";
  title.textContent = item.title;
  box.appendChild(title);

  const area = document.createElement("div");
  area.className = "map-info-area";
  area.textContent = `Near ${item.location} (~250 m zone)`;
  box.appendChild(area);

  const action = document.createElement("button");
  action.type = "button";
  action.className = "map-info-button";
  action.textContent = "This could be mine →";
  action.addEventListener("click", () => onClaim(item));
  box.appendChild(action);

  return box;
}

export function FindHubMap({
  items,
  apiKey,
  onSaveApiKey,
  focusedItemId,
  onClaim,
}: {
  items: CampusItem[];
  apiKey: string;
  onSaveApiKey: (nextKey: string) => void;
  focusedItemId?: string | null;
  onClaim: (item: CampusItem) => void;
}) {
  const { ready, error } = useGoogleMaps(apiKey);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<GoogleMapInstance | null>(null);
  const infoRef = useRef<GoogleInfoWindow | null>(null);
  const overlaysRef = useRef<Array<{ itemId: string; marker: GoogleMarker; circle: GoogleCircle; center: LatLngLiteral; item: CampusItem }>>([]);
  const [editingKey, setEditingKey] = useState(false);
  const [keyInput, setKeyInput] = useState(apiKey);
  const [keyMessage, setKeyMessage] = useState("");
  const onClaimRef = useRef(onClaim);
  onClaimRef.current = onClaim;

  useEffect(() => {
    setKeyInput(apiKey);
  }, [apiKey]);

  const mappedItems = useMemo(
    () =>
      items
        .map((item) => ({ item, zone: approximateItemZone(item) }))
        .filter((entry): entry is { item: CampusItem; zone: { latitude: number; longitude: number; radiusMeters: number } } =>
          Boolean(entry.zone),
        ),
    [items],
  );

  useEffect(() => {
    if (!ready || !mapContainerRef.current || !window.google?.maps) return;
    const maps = window.google.maps;

    if (!mapRef.current) {
      mapRef.current = new maps.Map(mapContainerRef.current, {
        center: { lat: 20.5937, lng: 78.9629 },
        zoom: 4,
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: false,
      });
      infoRef.current = new maps.InfoWindow();
    }

    const map = mapRef.current;
    const info = infoRef.current!;

    for (const overlay of overlaysRef.current) {
      overlay.marker.setMap(null);
      overlay.circle.setMap(null);
    }
    overlaysRef.current = [];

    if (mappedItems.length === 0) return;

    const bounds = new maps.LatLngBounds();
    for (const { item, zone } of mappedItems) {
      const center = { lat: zone.latitude, lng: zone.longitude };
      bounds.extend(center);

      const circle = new maps.Circle({
        map,
        center,
        radius: zone.radiusMeters || 250,
        fillColor: "#0f766e",
        fillOpacity: 0.16,
        strokeColor: "#0f766e",
        strokeOpacity: 0.7,
        strokeWeight: 1.5,
        clickable: true,
      });

      const marker = new maps.Marker({
        map,
        position: center,
        title: item.title,
      });

      const openInfo = () => {
        info.setContent(buildInfoContent(item, (selected) => onClaimRef.current(selected)));
        info.open({ map, anchor: marker });
      };
      marker.addListener("click", openInfo);
      circle.addListener("click", openInfo);

      overlaysRef.current.push({ itemId: item.id, marker, circle, center, item });
    }

    if (mappedItems.length === 1) {
      map.setCenter({ lat: mappedItems[0].zone.latitude, lng: mappedItems[0].zone.longitude });
      map.setZoom(15);
    } else {
      map.fitBounds(bounds);
      maps.event.addListenerOnce(map, "idle", () => {
        const z = map.getZoom();
        if (typeof z === "number" && z > 16) map.setZoom(16);
      });
    }
  }, [ready, mappedItems]);

  useEffect(() => {
    if (!focusedItemId || !ready || !mapRef.current || !infoRef.current) return;
    const target = overlaysRef.current.find((entry) => entry.itemId === focusedItemId);
    if (!target) return;
    mapRef.current.panTo(target.center);
    mapRef.current.setZoom(15);
    infoRef.current.setContent(buildInfoContent(target.item, (selected) => onClaimRef.current(selected)));
    infoRef.current.open({ map: mapRef.current, anchor: target.marker });
  }, [focusedItemId, ready]);

  function submitKey(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = keyInput.trim();
    onSaveApiKey(trimmed);
    setEditingKey(false);
    setKeyMessage(
      trimmed
        ? "Google Maps key saved for this browser. Also set VITE_GOOGLE_MAPS_API_KEY in Vercel for all users."
        : "Browser Maps key cleared.",
    );
  }

  return (
    <section className="hub-map-card" aria-label="Approximate locations map">
      <div className="hub-map-header">
        <div>
          <div className="eyebrow">Find Hub Map</div>
          <h2>Approximate item locations</h2>
          <p>
            {mappedItems.length} {mappedItems.length === 1 ? "item" : "items"} with map zones{" "}
            <span>·</span> Exact GPS pins stay private until a coordinator approves a claim.
          </p>
        </div>
        <button
          type="button"
          className="button button-secondary button-small"
          onClick={() => setEditingKey((open) => !open)}
        >
          <KeyRound size={14} /> {apiKey ? "Map API key" : "Add Google Maps key"}
        </button>
      </div>

      {(editingKey || !apiKey || error) && (
        <form className="hub-map-key-form" onSubmit={submitKey}>
          <div className="hub-map-key-copy">
            <ShieldCheck size={15} />
            <span>
              {error || (apiKey
                ? "Update or clear your browser's Google Maps API key."
                : "Paste a Google Maps JavaScript API key to view Find Hub zones and pick locations on the map.")}
            </span>
          </div>
          <div className="hub-map-key-row">
            <input
              type="text"
              value={keyInput}
              onChange={(event) => setKeyInput(event.target.value)}
              placeholder="AIza... (Maps JavaScript API + Geocoding API)"
              aria-label="Google Maps API key"
            />
            <button type="submit" className="button button-primary button-small">
              Save key
            </button>
          </div>
          <small>
            For all visitors on your deployed site, add <code>VITE_GOOGLE_MAPS_API_KEY</code> in Vercel Environment Variables and redeploy.
          </small>
        </form>
      )}

      {keyMessage && <div className="inline-success" role="status">{keyMessage}</div>}

      {apiKey && !error && (
        <div className="hub-map-wrap">
          <div ref={mapContainerRef} className="hub-map-canvas" />
          {ready && mappedItems.length === 0 && (
            <div className="hub-map-empty">
              <MapPin size={16} /> No mapped pins yet. Reports submitted with GPS or the map picker appear here as ~250 m approximate zones.
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export function MapLocationPicker({
  apiKey,
  geo,
  onChangeGeo,
  onResolvedPlace,
}: {
  apiKey: string;
  geo?: Coordinates;
  onChangeGeo: (next: Coordinates) => void;
  onResolvedPlace: (label: string) => void;
}) {
  const { ready, error } = useGoogleMaps(apiKey);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<GoogleMapInstance | null>(null);
  const markerRef = useRef<GoogleMarker | null>(null);
  const [query, setQuery] = useState("");
  const [searchError, setSearchError] = useState("");
  const [searching, setSearching] = useState(false);

  const onChangeGeoRef = useRef(onChangeGeo);
  const onResolvedRef = useRef(onResolvedPlace);
  onChangeGeoRef.current = onChangeGeo;
  onResolvedRef.current = onResolvedPlace;

  useEffect(() => {
    if (!ready || !containerRef.current || !window.google?.maps) return;
    const maps = window.google.maps;

    if (!mapRef.current) {
      const startCenter = geo
        ? { lat: geo.latitude, lng: geo.longitude }
        : { lat: 20.5937, lng: 78.9629 };
      const map = new maps.Map(containerRef.current, {
        center: startCenter,
        zoom: geo ? 16 : 4,
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: false,
      });
      mapRef.current = map;

      map.addListener("click", (event) => {
        if (!event.latLng) return;
        const lat = Number(event.latLng.lat().toFixed(6));
        const lng = Number(event.latLng.lng().toFixed(6));
        onChangeGeoRef.current({
          latitude: lat,
          longitude: lng,
          accuracyMeters: 25,
          capturedAt: new Date().toISOString(),
        });
        void reverseGeocode(lat, lng).then((label) => {
          if (label) onResolvedRef.current(label);
        });
      });
    }
  }, [ready, geo]);

  useEffect(() => {
    if (!ready || !mapRef.current || !window.google?.maps || !geo) return;
    const maps = window.google.maps;
    const pos = { lat: geo.latitude, lng: geo.longitude };

    if (!markerRef.current) {
      const marker = new maps.Marker({
        map: mapRef.current,
        position: pos,
        draggable: true,
      });
      marker.addListener("dragend", (event) => {
        if (!event?.latLng) return;
        const lat = Number(event.latLng.lat().toFixed(6));
        const lng = Number(event.latLng.lng().toFixed(6));
        onChangeGeoRef.current({
          latitude: lat,
          longitude: lng,
          accuracyMeters: 25,
          capturedAt: new Date().toISOString(),
        });
        void reverseGeocode(lat, lng).then((label) => {
          if (label) onResolvedRef.current(label);
        });
      });
      markerRef.current = marker;
    } else {
      markerRef.current.setPosition(pos);
    }
    mapRef.current.panTo(pos);
    const currentZoom = mapRef.current.getZoom();
    if (typeof currentZoom !== "number" || currentZoom < 14) {
      mapRef.current.setZoom(16);
    }
  }, [ready, geo]);

  async function searchPlace() {
    if (!query.trim() || !ready) return;
    setSearchError("");
    setSearching(true);
    try {
      const result = await forwardGeocode(query);
      if (!result) {
        setSearchError("Could not find that place. Try a nearby street, landmark, or click directly on the map.");
        return;
      }
      onChangeGeo({
        latitude: result.lat,
        longitude: result.lng,
        accuracyMeters: 30,
        capturedAt: new Date().toISOString(),
      });
      onResolvedPlace(result.label);
    } finally {
      setSearching(false);
    }
  }

  if (!apiKey || error) {
    return (
      <div className="picker-map-fallback">
        {error || "Tip: add a Google Maps API key in Find Hub (or VITE_GOOGLE_MAPS_API_KEY) to pick a pin directly on a map."}
      </div>
    );
  }

  return (
    <div className="picker-map-box">
      <div className="picker-search-row">
        <input
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void searchPlace();
            }
          }}
          placeholder="Search campus building or address..."
          aria-label="Search location on Google Maps"
        />
        <button
          type="button"
          className="button button-secondary button-small"
          onClick={() => void searchPlace()}
          disabled={searching || !ready}
        >
          <Search size={13} /> {searching ? "Finding…" : "Find"}
        </button>
      </div>
      {searchError && <div className="location-message">{searchError}</div>}
      <div ref={containerRef} className="picker-map-canvas" />
      <small className="picker-map-hint">Click anywhere on the map to drop the item pin. Public users only see an approximate ~250 m zone.</small>
    </div>
  );
}
