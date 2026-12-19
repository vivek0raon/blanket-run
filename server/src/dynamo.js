import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  ScanCommand,
  GetCommand,
  PutCommand,
  UpdateCommand,
  BatchWriteCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { seed, claimRun as memClaim, advanceRun as memAdvance, expireStaleClaims as memExpire, pushEvent, validateClaimCompatibility, DEFAULT_CLAIM_TTL_MS, COLD_WAVE_THRESHOLD_C } from './store.js';
import { DEMO_USERS, sanitizeUser } from './auth.js';
import { VERIFIED_LABELS } from './rekognition.js';
import { resolveCoords, requiredWarmthForNeed, defaultSizeForItem } from './geo.js';

function proofEventText({ volunteer, proofStorage, proofVerified, proofLabels }) {
  if (proofVerified === true) {
    const top = proofLabels?.find(l => VERIFIED_LABELS.has(l.name) && l.confidence >= 70) || proofLabels?.[0];
    return top ? `AI verified delivery photo (${top.name} ${top.confidence}%)` : 'AI verified delivery photo';
  }
  if (proofVerified === false) return 'AI could not verify delivery photo';
  return `${volunteer} uploaded delivery photo (${proofStorage})`;
}

const stripKeys = ({ pk, sk, ...rest }) => rest;
const generateOtp = () => String(Math.floor(1000 + Math.random() * 9000));

function sortByCreated(list, desc = false) {
  return [...list].sort((a, b) => {
    const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    if (ta !== tb) return desc ? tb - ta : ta - tb;
    return String(a.id).localeCompare(String(b.id));
  });
}

