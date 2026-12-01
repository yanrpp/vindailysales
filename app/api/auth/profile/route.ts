import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/middleware";
import { findUserById, updateUser } from "@/lib/auth/user-storage";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const PATCH = requireAuth(async (req) => {
  try {
    if (!req.user) {
      return NextResponse.json({ error: "ไม่พบข้อมูลผู้ใช้" }, { status: 401 });
    }

    const body = await req.json();
    const updates: { email?: string; name?: string } = {};

    if (body.email !== undefined) {
      const cleanEmail = String(body.email || "").trim().toLowerCase();
      if (!cleanEmail || !EMAIL_REGEX.test(cleanEmail)) {
        return NextResponse.json(
          { error: "กรุณากรอกอีเมลให้ถูกต้อง" },
          { status: 400 }
        );
      }
      updates.email = cleanEmail;
    }

    if (body.name !== undefined) {
      updates.name = String(body.name || "").trim() || undefined;
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json(
        { error: "ไม่มีข้อมูลที่ต้องการอัปเดต" },
        { status: 400 }
      );
    }

    const existing = await findUserById(req.user.userId);
    if (!existing) {
      return NextResponse.json({ error: "ไม่พบข้อมูลผู้ใช้" }, { status: 404 });
    }

    const updated = await updateUser(req.user.userId, updates);
    const { passwordHash: _, ...userWithoutPassword } = updated;

    return NextResponse.json({
      success: true,
      message: "บันทึกข้อมูลโปรไฟล์สำเร็จแล้ว",
      user: userWithoutPassword,
    });
  } catch (error) {
    console.error("Update profile error:", error);
    return NextResponse.json(
      { error: "เกิดข้อผิดพลาดของระบบ กรุณาลองใหม่อีกครั้ง" },
      { status: 500 }
    );
  }
});
