import { prisma } from '../../config/prisma';
import { getSocketServer } from '../../config/socket';
import { FcmService } from './fcm.service';

export interface DispatchNotificationParams {
  recipientType: 'user' | 'admin';
  recipientId: bigint;
  type: string;
  title: string;
  message: string;
  relatedOrderId?: bigint;
}

export const dispatchNotification = async (params: DispatchNotificationParams) => {
  const notification = await prisma.notification.create({
    data: {
      recipientType: params.recipientType,
      recipientId: params.recipientId,
      type: params.type,
      title: params.title,
      message: params.message,
      relatedOrderId: params.relatedOrderId,
    },
  });

  // 1. Pancarkan via WebSocket jika ada client yang sedang online
  const io = getSocketServer();
  if (io) {
    const namespace = params.recipientType === 'user' ? '/ws/website' : '/ws/mobile';
    const room = `${params.recipientType}:${params.recipientId.toString()}`;
    const nsp = io.of(namespace);
    const payload = {
      id: notification.id.toString(),
      recipientType: notification.recipientType,
      recipientId: notification.recipientId.toString(),
      type: notification.type,
      title: notification.title,
      message: notification.message,
      relatedOrderId: notification.relatedOrderId ? notification.relatedOrderId.toString() : null,
      isRead: notification.isRead,
      createdAt: notification.createdAt.toISOString(),
    };
    nsp.to(room).emit('notification:new', payload);
  }

  // 2. Kirim Push Notification FCM khusus ke handphone admin penerima jika dispatch perorangan
  if (params.recipientType === 'admin') {
    FcmService.sendToAdmin(params.recipientId, {
      title: params.title,
      body: params.message,
      orderId: params.relatedOrderId ? params.relatedOrderId.toString() : undefined,
      channelId: 'vieguard_orders_channel',
      data: {
        type: params.type,
        relatedOrderId: params.relatedOrderId ? params.relatedOrderId.toString() : '',
      },
    }).catch((err) => {
      console.error('[NotificationDispatcher] Gagal kirim FCM push:', err);
    });
  }

  return notification;
};

export interface NotifyAllAdminsParams {
  type: string;
  title: string;
  message: string;
  relatedOrderId?: bigint;
}

export const notifyAllAdmins = async (params: NotifyAllAdminsParams) => {
  const admins = await prisma.admin.findMany({ select: { id: true } });
  if (admins.length === 0) return;

  // 1. Simpan riwayat notifikasi untuk setiap admin ke database
  await prisma.notification.createMany({
    data: admins.map((admin) => ({
      recipientType: 'admin' as const,
      recipientId: admin.id,
      type: params.type,
      title: params.title,
      message: params.message,
      relatedOrderId: params.relatedOrderId,
    })),
  });

  // 2. Pancarkan WebSocket HANYA 1 KALI ke namespace mobile room 'admins'
  const io = getSocketServer();
  if (io) {
    const nsp = io.of('/ws/mobile');
    const payload = {
      recipientType: 'admin',
      type: params.type,
      title: params.title,
      message: params.message,
      relatedOrderId: params.relatedOrderId ? params.relatedOrderId.toString() : null,
      isRead: false,
      createdAt: new Date().toISOString(),
    };
    nsp.to('admins').emit('notification:new', payload);
  }

  // 3. Kirim Push Notification FCM HANYA 1 KALI untuk seluruh perangkat
  FcmService.sendToAllAdmins({
    title: params.title,
    body: params.message,
    orderId: params.relatedOrderId ? params.relatedOrderId.toString() : undefined,
    channelId: 'vieguard_orders_channel',
    data: {
      type: params.type,
      relatedOrderId: params.relatedOrderId ? params.relatedOrderId.toString() : '',
    },
  }).catch((err) => {
    console.error('[NotificationDispatcher] Gagal kirim broadcast FCM push:', err);
  });
};