export function createMemoryRepo() {
  let state = seed();
  const users = new Map(DEMO_USERS.map(u => [u.email.toLowerCase(), { ...u }]));
  return {
    mode: 'memory',
    async init() { return state; },
    async listPersonas() { return DEMO_USERS.map(sanitizeUser); },
    async findUserByEmail(email) { return users.get(String(email || '').toLowerCase()) || null; },
    async findUserById(id) { return [...users.values()].find(u => u.id === id) || null; },
    async createUser(user) {
      const key = user.email.toLowerCase();
      if (users.has(key)) return { error: 'Email already registered', status: 409 };
      users.set(key, user);
      return { user: sanitizeUser(user) };
    },
    async getState(now = Date.now()) {
      const changed = memExpire(state, now);
      return { state, changed };
    },
    async reset(scope = 'all') {
      if (scope === 'runs') {
        for (const s of state.stock) {
          s.qtyAvailable += s.qtyReserved;
          s.qtyReserved = 0;
        }
        for (const n of state.needs) {
          n.qtyDelivered = 0;
          n.status = 'open';
        }
        state.runs = [];
        state.metrics = { claimsBlocked: 0, claimsAutoReleased: 0 };
        pushEvent(state, 'weather', 'Demo reset: cleared runs & deliveries (kept shelters and stock)');
        return state;
      }
      if (scope === 'needs') {
        const defaults = seed().needs;
        const defaultIds = new Set(defaults.map(n => n.id));
        const activeRemoved = state.runs.filter(r => (r.status === 'claimed' || r.status === 'picked_up') && !defaultIds.has(r.needId));
        for (const r of activeRemoved) {
          const s = state.stock.find(st => st.id === r.stockId);
          if (s) {
            s.qtyReserved = Math.max(0, s.qtyReserved - r.qty);
            s.qtyAvailable += r.qty;
          }
        }
        state.runs = state.runs.filter(r => defaultIds.has(r.needId));
        state.needs = defaults.map(n => ({ ...n }));
        pushEvent(state, 'need', 'Demo reset: restored default shelters (kept hub stock)');
        return state;
      }
      if (scope === 'stock') {
        const defaults = seed().stock;
        const defaultIds = new Set(defaults.map(s => s.id));
        state.runs = state.runs.filter(r => defaultIds.has(r.stockId));
        state.stock = defaults.map(s => ({ ...s }));
        pushEvent(state, 'stock', 'Demo reset: restored default hub stock (kept shelters)');
        return state;
      }
      state = seed();
      return state;
    },
    async setWeather(tempC, needId) {
      if (needId) {
        const need = state.needs.find(n => n.id === needId);
        if (!need) return { error: 'Shelter not found', status: 404 };
        need.forecast = {
          currentTempC: tempC,
          minTemp24hC: tempC,
          feelsLikeC: tempC,
          windKmh: need.forecast?.windKmh ?? 12,
          fetchedAt: new Date().toISOString(),
          source: 'simulated',
        };
        pushEvent(state, 'weather', `${need.shelter} temp simulated to ${tempC}°C${tempC <= COLD_WAVE_THRESHOLD_C ? ' (Cold-Wave Alert!)' : ''}`);
        return state;
      }
      state.weather = { ...state.weather, tempC };
      for (const n of state.needs) delete n.forecast;
      pushEvent(state, 'weather', `${state.weather.city || 'Ranchi'} temp set to ${tempC}°C${tempC <= COLD_WAVE_THRESHOLD_C ? ' (Cold-Wave Alert!)' : ''}`);
      return state;
    },
    async setNeedForecasts(forecastByNeedId, cityTempC) {
      if (Number.isFinite(cityTempC)) state.weather = { ...state.weather, tempC: cityTempC };
      for (const n of state.needs) {
        if (forecastByNeedId[n.id]) n.forecast = forecastByNeedId[n.id];
      }
      pushEvent(state, 'weather', `Synced live 24h Open-Meteo forecasts for ${Object.keys(forecastByNeedId).length} shelter locations`);
      return state;
    },
    async setTtl(ttlMs) {
      state.claimTtlMs = ttlMs;
      return state;
    },
    async addNeed({ shelter, item, qtyNeeded, urgency, minWarmth, size, location, lat, lng, forecast }) {
      const coords = resolveCoords(shelter, location, lat, lng);
      const urg = urgency || 'medium';
      const need = {
        id: `need-${Date.now()}`,
        shelter,
        item,
        qtyNeeded: +qtyNeeded,
        qtyDelivered: 0,
        urgency: urg,
        minWarmth: minWarmth || requiredWarmthForNeed({ urgency: urg }, state.weather?.tempC ?? 12),
        size: size || 'any',
        location: location || '',
        lat: coords?.lat ?? null,
        lng: coords?.lng ?? null,
        ...(forecast ? { forecast } : {}),
        status: 'open',
      };
      state.needs.unshift(need);
      pushEvent(state, 'need', `${shelter} posted need: ${need.qtyNeeded} ${item} (${need.urgency}, ${need.minWarmth})`);
      return { need, state };
    },
    async addStock({ point, item, qtyAvailable, warmth, size, spec, location, lat, lng }) {
      const coords = resolveCoords(point, location, lat, lng);
      const stock = {
        id: `stock-${Date.now()}`,
        point,
        item,
        qtyAvailable: +qtyAvailable,
        qtyReserved: 0,
        warmth: warmth || 'medium',
        size: size || defaultSizeForItem(item),
        spec: spec || '',
        location: location || '',
        lat: coords?.lat ?? null,
        lng: coords?.lng ?? null,
      };
      state.stock.unshift(stock);
      pushEvent(state, 'stock', `${point} added ${stock.qtyAvailable} ${stock.warmth} ${item}`);
      return { stock, state };
    },
    async claimRun(input) {
      const expiredChanged = memExpire(state);
      const out = memClaim(state, input);
      return { ...out, state, expiredChanged };
    },
    async advanceRun(runId, to, opts) {
      const expiredChanged = memExpire(state);
      const out = memAdvance(state, runId, to, opts);
      return { ...out, state, expiredChanged };
    },
    async setProof(runId, { proofUrl, proofStorage, proofLabels = [], proofVerified = null }) {
      const run = state.runs.find(r => r.id === runId);
      if (!run) return { error: 'Run not found', status: 404 };
      run.proofUrl = proofUrl;
      run.proofStorage = proofStorage;
      run.proofLabels = proofLabels;
      run.proofVerified = proofVerified;
      pushEvent(state, 'proof', proofEventText({ volunteer: run.volunteer, proofStorage, proofVerified, proofLabels }));
      return { run, state };
    },
    async expireStale(now = Date.now()) {
      const changed = memExpire(state, now);
      return { changed, state };
    },
  };
}

