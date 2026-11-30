import crypto from "node:crypto";
import { env, featureFlags } from "../config/env";
import { logger } from "../config/logger";

interface CachedToken {
  token: string;
  expiresAt: number;
}

let cachedToken: CachedToken | null = null;

function serviceAccount(): { client_email: string; private_key: string; project_id: string } | null {
  if (!featureFlags.pushNotifications) return null;
  return {
    client_email: env.FIREBASE_CLIENT_EMAIL as string,
    private_key: (env.FIREBASE_PRIVATE_KEY as string).replace(/\\n/g, "\n"),
    project_id: env.FIREBASE_PROJECT_ID as string,
  };
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

async function getAccessToken(): Promise<string | null> {
  const account = serviceAccount();
  if (!account) return null;
  if (cachedToken && cachedToken.expiresAt > Date.now() + 30_000) return cachedToken.token;

  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(
    JSON.stringify({
      iss: account.client_email,
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    }),
  );
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  const signature = base64url(signer.sign(account.private_key));
  const assertion = `${header}.${claims}.${signature}`;

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!res.ok) {
    logger.warn({ status: res.status }, "FCM token exchange failed");
    return null;
  }
  const json = (await res.json()) as { access_token: string; expires_in: number };
  cachedToken = { token: json.access_token, expiresAt: Date.now() + json.expires_in * 1000 };
  return json.access_token;
}

/** Sends a push through FCM. Returns false when push is not configured. */
export async function sendPush(input: {
  token: string;
  title: string;
  body: string;
  data?: Record<string, string>;
}): Promise<boolean> {
  const account = serviceAccount();
  if (!account) return false;
  const accessToken = await getAccessToken();
  if (!accessToken) return false;
  try {
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        message: {
          token: input.token,
          notification: { title: input.title, body: input.body },
          data: input.data ?? {},
          android: { priority: "high" },
          apns: { payload: { aps: { sound: "default", contentAvailable: true } } },
        },
      }),
    });
    if (!res.ok) {
      logger.warn({ status: res.status, body: await res.text() }, "FCM send failed");
      return false;
    }
    return true;
  } catch (error) {
    logger.warn({ err: error }, "FCM send threw");
    return false;
  }
}
