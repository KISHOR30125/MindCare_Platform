'use client';

import React, { useEffect, useRef } from 'react';
import 'leaflet/dist/leaflet.css';

export interface MapHospital {
  id: string;
  name: string;
  address: string;
  phone: string | null;
  latitude: number;
  longitude: number;
  emergency_available: boolean;
  distanceKm: number | null;
}

export interface RouteOverlay {
  coordinates: [number, number][]; // [lat, lng]
  distanceKm: number;
  durationMinutes: number;
  destinationName: string;
}

export default function HospitalMap({
  userCoords,
  searchCenter,
  hospitals,
  route,
  selectedHospitalId,
  onSelectHospital,
}: {
  userCoords: { lat: number; lng: number } | null;
  searchCenter?: { lat: number; lng: number; label?: string } | null;
  hospitals: MapHospital[];
  route?: RouteOverlay | null;
  selectedHospitalId?: string | null;
  onSelectHospital?: (hospital: MapHospital) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<import('leaflet').Map | null>(null);
  const layerGroupRef = useRef<import('leaflet').LayerGroup | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function renderMap() {
      if (!containerRef.current) return;
      const L = (await import('leaflet')).default;
      if (cancelled) return;

      const focus =
        searchCenter ||
        userCoords ||
        (hospitals[0] ? { lat: hospitals[0].latitude, lng: hospitals[0].longitude } : null) || {
          lat: 12.9716,
          lng: 77.5946,
        };

      if (!mapRef.current) {
        mapRef.current = L.map(containerRef.current, {
          zoomControl: true,
          scrollWheelZoom: true,
        }).setView([focus.lat, focus.lng], searchCenter || userCoords ? 13 : 5);

        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          attribution: '&copy; OpenStreetMap contributors',
          maxZoom: 19,
        }).addTo(mapRef.current);

        layerGroupRef.current = L.layerGroup().addTo(mapRef.current);
      }

      const map = mapRef.current;
      const layers = layerGroupRef.current!;
      layers.clearLayers();

      if (userCoords) {
        L.circleMarker([userCoords.lat, userCoords.lng], {
          radius: 9,
          color: '#1659b0',
          weight: 3,
          fillColor: '#2d8cf0',
          fillOpacity: 0.95,
        })
          .addTo(layers)
          .bindPopup('<strong>Your Current GPS Location</strong>');
      }

      if (searchCenter && (!userCoords || searchCenter.label)) {
        L.circleMarker([searchCenter.lat, searchCenter.lng], {
          radius: 8,
          color: '#6543d0',
          weight: 2,
          fillColor: '#8b74f1',
          fillOpacity: 0.85,
        })
          .addTo(layers)
          .bindPopup(`<strong>Search Location:</strong> ${searchCenter.label || 'Selected Area'}`);
      }

      hospitals.forEach((h) => {
        const isSelected = selectedHospitalId === h.id;
        const marker = L.circleMarker([h.latitude, h.longitude], {
          radius: isSelected ? 11 : 8,
          color: isSelected ? '#0f172a' : h.emergency_available ? '#e11d48' : '#1b8d87',
          weight: isSelected ? 3 : 2,
          fillColor: h.emergency_available ? '#f43f5e' : '#24afa6',
          fillOpacity: 0.9,
        }).addTo(layers);

        const gmapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${h.latitude},${h.longitude}`;
        marker.bindPopup(
          `<div style="min-width:190px;font-size:12px;">
            <strong>${h.name}</strong><br/>
            <span>${h.address}</span><br/>
            ${h.distanceKm !== null ? `<span><strong>Distance:</strong> ${h.distanceKm} km</span><br/>` : ''}
            ${h.phone ? `<span><strong>Phone:</strong> <a href="tel:${h.phone}">${h.phone}</a></span><br/>` : ''}
            <a href="${gmapsUrl}" target="_blank" rel="noreferrer" style="color:#1a6fd6;font-weight:600;">Open in Google Maps →</a>
          </div>`
        );
        marker.on('click', () => {
          onSelectHospital?.(h);
        });
        if (isSelected) marker.openPopup();
      });

      if (route && route.coordinates.length > 1) {
        const poly = L.polyline(route.coordinates, {
          color: '#1a6fd6',
          weight: 5,
          opacity: 0.85,
        }).addTo(layers);
        map.fitBounds(poly.getBounds(), { padding: [40, 40] });
      } else {
        map.setView([focus.lat, focus.lng], searchCenter || userCoords ? 13 : 5);
      }
    }

    renderMap();
    return () => {
      cancelled = true;
    };
  }, [userCoords, searchCenter, hospitals, route, selectedHospitalId, onSelectHospital]);

  useEffect(() => {
    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        layerGroupRef.current = null;
      }
    };
  }, []);

  return (
    <div
      ref={containerRef}
      aria-label="Interactive nearby hospitals map"
      className="w-full h-[420px] rounded-2xl border border-slate-200 dark:border-slate-800 z-10 overflow-hidden"
    />
  );
}
