import { prisma } from "@/lib/prisma";
import { verifyPassword } from "@/lib/auth/auth-utils";
import { put, del } from "@vercel/blob";
import fs from "fs/promises";
import path from "path";

export const LOCAL_STORAGE_DIR = path.join(process.cwd(), "uploads", "drive");

/** จำนวนวันที่เก็บไฟล์ในถังขยะก่อนลบถาวรอัตโนมัติ */
export const TRASH_RETENTION_DAYS = 7;

// ตรวจสอบว่ามีการเชื่อมต่อ Vercel Blob Token หรือไม่
export function isVercelBlobConfigured(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}

/** ดึงลูกหลานทั้งหมดของโฟลเดอร์ (สำหรับลบไฟล์แนบก่อน cascade) */
async function collectDescendantStorage(
  folderId: string
): Promise<{ id: string; localPath: string | null; blobUrl: string | null }[]> {
  const result: { id: string; localPath: string | null; blobUrl: string | null }[] = [];
  const queue = [folderId];
  let depth = 0;
  while (queue.length > 0 && depth < 20) {
    const batch = await prisma.driveItem.findMany({
      where: { parentId: { in: queue } },
      select: { id: true, localPath: true, blobUrl: true, type: true },
    });
    queue.length = 0;
    for (const child of batch) {
      result.push({
        id: child.id,
        localPath: child.localPath,
        blobUrl: child.blobUrl,
      });
      if (child.type === "FOLDER") queue.push(child.id);
    }
    depth += 1;
  }
  return result;
}

/**
 * ลบถาวรรายการในถังขยะที่เกิน TRASH_RETENTION_DAYS วัน
 * @param ownerId ถ้าส่งมาจะลบเฉพาะของ user นั้น
 */
export async function purgeExpiredTrashItems(ownerId?: string): Promise<number> {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - TRASH_RETENTION_DAYS);

  const expired = await prisma.driveItem.findMany({
    where: {
      isTrashed: true,
      trashedAt: { lte: cutoff },
      ...(ownerId ? { ownerId } : {}),
    },
    select: { id: true, type: true, localPath: true, blobUrl: true },
  });

  let deleted = 0;
  for (const item of expired) {
    const toClean = [
      { localPath: item.localPath, blobUrl: item.blobUrl },
      ...(item.type === "FOLDER" ? await collectDescendantStorage(item.id) : []),
    ];

    for (const entry of toClean) {
      if (entry.localPath) await deleteLocalDiskBackup(entry.localPath);
      if (entry.blobUrl) await deleteFromVercelBlob(entry.blobUrl);
    }

    await prisma.driveItem.delete({ where: { id: item.id } });
    deleted += 1;
  }

  return deleted;
}

/** จำนวนวันที่เหลือก่อนถูกลบถาวรจากถังขยะ */
export function getTrashDaysRemaining(trashedAt: Date | string | null | undefined): number | null {
  if (!trashedAt) return null;
  const start = typeof trashedAt === "string" ? new Date(trashedAt) : trashedAt;
  if (isNaN(start.getTime())) return null;
  const expires = new Date(start);
  expires.setDate(expires.getDate() + TRASH_RETENTION_DAYS);
  const ms = expires.getTime() - Date.now();
  return Math.max(0, Math.ceil(ms / (1000 * 60 * 60 * 24)));
}

// อัปโหลดไฟล์ไปยัง Vercel Blob Storage (รองรับฟรี 500 GB บน Vercel Pro)
export async function uploadToVercelBlob(
  filename: string,
  buffer: Buffer,
  mimeType?: string
): Promise<{ url: string; downloadUrl?: string } | null> {
  try {
    const safeName = filename.replace(/[^a-zA-Z0-9._-\u0E00-\u0E7F]/g, "_");
    const pathname = `drive/${Date.now()}_${safeName}`;
    const blob = await put(pathname, buffer, {
      access: "public",
      contentType: mimeType || "application/octet-stream",
    });
    return {
      url: blob.url,
      downloadUrl: blob.downloadUrl,
    };
  } catch (error) {
    console.error("Vercel Blob upload error:", error);
    return null;
  }
}

