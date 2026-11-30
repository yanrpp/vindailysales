"use client";

import { useEffect, useState } from "react";
import { useProtectedRoute } from "@/lib/auth/use-protected-route";
import { useAuth } from "@/lib/auth/auth-context";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { User } from "@/lib/auth/user-storage";
import {
  APP_MENUS,
  DEFAULT_USER_MENU_KEYS,
  type MenuKey,
} from "@/lib/menu-permissions";
import { CheckCircle2 } from "lucide-react";

export default function UsersPage() {
  useProtectedRoute({ requireAdmin: true });
  const { token, isAdmin } = useAuth();
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [successMessage, setSuccessMessage] = useState("");

  // Form state
  const [formData, setFormData] = useState({
    username: "",
    name: "",
    role: "user" as "admin" | "user",
    isActive: true,
    menuPermissions: [...DEFAULT_USER_MENU_KEYS] as string[],
  });

  const toggleMenuKey = (key: MenuKey) => {
    setFormData((prev) => {
      const has = prev.menuPermissions.includes(key);
      return {
        ...prev,
        menuPermissions: has
          ? prev.menuPermissions.filter((k) => k !== key)
          : [...prev.menuPermissions, key],
      };
    });
  };

  const selectAllMenus = () => {
    setFormData((prev) => ({
      ...prev,
      menuPermissions:
        prev.role === "admin"
          ? APP_MENUS.map((m) => m.key)
          : [...DEFAULT_USER_MENU_KEYS],
    }));
  };

  const clearAllMenus = () => {
    setFormData((prev) => ({ ...prev, menuPermissions: [] }));
  };

  // โหลดรายการ users
  const loadUsers = async () => {
    try {
      const response = await fetch("/api/users", {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      const data = await response.json();

      if (response.ok && data.success) {
        setUsers(data.users);
      } else {
        setError(data.error || "Failed to load users");
      }
    } catch (err) {
      setError("Failed to load users");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isAdmin && token) {
      loadUsers();
    }
  }, [isAdmin, token]);

  // ปิด success modal อัตโนมัติหลังจาก 2 วินาที
  useEffect(() => {
    if (showSuccessModal) {
      const timer = setTimeout(() => {
        setShowSuccessModal(false);
      }, 2000);
      return () => clearTimeout(timer);
    }
  }, [showSuccessModal]);

  // สร้าง user ใหม่
  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    try {
      // ใช้ default password "user1234" เมื่อสร้าง user ใหม่
      const response = await fetch("/api/users", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ...formData,
          password: "user1234", // ใช้ default password
        }),
      });

      const data = await response.json();

      if (response.ok && data.success) {
        setShowCreateForm(false);
        setFormData({
          username: "",
          name: "",
          role: "user",
          isActive: true,
          menuPermissions: [...DEFAULT_USER_MENU_KEYS],
        });
        setSuccessMessage("สร้างผู้ใช้สำเร็จ");
        setShowSuccessModal(true);
        loadUsers();
      } else {
        setError(data.error || "Failed to create user");
      }
    } catch (err) {
      setError("Failed to create user");
    }
  };

  // อัปเดต user
  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setError(null);

    try {
      const response = await fetch(`/api/users/${editingUser.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(formData),
      });

      const data = await response.json();

      if (response.ok && data.success) {
        setEditingUser(null);
        setFormData({
          username: "",
          name: "",
          role: "user",
          isActive: true,
          menuPermissions: [...DEFAULT_USER_MENU_KEYS],
        });
        setSuccessMessage("อัปเดตข้อมูลผู้ใช้สำเร็จ");
        setShowSuccessModal(true);
        loadUsers();
      } else {
        setError(data.error || "Failed to update user");
      }
    } catch (err) {
      setError("Failed to update user");
    }
  };

  // อนุมัติ/ปฏิเสธ user
  const handleApprove = async (userId: string, approved: boolean) => {
    try {
      const response = await fetch("/api/users/approve", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ userId, approved }),
      });

      const data = await response.json();

      if (response.ok && data.success) {
        loadUsers();
      } else {
        setError(data.error || "Failed to update approval status");
      }
    } catch (err) {
      setError("Failed to update approval status");
    }
  };

  // ลบ user
  const handleDelete = async (id: string) => {
    if (!confirm("คุณแน่ใจหรือไม่ว่าต้องการลบผู้ใช้นี้?")) return;

    try {
      const response = await fetch(`/api/users/${id}`, {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      const data = await response.json();

      if (response.ok && data.success) {
        loadUsers();
      } else {
        setError(data.error || "Failed to delete user");
      }
    } catch (err) {
      setError("Failed to delete user");
    }
  };

  // เริ่มแก้ไข
  const startEdit = (user: User) => {
    setEditingUser(user);
    setFormData({
      username: user.username,
      name: user.name || "",
      role: user.role,
      isActive: user.isActive,
      menuPermissions:
        user.role === "admin"
          ? APP_MENUS.map((m) => m.key)
          : user.menuPermissions && user.menuPermissions.length > 0
            ? [...user.menuPermissions]
            : [...DEFAULT_USER_MENU_KEYS],
    });
    setShowCreateForm(false);
  };

  // รีเซ็ต password
  const handleResetPassword = async (userId: string) => {
    if (!confirm("คุณแน่ใจหรือไม่ว่าต้องการรีเซ็ตรหัสผ่านเป็น 'user1234'?")) return;

    try {
      const response = await fetch(`/api/users/${userId}/reset-password`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
      });

      const data = await response.json();

      if (response.ok && data.success) {
        setSuccessMessage("รีเซ็ตรหัสผ่านสำเร็จ: user1234");
        setShowSuccessModal(true);
        loadUsers();
      } else {
        setError(data.error || "Failed to reset password");
      }
    } catch (err) {
      setError("Failed to reset password");
    }
  };

  if (!isAdmin) {
    return (
      <div className="flex items-center justify-center p-8">
        <Alert>
          <AlertDescription>คุณไม่มีสิทธิ์เข้าถึงหน้านี้</AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">จัดการผู้ใช้</h1>
          <p className="text-sm text-muted-foreground">
            จัดการบัญชีผู้ใช้ทั้งหมดในระบบ
          </p>
        </div>
        <Button onClick={() => setShowCreateForm(!showCreateForm)}>
          {showCreateForm ? "ยกเลิก" : "เพิ่มผู้ใช้ใหม่"}
        </Button>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {/* Create/Edit Form */}
      {(showCreateForm || editingUser) && (
        <Card>
          <CardHeader>
            <CardTitle>
              {editingUser ? "แก้ไขผู้ใช้" : "เพิ่มผู้ใช้ใหม่"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={editingUser ? handleUpdate : handleCreate}
              className="space-y-4"
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="username">User Name</Label>
                  <Input
                    id="username"
                    value={formData.username}
                    onChange={(e) =>
                      setFormData({ ...formData, username: e.target.value })
                    }
                    required
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="name">ชื่อ</Label>
                  <Input
                    id="name"
                    value={formData.name}
                    onChange={(e) =>
                      setFormData({ ...formData, name: e.target.value })
                    }
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="role">บทบาท</Label>
                  <select
                    id="role"
                    value={formData.role}
                    onChange={(e) => {
                      const role = e.target.value as "admin" | "user";
                      setFormData({
                        ...formData,
                        role,
                        menuPermissions:
                          role === "admin"
                            ? APP_MENUS.map((m) => m.key)
                            : formData.menuPermissions.filter((k) =>
                                DEFAULT_USER_MENU_KEYS.includes(k as MenuKey)
                              ).length > 0
                              ? formData.menuPermissions.filter((k) =>
                                  DEFAULT_USER_MENU_KEYS.includes(k as MenuKey)
                                )
                              : [...DEFAULT_USER_MENU_KEYS],
                      });
                    }}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  >
                    <option value="user">User</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="isActive">สถานะ</Label>
                  <select
                    id="isActive"
                    value={formData.isActive ? "true" : "false"}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        isActive: e.target.value === "true",
                      })
                    }
                    className="h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                  >
                    <option value="true">Active</option>
                    <option value="false">Inactive</option>
                  </select>
                </div>
              </div>

              <div className="space-y-3 rounded-lg border border-blue-100 bg-blue-50/40 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <Label className="text-sm font-semibold text-slate-800">
                      สิทธิ์การมองเห็นเมนู
                    </Label>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {formData.role === "admin"
                        ? "Admin เห็นเมนูทั้งหมดโดยอัตโนมัติ"
                        : "เลือกเมนูที่ผู้ใช้นี้สามารถเห็นและเข้าถึงได้"}
                    </p>
                  </div>
                  {formData.role !== "admin" && (
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="text-xs h-8"
                        onClick={selectAllMenus}
                      >
                        เลือกทั้งหมด
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="text-xs h-8"
                        onClick={clearAllMenus}
                      >
                        ล้างทั้งหมด
                      </Button>
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {APP_MENUS.map((menu) => {
                    const isAdminOnly = "requireAdmin" in menu && menu.requireAdmin;
                    const checked =
                      formData.role === "admin" ||
                      formData.menuPermissions.includes(menu.key);
                    const disabled = formData.role === "admin" || isAdminOnly;
                    return (
                      <label
                        key={menu.key}
                        className={`flex items-start gap-2.5 rounded-md border px-3 py-2 text-sm ${
                          disabled
                            ? "border-slate-100 bg-slate-50 text-slate-400 cursor-not-allowed"
                            : checked
                              ? "border-blue-200 bg-white text-slate-800 cursor-pointer"
                              : "border-slate-200 bg-white text-slate-700 cursor-pointer hover:border-blue-200"
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                          checked={checked}
                          disabled={disabled}
                          onChange={() => {
                            if (!disabled) toggleMenuKey(menu.key);
                          }}
                        />
                        <span className="leading-snug">
                          {menu.label}
                          {isAdminOnly && (
                            <span className="block text-[11px] text-slate-400">
                              สำหรับ Admin เท่านั้น
                            </span>
                          )}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="flex gap-2">
                <Button type="submit">
                  {editingUser ? "บันทึกการแก้ไข" : "สร้างผู้ใช้"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setShowCreateForm(false);
                    setEditingUser(null);
                    setFormData({
                      username: "",
                      name: "",
                      role: "user",
                      isActive: true,
                      menuPermissions: [...DEFAULT_USER_MENU_KEYS],
                    });
                  }}
                >
                  ยกเลิก
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Pending Approval Alert */}
      {users.filter((u) => !u.isApproved).length > 0 && (
        <Alert className="bg-yellow-50 border-yellow-200">
          <AlertDescription className="text-yellow-800">
            <strong>แจ้งเตือน:</strong> มีผู้ใช้ {users.filter((u) => !u.isApproved).length} คนที่รอการอนุมัติ
          </AlertDescription>
        </Alert>
      )}

      {/* Users Table */}
      <Card>
        <CardHeader>
          <CardTitle>รายการผู้ใช้ ({users.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="text-center py-8 text-muted-foreground">
              กำลังโหลด...
            </div>
          ) : users.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              ไม่มีผู้ใช้ในระบบ
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>User Name</TableHead>
                    <TableHead>ชื่อ</TableHead>
                    <TableHead>อีเมล</TableHead>
                    <TableHead>บทบาท</TableHead>
                    <TableHead>เมนูที่เห็น</TableHead>
                    <TableHead>สถานะ</TableHead>
                    <TableHead>การอนุมัติ</TableHead>
                    <TableHead>สร้างเมื่อ</TableHead>
                    <TableHead>จัดการ</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {users.map((user) => (
                    <TableRow key={user.id}>
                      <TableCell className="font-medium">
                        {user.username}
                      </TableCell>
                      <TableCell>
                        {user.name || "-"}
                      </TableCell>
                      <TableCell>
                        {user.email || "-"}
                      </TableCell>
                      <TableCell>
                        <span
                          className={`inline-flex items-center rounded-full px-2 py-1 text-xs font-medium ${
                            user.role === "admin"
                              ? "bg-purple-100 text-purple-800"
                              : "bg-gray-100 text-gray-800"
                          }`}
                        >
                          {user.role === "admin" ? "Admin" : "User"}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span className="inline-flex items-center rounded-full px-2 py-1 text-xs font-medium bg-blue-50 text-blue-800">
                          {user.role === "admin"
                            ? "ทั้งหมด"
                            : user.menuPermissions && user.menuPermissions.length > 0
                              ? `${user.menuPermissions.length} เมนู`
                              : `${DEFAULT_USER_MENU_KEYS.length} เมนู (ค่าเริ่มต้น)`}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span
                          className={`inline-flex items-center rounded-full px-2 py-1 text-xs font-medium ${
                            user.isActive
                              ? "bg-green-100 text-green-800"
                              : "bg-red-100 text-red-800"
                          }`}
                        >
                          {user.isActive ? "Active" : "Inactive"}
                        </span>
                      </TableCell>
                      <TableCell>
                        {user.isApproved ? (
                          <span className="inline-flex items-center rounded-full px-2 py-1 text-xs font-medium bg-green-100 text-green-800">
                            อนุมัติแล้ว
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-full px-2 py-1 text-xs font-medium bg-yellow-100 text-yellow-800">
                            รอการอนุมัติ
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        {new Date(user.createdAt).toLocaleDateString("th-TH")}
                      </TableCell>
                      <TableCell>
                        <div className="flex gap-2 flex-wrap">
                          {!user.isApproved && (
                            <Button
                              variant="default"
                              size="sm"
                              onClick={() => handleApprove(user.id, true)}
                              className="bg-green-600 hover:bg-green-700"
                            >
                              อนุมัติ
                            </Button>
                          )}
                          {user.isApproved && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleApprove(user.id, false)}
                              className="border-yellow-300 text-yellow-700 hover:bg-yellow-50"
                            >
                              ยกเลิกการอนุมัติ
                            </Button>
                          )}
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => startEdit(user)}
                          >
                            แก้ไข
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleResetPassword(user.id)}
                            className="border-blue-300 text-blue-700 hover:bg-blue-50"
                          >
                            รีเซ็ต Password
                          </Button>
                          <Button
                            variant="destructive"
                            size="sm"
                            onClick={() => handleDelete(user.id)}
                          >
                            ลบ
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Success Modal */}
      <Dialog open={showSuccessModal} onOpenChange={setShowSuccessModal}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-full bg-green-100 flex items-center justify-center">
                <CheckCircle2 className="h-6 w-6 text-green-600" />
              </div>
              <DialogTitle className="text-lg font-semibold">
                สำเร็จ
              </DialogTitle>
            </div>
            <DialogDescription className="pt-2 text-base">
              {successMessage}
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end pt-4">
            <Button onClick={() => setShowSuccessModal(false)}>
              ตกลง
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

