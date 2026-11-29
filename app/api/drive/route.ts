import { NextResponse } from "next/server";
import { requireAuth, AuthRequest } from "@/lib/auth/middleware";
import { prisma } from "@/lib/prisma";
import {
  getFolderBreadcrumbs,
  saveBackupToLocalDisk,
  deleteLocalDiskBackup,
  isVercelBlobConfigured,
  uploadToVercelBlob,
  deleteFromVercelBlob,
  purgeExpiredTrashItems,
  TRASH_RETENTION_DAYS,
} from "@/lib/drive-utils";
import crypto from "crypto";

export const runtime = "nodejs";
export const maxDuration = 300;

/** ขนาดไฟล์สูงสุดต่อการอัปโหลด */
export const DRIVE_MAX_FILE_SIZE_BYTES = 500 * 1024 * 1024; // 500 MB
export const DRIVE_MAX_FILE_SIZE_LABEL = "500 MB";

// GET /api/drive - ดึงรายการไฟล์และโฟลเดอร์ตามหมวดหมู่ (My Drive, Shared with me, Shared by me, Starred, Trash, Recent)
export const GET = requireAuth(async (req: AuthRequest) => {
  try {
    const userId = req.user!.userId;
    const { searchParams } = new URL(req.url);

    // เคลียร์ถังขยะอัตโนมัติหลังครบกำหนด (ไม่บล็อกการโหลดถ้าล้มเหลว)
    let purgedTrashCount = 0;
    try {
      purgedTrashCount = await purgeExpiredTrashItems(userId);
    } catch (purgeErr) {
      console.warn("purgeExpiredTrashItems failed:", purgeErr);
    }

    const section = searchParams.get("section") || "my-drive"; // "my-drive" | "shared-with-me" | "shared-by-me" | "starred" | "trash" | "recent"
    const parentId = searchParams.get("parentId") || null;
    const search = searchParams.get("search")?.trim() || "";
    const fileType = searchParams.get("fileType") || "ALL"; // "ALL" | "FOLDER" | "IMAGE" | "PDF" | "EXCEL" | "DOC" | "OTHER"
    const sortBy = searchParams.get("sortBy") || "updatedAt"; // "name" | "updatedAt" | "size"
    const sortOrder = (searchParams.get("sortOrder") || "desc") as "asc" | "desc";

    // คำนวณ Storage Quota ของผู้ใช้
    const storageAgg = await prisma.driveItem.aggregate({
      where: {
        ownerId: userId,
        type: "FILE",
      },
      _sum: {
        size: true,
      },
      _count: {
        id: true,
      },
    });

    const usedBytes = storageAgg._sum.size || 0;
    const totalFilesCount = storageAgg._count.id || 0;
    // โควต้าพื้นที่จัดเก็บ: รองรับ Vercel Pro (Vercel Blob 500 GB) กำหนดให้ 10 GB ต่อผู้ใช้
    const quotaBytes = 10 * 1024 * 1024 * 1024; // 10 GB quota per user

    // สร้างเงื่อนไขการกรองประเภทไฟล์
    const buildMimeFilter = () => {
      if (fileType === "ALL") return {};
      if (fileType === "FOLDER") return { type: "FOLDER" };
      if (fileType === "IMAGE") return { type: "FILE", mimeType: { startsWith: "image/" } };
      if (fileType === "PDF") return { type: "FILE", mimeType: "application/pdf" };
      if (fileType === "EXCEL") {
        return {
          type: "FILE",
          OR: [
            { extension: { in: ["xls", "xlsx", "csv"] } },
            { mimeType: { contains: "spreadsheet" } },
            { mimeType: { contains: "excel" } },
            { mimeType: "text/csv" },
          ],
        };
      }
      if (fileType === "DOC") {
        return {
          type: "FILE",
          OR: [
            { extension: { in: ["doc", "docx", "txt", "md", "json"] } },
            { mimeType: { startsWith: "text/" } },
            { mimeType: { contains: "word" } },
          ],
        };
      }
      return {};
    };

    const includeRelations = {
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
      _count: {
        select: { children: true, shares: true },
      },
    };

    let items: any[] = [];

    if (section === "shared-with-me") {
      // ถ้าเปิดเข้าไปในโฟลเดอร์ที่แชร์มา
      if (parentId) {
        items = await prisma.driveItem.findMany({
          where: {
            parentId,
            isTrashed: false,
            ...(search ? { name: { contains: search, mode: "insensitive" } } : {}),
            ...buildMimeFilter(),
          },
          include: includeRelations,
          orderBy: [{ type: "desc" }, { [sortBy]: sortOrder }],
        });
      } else {
        // ดึงรายการที่ผู้อื่นแชร์มาให้เรา
        const sharedRecords = await prisma.driveShare.findMany({
          where: {
            sharedWithUserId: userId,
            item: {
              isTrashed: false,
              ...(search ? { name: { contains: search, mode: "insensitive" } } : {}),
              ...buildMimeFilter(),
            },
          },
          include: {
            item: {
              include: includeRelations,
            },
            sharedByUser: {
              select: { id: true, username: true, name: true },
            },
          },
          orderBy: { createdAt: "desc" },
        });

        items = sharedRecords.map((sr) => ({
          ...sr.item,
          myPermission: sr.permission,
          sharedNote: sr.note,
          sharedAt: sr.createdAt,
          sharedBy: sr.sharedByUser,
        }));
      }
    } else if (section === "shared-by-me") {
      // รายการที่เราแชร์ให้คนอื่น หรือเปิดลิงก์สาธารณะ
      items = await prisma.driveItem.findMany({
        where: {
          ownerId: userId,
          isTrashed: false,
          OR: [{ isPublic: true }, { shares: { some: {} } }],
          ...(search ? { name: { contains: search, mode: "insensitive" } } : {}),
          ...buildMimeFilter(),
        },
        include: includeRelations,
        orderBy: [{ updatedAt: "desc" }],
      });
    } else if (section === "starred") {
      items = await prisma.driveItem.findMany({
        where: {
          isTrashed: false,
          isStarred: true,
          OR: [
            { ownerId: userId },
            { shares: { some: { sharedWithUserId: userId } } },
          ],
          ...(search ? { name: { contains: search, mode: "insensitive" } } : {}),
          ...buildMimeFilter(),
        },
        include: includeRelations,
        orderBy: [{ type: "desc" }, { [sortBy]: sortOrder }],
      });
    } else if (section === "trash") {
      items = await prisma.driveItem.findMany({
        where: {
          ownerId: userId,
          isTrashed: true,
          ...(search ? { name: { contains: search, mode: "insensitive" } } : {}),
          ...buildMimeFilter(),
        },
        include: includeRelations,
        orderBy: [{ trashedAt: "desc" }],
      });
    } else if (section === "recent") {
      items = await prisma.driveItem.findMany({
        where: {
          isTrashed: false,
          type: "FILE",
          OR: [
            { ownerId: userId },
            { shares: { some: { sharedWithUserId: userId } } },
          ],
          ...(search ? { name: { contains: search, mode: "insensitive" } } : {}),
          ...buildMimeFilter(),
        },
        include: includeRelations,
        orderBy: { updatedAt: "desc" },
        take: 50,
      });
    } else {
      // "my-drive"
      const whereClause: any = {
        ownerId: userId,
        isTrashed: false,
        ...buildMimeFilter(),
      };

      if (search) {
        whereClause.name = { contains: search, mode: "insensitive" };
      } else {
        whereClause.parentId = parentId;
      }

      items = await prisma.driveItem.findMany({
        where: whereClause,
        include: includeRelations,
        orderBy: [{ type: "desc" }, { [sortBy]: sortOrder }],
      });
    }

    const breadcrumbs = parentId ? await getFolderBreadcrumbs(parentId) : [];

    // ดึงรายชื่อโฟลเดอร์ทั้งหมดของผู้ใช้ (สำหรับใช้ใน Modal ย้ายโฟลเดอร์)
    const allFolders = await prisma.driveItem.findMany({
      where: {
        ownerId: userId,
        type: "FOLDER",
        isTrashed: false,
      },
      select: {
        id: true,
        name: true,
        parentId: true,
      },
      orderBy: { name: "asc" },
    });

    return NextResponse.json({
      success: true,
      items,
      breadcrumbs,
      allFolders,
      storage: {
        usedBytes,
        quotaBytes,
        totalFilesCount,
      },
      trash: {
        retentionDays: TRASH_RETENTION_DAYS,
        purgedCount: purgedTrashCount,
      },
    });
  } catch (error: any) {
    console.error("GET /api/drive error:", error);
    return NextResponse.json(
      { error: error.message || "เกิดข้อผิดพลาดในการโหลดข้อมูลคลังไฟล์" },
      { status: 500 }
    );
  }
});