// ลบไฟล์ออกจาก Vercel Blob Storage
export async function deleteFromVercelBlob(blobUrl?: string | null) {
  if (!blobUrl || !blobUrl.startsWith("http")) return;
  try {
    await del(blobUrl);
  } catch (error) {
    console.warn("Failed to delete from Vercel Blob:", error);
  }
}

// ตรวจสอบและสร้างโฟลเดอร์สำรองบน Local Disk
export async function ensureLocalStorageDir() {
  try {
    await fs.mkdir(LOCAL_STORAGE_DIR, { recursive: true });
    return true;
  } catch {
    return false;
  }
}

// บันทึกไฟล์สำรองลง Local Disk (ถ้าสภาพแวดล้อมอนุญาต)
export async function saveBackupToLocalDisk(itemId: string, filename: string, buffer: Buffer): Promise<string | null> {
  try {
    const canWrite = await ensureLocalStorageDir();
    if (!canWrite) return null;
    const safeName = filename.replace(/[^a-zA-Z0-9._-\u0E00-\u0E7F]/g, "_");
    const filePath = path.join(LOCAL_STORAGE_DIR, `${itemId}_${safeName}`);
    await fs.writeFile(filePath, buffer);
    return filePath;
  } catch {
    // บน Vercel Serverless อาจจะเขียนลงโฟลเดอร์โปรเจกต์ไม่ได้ ให้ข้ามไปใช้ DB เป็นหลัก
    return null;
  }
}

// ลบไฟล์สำรองจาก Local Disk
export async function deleteLocalDiskBackup(localPath?: string | null) {
  if (!localPath) return;
  try {
    await fs.unlink(localPath);
  } catch {
    // Ignore if file doesn't exist
  }
}

// อ่านข้อมูลไฟล์ (ดึงจาก Vercel Blob CDN ก่อน, หากไม่มีให้ดึงจาก PostgreSQL Blob หรือ Local Disk สำรอง)
export async function readDriveFileBuffer(
  itemId: string,
  localPath?: string | null,
  blobUrl?: string | null
): Promise<Buffer | null> {
  // 1. ถ้ามี Vercel Blob URL ให้ดาวน์โหลดตรงจาก CDN
  if (blobUrl && blobUrl.startsWith("http")) {
    try {
      const res = await fetch(blobUrl);
      if (res.ok) {
        const arrayBuf = await res.arrayBuffer();
        return Buffer.from(arrayBuf);
      }
    } catch (err) {
      console.warn("Failed to fetch buffer from Vercel Blob URL, falling back to DB/Local:", err);
    }
  }

  // 2. ถ้ามีใน PostgreSQL (ไฟล์เก่าที่เคยบันทึกไว้ใน DB)
  const blobRecord = await prisma.driveFileBlob.findUnique({
    where: { itemId },
  });

  if (blobRecord && blobRecord.data) {
    return Buffer.from(blobRecord.data);
  }

  // 3. ถ้ามีใน Local Disk
  if (localPath) {
    try {
      return await fs.readFile(localPath);
    } catch {
      return null;
    }
  }

  return null;
}