export function createDynamoRepo({ tableName, region = process.env.AWS_REGION || 'us-east-1', docClient } = {}) {
  if (!tableName) throw new Error('tableName is required');
  const db = docClient || DynamoDBDocumentClient.from(new DynamoDBClient({ region }), {
    marshallOptions: { removeUndefinedValues: true },
  });

  async function scanAll() {
    const items = [];
    let ExclusiveStartKey;
    do {
      const res = await db.send(new ScanCommand({ TableName: tableName, ExclusiveStartKey }));
      if (res.Items) items.push(...res.Items);
      ExclusiveStartKey = res.LastEvaluatedKey;
    } while (ExclusiveStartKey);
    return items;
  }

  function buildState(items) {
    const defaults = seed();
    const needs = sortByCreated(items.filter(i => i.pk === 'NEED').map(stripKeys), true);
    const stock = sortByCreated(items.filter(i => i.pk === 'STOCK').map(stripKeys), true);
    const runs = sortByCreated(items.filter(i => i.pk === 'RUN').map(stripKeys), false);
    const meta = items.find(i => i.pk === 'META' && i.sk === 'CONFIG');
    return {
      needs,
      stock,
      runs,
      weather: meta?.weather || defaults.weather,
      claimTtlMs: meta?.claimTtlMs ?? defaults.claimTtlMs,
      metrics: meta?.metrics || { claimsBlocked: 0, claimsAutoReleased: 0 },
      events: meta?.events || [],
    };
  }

  async function recordActivity({ type, text, incBlocked = 0, incAutoReleased = 0 }) {
    const { Item: meta } = await db.send(new GetCommand({ TableName: tableName, Key: { pk: 'META', sk: 'CONFIG' } }));
    const metrics = {
      claimsBlocked: (meta?.metrics?.claimsBlocked || 0) + incBlocked,
      claimsAutoReleased: (meta?.metrics?.claimsAutoReleased || 0) + incAutoReleased,
    };
    const events = [
      ...(text ? [{ id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, type, text, at: new Date().toISOString() }] : []),
      ...(meta?.events || []),
    ].slice(0, 15);
    await db.send(new UpdateCommand({
      TableName: tableName,
      Key: { pk: 'META', sk: 'CONFIG' },
      UpdateExpression: 'SET #metrics = :m, #events = :e',
      ExpressionAttributeNames: { '#metrics': 'metrics', '#events': 'events' },
      ExpressionAttributeValues: { ':m': metrics, ':e': events },
    }));
  }

  async function batchWrite(requests) {
    for (let i = 0; i < requests.length; i += 25) {
      let chunk = requests.slice(i, i + 25);
      while (chunk.length > 0) {
        const res = await db.send(new BatchWriteCommand({ RequestItems: { [tableName]: chunk } }));
        chunk = res.UnprocessedItems?.[tableName] || [];
      }
    }
  }

  async function seedTable() {
    const s = seed();
    const baseTs = Date.now();
    const requests = [
      ...s.needs.map((n, idx) => ({
        PutRequest: {
          Item: {
            pk: 'NEED',
            sk: n.id,
            ...n,
            qtyInFlight: 0,
            qtyRemaining: n.qtyNeeded - n.qtyDelivered,
            createdAt: new Date(baseTs - idx).toISOString(),
          },
        },
      })),
      ...s.stock.map((st, idx) => ({
        PutRequest: {
          Item: {
            pk: 'STOCK',
            sk: st.id,
            ...st,
            createdAt: new Date(baseTs - idx).toISOString(),
          },
        },
      })),
      {
        PutRequest: {
          Item: {
            pk: 'META',
            sk: 'CONFIG',
            weather: s.weather,
            claimTtlMs: s.claimTtlMs,
            metrics: { claimsBlocked: 0, claimsAutoReleased: 0 },
            events: [],
          },
        },
      },
    ];
    await batchWrite(requests);
    return s;
  }

  async function loadState() {
    return buildState(await scanAll());
  }

  async function expireStale(now = Date.now()) {
    const items = await scanAll();
    const runs = items.filter(i => i.pk === 'RUN' && i.status === 'claimed' && i.expiresAt && new Date(i.expiresAt).getTime() <= now);
    let changed = false;
    const nowIso = new Date(now).toISOString();
    for (const run of runs) {
      try {
        await db.send(new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: tableName,
                Key: { pk: 'RUN', sk: run.id },
                UpdateExpression: 'SET #status = :expired, expiredAt = :now',
                ConditionExpression: '#status = :claimed',
                ExpressionAttributeNames: { '#status': 'status' },
                ExpressionAttributeValues: { ':expired': 'expired', ':claimed': 'claimed', ':now': nowIso },
              },
            },
            {
              Update: {
                TableName: tableName,
                Key: { pk: 'STOCK', sk: run.stockId },
                UpdateExpression: 'SET qtyReserved = qtyReserved - :q, qtyAvailable = qtyAvailable + :q',
                ConditionExpression: 'qtyReserved >= :q',
                ExpressionAttributeValues: { ':q': run.qty },
              },
            },
            {
              Update: {
                TableName: tableName,
                Key: { pk: 'NEED', sk: run.needId },
                UpdateExpression: 'SET qtyRemaining = qtyRemaining + :q, qtyInFlight = qtyInFlight - :q',
                ConditionExpression: 'attribute_exists(pk)',
                ExpressionAttributeValues: { ':q': run.qty },
              },
            },
          ],
        }));
        await recordActivity({
          type: 'expired',
          text: `Auto-released ${run.qty} items from ${run.volunteer} (pickup timer expired)`,
          incAutoReleased: 1,
        });
        changed = true;
      } catch (err) {
        if (err.name !== 'TransactionCanceledException') throw err;
      }
    }
    return { changed, state: await loadState() };
  }

  const fallbackUsers = new Map(DEMO_USERS.map(u => [u.email.toLowerCase(), { ...u }]));

  return {
    mode: 'dynamodb',
    async init() {
      const items = await scanAll();
      if (!items.some(i => i.pk === 'NEED' || i.pk === 'META')) return seedTable();
      return buildState(items);
    },
    async listPersonas() { return DEMO_USERS.map(sanitizeUser); },
    async findUserByEmail(email) {
      const key = String(email || '').toLowerCase();
      try {
        const res = await db.send(new GetCommand({ TableName: tableName, Key: { pk: 'USER', sk: key } }));
        if (res.Item) return stripKeys(res.Item);
      } catch (err) {
        console.warn('DynamoDB user lookup fallback:', err.message);
      }
      return fallbackUsers.get(key) || null;
    },
    async findUserById(id) {
      const demo = [...fallbackUsers.values()].find(u => u.id === id);
      if (demo) return demo;
      try {
        const items = await scanAll();
        const found = items.find(i => i.pk === 'USER' && i.id === id);
        if (found) return stripKeys(found);
      } catch (err) {
        console.warn('DynamoDB user-by-id fallback:', err.message);
      }
      return null;
    },
    async createUser(user) {
      const key = user.email.toLowerCase();
      if (fallbackUsers.has(key)) return { error: 'Email already registered', status: 409 };
      fallbackUsers.set(key, user);
      try {
        await db.send(new PutCommand({
          TableName: tableName,
          Item: { pk: 'USER', sk: key, ...user },
          ConditionExpression: 'attribute_not_exists(pk)',
        }));
      } catch (err) {
        if (err.name === 'ConditionalCheckFailedException') return { error: 'Email already registered', status: 409 };
        console.warn('DynamoDB createUser fallback to memory:', err.message);
      }
      return { user: sanitizeUser(user) };
    },
    async getState(now = Date.now()) {
      const { changed, state } = await expireStale(now);
      return { state, changed };
    },
    async reset(scope = 'all') {
      if (scope === 'runs') {
        const cur = await loadState();
        const runKeys = cur.runs.map(r => ({ DeleteRequest: { Key: { pk: 'RUN', sk: r.id } } }));
        if (runKeys.length > 0) await batchWrite(runKeys);
        for (const s of cur.stock) {
          if (s.qtyReserved > 0) {
            await db.send(new UpdateCommand({
              TableName: tableName,
              Key: { pk: 'STOCK', sk: s.id },
              UpdateExpression: 'SET qtyAvailable = :a, qtyReserved = :z',
              ExpressionAttributeValues: { ':a': s.qtyAvailable + s.qtyReserved, ':z': 0 },
            }));
          }
        }
        for (const n of cur.needs) {
          await db.send(new UpdateCommand({
            TableName: tableName,
            Key: { pk: 'NEED', sk: n.id },
            UpdateExpression: 'SET qtyDelivered = :z, qtyInFlight = :z, qtyRemaining = :q, #st = :open',
            ExpressionAttributeNames: { '#st': 'status' },
            ExpressionAttributeValues: { ':z': 0, ':q': n.qtyNeeded, ':open': 'open' },
          }));
        }
        await db.send(new UpdateCommand({
          TableName: tableName,
          Key: { pk: 'META', sk: 'CONFIG' },
          UpdateExpression: 'SET metrics = :m',
          ExpressionAttributeValues: { ':m': { claimsBlocked: 0, claimsAutoReleased: 0 } },
        }));
        await recordActivity({ type: 'weather', text: 'Demo reset: cleared runs & deliveries (kept shelters and stock)' });
        return loadState();
      }
      if (scope === 'needs') {
        const cur = await loadState();
        const defaults = seed().needs;
        const delNeeds = cur.needs.map(n => ({ DeleteRequest: { Key: { pk: 'NEED', sk: n.id } } }));
        const delRuns = cur.runs.map(r => ({ DeleteRequest: { Key: { pk: 'RUN', sk: r.id } } }));
        if (delNeeds.length + delRuns.length > 0) await batchWrite([...delNeeds, ...delRuns]);
        for (const s of cur.stock) {
          if (s.qtyReserved > 0) {
            await db.send(new UpdateCommand({
              TableName: tableName,
              Key: { pk: 'STOCK', sk: s.id },
              UpdateExpression: 'SET qtyAvailable = :a, qtyReserved = :z',
              ExpressionAttributeValues: { ':a': s.qtyAvailable + s.qtyReserved, ':z': 0 },
            }));
          }
        }
        await batchWrite(defaults.map(n => ({
          PutRequest: { Item: { pk: 'NEED', sk: n.id, ...n, qtyInFlight: 0, qtyRemaining: n.qtyNeeded } },
        })));
        await recordActivity({ type: 'need', text: 'Demo reset: restored default shelters (kept hub stock)' });
        return loadState();
      }
      if (scope === 'stock') {
        const cur = await loadState();
        const defaults = seed().stock;
        const delStock = cur.stock.map(s => ({ DeleteRequest: { Key: { pk: 'STOCK', sk: s.id } } }));
        const delRuns = cur.runs.map(r => ({ DeleteRequest: { Key: { pk: 'RUN', sk: r.id } } }));
        if (delStock.length + delRuns.length > 0) await batchWrite([...delStock, ...delRuns]);
        for (const n of cur.needs) {
          await db.send(new UpdateCommand({
            TableName: tableName,
            Key: { pk: 'NEED', sk: n.id },
            UpdateExpression: 'SET qtyDelivered = :z, qtyInFlight = :z, qtyRemaining = :q, #st = :open',
            ExpressionAttributeNames: { '#st': 'status' },
            ExpressionAttributeValues: { ':z': 0, ':q': n.qtyNeeded, ':open': 'open' },
          }));
        }
        await batchWrite(defaults.map(s => ({
          PutRequest: { Item: { pk: 'STOCK', sk: s.id, ...s } },
        })));
        await recordActivity({ type: 'stock', text: 'Demo reset: restored default hub stock (kept shelters)' });
        return loadState();
      }
      const items = (await scanAll()).filter(i => i.pk !== 'USER');
      if (items.length > 0) {
        await batchWrite(items.map(i => ({ DeleteRequest: { Key: { pk: i.pk, sk: i.sk } } })));
      }
      return seedTable();
    },
    async setWeather(tempC, needId) {
      const state = await loadState();
      if (needId) {
        const need = state.needs.find(n => n.id === needId);
        if (!need) return { error: 'Shelter not found', status: 404 };
        const fc = {
          currentTempC: tempC,
          minTemp24hC: tempC,
          feelsLikeC: tempC,
          windKmh: need.forecast?.windKmh ?? 12,
          fetchedAt: new Date().toISOString(),
          source: 'simulated',
        };
        await db.send(new UpdateCommand({
          TableName: tableName,
          Key: { pk: 'NEED', sk: needId },
          UpdateExpression: 'SET forecast = :f',
          ExpressionAttributeValues: { ':f': fc },
        }));
        await recordActivity({
          type: 'weather',
          text: `${need.shelter} temp simulated to ${tempC}°C${tempC <= COLD_WAVE_THRESHOLD_C ? ' (Cold-Wave Alert!)' : ''}`,
        });
        return loadState();
      }
      const weather = { ...state.weather, tempC };
      await db.send(new UpdateCommand({
        TableName: tableName,
        Key: { pk: 'META', sk: 'CONFIG' },
        UpdateExpression: 'SET weather = :w, claimTtlMs = if_not_exists(claimTtlMs, :ttl)',
        ExpressionAttributeValues: { ':w': weather, ':ttl': DEFAULT_CLAIM_TTL_MS },
      }));
      for (const n of state.needs) {
        if (n.forecast) {
          await db.send(new UpdateCommand({
            TableName: tableName,
            Key: { pk: 'NEED', sk: n.id },
            UpdateExpression: 'REMOVE forecast',
          }));
        }
      }
      await recordActivity({
        type: 'weather',
        text: `${weather.city || 'Ranchi'} temp set to ${tempC}°C${tempC <= COLD_WAVE_THRESHOLD_C ? ' (Cold-Wave Alert!)' : ''}`,
      });
      return loadState();
    },
    async setNeedForecasts(forecastByNeedId, cityTempC) {
      const state = await loadState();
      if (Number.isFinite(cityTempC)) {
        const weather = { ...state.weather, tempC: cityTempC };
        await db.send(new UpdateCommand({
          TableName: tableName,
          Key: { pk: 'META', sk: 'CONFIG' },
          UpdateExpression: 'SET weather = :w, claimTtlMs = if_not_exists(claimTtlMs, :ttl)',
          ExpressionAttributeValues: { ':w': weather, ':ttl': DEFAULT_CLAIM_TTL_MS },
        }));
      }
      for (const [needId, fc] of Object.entries(forecastByNeedId)) {
        await db.send(new UpdateCommand({
          TableName: tableName,
          Key: { pk: 'NEED', sk: needId },
          UpdateExpression: 'SET forecast = :f',
          ExpressionAttributeValues: { ':f': fc },
        }));
      }
      await recordActivity({
        type: 'weather',
        text: `Synced live 24h Open-Meteo forecasts for ${Object.keys(forecastByNeedId).length} shelter locations`,
      });
      return loadState();
    },
    async setTtl(ttlMs) {
      const state = await loadState();
      await db.send(new UpdateCommand({
        TableName: tableName,
        Key: { pk: 'META', sk: 'CONFIG' },
        UpdateExpression: 'SET claimTtlMs = :ttl, weather = if_not_exists(weather, :w)',
        ExpressionAttributeValues: { ':ttl': ttlMs, ':w': state.weather },
      }));
      return loadState();
    },
    async addNeed({ shelter, item, qtyNeeded, urgency, minWarmth, size, location, lat, lng, forecast }) {
      const qty = +qtyNeeded;
      const coords = resolveCoords(shelter, location, lat, lng);
      const urg = urgency || 'medium';
      const cur = await loadState();
      const need = {
        id: `need-${Date.now()}`,
        shelter,
        item,
        qtyNeeded: qty,
        qtyDelivered: 0,
        urgency: urg,
        minWarmth: minWarmth || requiredWarmthForNeed({ urgency: urg }, cur.weather?.tempC ?? 12),
        size: size || 'any',
        location: location || '',
        lat: coords?.lat ?? null,
        lng: coords?.lng ?? null,
        ...(forecast ? { forecast } : {}),
        status: 'open',
        createdAt: new Date().toISOString(),
      };
      await db.send(new PutCommand({
        TableName: tableName,
        Item: { pk: 'NEED', sk: need.id, ...need, qtyInFlight: 0, qtyRemaining: qty },
      }));
      await recordActivity({ type: 'need', text: `${shelter} posted need: ${qty} ${item} (${need.urgency}, ${need.minWarmth})` });
      return { need, state: await loadState() };
    },
    async addStock({ point, item, qtyAvailable, warmth, size, spec, location, lat, lng }) {
      const coords = resolveCoords(point, location, lat, lng);
      const stock = {
        id: `stock-${Date.now()}`,
        point,
        item,
        qtyAvailable: +qtyAvailable,
        qtyReserved: 0,
        warmth: warmth || 'medium',
        size: size || defaultSizeForItem(item),
        spec: spec || '',
        location: location || '',
        lat: coords?.lat ?? null,
        lng: coords?.lng ?? null,
        createdAt: new Date().toISOString(),
      };
      await db.send(new PutCommand({
        TableName: tableName,
        Item: { pk: 'STOCK', sk: stock.id, ...stock },
      }));
      await recordActivity({ type: 'stock', text: `${point} added ${stock.qtyAvailable} ${stock.warmth} ${item}` });
      return { stock, state: await loadState() };
    },
    async claimRun({ needId, stockId, qty, volunteer, volunteerId, ttlMs, now = Date.now(), otp, allowSubstitute = false }) {
      const { changed: expiredChanged } = await expireStale(now);
      const curState = await loadState();
      const [{ Item: need }, { Item: stock }, { Item: meta }] = await Promise.all([
        db.send(new GetCommand({ TableName: tableName, Key: { pk: 'NEED', sk: needId } })),
        db.send(new GetCommand({ TableName: tableName, Key: { pk: 'STOCK', sk: stockId } })),
        db.send(new GetCommand({ TableName: tableName, Key: { pk: 'META', sk: 'CONFIG' } })),
      ]);
      if (!need || !stock) return { error: 'Need or stock not found', status: 404, expiredChanged };
      if (need.item !== stock.item) return { error: 'Item mismatch', status: 400, expiredChanged };
      const compatErr = validateClaimCompatibility(need, stock, curState, { allowSubstitute });
      if (compatErr) {
        await recordActivity({ type: 'blocked', text: `Blocked mismatched claim by ${volunteer || 'Volunteer'}: ${compatErr.error}`, incBlocked: 1 });
        return { ...compatErr, expiredChanged, state: await loadState() };
      }
      const remaining = need.qtyRemaining ?? Math.max(0, need.qtyNeeded - need.qtyDelivered - (need.qtyInFlight || 0));
      if (qty <= 0 || qty > remaining) {
        await recordActivity({ type: 'blocked', text: `Blocked claim by ${volunteer || 'Volunteer'} (${qty} requested, ${remaining} needed)`, incBlocked: 1 });
        return { error: `Only ${remaining} still needed`, status: 400, expiredChanged, state: await loadState() };
      }
      if (stock.qtyAvailable < qty) {
        await recordActivity({ type: 'blocked', text: `Blocked double-claim by ${volunteer || 'Volunteer'} (${stock.qtyAvailable} left in stock)`, incBlocked: 1 });
        return { error: `Only ${stock.qtyAvailable} available — already claimed`, status: 409, expiredChanged, state: await loadState() };
      }

      const effectiveTtl = ttlMs ?? meta?.claimTtlMs ?? DEFAULT_CLAIM_TTL_MS;
      const run = {
        id: `run-${now}-${Math.random().toString(36).slice(2, 6)}`,
        needId,
        stockId,
        qty,
        volunteer: volunteer || 'Volunteer',
        ...(volunteerId ? { volunteerId } : {}),
        status: 'claimed',
        otp: otp || generateOtp(),
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(now + effectiveTtl).toISOString(),
      };

      try {
        await db.send(new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: tableName,
                Key: { pk: 'STOCK', sk: stockId },
                UpdateExpression: 'SET qtyAvailable = qtyAvailable - :q, qtyReserved = qtyReserved + :q',
                ConditionExpression: 'qtyAvailable >= :q AND #item = :item',
                ExpressionAttributeNames: { '#item': 'item' },
                ExpressionAttributeValues: { ':q': qty, ':item': need.item },
              },
            },
            {
              Update: {
                TableName: tableName,
                Key: { pk: 'NEED', sk: needId },
                UpdateExpression: 'SET qtyRemaining = qtyRemaining - :q, qtyInFlight = if_not_exists(qtyInFlight, :zero) + :q',
                ConditionExpression: '#status = :open AND qtyRemaining >= :q',
                ExpressionAttributeNames: { '#status': 'status' },
                ExpressionAttributeValues: { ':q': qty, ':zero': 0, ':open': 'open' },
              },
            },
            {
              Put: {
                TableName: tableName,
                Item: { pk: 'RUN', sk: run.id, ...run },
                ConditionExpression: 'attribute_not_exists(pk)',
              },
            },
          ],
        }));
      } catch (err) {
        if (err.name === 'TransactionCanceledException') {
          const reasons = err.CancellationReasons || [];
          await recordActivity({ type: 'blocked', text: `Blocked concurrent double-claim by ${run.volunteer}`, incBlocked: 1 });
          if (reasons[0]?.Code === 'ConditionalCheckFailed') {
            return { error: 'Stock already claimed by another volunteer', status: 409, expiredChanged, state: await loadState() };
          }
          return { error: 'Need already covered or closed', status: 400, expiredChanged, state: await loadState() };
        }
        throw err;
      }
      await recordActivity({ type: 'claim', text: `${run.volunteer} claimed ${qty} ${need.item} for ${need.shelter}` });
      return { run, state: await loadState(), expiredChanged };
    },
    async advanceRun(runId, to, { otp, now = Date.now() } = {}) {
      const { changed: expiredChanged } = await expireStale(now);
      const { Item: run } = await db.send(new GetCommand({ TableName: tableName, Key: { pk: 'RUN', sk: runId } }));
      if (!run) return { error: 'Run not found', status: 404, expiredChanged };
      const order = ['claimed', 'picked_up', 'delivered'];
      if (order.indexOf(to) !== order.indexOf(run.status) + 1) {
        return { error: `Cannot go ${run.status} -> ${to}`, status: 400, expiredChanged };
      }

      if (to === 'picked_up') {
        try {
          await db.send(new UpdateCommand({
            TableName: tableName,
            Key: { pk: 'RUN', sk: runId },
            UpdateExpression: 'SET #status = :to',
            ConditionExpression: '#status = :from',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: { ':to': 'picked_up', ':from': 'claimed' },
          }));
        } catch (err) {
          if (err.name === 'ConditionalCheckFailedException') {
            return { error: `Run is no longer claimed`, status: 400, expiredChanged };
          }
          throw err;
        }
        await recordActivity({ type: 'pickup', text: `${run.volunteer} picked up ${run.qty} items` });
        return { run: { ...stripKeys(run), status: 'picked_up' }, state: await loadState(), expiredChanged };
      }

      if (!otp || String(otp).trim() !== run.otp) {
        return { error: 'Invalid shelter OTP — ask the shelter for the 4-digit delivery code', status: 403, expiredChanged };
      }
      const { Item: need } = await db.send(new GetCommand({ TableName: tableName, Key: { pk: 'NEED', sk: run.needId } }));
      const nextStatus = need && (need.qtyDelivered + run.qty >= need.qtyNeeded) ? 'fulfilled' : 'open';
      const deliveredAt = new Date(now).toISOString();

      try {
        await db.send(new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: tableName,
                Key: { pk: 'RUN', sk: runId },
                UpdateExpression: 'SET #status = :delivered, deliveredAt = :now',
                ConditionExpression: '#status = :picked_up AND otp = :otp',
                ExpressionAttributeNames: { '#status': 'status' },
                ExpressionAttributeValues: { ':delivered': 'delivered', ':picked_up': 'picked_up', ':otp': String(otp).trim(), ':now': deliveredAt },
              },
            },
            {
              Update: {
                TableName: tableName,
                Key: { pk: 'STOCK', sk: run.stockId },
                UpdateExpression: 'SET qtyReserved = qtyReserved - :q',
                ConditionExpression: 'qtyReserved >= :q',
                ExpressionAttributeValues: { ':q': run.qty },
              },
            },
            {
              Update: {
                TableName: tableName,
                Key: { pk: 'NEED', sk: run.needId },
                UpdateExpression: 'SET qtyInFlight = qtyInFlight - :q, qtyDelivered = qtyDelivered + :q, #status = :nextStatus',
                ConditionExpression: 'attribute_exists(pk)',
                ExpressionAttributeNames: { '#status': 'status' },
                ExpressionAttributeValues: { ':q': run.qty, ':nextStatus': nextStatus },
              },
            },
          ],
        }));
      } catch (err) {
        if (err.name === 'TransactionCanceledException') {
          return { error: 'Delivery verification failed — refresh and retry', status: 409, expiredChanged };
        }
        throw err;
      }
      await recordActivity({ type: 'deliver', text: `${run.volunteer} delivered ${run.qty} items (OTP verified)` });
      return { run: { ...stripKeys(run), status: 'delivered', deliveredAt }, state: await loadState(), expiredChanged };
    },
    async setProof(runId, { proofUrl, proofStorage, proofLabels = [], proofVerified = null }) {
      try {
        const res = await db.send(new UpdateCommand({
          TableName: tableName,
          Key: { pk: 'RUN', sk: runId },
          UpdateExpression: 'SET proofUrl = :u, proofStorage = :s, proofLabels = :l, proofVerified = :v',
          ConditionExpression: 'attribute_exists(pk)',
          ExpressionAttributeValues: { ':u': proofUrl, ':s': proofStorage, ':l': proofLabels, ':v': proofVerified },
          ReturnValues: 'ALL_NEW',
        }));
        const run = stripKeys(res.Attributes);
        await recordActivity({
          type: 'proof',
          text: proofEventText({ volunteer: run.volunteer, proofStorage, proofVerified, proofLabels }),
        });
        return { run, state: await loadState() };
      } catch (err) {
        if (err.name === 'ConditionalCheckFailedException') return { error: 'Run not found', status: 404 };
        throw err;
      }
    },
    expireStale,
  };
}
