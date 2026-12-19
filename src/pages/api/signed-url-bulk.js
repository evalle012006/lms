import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { extractKeyFromValue } from "@/lib/fileUtils";
import { apiHandler } from "@/services/api-handler";
import { findUserById } from "@/lib/graph.functions";
import { filterAllowedKeys } from "@/lib/api/spaces-access";

const s3Client = new S3Client({
  endpoint: "https://sgp1.digitaloceanspaces.com",
  region: "sgp1",
  credentials: {
    accessKeyId: process.env.SPACES_ACCESS_KEY,
    secretAccessKey: process.env.SPACES_SECRET_KEY,
  },
  forcePathStyle: false,
});

const EXPIRY_SECONDS = 3600;
const MAX_KEYS = 200;

export default apiHandler({
  post: getBulkSignedUrls,
});

async function getBulkSignedUrls(req, res) {
  const { keys } = req.body;

  if (!Array.isArray(keys) || keys.length === 0) {
    return res.status(400).json({ error: "Missing or empty 'keys' array" });
  }

  const user = await findUserById(req.auth?.sub);
  if (!user) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  // key as sent -> object key as stored
  const keyMap = new Map();
  for (const key of new Set(keys.filter((k) => typeof k === "string" && k))) {
    const rawKey = extractKeyFromValue(key);
    if (!rawKey) continue;
    let objectKey;
    try {
      objectKey = decodeURIComponent(rawKey);
    } catch {
      objectKey = rawKey;
    }
    if (objectKey.includes("..")) continue;
    keyMap.set(key, objectKey);
  }

  if (keyMap.size > MAX_KEYS) {
    return res.status(400).json({ error: `Too many keys (max ${MAX_KEYS})` });
  }

  // ── Scope by the record each key belongs to (client, loan, branch, CI / LAF application) ────────────
  const allowedKeys = await filterAllowedKeys(user, [...keyMap.values()]);
  const allowedEntries = [...keyMap].filter(([, objectKey]) => allowedKeys.has(objectKey));
  const deniedCount = keyMap.size - allowedEntries.length;
  if (deniedCount > 0) {
    console.warn("[signed-url-bulk] denied out-of-scope keys", { userId: user._id, deniedCount });
  }

  const results = await Promise.allSettled(
    allowedEntries.map(async ([key, objectKey]) => {
      const command = new GetObjectCommand({
        Bucket: process.env.SPACES_BUCKET,
        Key: objectKey,
      });
      const url = await getSignedUrl(s3Client, command, { expiresIn: EXPIRY_SECONDS });
      return { key, url };
    })
  );

  const urlMap = {};
  results.forEach((r) => {
    if (r.status === "fulfilled" && r.value?.url) {
      urlMap[r.value.key] = r.value.url;
    }
  });

  res.setHeader("Cache-Control", `private, max-age=${EXPIRY_SECONDS - 60}`);
  return res.status(200).json({ urlMap, expiresIn: EXPIRY_SECONDS });
}