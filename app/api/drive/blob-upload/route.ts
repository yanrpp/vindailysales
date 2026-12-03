import { NextRequest, NextResponse } from "next/server";
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { verifyToken, getTokenFromRequest } from "@/lib/auth/auth-utils";
import { findUserById } from "@/lib/auth/user-storage";
import { isVercelBlobConfigured } from "@/lib/drive-utils";

const MAX_BYTES = 500 * 1024 * 1024; // 500 MB / ไฟล์

async function authenticate(req: NextRequest, payloadToken?: string | null) {
  const token = getTokenFromRequest(req.headers) || payloadToken || null;
  const payload = token ? verifyToken(token) : null;
  if (!payload) return null;
  const user = await findUserById(payload.userId);
  if (!user || !user.isActive) return null;
  return payload;
}

// GET: บอก client ว่าเปิดใช้อัปโหลดตรงไป Vercel Blob ได้หรือไม่
export async function GET(req: NextRequest) {
  const user = await authenticate(req);
  if (!user) {
    return NextResponse.json({ error: "กรุณาเข้าสู่ระบบ" }, { status: 401 });
  }
  return NextResponse.json({ enabled: isVercelBlobConfigured() });
}

// POST: ออก client token ให้เบราว์เซอร์อัปโหลดไฟล์ขึ้น Blob โดยตรง (ข้ามลิมิต 4.5 MB ของ serverless)
export async function POST(req: NextRequest) {
  if (!isVercelBlobConfigured()) {
    return NextResponse.json(
      { error: "ยังไม่ได้ตั้งค่า BLOB_READ_WRITE_TOKEN" },
      { status: 503 }
    );
  }

  try {
    const body = (await req.json()) as HandleUploadBody;

    const jsonResponse = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: async (_pathname, clientPayload) => {
        let payloadToken: string | null = null;
        try {
          payloadToken = clientPayload ? JSON.parse(clientPayload).token : null;
        } catch {
          payloadToken = null;
        }
        const user = await authenticate(req, payloadToken);
        if (!user) {
          throw new Error("กรุณาเข้าสู่ระบบก่อนอัปโหลดไฟล์");
        }
        return {
          maximumSizeInBytes: MAX_BYTES,
          addRandomSuffix: true,
        };
      },
      // ไม่ใช้ onUploadCompleted เพราะ client จะเรียก POST /api/drive เพื่อบันทึกข้อมูลไฟล์เอง
    });

    return NextResponse.json(jsonResponse);
  } catch (error: any) {
    console.error("POST /api/drive/blob-upload error:", error);
    return NextResponse.json(
      { error: error?.message || "ไม่สามารถเตรียมการอัปโหลดได้" },
      { status: 400 }
    );
  }
}
