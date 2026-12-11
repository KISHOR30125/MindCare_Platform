'use client';

import React, { useEffect, useRef } from 'react';
import type { MapHospital, RouteOverlay } from '@/components/HospitalMap';

declare global {
  interface Window {
    google?: {
      maps: {
        Map: new (el: HTMLElement, opts: Record<string, unknown>) => {
          setCenter: (c: { lat: number; lng: number }) => void;
          setZoom: (z: number) => void;
          fitBounds: (b: unknown) => void;
        };
        Marker: new (opts: Record<string, unknown>) => {
          addListener: (ev: string, cb: () => void) => void;
          setMap: (m: unknown) => void;
        };
        InfoWindow: new (opts: { content: string }) => {
          open: (map: unknown, marker: unknown) => void;
        };
        Polyline: new (opts: Record<string, unknown>) => {
          setMap: (m: unknown) => void;
        };
        LatLngBounds: new () => {
          extend: (p: { lat: number; lng: number }) => void;
        };
        SymbolPath: { CIRCLE: unknown };
      };
    };
  }
}

export default function GoogleHospitalMap({
  apiKey,
  userCoords,
  searchCenter,
  hospitals,
  route,
  selectedHospitalId,
  onSelectHospital,
}: {
  apiKey: string;
  userCoords: { lat: number; lng: number } | null;
  searchCenter?: { lat: number; lng: number; label?: string } | null;
  hospitals: MapHospital[];
  route?: RouteOverlay | null;
  selectedHospitalId?: string | null;
  onSelectHospital?: (hospital: MapHospital) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<InstanceType<NonNullable<Window['google']>['maps']['Map']> | null>(null);
  const overlaysRef = useRef<{ setMap: (m: unknown) => void }[]>([]);

  useEffect(() => {
    let cancelled = false;

    function loadGoogleScript(): Promise<void> {
      if (window.google?.maps) return Promise.resolve();
      const existing = document.getElementById('mindcare-gmaps-sdk');
      if (existing) {
        return new Promise((resolve) => {
          existing.addEventListener('load', () => resolve(), { once: true });
        });
      }
      return new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.id = 'mindcare-gmaps-sdk';
        s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}`;
        s.async = true;
        s.onload = () => resolve();
        s.onerror = () => reject(new Error('Failed to load Google Maps JS SDK'));
        document.head.appendChild(s);
      });
    }

    async function render() {
      await loadGoogleScript();
      if (cancelled || !containerRef.current || !window.google?.maps) return;

      const gmaps = window.google.maps;
      const focus =
        searchCenter ||
        userCoords ||
        (hospitals[0] ? { lat: hospitals[0].latitude, lng: hospitals[0].longitude } : null) || {
          lat: 12.9716,
          lng: 77.5946,
        };

      if (!mapRef.current) {
        mapRef.current = new gmaps.Map(containerRef.current, {
          center: { lat: focus.lat, lng: focus.lng },
          zoom: searchCenter || userCoords ? 13 : 11,
          zoomControl: true,
          streetViewControl: false,
        });
      }

      const map = mapRef.current;
      overlaysRef.current.forEach((o) => o.setMap(null));
      overlaysRef.current = [];

      if (userCoords) {
        const m = new gmaps.Marker({
          position: userCoords,
          map,
          title: 'Your Current Location',
          icon: {
            path: gmaps.SymbolPath.CIRCLE,
            scale: 8,
            fillColor: '#2d8cf0',
            fillOpacity: 1,
            strokeColor: '#ffffff',
            strokeWeight: 2,
          },
        });
        overlaysRef.current.push(m);
      }

      hospitals.forEach((h) => {
        const m = new gmaps.Marker({
          position: { lat: h.latitude, lng: h.longitude },
          map,
          title: h.name,
        });
        const gmapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${h.latitude},${h.longitude}`;
        const info = new gmaps.InfoWindow({
          content: `<div style="font-size:12px;max-width:220px;color:#0f172a">
            <strong>${h.name}</strong><br/>
            <span>${h.address}</span><br/>
            ${h.phone ? `<span>Phone: ${h.phone}</span><br/>` : ''}
            <a href="${gmapsUrl}" target="_blank" rel="noreferrer" style="color:#1a6fd6;font-weight:600">Open in Google Maps →</a>
          </div>`,
        });
        m.addListener('click', () => {
          info.open(map, m);
          onSelectHospital?.(h);
        });
        if (selectedHospitalId === h.id) {
          info.open(map, m);
          map.setCenter({ lat: h.latitude, lng: h.longitude });
          map.setZoom(15);
        }
        overlaysRef.current.push(m);
      });

      if (route && route.coordinates.length > 1) {
        const path = route.coordinates.map(([lat, lng]) => ({ lat, lng }));
        const poly = new gmaps.Polyline({
          path,
          geodesic: true,
          strokeColor: '#1a6fd6',
          strokeOpacity: 0.9,
          strokeWeight: 5,
          map,
        });
        overlaysRef.current.push(poly);
        const bounds = new gmaps.LatLngBounds();
        path.forEach((p) => bounds.extend(p));
        map.fitBounds(bounds);
      } else if (!selectedHospitalId) {
        map.setCenter({ lat: focus.lat, lng: focus.lng });
        map.setZoom(searchCenter || userCoords ? 13 : 11);
      }
    }

    render().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [apiKey, userCoords, searchCenter, hospitals, route, selectedHospitalId, onSelectHospital]);

  return (
    <div
      ref={containerRef}
      aria-label="Interactive Google Map of nearby hospitals"
      className="w-full h-[420px] rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden"
    />
  );
}