// ตรวจสอบสิทธิ์การเข้าถึง DriveItem (เจ้าของ, แอดมิน, หรือผู้ที่ได้รับการแชร์ รวมถึงการแชร์ผ่านโฟลเดอร์แม่)
export async function checkItemPermission(
  itemId: string,
  userId?: string | null,
  userRole?: string | null,
  shareToken?: string | null,
  sharePassword?: string | null
): Promise<{
  allowed: boolean;
  permission: "OWNER" | "EDIT" | "VIEW" | "PUBLIC" | "NONE";
  reason?: string;
  requiresPassword?: boolean;
  item?: any;
}> {
  const item = await prisma.driveItem.findUnique({
    where: { id: itemId },
    include: {
      owner: {
        select: { id: true, username: true, name: true },
      },
      shares: {
        include: {
          sharedWithUser: {
            select: { id: true, username: true, name: true },
          },
          sharedByUser: {
            select: { id: true, username: true, name: true },
          },
        },
      },
    },
  });

  if (!item) {
    return { allowed: false, permission: "NONE", reason: "ไม่พบไฟล์หรือโฟลเดอร์นี้" };
  }

  // 1. เจ้าของหรือ Admin
  if (userId && (item.ownerId === userId || userRole === "admin")) {
    return { allowed: true, permission: "OWNER", item };
  }

  // 2. ตรวจสอบการแชร์โดยตรงให้ User นี้
  if (userId) {
    const directShare = item.shares.find((s) => s.sharedWithUserId === userId);
    if (directShare) {
      return {
        allowed: true,
        permission: directShare.permission === "EDIT" ? "EDIT" : "VIEW",
        item,
      };
    }

    // ตรวจสอบสิทธิ์ที่สืบทอดมาจากโฟลเดอร์แม่ (Ancestor folder sharing)
    let currentParentId = item.parentId;
    let depth = 0;
    while (currentParentId && depth < 15) {
      const parentFolder = await prisma.driveItem.findUnique({
        where: { id: currentParentId },
        include: { shares: true },
      });
      if (!parentFolder) break;
      if (parentFolder.ownerId === userId) {
        return { allowed: true, permission: "OWNER", item };
      }
      const parentShare = parentFolder.shares.find((s) => s.sharedWithUserId === userId);
      if (parentShare) {
        return {
          allowed: true,
          permission: parentShare.permission === "EDIT" ? "EDIT" : "VIEW",
          item,
        };
      }
      currentParentId = parentFolder.parentId;
      depth++;
    }
  }

  // 3. ตรวจสอบ Public Share Link / Token
  if (item.isPublic && item.shareToken && (!shareToken || item.shareToken === shareToken)) {
    if (item.shareExpiresAt && new Date(item.shareExpiresAt) < new Date()) {
      return { allowed: false, permission: "NONE", reason: "ลิงก์แชร์นี้หมดอายุแล้ว" };
    }

    if (item.sharePassword) {
      if (!sharePassword) {
        return {
          allowed: false,
          permission: "NONE",
          requiresPassword: true,
          reason: "ลิงก์นี้มีการตั้งรหัสผ่าน กรุณาระบุรหัสผ่าน",
        };
      }
      const validPass = await verifyPassword(sharePassword, item.sharePassword);
      if (!validPass) {
        return {
          allowed: false,
          permission: "NONE",
          requiresPassword: true,
          reason: "รหัสผ่านสำหรับเข้าถึงไฟล์ไม่ถูกต้อง",
        };
      }
    }

    return { allowed: true, permission: "PUBLIC", item };
  }

  return { allowed: false, permission: "NONE", reason: "คุณไม่มีสิทธิ์เข้าถึงไฟล์หรือโฟลเดอร์นี้" };
}

// ดึงเส้นทาง Breadcrumbs ย้อนกลับไปหาโฟลเดอร์ต้นทาง
export async function getFolderBreadcrumbs(folderId?: string | null) {
  const breadcrumbs: Array<{ id: string; name: string }> = [];
  let currentId = folderId;
  let depth = 0;

  while (currentId && depth < 20) {
    const folder = await prisma.driveItem.findUnique({
      where: { id: currentId },
      select: { id: true, name: true, parentId: true },
    });
    if (!folder) break;
    breadcrumbs.unshift({ id: folder.id, name: folder.name });
    currentId = folder.parentId;
    depth++;
  }

  return breadcrumbs;
}
