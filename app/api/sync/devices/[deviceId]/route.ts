import { auth } from '@clerk/nextjs/server';
import { db } from '@/lib/firebaseAdmin';
import { getClientIP } from '@/lib/security/apiAuth';
import { limitApiEndpoint } from '@/lib/security/rateLimit';
import { mergeUserPreferences } from '@/lib/memorySyncUtils';
import type { UserPreferences } from '@/lib/intelligentMemory';

// This forgets a Firestore sync record. It does not revoke a Clerk session or Relay key.
export async function DELETE(req: Request, context: {params: Promise<{deviceId:string}>}) {
  try {
    const { userId } = await auth();
    if (!userId) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    const { deviceId } = await context.params;
    if (!/^device_[0-9]{13}_[0-9a-f]{32}$/.test(deviceId)) {
      return Response.json({ error: 'Invalid device ID' }, { status: 400 });
    }
    const rate = await limitApiEndpoint(userId, getClientIP(req), 'mutation');
    if (!rate.success) return Response.json({ error: 'Too many requests' }, { status: 429 });

    const account = db.collection('users').doc(userId);
    const devices = account.collection('devices');
    const preferences = account.collection('devicePreferences');
    const target = devices.doc(deviceId);
    const event = account.collection('syncEvents').doc();
    const result = await db.runTransaction(async tx => {
      if (!(await tx.get(target)).exists) return null;
      const registered = await tx.get(devices);
      const active = new Set(registered.docs.map(doc => doc.id));
      active.delete(deviceId);
      const snapshots = await tx.get(preferences);
      const remaining = new Map<string, UserPreferences>();
      for (const row of snapshots.docs) {
        if (active.has(row.id)) remaining.set(row.id, row.data() as UserPreferences);
      }
      const mergedPreferences = mergeUserPreferences(remaining);
      const now = new Date();
      tx.delete(target);
      tx.delete(preferences.doc(deviceId));
      tx.set(account.collection('memory').doc('preferences'), {
        data: mergedPreferences, deviceCount: remaining.size, lastUpdated: now,
        source: 'merged', removedDevice: deviceId,
      }, { mergeFields: ['data','deviceCount','lastUpdated','source','removedDevice'] });
      tx.create(event, { type: 'device_removed', timestamp: now,
        removedDeviceId: deviceId, remainingDeviceCount: active.size });
      return { success: true, removedDeviceId: deviceId, remainingDevices: active.size, mergedPreferences };
    });
    if (!result) return Response.json({ error: 'Device not found' }, { status: 404 });
    return Response.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return Response.json({ error: 'Device removal unavailable' }, { status: 503 });
  }
}
