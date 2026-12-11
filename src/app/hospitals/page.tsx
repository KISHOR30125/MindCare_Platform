'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Bookmark,
  Compass,
  ExternalLink,
  List,
  Map as MapIcon,
  MapPin,
  Navigation,
  PhoneCall,
  Route,
  Search,
  Square,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import type { RouteOverlay } from '@/components/HospitalMap';

const HospitalMap = dynamic(() => import('@/components/HospitalMap'), { ssr: false });
const GoogleHospitalMap = dynamic(() => import('@/components/GoogleHospitalMap'), { ssr: false });

interface HospitalItem {
  id: string;
  name: string;
  type: string;
  address: string;
  city: string;
  state: string;
  phone: string | null;
  emergency_available: boolean;
  latitude: number;
  longitude: number;
  services: string[];
  is_verified: boolean;
  source: string;
  distanceKm: number | null;
}

export default function HospitalsFinderPage() {
  const { user, pushToast } = useApp();
  const [hospitals, setHospitals] = useState<HospitalItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'both' | 'map' | 'list'>('both');
  const [q, setQ] = useState('');
  const [submittedQ, setSubmittedQ] = useState('');
  const [locationSearch, setLocationSearch] = useState('');
  const [submittedLocation, setSubmittedLocation] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'hospital' | 'clinic' | 'mental_health'>('all');
  const [emergencyOnly, setEmergencyOnly] = useState(false);

  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [searchCenter, setSearchCenter] = useState<{ lat: number; lng: number; label?: string } | null>(null);
  const [route, setRoute] = useState<RouteOverlay | null>(null);
  const [selectedHospitalId, setSelectedHospitalId] = useState<string | null>(null);

  const [trackingLive, setTrackingLive] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [providerError, setProviderError] = useState<string | null>(null);
  const watchIdRef = useRef<number | null>(null);

  const googleBrowserKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;
  const useGoogleMap = Boolean(
    googleBrowserKey &&
      !googleBrowserKey.includes('your-') &&
      process.env.NEXT_PUBLIC_MAP_PROVIDER !== 'osm'
  );

  const fetchHospitals = useCallback(
    async (lat?: number, lng?: number, locQuery?: string, hospitalQuery?: string) => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (lat !== undefined && lng !== undefined) {
          params.set('lat', String(lat));
          params.set('lng', String(lng));
        }
        if (locQuery) {
          params.set('location', locQuery);
        }
        if (hospitalQuery) params.set('q', hospitalQuery);
        if (typeFilter !== 'all') params.set('type', typeFilter);
        if (emergencyOnly) params.set('emergencyOnly', 'true');

        const res = await fetch(`/api/hospitals?${params.toString()}`);
        const data = await res.json();
        setHospitals(data.hospitals || []);
        if (data.focusTarget) {
          setSearchCenter({
            lat: data.focusTarget.lat,
            lng: data.focusTarget.lng,
            label: data.focusTarget.label,
          });
          setSelectedHospitalId(data.focusTarget.hospitalId);
        } else {
          setSearchCenter(data.geocodedCenter || null);
        }
        setProviderError(data.geocodeError || data.liveProviderError || null);
      } catch {
        setProviderError('Network error loading hospital directory.');
      } finally {
        setLoading(false);
      }
    },
    [typeFilter, emergencyOnly]
  );

  useEffect(() => {
    fetchHospitals(coords?.lat, coords?.lng, submittedLocation, submittedQ);
  }, [fetchHospitals, coords, submittedLocation, submittedQ]);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  function requestCurrentLocation() {
    setGeoError(null);
    setSubmittedLocation('');
    setRoute(null);
    if (!navigator.geolocation) {
      setGeoError('Geolocation is not supported by your browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        pushToast('success', 'Located your current position for nearby hospitals.');
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGeoError(
            'Location permission was denied. Enter a city or hospital name (e.g., "Ramaiah Hospital" or "Bengaluru") to locate facilities on the map.'
          );
        } else {
          setGeoError('Current location is unavailable right now. Try searching by hospital or city.');
        }
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  function handleCitySearch(e: React.FormEvent) {
    e.preventDefault();
    if (!locationSearch.trim()) return;
    setCoords(null);
    setRoute(null);
    setSelectedHospitalId(null);
    setSubmittedLocation(locationSearch.trim());
  }

  function handleHospitalSearch(e: React.FormEvent) {
    e.preventDefault();
    setRoute(null);
    setSubmittedQ(q.trim());
  }

  function toggleLiveTracking() {
    setGeoError(null);
    if (trackingLive) {
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      watchIdRef.current = null;
      setTrackingLive(false);
      pushToast('info', 'Stopped live GPS tracking.');
      return;
    }

    if (!navigator.geolocation) {
      setGeoError('Geolocation is not supported by your browser.');
      return;
    }

    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setTrackingLive(true);
      },
      () => {
        setGeoError('Unable to stream live GPS updates.');
        setTrackingLive(false);
      },
      { enableHighAccuracy: true, maximumAge: 10000 }
    );
  }

  async function showInMapRoute(hospital: HospitalItem) {
    setSelectedHospitalId(hospital.id);
    const origin = coords || searchCenter;
    if (!origin) {
      pushToast(
        'info',
        'Click "My Current Location" or search a starting city first to display the road route on the map.'
      );
      return;
    }
    if (
      Math.abs(origin.lat - hospital.latitude) < 0.0002 &&
      Math.abs(origin.lng - hospital.longitude) < 0.0002
    ) {
      pushToast(
        'info',
        'Click "My Current Location" to calculate a driving route from your current GPS position.'
      );
      return;
    }

    try {
      const res = await fetch(
        `/api/hospitals/directions?originLat=${origin.lat}&originLng=${origin.lng}&destLat=${hospital.latitude}&destLng=${hospital.longitude}`
      );
      const data = await res.json();
      if (!res.ok || !Array.isArray(data.coordinates)) {
        pushToast('error', data.error || 'Routing service could not compute a road route.');
        return;
      }
      setRoute({
        coordinates: data.coordinates,
        distanceKm: data.distanceKm,
        durationMinutes: data.durationMinutes,
        destinationName: hospital.name,
      });
    } catch {
      pushToast('error', 'Unable to reach routing service.');
    }
  }

  async function saveHospital(h: HospitalItem) {
    if (!user) {
      pushToast('info', 'Sign in to save hospitals to your dashboard.');
      return;
    }
    const res = await fetch('/api/trusted-contacts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'save_hospital',
        name: h.name,
        address: h.address,
        phone: h.phone,
        latitude: h.latitude,
        longitude: h.longitude,
      }),
    });
    if (res.ok) pushToast('success', 'Hospital saved.');
    else pushToast('error', 'Could not save hospital.');
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold text-slate-900 dark:text-white">
            Nearby Hospital & Mental Care Finder
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {useGoogleMap
              ? 'Powered by Google Maps Platform (Places, Geocoding, Directions) with verified hospital records.'
              : 'Interactive OpenStreetMap & Leaflet finder with live GPS, city geocoding, hospital search (e.g., "Ramaiah Hospital"), and route display.'}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={requestCurrentLocation}
            className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white px-4 py-2.5 text-xs font-semibold"
          >
            <Compass className="w-4 h-4" /> My Current Location
          </button>
          <button
            type="button"
            onClick={toggleLiveTracking}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold border ${
              trackingLive
                ? 'border-rose-300 bg-rose-50 text-rose-700'
                : 'border-slate-300 dark:border-slate-700'
            }`}
          >
            {trackingLive ? <Square className="w-3.5 h-3.5" /> : <Navigation className="w-3.5 h-3.5" />}
            {trackingLive ? 'Stop Live Tracking' : 'Start Live GPS Watch'}
          </button>
        </div>
      </div>

      {geoError && (
        <div
          role="alert"
          className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/30 p-3 text-sm text-amber-900 dark:text-amber-200"
        >
          {geoError}
        </div>
      )}
      {providerError && (
        <div className="rounded-xl border border-slate-300 bg-slate-100 dark:bg-slate-900 p-3 text-xs text-slate-600 dark:text-slate-300">
          {providerError} Showing available verified facilities.
        </div>
      )}

      {/* Search & Filter Bar */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <form onSubmit={handleHospitalSearch} className="flex gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <input
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  if (!e.target.value.trim()) setSubmittedQ('');
                }}
                placeholder='Search hospital name (e.g., "Ramaiah Hospital", NIMHANS)...'
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              className="rounded-xl bg-brand-600 hover:bg-brand-700 text-white px-4 py-2 text-xs font-semibold shrink-0"
            >
              Search Hospital
            </button>
          </form>

          <form onSubmit={handleCitySearch} className="flex gap-2">
            <div className="relative flex-1">
              <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <input
                value={locationSearch}
                onChange={(e) => setLocationSearch(e.target.value)}
                placeholder="Search by city or area (e.g., Bengaluru, Mysuru, Mumbai)..."
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              className="rounded-xl bg-tealcare-600 hover:bg-tealcare-700 text-white px-4 py-2 text-xs font-semibold shrink-0"
            >
              Find Near Area
            </button>
          </form>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'all', label: 'All Facilities' },
                { id: 'hospital', label: 'Hospitals' },
                { id: 'clinic', label: 'Clinics' },
                { id: 'mental_health', label: 'Mental Health Services' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setTypeFilter(f.id)}
                className={`rounded-lg px-3 py-1 text-xs font-semibold transition ${
                  typeFilter === f.id
                    ? 'bg-tealcare-600 text-white'
                    : 'border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {f.label}
              </button>
            ))}
            <label className="inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer ml-2">
              <input
                type="checkbox"
                checked={emergencyOnly}
                onChange={(e) => setEmergencyOnly(e.target.checked)}
                className="rounded border-slate-300"
              />
              Emergency Only
            </label>
          </div>

          <div className="flex gap-1.5">
            {(['both', 'map', 'list'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setViewMode(mode)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1 capitalize ${
                  viewMode === mode
                    ? 'bg-slate-900 text-white dark:bg-slate-700'
                    : 'border border-slate-200 dark:border-slate-700'
                }`}
              >
                {mode === 'map' && <MapIcon className="w-3.5 h-3.5" />}
                {mode === 'list' && <List className="w-3.5 h-3.5" />}
                {mode}
              </button>
            ))}
          </div>
        </div>
      </div>

      {route && (
        <div className="rounded-2xl border border-brand-200 dark:border-brand-800 bg-brand-50/70 dark:bg-brand-950/30 p-4 flex flex-wrap items-center justify-between gap-3 text-sm">
          <div>
            <strong>Route to {route.destinationName}:</strong> {route.distanceKm} km (~
            {route.durationMinutes} min drive)
          </div>
          <button
            type="button"
            onClick={() => setRoute(null)}
            className="text-xs font-semibold text-brand-700 dark:text-brand-300 underline"
          >
            Clear Route
          </button>
        </div>
      )}

      {viewMode !== 'list' &&
        (useGoogleMap && googleBrowserKey ? (
          <GoogleHospitalMap
            apiKey={googleBrowserKey}
            userCoords={coords}
            searchCenter={searchCenter}
            hospitals={hospitals}
            route={route}
            selectedHospitalId={selectedHospitalId}
            onSelectHospital={(h) => setSelectedHospitalId(h.id)}
          />
        ) : (
          <HospitalMap
            userCoords={coords}
            searchCenter={searchCenter}
            hospitals={hospitals}
            route={route}
            selectedHospitalId={selectedHospitalId}
            onSelectHospital={(h) => setSelectedHospitalId(h.id)}
          />
        ))}

      {viewMode !== 'map' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {loading ? (
            <div className="col-span-2 text-center py-8 text-slate-500">
              Searching nearby facilities...
            </div>
          ) : hospitals.length === 0 ? (
            <div className="col-span-2 rounded-2xl border border-dashed p-8 text-center text-slate-500">
              No facilities match your search or filter. Try clearing filters or searching another city.
            </div>
          ) : (
            hospitals.map((h) => (
              <div
                key={h.id}
                onClick={() => setSelectedHospitalId(h.id)}
                className={`cursor-pointer rounded-2xl border bg-white dark:bg-slate-900 p-5 space-y-3 transition ${
                  selectedHospitalId === h.id
                    ? 'border-brand-500 ring-2 ring-brand-500/20'
                    : 'border-slate-200 dark:border-slate-800 hover:border-brand-300'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="font-bold text-slate-900 dark:text-white">{h.name}</h2>
                    <p className="text-xs text-slate-500 capitalize">
                      {h.type.replace(/_/g, ' ')}{' '}
                      {h.distanceKm !== null ? `• ${h.distanceKm} km away` : ''}
                    </p>
                  </div>
                  {h.emergency_available && (
                    <span className="rounded-full bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 px-2.5 py-0.5 text-[11px] font-semibold">
                      Emergency
                    </span>
                  )}
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-400">{h.address}</p>

                {h.services?.length > 0 && (
                  <p className="text-[11px] text-tealcare-700 dark:text-tealcare-400">
                    {h.services.join(' • ')}
                  </p>
                )}

                <div className="flex flex-wrap gap-2 pt-1" onClick={(e) => e.stopPropagation()}>
                  {h.phone && (
                    <a
                      href={`tel:${h.phone}`}
                      className="inline-flex items-center gap-1 rounded-lg bg-tealcare-600 text-white px-3 py-1.5 text-xs font-semibold"
                    >
                      <PhoneCall className="w-3.5 h-3.5" /> {h.phone}
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => showInMapRoute(h)}
                    className="inline-flex items-center gap-1 rounded-lg bg-brand-600 text-white px-3 py-1.5 text-xs font-semibold"
                  >
                    <Route className="w-3.5 h-3.5" /> Show Route
                  </button>
                  <a
                    href={`https://www.google.com/maps/dir/?api=1${
                      coords ? `&origin=${coords.lat},${coords.lng}` : ''
                    }&destination=${h.latitude},${h.longitude}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> Google Maps
                  </a>
                  <button
                    type="button"
                    onClick={() => saveHospital(h)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold"
                  >
                    <Bookmark className="w-3.5 h-3.5" /> Save
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
