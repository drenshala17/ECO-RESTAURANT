import { NextResponse, type NextRequest } from "next/server";
import { findAndRenewClientSession, getSessionToken } from "@/lib/client-session";
import { executeQuery } from "@/lib/db";
import { enforceRateLimit, rateLimitRule } from "@/lib/rate-limit";

type Authorization =
  | { userId: string; response: null }
  | { userId: null; response: NextResponse };

type NotificationRow = {
  id: string;
  order_number: string;
  message: string;
  read_at: string | null;
  created_at: string;
};

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

async function authorizeClient(request: NextRequest): Promise<Authorization> {
  const token = getSessionToken(request);
  if (!token) {
    return {
      userId: null,
      response: jsonResponse(
        { success: false, error: "Duhet të kyçeni si klient." },
        401,
      ),
    };
  }

  try {
    const user = await findAndRenewClientSession(token);
    if (!user) {
      return {
        userId: null,
        response: jsonResponse(
          { success: false, error: "Sesioni është i pavlefshëm ose ka skaduar." },
          401,
        ),
      };
    }

    if (user.role !== "client") {
      return {
        userId: null,
        response: jsonResponse(
          { success: false, error: "Vetëm klientët mund të shohin njoftimet." },
          403,
        ),
      };
    }

    return { userId: user.id, response: null };
  } catch (error) {
    console.error("Gabim gjatë verifikimit të sesionit për njoftimet:", error);
    return {
      userId: null,
      response: jsonResponse(
        { success: false, error: "Sesioni nuk mund të verifikohej." },
        500,
      ),
    };
  }
}

export async function GET(request: NextRequest) {
  const authorization = await authorizeClient(request);
  if (authorization.response) {
    return authorization.response;
  }

  try {
    const [notifications, unreadCounts] = await Promise.all([
      executeQuery<NotificationRow>(
        `SELECT
           notifications.id::text AS id,
           orders.order_number::text AS order_number,
           notifications.message,
           notifications.read_at::text AS read_at,
           notifications.created_at::text AS created_at
         FROM order_notifications AS notifications
         INNER JOIN orders ON orders.id = notifications.order_id
         WHERE notifications.user_id = $1::uuid
         ORDER BY notifications.created_at DESC, notifications.id DESC`,
        [authorization.userId],
      ),
      executeQuery<{ unread_count: string }>(
        `SELECT COUNT(*)::text AS unread_count
         FROM order_notifications
         WHERE user_id = $1::uuid AND read_at IS NULL`,
        [authorization.userId],
      ),
    ]);

    return jsonResponse(
      {
        success: true,
        unreadCount: Number(unreadCounts[0]?.unread_count ?? "0"),
        notifications: notifications.map((notification) => ({
          id: notification.id,
          orderNumber: notification.order_number,
          message: notification.message,
          readAt: notification.read_at,
          createdAt: notification.created_at,
        })),
      },
      200,
    );
  } catch (error) {
    console.error("Gabim gjatë leximit të njoftimeve të klientit:", error);
    return jsonResponse(
      { success: false, error: "Njoftimet nuk mund të ngarkoheshin." },
      500,
    );
  }
}

export async function PATCH(request: NextRequest) {
  const authorization = await authorizeClient(request);
  if (authorization.response) {
    return authorization.response;
  }

  const rateLimitResponse = await enforceRateLimit(request, (ip) => [
    rateLimitRule("notifications:client:minute", authorization.userId, 30, 60),
    rateLimitRule("notifications:client:hour", authorization.userId, 120, 3600),
    rateLimitRule("notifications:ip:minute", ip, 300, 60),
  ]);
  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  try {
    const updatedNotifications = await executeQuery<{ id: string }>(
      `UPDATE order_notifications
       SET read_at = NOW()
       WHERE user_id = $1::uuid AND read_at IS NULL
       RETURNING id::text AS id`,
      [authorization.userId],
    );

    return jsonResponse(
      { success: true, markedRead: updatedNotifications.length },
      200,
    );
  } catch (error) {
    console.error("Gabim gjatë shënimit të njoftimeve si të lexuara:", error);
    return jsonResponse(
      { success: false, error: "Njoftimet nuk mund të shënoheshin si të lexuara." },
      500,
    );
  }
}
