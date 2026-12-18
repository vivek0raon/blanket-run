const CACHE_TTL_MS = 15 * 60 * 1000;
const forecastCache = new Map();

export async function fetchPointForecast({ lat, lng, fetchImpl = fetch } = {}) {
  const rLat = Number(lat);
  const rLng = Number(lng);
  if (!Number.isFinite(rLat) || !Number.isFinite(rLng)) return null;

  const key = `${rLat.toFixed(2)},${rLng.toFixed(2)}`;
  const cached = forecastCache.get(key);
  if (cached && Date.now() - cached.fetchedAtMs < CACHE_TTL_MS) {
    return cached.data;
  }

  const url = `https://api.open-meteo.com/v1/forecast?latitude=${rLat}&longitude=${rLng}&current=temperature_2m,apparent_temperature,wind_speed_10m&hourly=temperature_2m&forecast_days=1`;
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`Forecast HTTP ${res.status}`);
  const d = await res.json();

  const currentTempC = Number(d?.current?.temperature_2m);
  if (!Number.isFinite(currentTempC)) throw new Error('Invalid forecast temperature');
  const feelsLikeC = Number.isFinite(Number(d?.current?.apparent_temperature))
    ? Math.round(Number(d.current.apparent_temperature) * 10) / 10
    : Math.round(currentTempC * 10) / 10;
  const windKmh = Number.isFinite(Number(d?.current?.wind_speed_10m))
    ? Math.round(Number(d.current.wind_speed_10m))
    : 0;
  const hourlyTemps = Array.isArray(d?.hourly?.temperature_2m)
    ? d.hourly.temperature_2m.map(Number).filter(Number.isFinite)
    : [];
  const minTemp24hC = hourlyTemps.length > 0
    ? Math.round(Math.min(...hourlyTemps) * 10) / 10
    : Math.round(currentTempC * 10) / 10;

  const data = {
    currentTempC: Math.round(currentTempC * 10) / 10,
    minTemp24hC,
    feelsLikeC,
    windKmh,
    fetchedAt: new Date().toISOString(),
    source: 'open-meteo',
  };
  forecastCache.set(key, { data, fetchedAtMs: Date.now() });
  return data;
}

export function clearForecastCache() {
  forecastCache.clear();
}
