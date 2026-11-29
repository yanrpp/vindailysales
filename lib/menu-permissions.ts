/** คีย์เมนูหลักของระบบ — ใช้ร่วมกันระหว่าง Sidebar และหน้าจัดการผู้ใช้ */
export const APP_MENUS = [
  { key: "dashboard", label: "Dashboard", pathPrefixes: ["/"] },
  {
    key: "inventory-master",
    label: "นำเข้าและวิเคราะห์รายงาน",
    pathPrefixes: ["/inventory-master"],
  },
  { key: "drive", label: "คลังไฟล์ & รับ-ส่งไฟล์", pathPrefixes: ["/drive"] },
  { key: "locations", label: "ทะเบียน ITEMSTORE", pathPrefixes: ["/locations"] },
  {
    key: "requisitions",
    label: "การเบิกหน่วยงานรายวัน",
    pathPrefixes: ["/requisitions"],
  },
  { key: "maxmin", label: "รายการข้อมูล Max Min", pathPrefixes: ["/maxmin"] },
  {
    key: "non-moving",
    label: "สินค้าไม่เคลื่อนไหว",
    pathPrefixes: ["/inventory"],
  },
  {
    key: "users",
    label: "จัดการผู้ใช้",
    pathPrefixes: ["/users"],
    requireAdmin: true,
  },
] as const;

export type MenuKey = (typeof APP_MENUS)[number]["key"];

export type MenuPermissionUser = {
  role?: string | null;
  menuPermissions?: string[] | null;
};

/** เมนูเริ่มต้นสำหรับ user ทั่วไป (ทุกเมนูยกเว้นจัดการผู้ใช้) */
export const DEFAULT_USER_MENU_KEYS: MenuKey[] = APP_MENUS.filter(
  (m) => !("requireAdmin" in m && m.requireAdmin)
).map((m) => m.key);

export function normalizeMenuPermissions(
  raw: unknown
): string[] | null {
  if (raw == null) return null;
  if (!Array.isArray(raw)) return null;
  const keys = new Set(APP_MENUS.map((m) => m.key));
  const cleaned = raw.filter((k): k is string => typeof k === "string" && keys.has(k as MenuKey));
  return cleaned;
}

/** Admin เห็นทุกเมนู; user ใช้รายการที่กำหนด หรือค่าเริ่มต้นถ้ายังไม่ตั้งค่า */
export function canSeeMenu(
  user: MenuPermissionUser | null | undefined,
  menuKey: MenuKey | string
): boolean {
  if (!user) return menuKey === "dashboard";

  const def = APP_MENUS.find((m) => m.key === menuKey);
  if (!def) return false;

  if (user.role === "admin") return true;

  if ("requireAdmin" in def && def.requireAdmin) return false;

  const perms = normalizeMenuPermissions(user.menuPermissions);
  if (perms === null) {
    return DEFAULT_USER_MENU_KEYS.includes(menuKey as MenuKey);
  }
  return perms.includes(menuKey);
}

export function getAllowedMenuKeys(
  user: MenuPermissionUser | null | undefined
): MenuKey[] {
  return APP_MENUS.filter((m) => canSeeMenu(user, m.key)).map((m) => m.key);
}

/** เส้นทางที่อนุญาตเสมอแม้ถูกจำกัดเมนู */
const ALWAYS_ALLOWED_PREFIXES = ["/profile", "/login", "/register", "/drive/shared"];

export function isPathAllowedForUser(
  pathname: string,
  user: MenuPermissionUser | null | undefined
): boolean {
  if (!pathname) return true;
  if (ALWAYS_ALLOWED_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + "/"))) {
    return true;
  }

  if (user?.role === "admin") return true;

  // จับคู่เมนูจาก path (เรียง prefix ยาวก่อน ยกเว้น "/" ให้ท้ายสุด)
  const sorted = [...APP_MENUS].sort(
    (a, b) => b.pathPrefixes[0].length - a.pathPrefixes[0].length
  );

  for (const menu of sorted) {
    for (const prefix of menu.pathPrefixes) {
      if (prefix === "/") {
        if (pathname === "/") return canSeeMenu(user, menu.key);
        continue;
      }
      if (pathname === prefix || pathname.startsWith(prefix + "/")) {
        return canSeeMenu(user, menu.key);
      }
    }
  }

  // path ที่ไม่อยู่ในเมนู — อนุญาต (เช่น หน้าอื่นในอนาคต)
  return true;
}
