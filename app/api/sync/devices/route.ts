/**
 * Sync Devices API Route
 * 
 * GET /api/sync/devices
 * Returns list of all devices user has logged in from
 * Includes memory sync status and preferences state
 * 
 * DELETE /api/sync/devices/[deviceId]
 * Removes a device and triggers preference reconciliation
 */

import { auth } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';
import { db } from '@/lib/firebaseAdmin';
import type { QueryDocumentSnapshot } from 'firebase-admin/firestore';

export const dynamic = 'force-dynamic';

interface DeviceInfo {
  id: string;
  lastSeen: number;
  messageCount: number;
  isActive: boolean;
  lastConversationSyncAt?: Date;
  lastMemorySyncAt?: Date;
  lastFactsSyncedCount?: number;
  preferencesSynced?: boolean;
  syncStatus?: 'syncing' | 'synced' | 'pending';
  lastSyncDuration?: number;
}

export async function GET() {
  try {
    const { userId } = await auth();

    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Query devices collection for this user
    const devicesRef = db.collection('users').doc(userId).collection('devices');
    const snapshot = await devicesRef.orderBy('lastSeen', 'desc').get();

    const now = Date.now();
    const devices: DeviceInfo[] = snapshot.docs.map((doc: QueryDocumentSnapshot) => {
      const data = doc.data();
      const lastSeenTime = (data.lastSeen?.toDate?.()?.getTime?.() || data.lastSeen || 0);

      return {
        id: doc.id,
        lastSeen: lastSeenTime,
        messageCount: data.messageCount || 0,
        isActive: now - lastSeenTime < 30 * 60 * 1000, // 30 min timeout
        lastConversationSyncAt: data.lastConversationSyncAt,
        lastMemorySyncAt: data.lastMemorySyncAt,
        lastFactsSyncedCount: data.lastFactsSyncedCount,
        preferencesSynced: data.preferencesSynced,
        syncStatus: data.syncStatus || 'pending',
        lastSyncDuration: data.lastSyncDuration,
      };
    });

    // Get memory sync status
    const memoryRef = db.collection('users').doc(userId).collection('memory');
    const factsDoc = await memoryRef.doc('facts').get();
    const preferencesDoc = await memoryRef.doc('preferences').get();

    const memoryStats = {
      totalFacts: factsDoc.data()?.totalCount || 0,
      preferencesDeviceCount: preferencesDoc.data()?.deviceCount || 0,
      lastMemoryUpdate: preferencesDoc.data()?.lastUpdated?.toDate?.() || null,
    };

    return NextResponse.json({
      devices,
      totalDevices: devices.length,
      activeDevices: devices.filter(d => d.isActive).length,
      lastSync: new Date(),
      memoryStats,
      userId: userId.substring(0, 8) + '...', // Anonymize for logging
    });
  } catch (error) {
    console.error('[API:SyncDevices] Error:', error);
    return NextResponse.json(
      { error: 'Failed to fetch devices' },
      { status: 500 }
    );
  }
}
