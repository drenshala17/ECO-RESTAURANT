import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { executeQuery } from "@/lib/db";
import { isStrongCronSecret } from "@/lib/cron-secret";

type DeletedBucketRow = {
  bucket_hash: string;
};

const DELETE_BATCH_SIZE = 500;
const MAX_DELETE_BATCHES = 10;

function isAuthorizedCronRequest(request: NextRequest, secret: string): boolean {
  const expected = Buffer.from(`Bearer ${secret}`, "utf8");
  const received = Buffer.from(
    request.headers.get("authorization") ?? "",
    "utf8",
  );

  return (
    expected.length === received.length && timingSafeEqual(expected, received)
  );
}

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !isStrongCronSecret(secret)) {
    return NextResponse.json(
      { success: false, error: "Cron cleanup is not configured." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (!isAuthorizedCronRequest(request, secret)) {
    return NextResponse.json(
      { success: false, error: "Unauthorized." },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    let deletedCount = 0;

    for (let batch = 0; batch < MAX_DELETE_BATCHES; batch += 1) {
      const rows = await executeQuery<DeletedBucketRow>(
        `WITH expired AS (
           SELECT bucket_hash
           FROM api_rate_limit_buckets
           WHERE expires_at <= clock_timestamp()
           ORDER BY expires_at
           LIMIT $1
           FOR UPDATE SKIP LOCKED
         )
         DELETE FROM api_rate_limit_buckets AS buckets
         USING expired
         WHERE buckets.bucket_hash = expired.bucket_hash
         RETURNING buckets.bucket_hash`,
        [DELETE_BATCH_SIZE],
      );

      deletedCount += rows.length;
      if (rows.length < DELETE_BATCH_SIZE) {
        break;
      }
    }

    return NextResponse.json(
      { success: true, deletedCount },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("Rate limit cleanup failed:", error);
    return NextResponse.json(
      { success: false, error: "Rate limit cleanup failed." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
