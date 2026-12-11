import { NextResponse } from 'next/server';
import { getSupabaseAnonServerClient, getSupabaseServiceClient } from '@/lib/supabase/clients';
import { getIntegrationStatus } from '@/lib/env';
import { HospitalSeedItem, VERIFIED_PUBLIC_CENTERS } from '@/lib/data/verified-helplines';

export const dynamic = 'force-dynamic';

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
}

function normalizeHospitalQuery(q: string): string {
  const lower = q.toLowerCase().trim();
  if (lower.includes('ramaiah') || lower.includes('msrmh')) {
    return 'Ramaiah Memorial Hospital Bengaluru';
  }
  return q.trim();
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const latParam = searchParams.get('lat');
  const lngParam = searchParams.get('lng');
  const cityQuery = searchParams.get('location')?.trim() || '';
  const rawQ = searchParams.get('q')?.trim() || '';
  const q = rawQ.toLowerCase();
  const typeFilter = searchParams.get('type')?.trim() || 'all';
  const emergencyOnly = searchParams.get('emergencyOnly') === 'true';
  const radiusMeters = Math.min(Number(searchParams.get('radius')) || 12000, 25000);

  let hasCoords =
    latParam !== null &&
    lngParam !== null &&
    !isNaN(Number(latParam)) &&
    !isNaN(Number(lngParam));
  let userLat = hasCoords ? Number(latParam) : null;
  let userLng = hasCoords ? Number(lngParam) : null;
  let geocodedCenter: { lat: number; lng: number; label: string } | null = null;
  let geocodeError: string | null = null;

  const status = getIntegrationStatus();
  const googleApiKey = status.maps.googleConfigured ? process.env.GOOGLE_MAPS_API_KEY! : null;

  // 1. Geocode manually entered location (Google Geocoding API if configured, else OpenStreetMap Nominatim)
  if (!hasCoords && cityQuery) {
    if (googleApiKey) {
      try {
        const gRes = await fetch(
          `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(
            cityQuery
          )}&key=${encodeURIComponent(googleApiKey)}`
        );
        const gJson = await gRes.json();
        const loc = gJson?.results?.[0]?.geometry?.location;
        if (loc?.lat && loc?.lng) {
          userLat = Number(loc.lat);
          userLng = Number(loc.lng);
          hasCoords = true;
          geocodedCenter = {
            lat: userLat,
            lng: userLng,
            label: gJson.results[0].formatted_address || cityQuery,
          };
        } else {
          geocodeError = `Could not find coordinates for "${cityQuery}".`;
        }
      } catch {
        geocodeError = 'Unable to reach Google Geocoding service.';
      }
    } else {
      try {
        const nomRes = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(
            cityQuery
          )}`,
          {
            headers: {
              'User-Agent': 'MindCareHealthcarePlatform/1.0',
              Accept: 'application/json',
            },
          }
        );
        if (nomRes.ok) {
          const nomJson = await nomRes.json();
          if (Array.isArray(nomJson) && nomJson[0]?.lat && nomJson[0]?.lon) {
            userLat = Number(nomJson[0].lat);
            userLng = Number(nomJson[0].lon);
            hasCoords = !isNaN(userLat) && !isNaN(userLng);
            if (hasCoords) {
              geocodedCenter = {
                lat: userLat,
                lng: userLng,
                label: nomJson[0].display_name || cityQuery,
              };
            }
          } else {
            geocodeError = `Could not find coordinates for "${cityQuery}".`;
          }
        } else {
          geocodeError = 'Geocoding service temporarily unavailable.';
        }
      } catch {
        geocodeError = 'Unable to reach OpenStreetMap geocoding service.';
      }
    }
  }

  // 2. Load verified hospitals from Supabase (plus verified public registry fallback)
  let dbHospitals: HospitalSeedItem[] = VERIFIED_PUBLIC_CENTERS.map((h) => ({ ...h }));
  if (status.supabase.configured) {
    const client = getSupabaseServiceClient() || getSupabaseAnonServerClient();
    if (client) {
      const { data } = await client.from('hospitals').select('*').limit(60);
      if (data && data.length > 0) {
        const fromDb = (
          data as Array<{
            id: string;
            name: string;
            type: 'hospital' | 'mental_health_center' | 'clinic' | 'emergency_center';
            address: string;
            city: string;
            state: string;
            country: string;
            phone: string | null;
            emergency_available: boolean;
            latitude: number;
            longitude: number;
            website: string | null;
            services: string[] | null;
            is_verified: boolean;
          }>
        ).map((row) => ({
          id: row.id,
          name: row.name,
          type: row.type,
          address: row.address,
          city: row.city,
          state: row.state,
          country: row.country,
          phone: row.phone,
          emergency_available: row.emergency_available,
          latitude: row.latitude,
          longitude: row.longitude,
          website: row.website,
          services: row.services || [],
          is_verified: row.is_verified,
          source: 'verified_registry' as const,
        }));
        // Ensure Ramaiah & NIMHANS verified records remain discoverable even before migration 007
        const existingNames = new Set(fromDb.map((d) => d.name.toLowerCase()));
        dbHospitals = [
          ...fromDb,
          ...VERIFIED_PUBLIC_CENTERS.filter((c) => !existingNames.has(c.name.toLowerCase())),
        ];
      }
    }
  }

  let liveResults: HospitalSeedItem[] = [];
  let liveProviderError: string | null = null;
  let activeProvider: 'google_places' | 'openstreetmap' = googleApiKey
    ? 'google_places'
    : 'openstreetmap';

  // 3. Live Google Places search when GOOGLE_MAPS_API_KEY is configured
  if (googleApiKey && (hasCoords || rawQ)) {
    try {
      const textQuery = rawQ ? normalizeHospitalQuery(rawQ) : 'mental health hospital clinic';
      const placesUrl = hasCoords && userLat !== null && userLng !== null && !rawQ
        ? `https://maps.googleapis.com/maps/api/place/nearbysearch/json?location=${userLat},${userLng}&radius=${radiusMeters}&type=hospital&key=${encodeURIComponent(
            googleApiKey
          )}`
        : `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(
            textQuery
          )}${
            hasCoords && userLat !== null && userLng !== null
              ? `&location=${userLat},${userLng}&radius=${radiusMeters}`
              : ''
          }&key=${encodeURIComponent(googleApiKey)}`;

      const pRes = await fetch(placesUrl);
      const pJson = await pRes.json();
      if (pJson.status === 'OK' && Array.isArray(pJson.results)) {
        liveResults = pJson.results.slice(0, 20).map(
          (place: {
            place_id: string;
            name: string;
            formatted_address?: string;
            vicinity?: string;
            geometry?: { location?: { lat: number; lng: number } };
            types?: string[];
          }) => {
            const pTypes = place.types || [];
            const lowerName = (place.name || '').toLowerCase();
            const isMental =
              lowerName.includes('mental') ||
              lowerName.includes('psych') ||
              lowerName.includes('nimhans');
            const inferredType = isMental
              ? 'mental_health_center'
              : pTypes.includes('hospital')
              ? 'hospital'
              : 'clinic';
            return {
              id: `gplace-${place.place_id}`,
              name: place.name,
              type: inferredType,
              address: place.formatted_address || place.vicinity || 'Google Places verified address',
              city: '',
              state: '',
              country: 'India',
              phone: null,
              emergency_available: inferredType === 'hospital',
              latitude: place.geometry?.location?.lat || 0,
              longitude: place.geometry?.location?.lng || 0,
              website: null,
              services: isMental ? ['Mental Health / Psychiatry'] : ['Healthcare Facility'],
              is_verified: true,
              source: 'google_places' as const,
            };
          }
        );
      } else if (pJson.status && pJson.status !== 'ZERO_RESULTS') {
        liveProviderError = `Google Places API status: ${pJson.status}`;
      }
    } catch {
      liveProviderError = 'Unable to reach Google Places API.';
    }
  }

  // 4. OpenStreetMap Overpass API fallback when Google Places is not active or returned nothing
  if (!googleApiKey && hasCoords && userLat !== null && userLng !== null) {
    activeProvider = 'openstreetmap';
    const overpassQuery = `
      [out:json][timeout:12];
      (
        node["amenity"~"hospital|clinic"](around:${radiusMeters},${userLat},${userLng});
        way["amenity"~"hospital|clinic"](around:${radiusMeters},${userLat},${userLng});
        node["healthcare"~"psychiatry|mental_health|hospital|clinic"](around:${radiusMeters},${userLat},${userLng});
      );
      out center 25;
    `;
    try {
      const osmRes = await fetch('https://overpass-api.de/api/interpreter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(overpassQuery)}`,
      });
      if (osmRes.ok) {
        const osmJson = await osmRes.json();
        const elements = Array.isArray(osmJson?.elements) ? osmJson.elements : [];
        liveResults = elements
          .filter((el: { tags?: { name?: string }; lat?: number; center?: { lat?: number } }) =>
            Boolean(el.tags?.name && (el.lat || el.center?.lat))
          )
          .map(
            (el: {
              id: number;
              lat?: number;
              lon?: number;
              center?: { lat: number; lon: number };
              tags: Record<string, string>;
            }) => {
              const lat = el.lat ?? el.center!.lat;
              const lon = el.lon ?? el.center!.lon;
              const isEmergency = el.tags.emergency === 'yes' || el.tags.amenity === 'hospital';
              const isMental =
                (el.tags.healthcare || '').includes('psych') ||
                (el.tags.name || '').toLowerCase().includes('mental') ||
                (el.tags.name || '').toLowerCase().includes('psych');
              return {
                id: `osm-${el.id}`,
                name: el.tags.name,
                type: (isMental
                  ? 'mental_health_center'
                  : el.tags.amenity === 'hospital'
                  ? 'hospital'
                  : 'clinic') as 'hospital' | 'mental_health_center' | 'clinic',
                address:
                  [el.tags['addr:street'], el.tags['addr:city'], el.tags['addr:postcode']]
                    .filter(Boolean)
                    .join(', ') || 'OpenStreetMap verified facility location',
                city: el.tags['addr:city'] || '',
                state: el.tags['addr:state'] || '',
                country: el.tags['addr:country'] || 'India',
                phone: el.tags.phone || el.tags['contact:phone'] || null,
                emergency_available: isEmergency,
                latitude: lat,
                longitude: lon,
                website: el.tags.website || null,
                services: isMental
                  ? ['Mental Health / Psychiatry']
                  : ['General & Emergency Healthcare'],
                is_verified: false,
                source: 'openstreetmap' as const,
              };
            }
          );
      } else {
        liveProviderError = `OpenStreetMap Overpass returned status ${osmRes.status}`;
      }
    } catch {
      liveProviderError = 'Unable to reach live OpenStreetMap Overpass service right now.';
    }
  }

  // 5. If user searched a specific hospital name without GPS (e.g., "Ramaiah Hospital"),
  // also query Nominatim if no Google Places key is present so any real hospital in India/world resolves!
  if (!googleApiKey && rawQ && liveResults.length === 0) {
    const queryForNom = normalizeHospitalQuery(rawQ);
    try {
      const nomHosp = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=8&q=${encodeURIComponent(
          queryForNom
        )}`,
        {
          headers: {
            'User-Agent': 'MindCareHealthcarePlatform/1.0',
            Accept: 'application/json',
          },
        }
      );
      if (nomHosp.ok) {
        const arr = await nomHosp.json();
        if (Array.isArray(arr)) {
          liveResults = arr
            .filter(
              (item: { class?: string; type?: string; lat?: string; lon?: string }) =>
                item.lat &&
                item.lon &&
                (item.class === 'amenity' ||
                  item.type === 'hospital' ||
                  item.type === 'clinic' ||
                  item.class === 'healthcare' ||
                  (item as { display_name?: string }).display_name
                    ?.toLowerCase()
                    .includes('hospital'))
            )
            .map(
              (item: {
                place_id: number;
                display_name: string;
                lat: string;
                lon: string;
                type?: string;
              }) => {
                const shortName = item.display_name.split(',')[0].trim();
                return {
                  id: `nom-${item.place_id}`,
                  name: shortName,
                  type: (item.type === 'clinic' ? 'clinic' : 'hospital') as 'hospital' | 'clinic',
                  address: item.display_name,
                  city: '',
                  state: '',
                  country: 'India',
                  phone: null,
                  emergency_available: item.type !== 'clinic',
                  latitude: Number(item.lat),
                  longitude: Number(item.lon),
                  website: null,
                  services: ['Hospital / Healthcare'],
                  is_verified: false,
                  source: 'openstreetmap' as const,
                };
              }
            );
        }
      }
    } catch {
      // Non-fatal fallback; verified registry remains available
    }
  }

  // Deduplicate by lowercase name keeping verified registry details (phone/services) first when matching
  const seenNames = new Set<string>();
  const merged = [...dbHospitals, ...liveResults].filter((item) => {
    const key = item.name.toLowerCase().trim();
    if (seenNames.has(key)) return false;
    seenNames.add(key);
    return true;
  });

  const isRamaiahSearch = q.includes('ramaiah') || q.includes('msrmh');

  const combined = merged
    .map((h) => ({
      ...h,
      distanceKm:
        hasCoords && userLat !== null && userLng !== null
          ? haversineKm(userLat, userLng, h.latitude, h.longitude)
          : null,
    }))
    .filter((h) => {
      if (emergencyOnly && !h.emergency_available) return false;
      if (typeFilter !== 'all') {
        if (typeFilter === 'mental_health') {
          const isMental =
            h.type === 'mental_health_center' ||
            h.services.some((s) => s.toLowerCase().includes('psych') || s.toLowerCase().includes('mental'));
          if (!isMental) return false;
        } else if (h.type !== typeFilter) {
          return false;
        }
      }
      if (q) {
        const hay = `${h.name} ${h.city} ${h.state} ${h.address} ${h.services.join(' ')}`.toLowerCase();
        if (isRamaiahSearch) {
          return hay.includes('ramaiah') || hay.includes('msrmh');
        }
        return hay.includes(q);
      }
      return true;
    })
    .sort((a, b) => {
      if (isRamaiahSearch) {
        const aExact = a.name.toLowerCase().includes('ramaiah memorial');
        const bExact = b.name.toLowerCase().includes('ramaiah memorial');
        if (aExact && !bExact) return -1;
        if (!aExact && bExact) return 1;
      }
      if (a.distanceKm !== null && b.distanceKm !== null) return a.distanceKm - b.distanceKm;
      return a.name.localeCompare(b.name);
    });

  // When searching for a named hospital (e.g. Ramaiah Hospital), provide focusTarget so map pans & selects it
  const focusTarget =
    rawQ && combined[0]
      ? {
          lat: combined[0].latitude,
          lng: combined[0].longitude,
          label: combined[0].name,
          hospitalId: combined[0].id,
        }
      : null;

  return NextResponse.json({
    hospitals: combined,
    geocodedCenter,
    focusTarget,
    geocodeError,
    liveProvider: activeProvider,
    liveProviderError,
  });
}