// POST /api/drive - สร้างโฟลเดอร์ใหม่ หรือ อัปโหลดไฟล์ (รองรับหลายไฟล์พร้อมกัน)
export const POST = requireAuth(async (req: AuthRequest) => {
  try {
    const userId = req.user!.userId;
    const contentType = req.headers.get("content-type") || "";

    // กรณีที่ 1: สร้างโฟลเดอร์ใหม่ (JSON)
    if (contentType.includes("application/json")) {
      const body = await req.json();
      const { name, parentId, description, color } = body;

      if (!name || !name.trim()) {
        return NextResponse.json(
          { error: "กรุณาระบุชื่อโฟลเดอร์" },
          { status: 400 }
        );
      }

      const folder = await prisma.driveItem.create({
        data: {
          name: name.trim(),
          type: "FOLDER",
          parentId: parentId || null,
          ownerId: userId,
          description: description || null,
          color: color || "#3b82f6",
        },
        include: {
          owner: { select: { id: true, username: true, name: true } },
          shares: true,
        },
      });

      return NextResponse.json({
        success: true,
        item: folder,
        message: "สร้างโฟลเดอร์สำเร็จ",
      });
    }

    // กรณีที่ 2: อัปโหลดไฟล์ (Multipart FormData)
    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const parentIdRaw = formData.get("parentId") as string | null;
      const parentId = parentIdRaw && parentIdRaw !== "null" && parentIdRaw !== "" ? parentIdRaw : null;
      const description = (formData.get("description") as string | null) || null;
      const shareWithUserId = (formData.get("shareWithUserId") as string | null) || null;
      const shareNote = (formData.get("shareNote") as string | null) || null;
      const files = formData.getAll("files") as File[];

      if (!files || files.length === 0) {
        return NextResponse.json(
          { error: "กรุณาเลือกไฟล์ที่ต้องการอัปโหลด" },
          { status: 400 }
        );
      }

      const createdItems = [];
      const oversized = files.filter((f) => f.size > DRIVE_MAX_FILE_SIZE_BYTES);
      if (oversized.length > 0) {
        const names = oversized
          .map((f) => `"${f.name}" (${(f.size / (1024 * 1024)).toFixed(1)} MB)`)
          .join(", ");
        return NextResponse.json(
          {
            error: `ไฟล์มีขนาดเกิน ${DRIVE_MAX_FILE_SIZE_LABEL}/ไฟล์: ${names}`,
            code: "FILE_TOO_LARGE",
            maxBytes: DRIVE_MAX_FILE_SIZE_BYTES,
            files: oversized.map((f) => ({ name: f.name, size: f.size })),
          },
          { status: 413 }
        );
      }

      for (const file of files) {

        const arrayBuffer = await file.arrayBuffer();
        const buffer = Buffer.from(arrayBuffer);
        const ext = file.name.includes(".")
          ? file.name.split(".").pop()?.toLowerCase() || ""
          : "";

        const newItemId = crypto.randomUUID();
        let storageType: "BLOB" | "DB" | "LOCAL" = "DB";
        let blobUrl: string | null = null;

        // 1. จัดเก็บลง Vercel Blob Storage ก่อนเป็นอันดับแรก (พื้นที่ฟรี 500 GB บน Vercel Pro และโหลดเร็วผ่าน CDN)
        if (isVercelBlobConfigured()) {
          const blobRes = await uploadToVercelBlob(file.name, buffer, file.type);
          if (blobRes && blobRes.url) {
            storageType = "BLOB";
            blobUrl = blobRes.url;
          }
        }

        // 2. สำรองลง Local Disk (หากอยู่ในเครื่อง Localhost)
        const localPath = await saveBackupToLocalDisk(newItemId, file.name, buffer);

        // 3. บันทึก Metadata ลง PostgreSQL (หากบันทึกบน Vercel Blob แล้ว จะไม่สร้าง DriveFileBlob ใน DB เพื่อประหยัดพื้นที่ฐานข้อมูล)
        const item = await prisma.driveItem.create({
          data: {
            id: newItemId,
            name: file.name,
            type: "FILE",
            mimeType: file.type || "application/octet-stream",
            size: file.size,
            extension: ext,
            description,
            parentId,
            ownerId: userId,
            storageType,
            localPath,
            blobUrl,
            ...(storageType !== "BLOB"
              ? {
                  blob: {
                    create: {
                      data: buffer,
                    },
                  },
                }
              : {}),
            ...(shareWithUserId
              ? {
                  shares: {
                    create: {
                      sharedWithUserId: shareWithUserId,
                      sharedByUserId: userId,
                      permission: "VIEW",
                      note: shareNote,
                    },
                  },
                }
              : {}),
          },
          include: {
            owner: { select: { id: true, username: true, name: true } },
            shares: {
              include: {
                sharedWithUser: { select: { id: true, username: true, name: true } },
              },
            },
          },
        });

        createdItems.push(item);
      }

      return NextResponse.json({
        success: true,
        items: createdItems,
        message: `อัปโหลดสำเร็จ ${createdItems.length} ไฟล์`,
      });
    }

    return NextResponse.json(
      { error: "รูปแบบคำขอไม่ถูกต้อง" },
      { status: 400 }
    );
  } catch (error: any) {
    console.error("POST /api/drive error:", error);
    const msg = String(error?.message || "");
    if (
      error?.code === "FST_ERR_CTP_BODY_TOO_LARGE" ||
      /body.*too large|payload.*too large|Entity Too Large|413/i.test(msg)
    ) {
      return NextResponse.json(
        {
          error: `ขนาดคำขอใหญ่เกินไป (จำกัด ${DRIVE_MAX_FILE_SIZE_LABEL}/ไฟล์) — ลองอัปโหลดทีละไฟล์หรือลดขนาดไฟล์`,
          code: "BODY_TOO_LARGE",
        },
        { status: 413 }
      );
    }
    if (/ENOSPC|no space/i.test(msg)) {
      return NextResponse.json(
        { error: "พื้นที่จัดเก็บเต็ม ไม่สามารถบันทึกไฟล์ได้", code: "STORAGE_FULL" },
        { status: 507 }
      );
    }
    return NextResponse.json(
      {
        error: msg
          ? `อัปโหลดไม่สำเร็จ: ${msg}`
          : "เกิดข้อผิดพลาดในการบันทึกไฟล์",
        code: "UPLOAD_FAILED",
      },
      { status: 500 }
    );
  }
});

// DELETE /api/drive?action=empty-trash - ล้างถังขยะทั้งหมดของผู้ใช้
export const DELETE = requireAuth(async (req: AuthRequest) => {
  try {
    const userId = req.user!.userId;
    const { searchParams } = new URL(req.url);
    const action = searchParams.get("action");

    if (action === "empty-trash") {
      const trashedItems = await prisma.driveItem.findMany({
        where: {
          ownerId: userId,
          isTrashed: true,
        },
        select: { id: true, localPath: true, blobUrl: true },
      });

      for (const item of trashedItems) {
        if (item.localPath) await deleteLocalDiskBackup(item.localPath);
        if (item.blobUrl) await deleteFromVercelBlob(item.blobUrl);
      }

      const deleted = await prisma.driveItem.deleteMany({
        where: {
          ownerId: userId,
          isTrashed: true,
        },
      });

      return NextResponse.json({
        success: true,
        deletedCount: deleted.count,
        message: "ล้างถังขยะเรียบร้อยแล้ว",
      });
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 });
  } catch (error: any) {
    console.error("DELETE /api/drive error:", error);
    return NextResponse.json(
      { error: error.message || "ไม่สามารถล้างถังขยะได้" },
      { status: 500 }
    );
  }
});
