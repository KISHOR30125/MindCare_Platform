import { NextResponse } from 'next/server';
import { getIntegrationStatus } from '@/lib/env';

export const dynamic = 'force-dynamic';

function decodeGooglePolyline(encoded: string): [number, number][] {
  const poly: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let b = 0;
    let shift = 0;
    let result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lat += dlat;

    shift = 0;
    result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlng = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lng += dlng;

    poly.push([lat / 1e5, lng / 1e5]);
  }
  return poly;
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const originLat = Number(searchParams.get('originLat'));
  const originLng = Number(searchParams.get('originLng'));
  const destLat = Number(searchParams.get('destLat'));
  const destLng = Number(searchParams.get('destLng'));

  if ([originLat, originLng, destLat, destLng].some((v) => isNaN(v))) {
    return NextResponse.json({ error: 'Valid origin and destination coordinates are required.' }, { status: 400 });
  }

  const status = getIntegrationStatus();
  const googleKey = status.maps.googleConfigured ? process.env.GOOGLE_MAPS_API_KEY! : null;

  if (googleKey) {
    try {
      const url = `https://maps.googleapis.com/maps/api/directions/json?origin=${originLat},${originLng}&destination=${destLat},${destLng}&mode=driving&key=${encodeURIComponent(
        googleKey
      )}`;
      const res = await fetch(url);
      const data = await res.json();
      const leg = data?.routes?.[0]?.legs?.[0];
      const poly = data?.routes?.[0]?.overview_polyline?.points;
      if (data.status === 'OK' && leg && poly) {
        return NextResponse.json({
          provider: 'google_directions',
          coordinates: decodeGooglePolyline(poly),
          distanceKm: Math.round((leg.distance.value / 1000) * 10) / 10,
          durationMinutes: Math.max(1, Math.round(leg.duration.value / 60)),
        });
      }
    } catch {
      // Fall through to OSRM
    }
  }

  // OSRM free routing fallback
  try {
    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${originLng},${originLat};${destLng},${destLat}?overview=full&geometries=geojson`;
    const res = await fetch(osrmUrl);
    const data = await res.json();
    const firstRoute = data?.routes?.[0];
    if (!res.ok || !firstRoute?.geometry?.coordinates) {
      return NextResponse.json({ error: 'Routing service could not calculate a road route.' }, { status: 502 });
    }
    const coordinates: [number, number][] = firstRoute.geometry.coordinates.map(
      (pair: [number, number]) => [pair[1], pair[0]]
    );
    return NextResponse.json({
      provider: 'osrm',
      coordinates,
      distanceKm: Math.round((firstRoute.distance / 1000) * 10) / 10,
      durationMinutes: Math.max(1, Math.round(firstRoute.duration / 60)),
    });
  } catch {
    return NextResponse.json({ error: 'Unable to reach routing service.' }, { status: 502 });
  }
}
