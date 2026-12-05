import "server-only";

import {
  sendNotification,
  setVapidDetails,
  WebPushError,
  type PushSubscription,
} from "web-push";
import { executeQuery } from "@/lib/db";

type OrderStatus = "confirmed" | "preparing" | "ready" | "completed";

type PushSubscriptionRow = {
  endpoint: string;
  p256dh: string;
  auth: string;
};

export type OrderPushResult = {
  sent: number;
  failed: number;
  expired: number;
};

const statusMessages: Record<OrderStatus, string> = {
  confirmed: "Porosia juaj u konfirmua.",
  preparing: "Porosia juaj është në përgatitje.",
  ready: "Porosia juaj është gati.",
  completed: "Porosia juaj u përfundua. Ju faleminderit!",
};

let vapidConfigured = false;

function configureVapid(): void {
  if (vapidConfigured) {
    return;
  }

  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;

  if (!publicKey || !privateKey || !subject) {
    throw new Error(
      "NEXT_PUBLIC_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY dhe VAPID_SUBJECT duhet të konfigurohen.",
    );
  }

  setVapidDetails(subject, publicKey, privateKey);
  vapidConfigured = true;
}

export async function sendOrderStatusPush(
  userId: string,
  orderId: string,
  orderNumber: string,
  status: OrderStatus,
): Promise<OrderPushResult> {
  const message = statusMessages[status];

  await executeQuery(
    `INSERT INTO order_notifications (user_id, order_id, status, message)
     VALUES ($1::uuid, $2::uuid, $3::order_status, $4)
     ON CONFLICT (order_id, status) DO NOTHING`,
    [userId, orderId, status, message],
  );

  const subscriptions = await executeQuery<PushSubscriptionRow>(
    `SELECT endpoint, p256dh, auth
     FROM push_subscriptions AS subscriptions
     INNER JOIN client_notification_preferences AS preferences
       ON preferences.user_id = subscriptions.user_id
      AND preferences.push_enabled = TRUE
     WHERE subscriptions.user_id = $1::uuid`,
    [userId],
  );

  if (subscriptions.length === 0) {
    return { sent: 0, failed: 0, expired: 0 };
  }

  configureVapid();

  const payload = JSON.stringify({
    title: "ECO-RESTAURANT",
    body: `Porosia #${orderNumber}: ${message}`,
    orderId,
    orderNumber,
    status,
    url: "/",
  });

  const results = await Promise.all(
    subscriptions.map(async (row) => {
      const subscription: PushSubscription = {
        endpoint: row.endpoint,
        keys: { p256dh: row.p256dh, auth: row.auth },
      };

      try {
        await sendNotification(subscription, payload, { TTL: 60 * 60 });
        return "sent";
      } catch (error) {
        if (
          error instanceof WebPushError &&
          (error.statusCode === 404 || error.statusCode === 410)
        ) {
          await executeQuery(
            `DELETE FROM push_subscriptions
             WHERE endpoint = $1 AND p256dh = $2 AND auth = $3`,
            [row.endpoint, row.p256dh, row.auth],
          );
          return "expired";
        }

        console.error("Dërgimi i njoftimit push dështoi:", error);
        return "failed";
      }
    }),
  );

  return {
    sent: results.filter((result) => result === "sent").length,
    failed: results.filter((result) => result === "failed").length,
    expired: results.filter((result) => result === "expired").length,
  };
}
