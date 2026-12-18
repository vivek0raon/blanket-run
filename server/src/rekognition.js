import { RekognitionClient, DetectLabelsCommand } from '@aws-sdk/client-rekognition';

export const VERIFIED_LABELS = new Set([
  'Blanket',
  'Clothing',
  'Apparel',
  'Person',
  'People',
  'Bedding',
  'Textile',
]);

export function evaluateProofLabels(rawLabels = []) {
  const proofLabels = (rawLabels || [])
    .map(l => ({
      name: l.Name || l.name,
      confidence: Math.round(Number(l.Confidence ?? l.confidence ?? 0)),
    }))
    .filter(l => l.name)
    .sort((a, b) => b.confidence - a.confidence);

  const topMatch = proofLabels.find(l => VERIFIED_LABELS.has(l.name) && l.confidence >= 70) || null;
  return {
    proofLabels,
    proofVerified: Boolean(topMatch),
    topMatch,
  };
}

export async function verifyDeliveryPhotoS3({
  bucket,
  key,
  region = process.env.AWS_REGION || 'us-east-1',
  client,
}) {
  try {
    const rek = client || new RekognitionClient({ region });
    const res = await rek.send(new DetectLabelsCommand({
      Image: { S3Object: { Bucket: bucket, Name: key } },
      MaxLabels: 10,
      MinConfidence: 70,
    }));
    return evaluateProofLabels(res?.Labels || []);
  } catch (err) {
    console.error('Rekognition DetectLabels failed:', err.message);
    return { proofLabels: [], proofVerified: null, topMatch: null };
  }
}

export function classifyLabelsToDonation(rawLabels = []) {
  const labels = (rawLabels || [])
    .map(l => ({
      name: l.Name || l.name,
      confidence: Math.round(Number(l.Confidence ?? l.confidence ?? 0)),
    }))
    .filter(l => l.name)
    .sort((a, b) => b.confidence - a.confidence);

  if (labels.length === 0) return { suggestion: null, labels: [] };

  const names = new Set(labels.map(l => l.name.toLowerCase()));
  const hasAny = list => list.some(k => names.has(k));

  let item = 'blankets';
  if (hasAny(['jacket', 'coat', 'winter coat', 'overcoat', 'parka', 'puffer', 'anorak', 'windbreaker', 'trench coat', 'blazer', 'vest'])) {
    item = 'jackets';
  } else if (hasAny(['sweater', 'cardigan', 'hoodie', 'sweatshirt', 'pullover', 'knitwear'])) {
    item = 'sweaters';
  } else if (hasAny(['blanket', 'quilt', 'comforter', 'duvet', 'bedding', 'bed sheet', 'towel', 'pillow'])) {
    item = 'blankets';
  }

  let warmth = 'medium';
  if (hasAny(['quilt', 'comforter', 'duvet', 'parka', 'overcoat', 'winter coat', 'coat', 'fur', 'down'])) {
    warmth = 'heavy';
  } else if (hasAny(['bed sheet', 'sheet', 'towel', 'linen', 't-shirt', 'shirt', 'windbreaker', 'cloth'])) {
    warmth = 'light';
  } else if (hasAny(['wool', 'fleece', 'sweater', 'hoodie', 'jacket', 'blanket'])) {
    warmth = 'medium';
  }

  let size = item === 'blankets' ? 'single' : 'adult';
  if (hasAny(['baby', 'infant', 'child', 'toddler', 'kid'])) {
    size = 'kids';
  } else if (item === 'blankets' && hasAny(['bed', 'mattress', 'queen', 'king', 'bedding', 'comforter', 'duvet'])) {
    size = 'double';
  }

  const top3 = labels.slice(0, 3).map(l => `${l.name} (${l.confidence}%)`).join(', ');
  return {
    suggestion: {
      item,
      warmth,
      size,
      reason: `Detected ${top3}`,
    },
    labels,
  };
}

export async function classifyDonationPhoto({
  buf,
  region = process.env.AWS_REGION || 'us-east-1',
  client,
}) {
  try {
    const rek = client || new RekognitionClient({ region });
    const res = await rek.send(new DetectLabelsCommand({
      Image: { Bytes: buf },
      MaxLabels: 12,
      MinConfidence: 60,
    }));
    return classifyLabelsToDonation(res?.Labels || []);
  } catch (err) {
    console.error('Rekognition donation sort failed:', err.message);
    return { suggestion: null, labels: [], error: err.message };
  }
}
