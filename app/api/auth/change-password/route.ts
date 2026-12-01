import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/middleware";
import { findUserById, updateUser } from "@/lib/auth/user-storage";
import { verifyPassword, hashPassword } from "@/lib/auth/auth-utils";

export const POST = requireAuth(async (req) => {
  try {
    if (!req.user) {
      return NextResponse.json(
        { error: "ไม่พบข้อมูลผู้ใช้" },
        { status: 401 }
      );
    }

    const body = await req.json();
    const { currentPassword, newPassword } = body;

    if (!currentPassword || !newPassword) {
      return NextResponse.json(
        { error: "กรุณากรอกรหัสผ่านปัจจุบันและรหัสผ่านใหม่" },
        { status: 400 }
      );
    }

    if (newPassword.length < 6) {
      return NextResponse.json(
        { error: "รหัสผ่านใหม่ต้องมีอย่างน้อย 6 ตัวอักษร" },
        { status: 400 }
      );
    }

    const user = await findUserById(req.user.userId);
    if (!user) {
      return NextResponse.json(
        { error: "ไม่พบข้อมูลผู้ใช้" },
        { status: 404 }
      );
    }

    // ตรวจสอบ current password
    const isValidPassword = await verifyPassword(
      currentPassword,
      user.passwordHash
    );
    if (!isValidPassword) {
      return NextResponse.json(
        { error: "รหัสผ่านปัจจุบันไม่ถูกต้อง" },
        { status: 401 }
      );
    }

    // Hash new password
    const newPasswordHash = await hashPassword(newPassword);

    // อัปเดต password
    await updateUser(user.id, { passwordHash: newPasswordHash });

    return NextResponse.json({
      success: true,
      message: "เปลี่ยนรหัสผ่านสำเร็จแล้ว",
    });
  } catch (error) {
    console.error("Change password error:", error);
    return NextResponse.json(
      { error: "เกิดข้อผิดพลาดของระบบ กรุณาลองใหม่อีกครั้ง" },
      { status: 500 }
    );
  }
});
