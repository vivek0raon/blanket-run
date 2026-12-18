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
