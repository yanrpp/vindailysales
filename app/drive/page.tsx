"use client";

import React, { useState, useEffect, useCallback, useRef, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { upload as uploadToBlobClient } from "@vercel/blob/client";
import { useAuth } from "@/lib/auth/auth-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  HardDrive,
  FolderPlus,
  Upload,
  Folder,
  FileText,
  Image as ImageIcon,
  FileSpreadsheet,
  File as FileIcon,
  Star,
  Trash2,
  Share2,
  Download,
  Eye,
  MoreVertical,
  Search,
  LayoutGrid,
  List as ListIcon,
  Images,
  ChevronRight,
  Users,
  Send,
  RotateCcw,
  Edit3,
  FolderInput,
  Link2,
  Copy,
  Check,
  X,
  Lock,
  Globe,
  UserPlus,
  Sparkles,
  AlertCircle,
  ExternalLink,
  Info,
  Play,
  FileVideo,
} from "lucide-react";

interface DriveUser {
  id: string;
  username: string;
  name: string | null;
  role?: string;
}

interface DriveShareRecord {
  id: string;
  itemId: string;
  sharedWithUserId: string;
  sharedByUserId: string;
  permission: "VIEW" | "EDIT";
  note: string | null;
  createdAt: string;
  sharedWithUser?: DriveUser;
  sharedByUser?: DriveUser;
}

interface DriveItem {
  id: string;
  name: string;
  type: "FILE" | "FOLDER";
  mimeType: string | null;
  size: number;
  extension: string | null;
  description: string | null;
  parentId: string | null;
  ownerId: string;
  owner: DriveUser;
  isStarred: boolean;
  isTrashed: boolean;
  trashedAt: string | null;
  isPublic: boolean;
  shareToken: string | null;
  sharePassword?: string | null;
  shareExpiresAt: string | null;
  allowDownload: boolean;
  color: string | null;
  storageType?: string;
  blobUrl?: string | null;
  createdAt: string;
  updatedAt: string;
  shares: DriveShareRecord[];
  _count?: {
    children: number;
    shares: number;
  };
  myPermission?: "VIEW" | "EDIT";
  sharedNote?: string | null;
  sharedBy?: DriveUser;
}

interface Breadcrumb {
  id: string;
  name: string;
}

interface ExcelSheetPreview {
  name: string;
  rows: any[][];
  totalRows: number;
}

type DriveSection =
  | "my-drive"
  | "shared-with-me"
  | "shared-by-me"
  | "starred"
  | "recent"
  | "trash";

const VALID_DRIVE_SECTIONS: DriveSection[] = [
  "my-drive",
  "shared-with-me",
  "shared-by-me",
  "starred",
  "recent",
  "trash",
];

function parseDriveSection(raw: string | null): DriveSection {
  if (raw && VALID_DRIVE_SECTIONS.includes(raw as DriveSection)) {
    return raw as DriveSection;
  }
  return "my-drive";
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

const TRASH_RETENTION_DAYS = 7;

function getTrashDaysRemaining(trashedAt: string | null | undefined): number | null {
  if (!trashedAt) return null;
  const start = new Date(trashedAt);
  if (isNaN(start.getTime())) return null;
  const expires = new Date(start);
  expires.setDate(expires.getDate() + TRASH_RETENTION_DAYS);
  return Math.max(0, Math.ceil((expires.getTime() - Date.now()) / (1000 * 60 * 60 * 24)));
}

function formatTrashCountdown(trashedAt: string | null | undefined): string | null {
  const days = getTrashDaysRemaining(trashedAt);
  if (days === null) return null;
  if (days <= 0) return "จะถูกลบถาวรเร็วๆ นี้";
  return `ลบถาวรใน ${days} วัน`;
}

const FILE_TYPE_FILTERS: { value: string; label: string }[] = [
  { value: "ALL", label: "ทั้งหมด" },
  { value: "FOLDER", label: "โฟลเดอร์" },
  { value: "IMAGE", label: "รูปภาพ" },
  { value: "PDF", label: "PDF" },
  { value: "EXCEL", label: "Excel / CSV" },
  { value: "DOC", label: "เอกสาร" },
  { value: "HTML", label: "HTML" },
  { value: "MEDIA", label: "วิดีโอ / เสียง" },
  { value: "ARCHIVE", label: "ไฟล์บีบอัด" },
  { value: "OTHER", label: "อื่นๆ" },
];

/** สิทธิ์ตามเจ้าของ / การแชร์ — ใช้ซ่อนปุ่มที่ทำไม่ได้ */
function getDriveItemAccess(
  item: DriveItem,
  userId?: string | null,
  userRole?: string | null
) {
  const isOwner = !!userId && (item.ownerId === userId || userRole === "admin");
  const sharePerm =
    item.myPermission ||
    item.shares?.find((s) => s.sharedWithUserId === userId)?.permission;
  const canEdit = isOwner || sharePerm === "EDIT";
  return {
    isOwner,
    canEdit,
    canShare: canEdit,
    canRename: canEdit,
    canMove: canEdit,
    canTrash: canEdit,
    canRestore: canEdit,
    canPermanentDelete: isOwner,
  };
}

/** เลือกรายการเพื่อ bulk ลบ/กู้คืนได้เฉพาะเมื่อมีสิทธิ์ */
function canBulkSelectItem(
  item: DriveItem,
  userId?: string | null,
  userRole?: string | null,
  inTrash = false
) {
  const access = getDriveItemAccess(item, userId, userRole);
  if (inTrash) return access.canRestore || access.canPermanentDelete;
  return access.canTrash;
}

function isImageFile(item: DriveItem): boolean {
  if (item.type !== "FILE") return false;
  const mime = (item.mimeType || "").toLowerCase();
  const ext = (item.extension || "").toLowerCase();
  return (
    mime.startsWith("image/") ||
    ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "heic", "heif"].includes(ext)
  );
}

function isVideoFile(item: DriveItem): boolean {
  if (item.type !== "FILE") return false;
  const mime = (item.mimeType || "").toLowerCase();
  const ext = (item.extension || "").toLowerCase();
  return (
    mime.startsWith("video/") ||
    ["mp4", "mov", "webm", "m4v", "ogv", "mkv", "avi"].includes(ext)
  );
}

/** วิดีโอที่ไม่ได้เก็บบน Blob จะดึงมาทำตัวอย่างเฉพาะไฟล์ไม่ใหญ่เกินนี้ */
const VIDEO_THUMB_MAX_BYTES = 30 * 1024 * 1024;

function isHtmlFile(item: DriveItem): boolean {
  if (item.type !== "FILE") return false;
  const mime = (item.mimeType || "").toLowerCase();
  const ext = (item.extension || "").toLowerCase();
  return (
    ext === "html" ||
    ext === "htm" ||
    mime === "text/html" ||
    mime === "application/xhtml+xml"
  );
}

function DrivePageInner() {
  const { token, user } = useAuth();
  const searchParams = useSearchParams();
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Navigation & Filtering State
  const section = parseDriveSection(searchParams.get("section"));
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [breadcrumbs, setBreadcrumbs] = useState<Breadcrumb[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [fileTypeFilter, setFileTypeFilter] = useState("ALL");
  const [sortBy, setSortBy] = useState<"updatedAt" | "name" | "size">("updatedAt");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("desc");
  const [viewMode, setViewMode] = useState<"grid" | "list" | "gallery">("grid");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const thumbUrlsRef = useRef<Record<string, string>>({});

  // Data State
  const [items, setItems] = useState<DriveItem[]>([]);
  const [allFolders, setAllFolders] = useState<Array<{ id: string; name: string; parentId: string | null }>>([]);
  const [systemUsers, setSystemUsers] = useState<DriveUser[]>([]);
  const [storage, setStorage] = useState({
    usedBytes: 0,
    quotaBytes: 500 * 1024 * 1024,
    totalFilesCount: 0,
  });
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [bulkDownloading, setBulkDownloading] = useState(false);
  const [bulkDownloadProgress, setBulkDownloadProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [uploadProgress, setUploadProgress] = useState<{
    current: number;
    total: number;
    name: string;
  } | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [dropTargetFolderId, setDropTargetFolderId] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<{ text: string; type: "success" | "error" } | null>(null);

  // Modals State
  const [showNewFolderModal, setShowNewFolderModal] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [newFolderDesc, setNewFolderDesc] = useState("");
  const [newFolderColor, setNewFolderColor] = useState("#3b82f6");

  // Quick Send / Upload Modal
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [uploadDescription, setUploadDescription] = useState("");
  const [uploadShareUserId, setUploadShareUserId] = useState("");
  const [uploadShareNote, setUploadShareNote] = useState("");

  // Rename / Edit Item Modal
  const [editingItem, setEditingItem] = useState<DriveItem | null>(null);
  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editColor, setEditColor] = useState("#3b82f6");

  // Move Item Modal
  const [movingItem, setMovingItem] = useState<DriveItem | null>(null);
  const [targetMoveFolderId, setTargetMoveFolderId] = useState<string | null>(null);

  // Share & Send File Modal
  const [sharingItem, setSharingItem] = useState<DriveItem | null>(null);
  const [shareTargetUserId, setShareTargetUserId] = useState("");
  const [sharePermission, setSharePermission] = useState<"VIEW" | "EDIT">("VIEW");
  const [shareNote, setShareNote] = useState("");
  const [publicLinkEnabled, setPublicLinkEnabled] = useState(false);
  const [publicPassword, setPublicPassword] = useState("");
  const [publicExpiresAt, setPublicExpiresAt] = useState("");
  const [publicAllowDownload, setPublicAllowDownload] = useState(true);
  const [copiedLink, setCopiedLink] = useState(false);

  // File Preview Modal
  const [previewItem, setPreviewItem] = useState<DriveItem | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [excelSheets, setExcelSheets] = useState<ExcelSheetPreview[]>([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const [blobPreviewUrl, setBlobPreviewUrl] = useState<string | null>(null);

  // Detail Drawer State
  const [detailItem, setDetailItem] = useState<DriveItem | null>(null);

  // Modern Non-blocking Confirmation Dialog State (แก้ปัญหา INP จาก window.confirm)
  const [confirmDialog, setConfirmDialog] = useState<{
    isOpen: boolean;
    title: string;
    description: string;
    confirmText?: string;
    variant?: "destructive" | "default";
    onConfirm: () => Promise<void> | void;
  } | null>(null);

  const askConfirmation = (options: {
    title: string;
    description: string;
    confirmText?: string;
    variant?: "destructive" | "default";
    onConfirm: () => Promise<void> | void;
  }) => {
    setConfirmDialog({
      isOpen: true,
      title: options.title,
      description: options.description,
      confirmText: options.confirmText || "ยืนยัน",
      variant: options.variant || "destructive",
      onConfirm: options.onConfirm,
    });
  };

  const showToast = (text: string, type: "success" | "error" = "success") => {
    setToastMsg({ text, type });
    setTimeout(() => {
      setToastMsg((prev) => (prev?.text === text ? null : prev));
    }, 3500);
  };

  // โหลดรายการไฟล์
  const fetchDriveItems = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const params = new URLSearchParams({
        section,
        fileType: fileTypeFilter,
        sortBy,
        sortOrder,
      });
      if (currentFolderId) params.set("parentId", currentFolderId);
      if (searchQuery.trim()) params.set("search", searchQuery.trim());

      const res = await fetch(`/api/drive?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setItems(data.items || []);
        setBreadcrumbs(data.breadcrumbs || []);
        setAllFolders(data.allFolders || []);
        if (data.storage) setStorage(data.storage);
        if (data.trash?.purgedCount > 0) {
          showToast(
            `ลบถาวรอัตโนมัติ ${data.trash.purgedCount} รายการที่เกิน ${data.trash.retentionDays || TRASH_RETENTION_DAYS} วันในถังขยะ`
          );
        }
      } else {
        showToast(data.error || "ไม่สามารถโหลดข้อมูลคลังไฟล์ได้", "error");
      }
    } catch {
      showToast("เกิดข้อผิดพลาดในการเชื่อมต่อเซิร์ฟเวอร์", "error");
    } finally {
      setLoading(false);
    }
  }, [token, section, currentFolderId, searchQuery, fileTypeFilter, sortBy, sortOrder]);

  // โหลดรายชื่อผู้ใช้ในระบบสำหรับส่งไฟล์
  const fetchUsers = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetch("/api/drive/users", {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setSystemUsers(data.users || []);
      }
    } catch {
      // ignore
    }
  }, [token]);

  useEffect(() => {
    fetchDriveItems();
  }, [fetchDriveItems]);

  useEffect(() => {
    fetchUsers();
  }, [fetchUsers]);

  // เคลียร์การเลือกเมื่อเปลี่ยนโฟลเดอร์/ตัวกรอง
  useEffect(() => {
    setSelectedIds(new Set());
  }, [currentFolderId, searchQuery, fileTypeFilter]);

  // ตัด id ที่ไม่อยู่ในรายการปัจจุบันออกจากการเลือก
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const visible = new Set(items.map((i) => i.id));
      const next = new Set([...prev].filter((id) => visible.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [items]);

  // โหลด thumbnail รูปภาพสำหรับมุมมอง gallery / grid
  useEffect(() => {
    thumbUrlsRef.current = thumbUrls;
  }, [thumbUrls]);

  useEffect(() => {
    if (!token || (viewMode !== "gallery" && viewMode !== "grid")) return;

    // รูปภาพโหลดก่อน แล้วค่อยวิดีโอ (วิดีโอที่ไม่ได้อยู่บน Blob จำกัดขนาดไม่ให้ดึงไฟล์ใหญ่มาทั้งไฟล์)
    const imageItems = [
      ...items.filter(isImageFile),
      ...items.filter(
        (i) =>
          isVideoFile(i) &&
          (Boolean(i.blobUrl && i.blobUrl.startsWith("http")) || i.size <= VIDEO_THUMB_MAX_BYTES)
      ),
    ];
    let cancelled = false;

    const loadThumbs = async () => {
      for (const item of imageItems) {
        if (cancelled) break;
        if (thumbUrlsRef.current[item.id]) continue;

        if (item.blobUrl && item.blobUrl.startsWith("http")) {
          setThumbUrls((prev) => {
            if (prev[item.id]) return prev;
            const next = { ...prev, [item.id]: item.blobUrl! };
            thumbUrlsRef.current = next;
            return next;
          });
          continue;
        }

        try {
          const res = await fetch(`/api/drive/${item.id}/download?inline=true`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!res.ok || cancelled) continue;
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          if (cancelled) {
            URL.revokeObjectURL(url);
            break;
          }
          setThumbUrls((prev) => {
            if (prev[item.id]) {
              URL.revokeObjectURL(url);
              return prev;
            }
            const next = { ...prev, [item.id]: url };
            thumbUrlsRef.current = next;
            return next;
          });
        } catch {
          // skip failed thumb
        }
      }
    };

    loadThumbs();
    return () => {
      cancelled = true;
    };
  }, [items, viewMode, token]);

  // ล้าง object URL ที่ไม่ใช้แล้ว
  useEffect(() => {
    const visibleIds = new Set(items.map((i) => i.id));
    setThumbUrls((prev) => {
      let changed = false;
      const next: Record<string, string> = {};
      for (const [id, url] of Object.entries(prev)) {
        if (visibleIds.has(id)) {
          next[id] = url;
        } else {
          if (url.startsWith("blob:")) URL.revokeObjectURL(url);
          changed = true;
        }
      }
      if (!changed) return prev;
      thumbUrlsRef.current = next;
      return next;
    });
  }, [items]);

  useEffect(() => {
    return () => {
      Object.values(thumbUrlsRef.current).forEach((url) => {
        if (url.startsWith("blob:")) URL.revokeObjectURL(url);
      });
    };
  }, []);

  // เมื่อเปลี่ยน section จากเมนูย่อยใน Sidebar (URL) ให้เคลียร์โฟลเดอร์ที่เปิดอยู่
  useEffect(() => {
    setCurrentFolderId(null);
    setDetailItem(null);
    setSelectedIds(new Set());
  }, [section]);

  const inTrashSection = section === "trash";
  const selectableItems = items.filter((i) =>
    canBulkSelectItem(i, user?.id, user?.role, inTrashSection)
  );

  const toggleSelectItem = (id: string, e?: React.MouseEvent | React.ChangeEvent) => {
    if (e && "stopPropagation" in e) e.stopPropagation();
    const item = items.find((i) => i.id === id);
    if (item && !canBulkSelectItem(item, user?.id, user?.role, inTrashSection)) {
      return;
    }
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllItems = () => {
    setSelectedIds(new Set(selectableItems.map((i) => i.id)));
  };

  const clearSelection = () => setSelectedIds(new Set());

  const allItemsSelected =
    selectableItems.length > 0 &&
    selectableItems.every((i) => selectedIds.has(i.id));
  const someItemsSelected = selectedIds.size > 0 && !allItemsSelected;

  // สร้างโฟลเดอร์ใหม่
  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;

    try {
      const res = await fetch("/api/drive", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: newFolderName.trim(),
          parentId: section === "my-drive" ? currentFolderId : null,
          description: newFolderDesc.trim() || null,
          color: newFolderColor,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast("สร้างโฟลเดอร์ใหม่เรียบร้อยแล้ว");
        setShowNewFolderModal(false);
        setNewFolderName("");
        setNewFolderDesc("");
        fetchDriveItems();
      } else {
        showToast(data.error || "ไม่สามารถสร้างโฟลเดอร์ได้", "error");
      }
    } catch {
      showToast("เกิดข้อผิดพลาดในการสร้างโฟลเดอร์", "error");
    }
  };

  // อัปโหลดไฟล์ (ทั้งจากการลากวางและจาก Modal อัปโหลด/ส่งไฟล์)
  const DRIVE_MAX_FILE_SIZE_BYTES = 500 * 1024 * 1024; // 500 MB
  const DRIVE_MAX_FILE_SIZE_LABEL = "500 MB";

  const validateDriveFiles = (filesToCheck: File[]) => {
    const oversized = filesToCheck.filter((f) => f.size > DRIVE_MAX_FILE_SIZE_BYTES);
    if (oversized.length === 0) return true;
    const detail = oversized
      .map((f) => `"${f.name}" (${formatBytes(f.size)})`)
      .join(", ");
    showToast(
      `ไฟล์มีขนาดเกิน ${DRIVE_MAX_FILE_SIZE_LABEL}/ไฟล์: ${detail}`,
      "error"
    );
    return false;
  };

  const uploadFiles = async (
    filesToUpload: File[],
    options?: {
      description?: string;
      shareWithUserId?: string;
      shareNote?: string;
      /** อัปโหลดเข้าโฟลเดอร์นี้โดยตรง (เช่น ลากไฟล์วางบนการ์ดโฟลเดอร์) */
      targetFolderId?: string | null;
      targetFolderName?: string;
    }
  ) => {
    if (!filesToUpload || filesToUpload.length === 0) return;
    if (!validateDriveFiles(filesToUpload)) return;

    setUploading(true);
    try {
      const parentId =
        options?.targetFolderId !== undefined
          ? options.targetFolderId
          : section === "my-drive" && currentFolderId
          ? currentFolderId
          : null;

      // ตรวจว่าเปิดใช้อัปโหลดตรงไป Vercel Blob ได้ไหม (production บน Vercel ส่ง body ได้ไม่เกิน ~4.5 MB ต่อ request)
      let blobDirect = false;
      try {
        const cfg = await fetch("/api/drive/blob-upload", {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (cfg.ok) blobDirect = !!(await cfg.json()).enabled;
      } catch {
        blobDirect = false;
      }

      let okCount = 0;
      const failed: string[] = [];
      let lastError = "";

      // อัปโหลดทีละไฟล์ — ไม่รวมหลายไฟล์ใน request เดียว เพื่อไม่ชนลิมิตของ serverless
      for (let i = 0; i < filesToUpload.length; i++) {
        const f = filesToUpload[i];
        setUploadProgress({ current: i + 1, total: filesToUpload.length, name: f.name });

        try {
          if (blobDirect) {
            // 1) เบราว์เซอร์อัปโหลดไฟล์ขึ้น Vercel Blob โดยตรง
            const safeName = f.name.replace(/[^a-zA-Z0-9._\u0E00-\u0E7F-]/g, "_");
            const blob = await uploadToBlobClient(`drive/${Date.now()}_${safeName}`, f, {
              access: "public",
              handleUploadUrl: "/api/drive/blob-upload",
              clientPayload: JSON.stringify({ token }),
              headers: { Authorization: `Bearer ${token}` },
              multipart: f.size > 20 * 1024 * 1024,
              contentType: f.type || "application/octet-stream",
            });

            // 2) ลงทะเบียนข้อมูลไฟล์ในฐานข้อมูล (request เล็ก ๆ แบบ JSON)
            const res = await fetch("/api/drive", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                action: "register-blob",
                blobUrl: blob.url,
                fileName: f.name,
                mimeType: f.type,
                size: f.size,
                parentId,
                description: options?.description || null,
                shareWithUserId: options?.shareWithUserId || null,
                shareNote: options?.shareNote || null,
              }),
            });
            const data = await res.json().catch(() => null);
            if (!res.ok || !data?.success) {
              throw new Error(data?.error || `HTTP ${res.status}`);
            }
          } else {
            // Fallback (local / ไม่มี Blob token): ส่งผ่าน API ทีละไฟล์
            const formData = new FormData();
            if (parentId) formData.append("parentId", parentId);
            if (options?.description) formData.append("description", options.description);
            if (options?.shareWithUserId) formData.append("shareWithUserId", options.shareWithUserId);
            if (options?.shareNote) formData.append("shareNote", options.shareNote);
            formData.append("files", f);

            const res = await fetch("/api/drive", {
              method: "POST",
              headers: { Authorization: `Bearer ${token}` },
              body: formData,
            });
            const data = await res.json().catch(() => null);
            if (!res.ok || !data?.success) {
              throw new Error(
                data?.error ||
                  (res.status === 413
                    ? `ไฟล์ใหญ่เกินที่เซิร์ฟเวอร์รับได้ (HTTP 413) — ต้องตั้งค่า Vercel Blob เพื่ออัปโหลดไฟล์ใหญ่`
                    : `HTTP ${res.status}`)
              );
            }
          }
          okCount += 1;
        } catch (err: any) {
          failed.push(f.name);
          lastError = String(err?.message || "");
        }
      }

      if (okCount > 0) {
        fetchDriveItems();
        setShowUploadModal(false);
        setSelectedFiles([]);
        setUploadDescription("");
        setUploadShareUserId("");
        setUploadShareNote("");
      }

      if (failed.length === 0) {
        showToast(
          options?.shareWithUserId
            ? `อัปโหลดและส่งไฟล์สำเร็จ ${okCount} รายการ`
            : options?.targetFolderName
            ? `อัปโหลดสำเร็จ ${okCount} ไฟล์ ไปยังโฟลเดอร์ "${options.targetFolderName}"`
            : `อัปโหลดสำเร็จ ${okCount} ไฟล์`
        );
      } else if (okCount > 0) {
        showToast(
          `อัปโหลดสำเร็จ ${okCount} ไฟล์ ไม่สำเร็จ ${failed.length} ไฟล์ (${failed
            .slice(0, 2)
            .join(", ")}${failed.length > 2 ? "…" : ""})${lastError ? `: ${lastError}` : ""}`,
          "error"
        );
      } else {
        showToast(
          `อัปโหลดไม่สำเร็จ${lastError ? `: ${lastError}` : ""}`,
          "error"
        );
      }
    } catch (err: any) {
      const msg = String(err?.message || "");
      if (/Failed to fetch|NetworkError|network/i.test(msg)) {
        showToast(
          `อัปโหลดไม่สำเร็จ: การเชื่อมต่อขาดหาย หรือไฟล์ใหญ่เกินที่เซิร์ฟเวอร์รับได้ (สูงสุด ${DRIVE_MAX_FILE_SIZE_LABEL}/ไฟล์)`,
          "error"
        );
      } else {
        showToast(
          msg ? `เกิดข้อผิดพลาดระหว่างอัปโหลด: ${msg}` : "เกิดข้อผิดพลาดระหว่างอัปโหลดไฟล์",
          "error"
        );
      }
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  };

  // จัดการ Drag & Drop ไฟล์ลงหน้าจอ
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);

    const droppedFiles = Array.from(e.dataTransfer.files);
    if (droppedFiles.length > 0) {
      await uploadFiles(droppedFiles);
    }
  };

  // ลากไฟล์จากเครื่องไปวางบนโฟลเดอร์ → อัปโหลดเข้าโฟลเดอร์นั้นทันที
  const hasOsFiles = (e: React.DragEvent) =>
    Array.from(e.dataTransfer?.types || []).includes("Files");

  const folderDropProps = (item: DriveItem) => {
    if (item.type !== "FOLDER" || item.isTrashed || section === "trash") return {};
    if (!getDriveItemAccess(item, user?.id, user?.role).canEdit) return {};
    return {
      onDragOver: (e: React.DragEvent) => {
        if (!hasOsFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "copy";
        setIsDraggingOver(false);
        setDropTargetFolderId(item.id);
      },
      onDragLeave: (e: React.DragEvent) => {
        if (!hasOsFiles(e)) return;
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        e.stopPropagation();
        setDropTargetFolderId((cur) => (cur === item.id ? null : cur));
      },
      onDrop: async (e: React.DragEvent) => {
        if (!hasOsFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setDropTargetFolderId(null);
        setIsDraggingOver(false);
        const droppedFiles = Array.from(e.dataTransfer.files);
        if (droppedFiles.length > 0) {
          await uploadFiles(droppedFiles, {
            targetFolderId: item.id,
            targetFolderName: item.name,
          });
        }
      },
    };
  };

  const renderFolderDropOverlay = (item: DriveItem) =>
    dropTargetFolderId === item.id ? (
      <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-1 rounded-[inherit] bg-blue-600/85 text-white pointer-events-none">
        <Upload className="h-6 w-6 animate-bounce" />
        <span className="text-xs font-semibold px-2 text-center">
          วางเพื่ออัปโหลดเข้า &quot;{item.name}&quot;
        </span>
      </div>
    ) : null;

  // ติดดาว / เลิกติดดาว
  const handleToggleStar = async (item: DriveItem, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    try {
      const res = await fetch(`/api/drive/${item.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ isStarred: !item.isStarred }),
      });
      if (res.ok) {
        setItems((prev) =>
          prev.map((it) => (it.id === item.id ? { ...it, isStarred: !item.isStarred } : it))
        );
        showToast(item.isStarred ? "นำออกจากรายการติดดาวแล้ว" : "เพิ่มในรายการติดดาวแล้ว");
      }
    } catch {
      showToast("ไม่สามารถอัปเดตสถานะติดดาวได้", "error");
    }
  };

  // ย้ายไปถังขยะ หรือ กู้คืนจากถังขยะ
  const handleToggleTrash = async (item: DriveItem, toTrash: boolean, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    try {
      const res = await fetch(`/api/drive/${item.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ isTrashed: toTrash }),
      });
      if (res.ok) {
        showToast(toTrash ? `ย้าย "${item.name}" ไปยังถังขยะแล้ว` : `กู้คืน "${item.name}" เรียบร้อยแล้ว`);
        fetchDriveItems();
      } else {
        const data = await res.json();
        showToast(data.error || "ไม่สามารถดำเนินการได้", "error");
      }
    } catch {
      showToast("เกิดข้อผิดพลาด", "error");
    }
  };

  // ลบถาวร (ใช้ non-blocking modal แทน window.confirm)
  const handlePermanentDelete = (item: DriveItem) => {
    askConfirmation({
      title: "ยืนยันการลบถาวร",
      description: `คุณแน่ใจหรือไม่ว่าต้องการลบถาวร "${item.name}"? ข้อมูลนี้จะไม่สามารถกู้คืนได้อีก`,
      confirmText: "ลบถาวร",
      variant: "destructive",
      onConfirm: async () => {
        try {
          const res = await fetch(`/api/drive/${item.id}`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${token}` },
          });
          if (res.ok) {
            showToast(`ลบ "${item.name}" ถาวรเรียบร้อยแล้ว`);
            fetchDriveItems();
          } else {
            const data = await res.json();
            showToast(data.error || "ไม่สามารถลบได้", "error");
          }
        } catch {
          showToast("เกิดข้อผิดพลาดในการลบไฟล์", "error");
        }
      },
    });
  };

  // ดาวน์โหลดรายการที่เลือกทั้งหมด (หลายไฟล์ → รวมเป็น .zip)
  const handleBulkDownload = async () => {
    const selectedFiles = items.filter((i) => selectedIds.has(i.id) && i.type === "FILE");
    const skippedFolders = items.filter((i) => selectedIds.has(i.id) && i.type === "FOLDER").length;

    if (selectedFiles.length === 0) {
      showToast("ไม่มีไฟล์ที่ดาวน์โหลดได้ในรายการที่เลือก (โฟลเดอร์ดาวน์โหลดไม่ได้)", "error");
      return;
    }

    if (selectedFiles.length === 1) {
      await handleDownload(selectedFiles[0]);
      return;
    }

    setBulkDownloading(true);
    try {
      const { default: JSZip } = await import("jszip");
      const zip = new JSZip();
      const usedNames = new Set<string>();
      let okCount = 0;
      const failed: string[] = [];

      for (let i = 0; i < selectedFiles.length; i++) {
        const f = selectedFiles[i];
        setBulkDownloadProgress({ current: i + 1, total: selectedFiles.length });
        try {
          const res = await fetch(`/api/drive/${f.id}/download`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const blob = await res.blob();

          // กันชื่อซ้ำใน zip
          let name = f.name;
          if (usedNames.has(name)) {
            const dot = name.lastIndexOf(".");
            const base = dot > 0 ? name.slice(0, dot) : name;
            const ext = dot > 0 ? name.slice(dot) : "";
            let n = 2;
            while (usedNames.has(`${base} (${n})${ext}`)) n += 1;
            name = `${base} (${n})${ext}`;
          }
          usedNames.add(name);
          zip.file(name, blob);
          okCount += 1;
        } catch {
          failed.push(f.name);
        }
      }

      if (okCount === 0) {
        showToast("ดาวน์โหลดไม่สำเร็จ ไม่สามารถอ่านไฟล์ที่เลือกได้", "error");
        return;
      }

      const zipBlob = await zip.generateAsync({ type: "blob", compression: "STORE" });
      const stamp = new Date().toISOString().slice(0, 10);
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `drive-${stamp}-${okCount}-files.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);

      const notes: string[] = [];
      if (failed.length > 0) notes.push(`ไม่สำเร็จ ${failed.length} ไฟล์`);
      if (skippedFolders > 0) notes.push(`ข้ามโฟลเดอร์ ${skippedFolders} รายการ`);
      showToast(
        `ดาวน์โหลด ${okCount} ไฟล์เป็น .zip แล้ว${notes.length ? ` (${notes.join(", ")})` : ""}`,
        failed.length > 0 ? "error" : "success"
      );
    } catch {
      showToast("เกิดข้อผิดพลาดในการดาวน์โหลดไฟล์ทั้งหมด", "error");
    } finally {
      setBulkDownloading(false);
      setBulkDownloadProgress(null);
    }
  };

  // ลบ / กู้คืน / ลบถาวร หลายรายการพร้อมกัน
  const handleBulkTrash = () => {
    const count = selectedIds.size;
    if (count === 0) return;
    askConfirmation({
      title: `ย้ายไปถังขยะ ${count} รายการ`,
      description: `ต้องการย้ายรายการที่เลือกไปยังถังขยะหรือไม่? สามารถกู้คืนได้ภายใน ${TRASH_RETENTION_DAYS} วัน`,
      confirmText: `ย้าย ${count} รายการ`,
      variant: "destructive",
      onConfirm: async () => {
        const ids = [...selectedIds];
        const results = await Promise.allSettled(
          ids.map((id) =>
            fetch(`/api/drive/${id}`, {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ isTrashed: true }),
            }).then(async (res) => {
              if (!res.ok) throw new Error((await res.json()).error || "failed");
            })
          )
        );
        const ok = results.filter((r) => r.status === "fulfilled").length;
        const fail = results.length - ok;
        clearSelection();
        await fetchDriveItems();
        if (fail === 0) showToast(`ย้าย ${ok} รายการไปยังถังขยะแล้ว`);
        else showToast(`ย้ายสำเร็จ ${ok} รายการ, ไม่สำเร็จ ${fail} รายการ`, "error");
      },
    });
  };

  const handleBulkRestore = () => {
    const count = selectedIds.size;
    if (count === 0) return;
    askConfirmation({
      title: `กู้คืน ${count} รายการ`,
      description: "ต้องการกู้คืนรายการที่เลือกออกจากถังขยะหรือไม่?",
      confirmText: `กู้คืน ${count} รายการ`,
      variant: "default",
      onConfirm: async () => {
        const ids = [...selectedIds];
        const results = await Promise.allSettled(
          ids.map((id) =>
            fetch(`/api/drive/${id}`, {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ isTrashed: false }),
            }).then(async (res) => {
              if (!res.ok) throw new Error((await res.json()).error || "failed");
            })
          )
        );
        const ok = results.filter((r) => r.status === "fulfilled").length;
        const fail = results.length - ok;
        clearSelection();
        await fetchDriveItems();
        if (fail === 0) showToast(`กู้คืน ${ok} รายการเรียบร้อยแล้ว`);
        else showToast(`กู้คืนสำเร็จ ${ok} รายการ, ไม่สำเร็จ ${fail} รายการ`, "error");
      },
    });
  };

  const handleBulkPermanentDelete = () => {
    const count = selectedIds.size;
    if (count === 0) return;
    askConfirmation({
      title: `ลบถาวร ${count} รายการ`,
      description: "รายการที่เลือกจะถูกลบถาวรและไม่สามารถกู้คืนได้อีก",
      confirmText: `ลบถาวร ${count} รายการ`,
      variant: "destructive",
      onConfirm: async () => {
        const ids = [...selectedIds];
        const results = await Promise.allSettled(
          ids.map((id) =>
            fetch(`/api/drive/${id}`, {
              method: "DELETE",
              headers: { Authorization: `Bearer ${token}` },
            }).then(async (res) => {
              if (!res.ok) throw new Error((await res.json()).error || "failed");
            })
          )
        );
        const ok = results.filter((r) => r.status === "fulfilled").length;
        const fail = results.length - ok;
        clearSelection();
        await fetchDriveItems();
        if (fail === 0) showToast(`ลบถาวร ${ok} รายการเรียบร้อยแล้ว`);
        else showToast(`ลบสำเร็จ ${ok} รายการ, ไม่สำเร็จ ${fail} รายการ`, "error");
      },
    });
  };

  // ล้างถังขยะทั้งหมด (ใช้ non-blocking modal แทน window.confirm เพื่อแก้ปัญหา INP 1,141ms)
  const handleEmptyTrash = () => {
    askConfirmation({
      title: "ยืนยันการล้างถังขยะทั้งหมด",
      description: `คุณแน่ใจหรือไม่ว่าต้องการล้างถังขยะทั้งหมดแบบถาวร? รายการจะถูกลบทันที (ปกติระบบจะลบอัตโนมัติหลังครบ ${TRASH_RETENTION_DAYS} วัน)`,
      confirmText: "ล้างถังขยะทั้งหมด",
      variant: "destructive",
      onConfirm: async () => {
        try {
          const res = await fetch("/api/drive?action=empty-trash", {
            method: "DELETE",
            headers: { Authorization: `Bearer ${token}` },
          });
          const data = await res.json();
          if (res.ok && data.success) {
            showToast("ล้างถังขยะเรียบร้อยแล้ว");
            clearSelection();
            fetchDriveItems();
          }
        } catch {
          showToast("ไม่สามารถล้างถังขยะได้", "error");
        }
      },
    });
  };

  // แก้ไขชื่อและรายละเอียด
  const handleSaveRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem || !editName.trim()) return;
    try {
      const res = await fetch(`/api/drive/${editingItem.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          name: editName.trim(),
          description: editDesc.trim() || null,
          color: editingItem.type === "FOLDER" ? editColor : undefined,
        }),
      });
      if (res.ok) {
        showToast("บันทึกการแก้ไขเรียบร้อยแล้ว");
        setEditingItem(null);
        fetchDriveItems();
      } else {
        const data = await res.json();
        showToast(data.error || "แก้ไขไม่สำเร็จ", "error");
      }
    } catch {
      showToast("เกิดข้อผิดพลาด", "error");
    }
  };

  // ย้ายโฟลเดอร์
  const handleMoveItem = async () => {
    if (!movingItem) return;
    try {
      const res = await fetch(`/api/drive/${movingItem.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ parentId: targetMoveFolderId }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast(`ย้าย "${movingItem.name}" เรียบร้อยแล้ว`);
        setMovingItem(null);
        fetchDriveItems();
      } else {
        showToast(data.error || "ย้ายโฟลเดอร์ไม่สำเร็จ", "error");
      }
    } catch {
      showToast("เกิดข้อผิดพลาดในการย้ายโฟลเดอร์", "error");
    }
  };

  // เปิด Modal แชร์และรับส่งไฟล์
  const openShareModal = (item: DriveItem, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setSharingItem(item);
    setShareTargetUserId("");
    setSharePermission("VIEW");
    setShareNote("");
    setPublicLinkEnabled(item.isPublic);
    setPublicPassword("");
    setPublicExpiresAt(
      item.shareExpiresAt ? new Date(item.shareExpiresAt).toISOString().slice(0, 10) : ""
    );
    setPublicAllowDownload(item.allowDownload);
    setCopiedLink(false);
  };

  // แชร์ให้ผู้ใช้ในระบบ
  const handleShareWithUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sharingItem || !shareTargetUserId) return;
    try {
      const res = await fetch(`/api/drive/${sharingItem.id}/share`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: "share-user",
          targetUserId: shareTargetUserId,
          permission: sharePermission,
          note: shareNote.trim() || null,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast(data.message || "แชร์ไฟล์ให้ผู้ใช้สำเร็จ");
        setShareTargetUserId("");
        setShareNote("");
        fetchDriveItems();
        // อัปเดตใน Modal
        const detailRes = await fetch(`/api/drive/${sharingItem.id}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const detailData = await detailRes.json();
        if (detailData.item) setSharingItem(detailData.item);
      } else {
        showToast(data.error || "ไม่สามารถแชร์ได้", "error");
      }
    } catch {
      showToast("เกิดข้อผิดพลาดในการแชร์ไฟล์", "error");
    }
  };

  // ยกเลิกการแชร์กับผู้ใช้
  const handleUnshareUser = async (targetUserId: string) => {
    if (!sharingItem) return;
    try {
      const res = await fetch(`/api/drive/${sharingItem.id}/share`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: "unshare-user",
          targetUserId,
        }),
      });
      if (res.ok) {
        showToast("ยกเลิกสิทธิ์การเข้าถึงแล้ว");
        fetchDriveItems();
        const detailRes = await fetch(`/api/drive/${sharingItem.id}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const detailData = await detailRes.json();
        if (detailData.item) setSharingItem(detailData.item);
      }
    } catch {
      showToast("ไม่สามารถยกเลิกการแชร์ได้", "error");
    }
  };

  // อัปเดตการตั้งค่าลิงก์สาธารณะ
  const handleUpdatePublicLink = async (enable: boolean, clearPass = false) => {
    if (!sharingItem) return;
    try {
      const res = await fetch(`/api/drive/${sharingItem.id}/share`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: "update-public-link",
          isPublic: enable,
          password: publicPassword.trim() || undefined,
          clearPassword: clearPass,
          expiresAt: publicExpiresAt || null,
          allowDownload: publicAllowDownload,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setSharingItem(data.item);
        setPublicLinkEnabled(data.item.isPublic);
        setPublicPassword("");
        showToast(data.message);
        fetchDriveItems();
      } else {
        showToast(data.error || "ไม่สามารถอัปเดตลิงก์ได้", "error");
      }
    } catch {
      showToast("เกิดข้อผิดพลาด", "error");
    }
  };

  // คัดลอกลิงก์แชร์สาธารณะ
  const handleCopyShareLink = (item: DriveItem) => {
    if (!item.shareToken) return;
    const url = `${window.location.origin}/drive/shared/${item.shareToken}`;
    navigator.clipboard.writeText(url);
    setCopiedLink(true);
    showToast("คัดลอกลิงก์สำหรับส่งไฟล์แล้ว");
    setTimeout(() => setCopiedLink(false), 2500);
  };

  // ดาวน์โหลดไฟล์
  const handleDownload = async (item: DriveItem, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    try {
      const res = await fetch(`/api/drive/${item.id}/download`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const err = await res.json();
        showToast(err.error || "ไม่สามารถดาวน์โหลดไฟล์ได้", "error");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = item.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      showToast("เกิดข้อผิดพลาดในการดาวน์โหลดไฟล์", "error");
    }
  };

  // เปิดพรีวิวไฟล์ (รูปภาพ, PDF, Excel, CSV, Text)
  const handleOpenPreview = async (item: DriveItem) => {
    if (item.type === "FOLDER") {
      setCurrentFolderId(item.id);
      return;
    }

    // ไฟล์ .html / .htm → เปิดในแท็บเบราว์เซอร์ใหม่
    if (isHtmlFile(item)) {
      try {
        const res = await fetch(`/api/drive/${item.id}/download?inline=true`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          showToast(err.error || "ไม่สามารถเปิดไฟล์ HTML ได้", "error");
          return;
        }
        const buffer = await res.arrayBuffer();
        const blob = new Blob([buffer], { type: "text/html; charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const win = window.open(url, "_blank", "noopener,noreferrer");
        if (!win) {
          URL.revokeObjectURL(url);
          showToast("เบราว์เซอร์บล็อกแท็บใหม่ กรุณาอนุญาตป๊อปอัป", "error");
          return;
        }
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } catch {
        showToast("เกิดข้อผิดพลาดในการเปิดไฟล์ HTML", "error");
      }
      return;
    }

    setPreviewItem(item);
    setPreviewLoading(true);
    setExcelSheets([]);
    setActiveSheetIdx(0);
    setTextPreview(null);
    if (blobPreviewUrl) {
      URL.revokeObjectURL(blobPreviewUrl);
      setBlobPreviewUrl(null);
    }

    const ext = (item.extension || "").toLowerCase();
    const mime = (item.mimeType || "").toLowerCase();

    try {
      if (["xls", "xlsx", "csv"].includes(ext) || mime.includes("spreadsheet") || mime.includes("excel")) {
        const res = await fetch(`/api/drive/${item.id}/download?format=excel-json`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await res.json();
        if (res.ok && data.sheets) {
          setExcelSheets(data.sheets);
        }
      } else if (
        ["txt", "md", "json", "log", "xml", "css", "js", "ts"].includes(ext) ||
        mime.startsWith("text/")
      ) {
        const res = await fetch(`/api/drive/${item.id}/download?format=text`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await res.json();
        if (res.ok && typeof data.text === "string") {
          setTextPreview(data.text);
        }
      } else if (
        mime.startsWith("image/") ||
        mime === "application/pdf" ||
        mime.startsWith("video/") ||
        mime.startsWith("audio/")
      ) {
        const res = await fetch(`/api/drive/${item.id}/download?inline=true`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          setBlobPreviewUrl(url);
        }
      }
    } catch {
      showToast("ไม่สามารถโหลดตัวอย่างไฟล์ได้", "error");
    } finally {
      setPreviewLoading(false);
    }
  };

  // เลือกไอคอนตามประเภทไฟล์
  const renderFileIcon = (item: DriveItem, sizeClass = "h-10 w-10") => {
    if (item.type === "FOLDER") {
      return (
        <Folder
          className={sizeClass}
          style={{ color: item.color || "#3b82f6", fill: (item.color || "#3b82f6") + "25" }}
        />
      );
    }
    const ext = (item.extension || "").toLowerCase();
    const mime = (item.mimeType || "").toLowerCase();

    if (mime.startsWith("image/") || ["png", "jpg", "jpeg", "gif", "webp", "svg"].includes(ext)) {
      return <ImageIcon className={`${sizeClass} text-rose-500`} />;
    }
    if (["xls", "xlsx", "csv"].includes(ext) || mime.includes("spreadsheet") || mime.includes("excel")) {
      return <FileSpreadsheet className={`${sizeClass} text-emerald-600`} />;
    }
    if (ext === "pdf" || mime === "application/pdf") {
      return <FileText className={`${sizeClass} text-red-600`} />;
    }
    if (isVideoFile(item)) {
      return <FileVideo className={`${sizeClass} text-violet-600`} />;
    }
    if (["doc", "docx", "txt", "md"].includes(ext) || mime.startsWith("text/")) {
      return <FileText className={`${sizeClass} text-blue-600`} />;
    }
    return <FileIcon className={`${sizeClass} text-slate-500`} />;
  };

  const folders = items.filter((i) => i.type === "FOLDER");
  const files = items.filter((i) => i.type === "FILE");
  const storagePercent = Math.min(
    100,
    Math.round((storage.usedBytes / (storage.quotaBytes || 1)) * 100)
  );

  return (
    <div
      className="flex flex-col gap-4 min-h-[calc(100vh-7rem)] relative"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Toast Notification */}
      {toastMsg && (
        <div
          className={`fixed bottom-6 right-6 z-50 flex items-center gap-3 px-4 py-3 rounded-xl shadow-lg border transition-all ${
            toastMsg.type === "error"
              ? "bg-red-600 text-white border-red-700"
              : "bg-slate-900 text-white border-slate-800"
          }`}
        >
          {toastMsg.type === "error" ? (
            <AlertCircle className="h-5 w-5 text-red-200" />
          ) : (
            <Check className="h-5 w-5 text-emerald-400" />
          )}
          <span className="text-sm font-medium">{toastMsg.text}</span>
        </div>
      )}

      {/* Drag & Drop Overlay */}
      {isDraggingOver && (
        <div className="fixed inset-0 z-40 bg-blue-600/20 backdrop-blur-xs border-4 border-dashed border-blue-600 flex items-center justify-center pointer-events-none">
          <div className="bg-white px-8 py-6 rounded-2xl shadow-2xl flex flex-col items-center gap-3">
            <div className="h-16 w-16 rounded-full bg-blue-100 flex items-center justify-center text-blue-600">
              <Upload className="h-8 w-8 animate-bounce" />
            </div>
            <h3 className="text-xl font-bold text-slate-800">วางไฟล์ที่นี่เพื่ออัปโหลดเข้าคลังไฟล์</h3>
            <p className="text-sm text-slate-500">
              {currentFolderId && breadcrumbs.length > 0
                ? `อัปโหลดไปยังโฟลเดอร์ "${breadcrumbs[breadcrumbs.length - 1].name}"`
                : "อัปโหลดไปยังไดรฟ์ของฉัน"}
            </p>
          </div>
        </div>
      )}

      {/* Hidden File Input for Quick Upload */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            const picked = Array.from(e.target.files);
            const allowed = picked.filter((f) => f.size <= DRIVE_MAX_FILE_SIZE_BYTES);
            const blocked = picked.filter((f) => f.size > DRIVE_MAX_FILE_SIZE_BYTES);
            if (blocked.length > 0) {
              showToast(
                `ข้ามไฟล์ที่เกิน ${DRIVE_MAX_FILE_SIZE_LABEL}/ไฟล์: ${blocked
                  .map((f) => `"${f.name}" (${formatBytes(f.size)})`)
                  .join(", ")}`,
                "error"
              );
            }
            if (allowed.length > 0) {
              setSelectedFiles(allowed);
              setShowUploadModal(true);
            }
            e.target.value = "";
          }
        }}
      />

      {/* Main Drive Content Area */}
      <div className="flex-1 flex flex-col gap-4 min-w-0">
        {/* Actions + Search & Filter Toolbar */}
        <Card className="border-slate-200/80 shadow-xs">
          <CardContent className="p-3 sm:p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2 flex-wrap">
                <Button
                  onClick={() => {
                    setSelectedFiles([]);
                    setUploadDescription("");
                    setUploadShareUserId("");
                    setUploadShareNote("");
                    setShowUploadModal(true);
                  }}
                  className="gap-2 bg-blue-600 hover:bg-blue-700 text-white shadow-sm"
                >
                  <Upload className="h-4 w-4" />
                  อัปโหลด / ส่งไฟล์
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setShowNewFolderModal(true)}
                  className="gap-2 border-blue-200 text-blue-700 hover:bg-blue-50"
                >
                  <FolderPlus className="h-4 w-4" />
                  สร้างโฟลเดอร์
                </Button>
              </div>
              <div className="flex items-center gap-2 min-w-0 sm:max-w-xs flex-1 sm:flex-initial">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1">
                    <span className="inline-flex items-center gap-1 font-medium">
                      <Sparkles className="h-3 w-3 text-blue-600" />
                      พื้นที่เก็บข้อมูล
                    </span>
                    <span>{storagePercent}%</span>
                  </div>
                  <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-blue-500 to-indigo-600 rounded-full"
                      style={{ width: `${Math.max(2, storagePercent)}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1 truncate">
                    {formatBytes(storage.usedBytes)} / {formatBytes(storage.quotaBytes)}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
            {/* Search Box */}
            <div className="relative flex-1 max-w-xl">
              <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <Input
                placeholder="ค้นหาชื่อไฟล์ หรือ โฟลเดอร์..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-10 pr-8 bg-slate-50/80 border-slate-200 focus:bg-white rounded-xl"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            {/* Type Filter, Sort & View Switcher */}
            <div className="flex items-center gap-2 flex-wrap">
              <select
                value={`${sortBy}-${sortOrder}`}
                onChange={(e) => {
                  const [by, order] = e.target.value.split("-");
                  setSortBy(by as any);
                  setSortOrder(order as any);
                }}
                className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700"
              >
                <option value="updatedAt-desc">แก้ไขล่าสุด</option>
                <option value="name-asc">ชื่อ (ก-ฮ, A-Z)</option>
                <option value="size-desc">ขนาด (มาก-น้อย)</option>
              </select>

              <div className="flex items-center rounded-lg border border-slate-200 p-0.5 bg-slate-50">
                <button
                  onClick={() => setViewMode("grid")}
                  className={`p-1.5 rounded-md transition ${
                    viewMode === "grid" ? "bg-white text-blue-600 shadow-xs" : "text-slate-500"
                  }`}
                  title="มุมมองการ์ด (Grid)"
                >
                  <LayoutGrid className="h-4 w-4" />
                </button>
                <button
                  onClick={() => setViewMode("gallery")}
                  className={`p-1.5 rounded-md transition ${
                    viewMode === "gallery" ? "bg-white text-blue-600 shadow-xs" : "text-slate-500"
                  }`}
                  title="มุมมองรูปภาพ (Gallery)"
                >
                  <Images className="h-4 w-4" />
                </button>
                <button
                  onClick={() => setViewMode("list")}
                  className={`p-1.5 rounded-md transition ${
                    viewMode === "list" ? "bg-white text-blue-600 shadow-xs" : "text-slate-500"
                  }`}
                  title="มุมมองตาราง (List)"
                >
                  <ListIcon className="h-4 w-4" />
                </button>
              </div>
            </div>
            </div>

            {/* ตัวกรองประเภทไฟล์ */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 -mb-1">
              <span className="text-xs font-medium text-slate-500 shrink-0 mr-1">ประเภท:</span>
              {FILE_TYPE_FILTERS.map((opt) => {
                const active = fileTypeFilter === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setFileTypeFilter(opt.value)}
                    className={`shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition ${
                      active
                        ? "border-blue-600 bg-blue-600 text-white shadow-sm"
                        : "border-slate-200 bg-white text-slate-600 hover:border-blue-300 hover:text-blue-700"
                    }`}
                    aria-pressed={active}
                  >
                    {opt.label}
                  </button>
                );
              })}
              {fileTypeFilter !== "ALL" && (
                <button
                  type="button"
                  onClick={() => setFileTypeFilter("ALL")}
                  className="shrink-0 inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800 px-1"
                >
                  <X className="h-3 w-3" />
                  ล้างตัวกรอง
                </button>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Breadcrumbs & Section Header */}
        <div className="flex items-center justify-between flex-wrap gap-2 px-1">
          <div className="flex items-center gap-1.5 text-sm flex-wrap">
            <button
              onClick={() => setCurrentFolderId(null)}
              className={`font-semibold px-2 py-1 rounded-md transition ${
                currentFolderId
                  ? "text-slate-600 hover:bg-slate-100"
                  : "text-blue-700 bg-blue-50/70"
              }`}
            >
              {section === "my-drive" && "ไดรฟ์ของฉัน"}
              {section === "shared-with-me" && "ไฟล์ที่ส่งถึงฉัน"}
              {section === "shared-by-me" && "ไฟล์ที่ฉันส่ง/แชร์ออก"}
              {section === "recent" && "ไฟล์ล่าสุด"}
              {section === "starred" && "รายการติดดาว"}
              {section === "trash" && "ถังขยะ"}
            </button>

            {breadcrumbs.map((bc, idx) => (
              <React.Fragment key={bc.id}>
                <ChevronRight className="h-4 w-4 text-slate-400" />
                <button
                  onClick={() => setCurrentFolderId(bc.id)}
                  className={`px-2 py-1 rounded-md font-medium transition ${
                    idx === breadcrumbs.length - 1
                      ? "bg-blue-50 text-blue-700 font-semibold"
                      : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {bc.name}
                </button>
              </React.Fragment>
            ))}
          </div>

          {section === "trash" && items.length > 0 && (
            <Button
              variant="destructive"
              size="sm"
              onClick={handleEmptyTrash}
              className="gap-1.5 text-xs"
            >
              <Trash2 className="h-3.5 w-3.5" />
              ล้างถังขยะทั้งหมด
            </Button>
          )}
        </div>

        {section === "trash" && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2.5 text-sm text-amber-900">
            <Info className="h-4 w-4 mt-0.5 shrink-0 text-amber-600" />
            <p>
              รายการในถังขยะจะถูกลบถาวรอัตโนมัติหลังครบ{" "}
              <span className="font-semibold">{TRASH_RETENTION_DAYS} วัน</span>
              {items.length === 0
                ? " — ถังขยะว่างเปล่าในขณะนี้"
                : " — กู้คืนก่อนครบกำหนดหากยังต้องการใช้งาน"}
            </p>
          </div>
        )}

        {/* Multi-select toolbar — แสดงเมื่อมีรายการที่ลบ/กู้คืนได้ */}
        {selectableItems.length > 0 && (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition-colors ${
              selectedIds.size > 0
                ? "border-blue-200 bg-blue-50/90"
                : "border-slate-200 bg-white/80"
            }`}
          >
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 cursor-pointer select-none text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={allItemsSelected}
                  ref={(el) => {
                    if (el) el.indeterminate = someItemsSelected;
                  }}
                  onChange={() => (allItemsSelected ? clearSelection() : selectAllItems())}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span className="font-medium">
                  {selectedIds.size > 0
                    ? `เลือกแล้ว ${selectedIds.size} รายการ`
                    : "เลือกทั้งหมด"}
                </span>
              </label>
              {selectedIds.size > 0 && (
                <button
                  type="button"
                  onClick={clearSelection}
                  className="text-xs text-slate-500 hover:text-slate-800 underline-offset-2 hover:underline"
                >
                  ยกเลิกการเลือก
                </button>
              )}
            </div>

            {selectedIds.size > 0 && (
              <div className="flex items-center gap-2 flex-wrap">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleBulkDownload}
                  disabled={bulkDownloading}
                  className="gap-1.5 text-xs text-blue-700 border-blue-200 hover:bg-blue-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  {bulkDownloading
                    ? bulkDownloadProgress
                      ? `กำลังรวมไฟล์ ${bulkDownloadProgress.current}/${bulkDownloadProgress.total}...`
                      : "กำลังดาวน์โหลด..."
                    : `ดาวน์โหลดทั้งหมด (${selectedIds.size})`}
                </Button>
                {section === "trash" ? (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={handleBulkRestore}
                      className="gap-1.5 text-xs text-emerald-700 border-emerald-200 hover:bg-emerald-50"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      กู้คืน ({selectedIds.size})
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={handleBulkPermanentDelete}
                      className="gap-1.5 text-xs"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      ลบถาวร ({selectedIds.size})
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={handleBulkTrash}
                    className="gap-1.5 text-xs"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    ย้ายไปถังขยะ ({selectedIds.size})
                  </Button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Content Display */}
        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
            {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
              <div
                key={n}
                className="h-36 rounded-xl bg-white/80 border border-slate-100 p-4 animate-pulse flex flex-col justify-between"
              >
                <div className="h-8 w-8 rounded-lg bg-slate-200" />
                <div className="space-y-2">
                  <div className="h-4 w-3/4 bg-slate-200 rounded" />
                  <div className="h-3 w-1/2 bg-slate-100 rounded" />
                </div>
              </div>
            ))}
          </div>
        ) : items.length === 0 ? (
          <Card className="border-dashed border-2 border-slate-200 bg-white/60">
            <CardContent className="py-16 flex flex-col items-center justify-center text-center">
              <div className="h-16 w-16 rounded-2xl bg-blue-50 flex items-center justify-center text-blue-500 mb-4">
                <HardDrive className="h-8 w-8" />
              </div>
              <h3 className="text-lg font-semibold text-slate-800">
                {searchQuery
                  ? "ไม่พบไฟล์หรือโฟลเดอร์ที่ค้นหา"
                  : section === "trash"
                  ? "ถังขยะว่างเปล่า"
                  : section === "shared-with-me"
                  ? "ยังไม่มีไฟล์ที่ส่งถึงคุณ"
                  : "ยังไม่มีไฟล์ในโฟลเดอร์นี้"}
              </h3>
              <p className="text-sm text-slate-500 max-w-md mt-1 mb-6">
                {section === "trash"
                  ? `รายการที่ย้ายมาจะถูกเก็บไว้ ${TRASH_RETENTION_DAYS} วัน แล้วลบถาวรอัตโนมัติ`
                  : "คุณสามารถลากไฟล์มาวางในหน้านี้โดยตรง หรือกดปุ่มด้านล่างเพื่ออัปโหลดและส่งไฟล์ให้ผู้ใช้อื่นในระบบ"}
              </p>
              {section === "my-drive" && (
                <div className="flex items-center gap-3">
                  <Button
                    onClick={() => setShowUploadModal(true)}
                    className="bg-blue-600 hover:bg-blue-700 gap-2"
                  >
                    <Upload className="h-4 w-4" />
                    อัปโหลด / ส่งไฟล์
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => setShowNewFolderModal(true)}
                    className="gap-2"
                  >
                    <FolderPlus className="h-4 w-4" />
                    สร้างโฟลเดอร์
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        ) : viewMode === "gallery" ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-2.5">
            {items.map((item) => {
              const isSelected = selectedIds.has(item.id);
              const canSelect = canBulkSelectItem(item, user?.id, user?.role, inTrashSection);
              const thumb = thumbUrls[item.id];
              const isVideo = isVideoFile(item);
              const showImage = (isImageFile(item) || isVideo) && thumb;
              return (
                <div
                  key={item.id}
                  onClick={() => {
                    if (selectedIds.size > 0 && canSelect) {
                      toggleSelectItem(item.id);
                      return;
                    }
                    if (item.type === "FOLDER") {
                      if (!item.isTrashed) setCurrentFolderId(item.id);
                      return;
                    }
                    handleOpenPreview(item);
                  }}
                  {...folderDropProps(item)}
                  className={`group relative aspect-square rounded-xl overflow-hidden border cursor-pointer transition-all shadow-2xs hover:shadow-md ${
                    dropTargetFolderId === item.id
                      ? "border-blue-600 ring-4 ring-blue-300"
                      : isSelected
                      ? "border-blue-500 ring-2 ring-blue-200"
                      : "border-slate-200/80 hover:border-blue-300"
                  }`}
                  title={item.name}
                >
                  {renderFolderDropOverlay(item)}
                  {/* Thumbnail / Icon */}
                  {showImage && isVideo ? (
                    <>
                      <video
                        src={`${thumb}#t=0.5`}
                        className="absolute inset-0 h-full w-full object-cover pointer-events-none bg-slate-900"
                        muted
                        playsInline
                        preload="metadata"
                      />
                      <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white shadow">
                          <Play className="h-5 w-5 ml-0.5" fill="currentColor" />
                        </span>
                      </div>
                    </>
                  ) : showImage ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={thumb}
                      alt={item.name}
                      className="absolute inset-0 h-full w-full object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <div
                      className={`absolute inset-0 flex items-center justify-center ${
                        item.type === "FOLDER" ? "bg-blue-50" : "bg-slate-100"
                      }`}
                    >
                      {renderFileIcon(item, "h-12 w-12")}
                    </div>
                  )}

                  {/* Gradient + name */}
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 via-black/35 to-transparent px-2.5 pt-8 pb-2">
                    <p className="text-xs font-medium text-white truncate drop-shadow-sm">
                      {item.name}
                    </p>
                    {section === "trash" && formatTrashCountdown(item.trashedAt) && (
                      <p className="text-[10px] text-amber-200 truncate">
                        {formatTrashCountdown(item.trashedAt)}
                      </p>
                    )}
                  </div>

                  {/* Checkbox — เฉพาะรายการที่ลบ/กู้คืนได้ */}
                  {canSelect && (
                  <div
                    className={`absolute top-2 left-2 z-10 ${
                      isSelected || selectedIds.size > 0
                        ? "opacity-100"
                        : "opacity-0 group-hover:opacity-100"
                    }`}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={(e) => toggleSelectItem(item.id, e)}
                      className="h-4 w-4 rounded border-white/80 bg-white/90 text-blue-600 focus:ring-blue-500 cursor-pointer shadow"
                      aria-label={`เลือก ${item.name}`}
                    />
                  </div>
                  )}

                  {/* More actions */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setDetailItem(item);
                    }}
                    className="absolute top-1.5 right-1.5 z-10 p-1.5 rounded-lg bg-black/40 text-white opacity-0 group-hover:opacity-100 hover:bg-black/60 transition"
                    title="ตัวเลือกเพิ่มเติม"
                  >
                    <MoreVertical className="h-3.5 w-3.5" />
                  </button>

                  {(isImageFile(item) ||
                    (isVideo &&
                      (Boolean(item.blobUrl) || item.size <= VIDEO_THUMB_MAX_BYTES))) &&
                    !thumb && (
                    <div className="absolute inset-0 flex items-center justify-center bg-slate-100 animate-pulse">
                      <ImageIcon className="h-8 w-8 text-slate-300" />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : viewMode === "grid" ? (
          <div className="space-y-6">
            {/* Folders Section */}
            {folders.length > 0 && (
              <div className="space-y-2.5">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 px-1">
                  โฟลเดอร์ ({folders.length})
                </h4>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3">
                  {folders.map((folder) => {
                    const isSelected = selectedIds.has(folder.id);
                    const canSelect = canBulkSelectItem(
                      folder,
                      user?.id,
                      user?.role,
                      inTrashSection
                    );
                    const folderColor = folder.color || "#3b82f6";
                    const childCount = folder._count?.children || 0;
                    const countdown =
                      section === "trash" ? formatTrashCountdown(folder.trashedAt) : null;
                    return (
                    <div
                      key={folder.id}
                      onClick={() => {
                        if (selectedIds.size > 0 && canSelect) {
                          toggleSelectItem(folder.id);
                          return;
                        }
                        if (!folder.isTrashed) setCurrentFolderId(folder.id);
                      }}
                      {...folderDropProps(folder)}
                      className={`group relative flex flex-col overflow-hidden rounded-2xl border bg-white cursor-pointer transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg ${
                        dropTargetFolderId === folder.id
                          ? "border-blue-600 ring-4 ring-blue-300 shadow-xl scale-[1.03]"
                          : isSelected
                          ? "border-blue-400 ring-2 ring-blue-100 shadow-md"
                          : "border-slate-200/80 shadow-sm hover:border-blue-200"
                      }`}
                      title={folder.name}
                    >
                      {renderFolderDropOverlay(folder)}
                      {/* Cover */}
                      <div
                        className="relative h-28 sm:h-32 flex items-center justify-center overflow-hidden"
                        style={{
                          background: `linear-gradient(145deg, ${folderColor}22 0%, ${folderColor}10 45%, #f8fafc 100%)`,
                        }}
                      >
                        <div
                          className="absolute -right-6 -top-6 h-24 w-24 rounded-full opacity-30 blur-2xl"
                          style={{ backgroundColor: folderColor }}
                        />
                        <div
                          className="absolute -left-4 bottom-0 h-16 w-16 rounded-full opacity-20 blur-xl"
                          style={{ backgroundColor: folderColor }}
                        />
                        <Folder
                          className="relative h-14 w-14 drop-shadow-sm transition-transform duration-200 group-hover:scale-110"
                          style={{ color: folderColor, fill: folderColor + "35" }}
                        />

                        {canSelect && (
                        <div
                          className={`absolute top-2.5 left-2.5 z-10 ${
                            isSelected || selectedIds.size > 0
                              ? "opacity-100"
                              : "opacity-0 group-hover:opacity-100"
                          }`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={(e) => toggleSelectItem(folder.id, e)}
                            className="h-4 w-4 rounded border-slate-300 bg-white/90 text-blue-600 shadow-sm focus:ring-blue-500 cursor-pointer"
                            aria-label={`เลือก ${folder.name}`}
                          />
                        </div>
                        )}

                        <div
                          className="absolute top-1.5 right-1.5 z-10 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            onClick={(e) => handleToggleStar(folder, e)}
                            className={`p-1.5 rounded-lg bg-white/90 shadow-sm hover:bg-white ${
                              folder.isStarred ? "text-amber-400" : "text-slate-400"
                            }`}
                            title="ติดดาว"
                          >
                            <Star
                              className="h-3.5 w-3.5"
                              fill={folder.isStarred ? "currentColor" : "none"}
                            />
                          </button>
                          {!folder.isTrashed &&
                            getDriveItemAccess(folder, user?.id, user?.role).canShare && (
                            <button
                              onClick={(e) => openShareModal(folder, e)}
                              className="p-1.5 rounded-lg bg-white/90 shadow-sm text-slate-500 hover:text-blue-600 hover:bg-white"
                              title="แชร์โฟลเดอร์"
                            >
                              <Share2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            onClick={() => setDetailItem(folder)}
                            className="p-1.5 rounded-lg bg-white/90 shadow-sm text-slate-500 hover:bg-white"
                            title="จัดการและดูรายละเอียด"
                          >
                            <MoreVertical className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        {folder.isStarred && (
                          <div className="absolute bottom-2 right-2 rounded-full bg-amber-400/90 p-1 shadow-sm">
                            <Star className="h-3 w-3 text-white" fill="currentColor" />
                          </div>
                        )}
                      </div>

                      {/* Meta */}
                      <div className="flex flex-col gap-1.5 px-3.5 py-3 border-t border-slate-100/80">
                        <p className="text-sm font-semibold text-slate-800 line-clamp-2 leading-snug group-hover:text-blue-700 transition-colors">
                          {folder.name}
                        </p>
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                            {childCount.toLocaleString("th-TH")} รายการ
                          </span>
                          <div className="flex items-center gap-1">
                            {folder.isPublic && (
                              <span
                                className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-50 text-emerald-600"
                                title="สาธารณะ"
                              >
                                <Globe className="h-3 w-3" />
                              </span>
                            )}
                            {folder.shares?.length > 0 && (
                              <span
                                className="inline-flex h-5 items-center gap-0.5 rounded-full bg-blue-50 px-1.5 text-[10px] font-medium text-blue-700"
                                title={`แชร์ ${folder.shares.length} คน`}
                              >
                                <Users className="h-3 w-3" />
                                {folder.shares.length}
                              </span>
                            )}
                          </div>
                        </div>
                        {countdown && (
                          <p className="text-[11px] font-medium text-amber-600">{countdown}</p>
                        )}
                      </div>
                    </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Files Section */}
            {files.length > 0 && (
              <div className="space-y-2.5">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 px-1">
                  ไฟล์ ({files.length})
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3.5">
                  {files.map((file) => {
                    const isSelected = selectedIds.has(file.id);
                    const canSelect = canBulkSelectItem(
                      file,
                      user?.id,
                      user?.role,
                      inTrashSection
                    );
                    return (
                    <div
                      key={file.id}
                      onClick={() => {
                        if (selectedIds.size > 0 && canSelect) {
                          toggleSelectItem(file.id);
                          return;
                        }
                        handleOpenPreview(file);
                      }}
                      className={`group relative bg-white hover:bg-blue-50/20 border rounded-xl p-4 transition-all cursor-pointer shadow-2xs hover:shadow-md flex flex-col justify-between gap-3 ${
                        isSelected
                          ? "border-blue-400 ring-2 ring-blue-100 bg-blue-50/50"
                          : "border-slate-200/80 hover:border-blue-300"
                      }`}
                    >
                      {canSelect && (
                      <div
                        className={`absolute top-2.5 left-2.5 z-10 ${
                          isSelected || selectedIds.size > 0
                            ? "opacity-100"
                            : "opacity-0 group-hover:opacity-100"
                        }`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={(e) => toggleSelectItem(file.id, e)}
                          className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                          aria-label={`เลือก ${file.name}`}
                        />
                      </div>
                      )}
                      {/* Top Header */}
                      <div className="flex items-start justify-between gap-2">
                        <div
                          className={`p-2.5 rounded-xl bg-slate-50 group-hover:bg-white transition overflow-hidden ${
                            canSelect ? "ml-5" : ""
                          }`}
                        >
                          {isVideoFile(file) && thumbUrls[file.id] ? (
                            <div className="relative h-10 w-10 overflow-hidden rounded-lg bg-slate-900">
                              <video
                                src={`${thumbUrls[file.id]}#t=0.5`}
                                className="h-full w-full object-cover pointer-events-none"
                                muted
                                playsInline
                                preload="metadata"
                              />
                              <span className="absolute inset-0 flex items-center justify-center pointer-events-none">
                                <Play className="h-4 w-4 text-white drop-shadow" fill="currentColor" />
                              </span>
                            </div>
                          ) : isImageFile(file) && thumbUrls[file.id] ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={thumbUrls[file.id]}
                              alt={file.name}
                              className="h-10 w-10 rounded-lg object-cover"
                              loading="lazy"
                            />
                          ) : (
                            renderFileIcon(file, "h-8 w-8")
                          )}
                        </div>
                        <div
                          className="flex items-center gap-0.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            onClick={(e) => handleToggleStar(file, e)}
                            className={`p-1.5 rounded-lg hover:bg-slate-100 ${
                              file.isStarred ? "text-amber-400" : "text-slate-400"
                            }`}
                            title="ติดดาว"
                          >
                            <Star
                              className="h-4 w-4"
                              fill={file.isStarred ? "currentColor" : "none"}
                            />
                          </button>
                          {!file.isTrashed && (
                            <>
                              {getDriveItemAccess(file, user?.id, user?.role).canShare && (
                              <button
                                onClick={(e) => openShareModal(file, e)}
                                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-blue-600"
                                title="ส่งไฟล์ / แชร์"
                              >
                                <Share2 className="h-4 w-4" />
                              </button>
                              )}
                              <button
                                onClick={(e) => handleDownload(file, e)}
                                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-emerald-600"
                                title="ดาวน์โหลด"
                              >
                                <Download className="h-4 w-4" />
                              </button>
                            </>
                          )}
                          <button
                            onClick={() => setDetailItem(file)}
                            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"
                            title="ตัวเลือกเพิ่มเติม"
                          >
                            <MoreVertical className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      {/* File Name & Metadata */}
                      <div>
                        <p
                          className="text-sm font-semibold text-slate-800 truncate group-hover:text-blue-700"
                          title={file.name}
                        >
                          {file.name}
                        </p>
                        {file.description && (
                          <p className="text-xs text-slate-500 truncate mt-0.5">
                            {file.description}
                          </p>
                        )}
                        {file.sharedNote && (
                          <p className="text-xs text-blue-700 bg-blue-50 px-2 py-0.5 rounded mt-1 truncate">
                            ข้อความ: {file.sharedNote}
                          </p>
                        )}
                        <div className="flex items-center justify-between text-xs text-slate-400 mt-2 pt-2 border-t border-slate-100">
                          <span>{formatBytes(file.size)}</span>
                          <span className={section === "trash" ? "text-amber-600 font-medium" : undefined}>
                            {section === "trash"
                              ? formatTrashCountdown(file.trashedAt) ||
                                new Date(file.updatedAt).toLocaleDateString("th-TH", {
                                  day: "numeric",
                                  month: "short",
                                })
                              : new Date(file.updatedAt).toLocaleDateString("th-TH", {
                                  day: "numeric",
                                  month: "short",
                                })}
                          </span>
                        </div>
                      </div>

                      {/* Sharing Badges */}
                      {(file.isPublic ||
                        (file.shares && file.shares.length > 0) ||
                        file.sharedBy) && (
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {file.isPublic && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <Globe className="h-3 w-3" />
                              ลิงก์สาธารณะ
                            </span>
                          )}
                          {file.shares && file.shares.length > 0 && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-blue-50 text-blue-700 border border-blue-200">
                              <Users className="h-3 w-3" />
                              แชร์ {file.shares.length} คน
                            </span>
                          )}
                          {file.sharedBy && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-purple-50 text-purple-700">
                              ส่งจาก: {file.sharedBy.name || file.sharedBy.username}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        ) : (
          /* List View */
          <Card className="border-slate-200/80 shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-slate-600 text-xs uppercase border-b border-slate-200">
                  <tr>
                    {selectableItems.length > 0 && (
                    <th className="py-3 px-3 w-10">
                      <input
                        type="checkbox"
                        checked={allItemsSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = someItemsSelected;
                        }}
                        onChange={() =>
                          allItemsSelected ? clearSelection() : selectAllItems()
                        }
                        className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                        aria-label="เลือกทั้งหมด"
                      />
                    </th>
                    )}
                    <th className="py-3 px-4">ชื่อรายการ</th>
                    <th className="py-3 px-4">เจ้าของ / ผู้ส่ง</th>
                    <th className="py-3 px-4">
                      {section === "trash" ? "ลบถาวรใน" : "แก้ไขล่าสุด"}
                    </th>
                    <th className="py-3 px-4">ขนาด</th>
                    <th className="py-3 px-4 text-right">จัดการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {items.map((item) => {
                    const isSelected = selectedIds.has(item.id);
                    const canSelect = canBulkSelectItem(
                      item,
                      user?.id,
                      user?.role,
                      inTrashSection
                    );
                    return (
                    <tr
                      key={item.id}
                      onClick={() => {
                        if (selectedIds.size > 0 && canSelect) {
                          toggleSelectItem(item.id);
                          return;
                        }
                        handleOpenPreview(item);
                      }}
                      {...folderDropProps(item)}
                      className={`cursor-pointer transition ${
                        dropTargetFolderId === item.id
                          ? "bg-blue-100 outline outline-2 -outline-offset-2 outline-blue-500"
                          : isSelected
                          ? "bg-blue-50/70"
                          : "hover:bg-blue-50/40"
                      }`}
                    >
                      {selectableItems.length > 0 && (
                      <td
                        className="py-3 px-3 w-10"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {canSelect ? (
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={(e) => toggleSelectItem(item.id, e)}
                          className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                          aria-label={`เลือก ${item.name}`}
                        />
                        ) : null}
                      </td>
                      )}
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          {renderFileIcon(item, "h-6 w-6 flex-shrink-0")}
                          <div className="min-w-0">
                            <p className="font-medium text-slate-800 truncate max-w-xs sm:max-w-md">
                              {item.name}
                            </p>
                            {item.description && (
                              <p className="text-xs text-slate-400 truncate max-w-xs">
                                {item.description}
                              </p>
                            )}
                          </div>
                          {item.isPublic && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] bg-emerald-50 text-emerald-700 border border-emerald-200">
                              สาธารณะ
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        {item.ownerId === user?.id
                          ? "ฉัน"
                          : item.owner?.name || item.owner?.username || "-"}
                      </td>
                      <td
                        className={`py-3 px-4 text-xs ${
                          section === "trash" ? "text-amber-600 font-medium" : "text-slate-500"
                        }`}
                      >
                        {section === "trash"
                          ? formatTrashCountdown(item.trashedAt) || "-"
                          : new Date(item.updatedAt).toLocaleString("th-TH", {
                              dateStyle: "medium",
                              timeStyle: "short",
                            })}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-500">
                        {item.type === "FOLDER" ? "-" : formatBytes(item.size)}
                      </td>
                      <td
                        className="py-3 px-4 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center justify-end gap-1">
                          <button
                            onClick={(e) => handleToggleStar(item, e)}
                            className={`p-1.5 rounded-lg hover:bg-slate-100 ${
                              item.isStarred ? "text-amber-400" : "text-slate-400"
                            }`}
                          >
                            <Star
                              className="h-4 w-4"
                              fill={item.isStarred ? "currentColor" : "none"}
                            />
                          </button>
                          {!item.isTrashed && (
                            <>
                              {getDriveItemAccess(item, user?.id, user?.role).canShare && (
                              <button
                                onClick={(e) => openShareModal(item, e)}
                                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-blue-600"
                                title="แชร์ / ส่งไฟล์"
                              >
                                <Share2 className="h-4 w-4" />
                              </button>
                              )}
                              {item.type === "FILE" && (
                                <button
                                  onClick={(e) => handleDownload(item, e)}
                                  className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-emerald-600"
                                  title="ดาวน์โหลด"
                                >
                                  <Download className="h-4 w-4" />
                                </button>
                              )}
                            </>
                          )}
                          <button
                            onClick={() => setDetailItem(item)}
                            className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"
                          >
                            <MoreVertical className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </div>

      {/* Item Action & Details Modal (When clicking MoreVertical) */}
      <Dialog open={!!detailItem} onOpenChange={(open) => !open && setDetailItem(null)}>
        <DialogContent className="sm:max-w-md">
          {detailItem && (
            <>
              <DialogHeader>
                <div className="flex items-center gap-3">
                  {renderFileIcon(detailItem, "h-8 w-8")}
                  <div className="min-w-0">
                    <DialogTitle className="truncate">{detailItem.name}</DialogTitle>
                    <DialogDescription>
                      {detailItem.type === "FOLDER"
                        ? "โฟลเดอร์"
                        : `${formatBytes(detailItem.size)} • ${detailItem.extension?.toUpperCase() || "FILE"}`}
                    </DialogDescription>
                  </div>
                </div>
              </DialogHeader>

              <div className="space-y-4 py-2">
                <div className="bg-slate-50 rounded-xl p-3 text-xs space-y-1.5 text-slate-600">
                  <div className="flex justify-between">
                    <span className="text-slate-400">เจ้าของ:</span>
                    <span className="font-medium">
                      {detailItem.owner?.name || detailItem.owner?.username}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">แก้ไขล่าสุด:</span>
                    <span>{new Date(detailItem.updatedAt).toLocaleString("th-TH")}</span>
                  </div>
                  {detailItem.description && (
                    <div className="pt-1 border-t border-slate-200/60">
                      <span className="text-slate-400 block">คำอธิบาย:</span>
                      <p className="text-slate-700 mt-0.5">{detailItem.description}</p>
                    </div>
                  )}
                </div>

                {/* Action Buttons Grid — แสดงเฉพาะปุ่มที่มีสิทธิ์ */}
                {(() => {
                  const access = getDriveItemAccess(detailItem, user?.id, user?.role);
                  return (
                <div className="grid grid-cols-2 gap-2">
                  {!detailItem.isTrashed ? (
                    <>
                      {detailItem.type === "FILE" && (
                        <>
                          <Button
                            variant="outline"
                            onClick={() => {
                              const it = detailItem;
                              setDetailItem(null);
                              handleOpenPreview(it);
                            }}
                            className="justify-start gap-2"
                          >
                            <Eye className="h-4 w-4 text-blue-600" />
                            {isHtmlFile(detailItem) ? "เปิดในแท็บใหม่" : "เปิดดูพรีวิว"}
                          </Button>
                          <Button
                            variant="outline"
                            onClick={() => handleDownload(detailItem)}
                            className="justify-start gap-2"
                          >
                            <Download className="h-4 w-4 text-emerald-600" />
                            ดาวน์โหลด
                          </Button>
                        </>
                      )}

                      {access.canShare && (
                      <Button
                        variant="outline"
                        onClick={() => {
                          const it = detailItem;
                          setDetailItem(null);
                          openShareModal(it);
                        }}
                        className="justify-start gap-2"
                      >
                        <Share2 className="h-4 w-4 text-indigo-600" />
                        ส่งไฟล์ / แชร์
                      </Button>
                      )}

                      {access.canRename && (
                      <Button
                        variant="outline"
                        onClick={() => {
                          setEditingItem(detailItem);
                          setEditName(detailItem.name);
                          setEditDesc(detailItem.description || "");
                          setEditColor(detailItem.color || "#3b82f6");
                          setDetailItem(null);
                        }}
                        className="justify-start gap-2"
                      >
                        <Edit3 className="h-4 w-4 text-amber-600" />
                        เปลี่ยนชื่อ / แก้ไข
                      </Button>
                      )}

                      {access.canMove && (
                      <Button
                        variant="outline"
                        onClick={() => {
                          setMovingItem(detailItem);
                          setTargetMoveFolderId(detailItem.parentId);
                          setDetailItem(null);
                        }}
                        className="justify-start gap-2"
                      >
                        <FolderInput className="h-4 w-4 text-purple-600" />
                        ย้ายโฟลเดอร์
                      </Button>
                      )}

                      {access.canTrash && (
                      <Button
                        variant="outline"
                        onClick={() => {
                          const it = detailItem;
                          setDetailItem(null);
                          handleToggleTrash(it, true);
                        }}
                        className="justify-start gap-2 text-red-600 hover:text-red-700 hover:bg-red-50"
                      >
                        <Trash2 className="h-4 w-4" />
                        ย้ายไปถังขยะ
                      </Button>
                      )}

                      {!access.canEdit && detailItem.type === "FOLDER" && (
                        <p className="col-span-2 text-xs text-slate-500 text-center py-1">
                          คุณมีสิทธิ์ดูเท่านั้น ไม่สามารถแก้ไขรายการนี้ได้
                        </p>
                      )}
                    </>
                  ) : (
                    <>
                      {access.canRestore && (
                      <Button
                        variant="outline"
                        onClick={() => {
                          const it = detailItem;
                          setDetailItem(null);
                          handleToggleTrash(it, false);
                        }}
                        className="justify-start gap-2 text-emerald-600"
                      >
                        <RotateCcw className="h-4 w-4" />
                        กู้คืนไฟล์
                      </Button>
                      )}
                      {access.canPermanentDelete && (
                      <Button
                        variant="destructive"
                        onClick={() => {
                          const it = detailItem;
                          setDetailItem(null);
                          handlePermanentDelete(it);
                        }}
                        className="justify-start gap-2"
                      >
                        <Trash2 className="h-4 w-4" />
                        ลบถาวร
                      </Button>
                      )}
                      {!access.canRestore && !access.canPermanentDelete && (
                        <p className="col-span-2 text-xs text-slate-500 text-center py-1">
                          คุณไม่มีสิทธิ์กู้คืนหรือลบรายการนี้
                        </p>
                      )}
                    </>
                  )}
                </div>
                  );
                })()}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Modal 1: สร้างโฟลเดอร์ใหม่ */}
      <Dialog open={showNewFolderModal} onOpenChange={setShowNewFolderModal}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FolderPlus className="h-5 w-5 text-blue-600" />
              สร้างโฟลเดอร์ใหม่
            </DialogTitle>
            <DialogDescription>
              จัดระเบียบไฟล์ของคุณด้วยโฟลเดอร์และสีที่แยกตามหมวดหมู่
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateFolder} className="space-y-4">
            <div className="space-y-2">
              <Label>ชื่อโฟลเดอร์ *</Label>
              <Input
                placeholder="เช่น รายงานประจำเดือน, เอกสารจัดซื้อ..."
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                required
                autoFocus
              />
            </div>
            <div className="space-y-2">
              <Label>คำอธิบาย (ไม่บังคับ)</Label>
              <Input
                placeholder="รายละเอียดของโฟลเดอร์..."
                value={newFolderDesc}
                onChange={(e) => setNewFolderDesc(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label>สีโฟลเดอร์</Label>
              <div className="flex items-center gap-2.5">
                {[
                  "#3b82f6",
                  "#10b981",
                  "#f59e0b",
                  "#ef4444",
                  "#8b5cf6",
                  "#ec4899",
                  "#64748b",
                ].map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setNewFolderColor(c)}
                    className={`h-7 w-7 rounded-full border-2 transition-transform ${
                      newFolderColor === c ? "scale-125 border-slate-900" : "border-transparent"
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowNewFolderModal(false)}
              >
                ยกเลิก
              </Button>
              <Button type="submit" className="bg-blue-600 hover:bg-blue-700">
                สร้างโฟลเดอร์
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Modal 2: อัปโหลดและส่งไฟล์ด่วน (Upload & Direct Send) */}
      <Dialog open={showUploadModal} onOpenChange={setShowUploadModal}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Upload className="h-5 w-5 text-blue-600" />
              อัปโหลดและรับ-ส่งไฟล์
            </DialogTitle>
            <DialogDescription>
              เก็บไฟล์ไว้ในไดรฟ์ของคุณ หรือเลือกผู้รับเพื่อส่งไฟล์ให้ผู้ใช้อื่นในระบบทันที
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {/* Dropzone inside modal */}
            <div
              onClick={() => fileInputRef.current?.click()}
              className="border-2 border-dashed border-blue-200 hover:border-blue-400 bg-blue-50/40 rounded-xl p-6 text-center cursor-pointer transition"
            >
              <Upload className="h-8 w-8 text-blue-600 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-700">
                คลิกเพื่อเลือกไฟล์ หรือลากไฟล์มาวาง
              </p>
              <p className="text-xs text-slate-500 mt-1">
                รองรับทุกนามสกุลไฟล์ (Excel, PDF, รูปภาพ, Word, ZIP ฯลฯ สูงสุด 500 MB/ไฟล์)
              </p>
            </div>

            {/* Selected Files List */}
            {selectedFiles.length > 0 && (
              <div className="max-h-36 overflow-y-auto space-y-1.5 bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                {selectedFiles.map((f, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between text-xs bg-white px-3 py-2 rounded-lg border border-slate-100"
                  >
                    <span className="font-medium text-slate-700 truncate max-w-xs">
                      {f.name}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="text-slate-400">{formatBytes(f.size)}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedFiles((prev) => prev.filter((_, idx) => idx !== i))
                        }
                        className="text-red-500 hover:text-red-700"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-2">
              <Label>คำอธิบายไฟล์ / หมายเหตุ</Label>
              <Input
                placeholder="ระบุรายละเอียดของไฟล์ (ไม่บังคับ)..."
                value={uploadDescription}
                onChange={(e) => setUploadDescription(e.target.value)}
              />
            </div>

            {/* Direct File Transfer to another user */}
            <div className="p-3.5 rounded-xl bg-indigo-50/60 border border-indigo-100 space-y-3">
              <div className="flex items-center gap-2 text-indigo-900 font-semibold text-xs">
                <Send className="h-4 w-4 text-indigo-600" />
                <span>ส่งไฟล์นี้ให้ผู้ใช้อื่นในระบบทันที (ไม่บังคับ)</span>
              </div>
              <select
                value={uploadShareUserId}
                onChange={(e) => setUploadShareUserId(e.target.value)}
                className="h-9 w-full rounded-lg border border-indigo-200 bg-white px-3 text-xs text-slate-700"
              >
                <option value="">-- เก็บไว้ในไดรฟ์ของฉันเท่านั้น (ไม่ระบุผู้รับ) --</option>
                {systemUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name ? `${u.name} (${u.username})` : u.username}
                  </option>
                ))}
              </select>
              {uploadShareUserId && (
                <Input
                  placeholder="ข้อความแนบถึงผู้รับ เช่น รบกวนตรวจสอบไฟล์รายงานนี้ครับ..."
                  value={uploadShareNote}
                  onChange={(e) => setUploadShareNote(e.target.value)}
                  className="bg-white text-xs h-9"
                />
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowUploadModal(false)}
              >
                ยกเลิก
              </Button>
              <Button
                disabled={selectedFiles.length === 0 || uploading}
                onClick={() =>
                  uploadFiles(selectedFiles, {
                    description: uploadDescription,
                    shareWithUserId: uploadShareUserId || undefined,
                    shareNote: uploadShareNote || undefined,
                  })
                }
                className="bg-blue-600 hover:bg-blue-700 gap-2"
              >
                <Upload className="h-4 w-4" />
                {uploading
                  ? uploadProgress
                    ? `กำลังอัปโหลด ${uploadProgress.current}/${uploadProgress.total}...`
                    : "กำลังอัปโหลด..."
                  : uploadShareUserId
                  ? `อัปโหลดและส่งไฟล์ (${selectedFiles.length})`
                  : `อัปโหลดไฟล์ (${selectedFiles.length})`}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Modal 3: เปลี่ยนชื่อและแก้ไขรายละเอียด */}
      <Dialog open={!!editingItem} onOpenChange={(o) => !o && setEditingItem(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>แก้ไขข้อมูลรายการ</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSaveRename} className="space-y-4">
            <div className="space-y-2">
              <Label>ชื่อ *</Label>
              <Input
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label>คำอธิบาย</Label>
              <Input
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                placeholder="เพิ่มคำอธิบาย..."
              />
            </div>
            {editingItem?.type === "FOLDER" && (
              <div className="space-y-2">
                <Label>สีโฟลเดอร์</Label>
                <div className="flex items-center gap-2.5">
                  {[
                    "#3b82f6",
                    "#10b981",
                    "#f59e0b",
                    "#ef4444",
                    "#8b5cf6",
                    "#ec4899",
                    "#64748b",
                  ].map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setEditColor(c)}
                      className={`h-7 w-7 rounded-full border-2 ${
                        editColor === c ? "scale-125 border-slate-900" : "border-transparent"
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditingItem(null)}
              >
                ยกเลิก
              </Button>
              <Button type="submit" className="bg-blue-600 hover:bg-blue-700">
                บันทึก
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Modal 4: ย้ายโฟลเดอร์ */}
      <Dialog open={!!movingItem} onOpenChange={(o) => !o && setMovingItem(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FolderInput className="h-5 w-5 text-blue-600" />
              ย้าย &quot;{movingItem?.name}&quot;
            </DialogTitle>
            <DialogDescription>เลือกโฟลเดอร์ปลายทางที่ต้องการย้ายไป</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="max-h-60 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
              <button
                type="button"
                onClick={() => setTargetMoveFolderId(null)}
                className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 text-sm text-left ${
                  targetMoveFolderId === null
                    ? "bg-blue-50 text-blue-700 font-semibold"
                    : "hover:bg-slate-50"
                }`}
              >
                <HardDrive className="h-4 w-4 text-blue-600" />
                <span>ไดรฟ์ของฉัน (หน้าแรกสุด)</span>
              </button>
              {allFolders
                .filter((f) => f.id !== movingItem?.id)
                .map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setTargetMoveFolderId(f.id)}
                    className={`w-full flex items-center gap-2.5 px-3.5 py-2.5 text-sm text-left ${
                      targetMoveFolderId === f.id
                        ? "bg-blue-50 text-blue-700 font-semibold"
                        : "hover:bg-slate-50"
                    }`}
                  >
                    <Folder className="h-4 w-4 text-blue-500" />
                    <span className="truncate">{f.name}</span>
                  </button>
                ))}
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setMovingItem(null)}>
                ยกเลิก
              </Button>
              <Button onClick={handleMoveItem} className="bg-blue-600 hover:bg-blue-700">
                ย้ายมาที่นี่
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Modal 5: ระบบแชร์และรับ-ส่งไฟล์ (Share with Users & Public Link) */}
      <Dialog open={!!sharingItem} onOpenChange={(o) => !o && setSharingItem(null)}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          {sharingItem && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <Share2 className="h-5 w-5 text-blue-600" />
                  ส่งไฟล์และแชร์ &quot;{sharingItem.name}&quot;
                </DialogTitle>
                <DialogDescription>
                  ส่งไฟล์ให้สมาชิกในระบบ หรือสร้างลิงก์สาธารณะเพื่อส่งต่อให้บุคคลภายนอก
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-6 py-2">
                {/* Part 1: ส่งให้ผู้ใช้ในระบบ */}
                <form onSubmit={handleShareWithUser} className="space-y-3">
                  <Label className="flex items-center gap-1.5 text-slate-800">
                    <UserPlus className="h-4 w-4 text-blue-600" />
                    ส่งให้ผู้ใช้ในระบบ
                  </Label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <select
                      value={shareTargetUserId}
                      onChange={(e) => setShareTargetUserId(e.target.value)}
                      className="flex-1 h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm"
                      required
                    >
                      <option value="">-- เลือกผู้รับไฟล์ --</option>
                      {systemUsers.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name ? `${u.name} (${u.username})` : u.username}
                        </option>
                      ))}
                    </select>
                    <select
                      value={sharePermission}
                      onChange={(e) => setSharePermission(e.target.value as "VIEW" | "EDIT")}
                      className="h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm"
                    >
                      <option value="VIEW">ดูและดาวน์โหลด</option>
                      <option value="EDIT">แก้ไขได้</option>
                    </select>
                  </div>
                  <div className="flex gap-2">
                    <Input
                      placeholder="แนบข้อความถึงผู้รับ (ไม่บังคับ)..."
                      value={shareNote}
                      onChange={(e) => setShareNote(e.target.value)}
                      className="text-sm"
                    />
                    <Button type="submit" className="bg-blue-600 hover:bg-blue-700 gap-1.5">
                      <Send className="h-4 w-4" />
                      ส่ง
                    </Button>
                  </div>
                </form>

                {/* รายชื่อผู้ที่มีสิทธิ์เข้าถึง */}
                {sharingItem.shares && sharingItem.shares.length > 0 && (
                  <div className="space-y-2">
                    <Label className="text-xs text-slate-500">
                      ผู้ที่ได้รับไฟล์นี้แล้ว ({sharingItem.shares.length})
                    </Label>
                    <div className="space-y-1.5 max-h-36 overflow-y-auto border border-slate-100 rounded-xl p-2 bg-slate-50/60">
                      {sharingItem.shares.map((sh) => (
                        <div
                          key={sh.id}
                          className="flex items-center justify-between bg-white px-3 py-2 rounded-lg text-xs border border-slate-100"
                        >
                          <div>
                            <span className="font-semibold text-slate-800">
                              {sh.sharedWithUser?.name || sh.sharedWithUser?.username}
                            </span>
                            <span className="ml-2 text-slate-400">
                              ({sh.permission === "EDIT" ? "แก้ไขได้" : "อ่าน/ดาวน์โหลด"})
                            </span>
                            {sh.note && (
                              <p className="text-[11px] text-slate-500">ข้อความ: {sh.note}</p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => handleUnshareUser(sh.sharedWithUserId)}
                            className="text-red-500 hover:text-red-700 font-medium"
                          >
                            ยกเลิก
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Part 2: ลิงก์แชร์สาธารณะ (Public Link) */}
                <div className="pt-4 border-t border-slate-200 space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div
                        className={`p-2 rounded-lg ${
                          publicLinkEnabled
                            ? "bg-emerald-100 text-emerald-700"
                            : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        <Link2 className="h-5 w-5" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-slate-800">
                          ลิงก์แชร์สาธารณะ (Public Link)
                        </p>
                        <p className="text-xs text-slate-500">
                          {publicLinkEnabled
                            ? "ทุกคนที่มีลิงก์สามารถเข้าถึงไฟล์นี้ได้"
                            : "จำกัดเฉพาะคนที่คุณแชร์ให้เท่านั้น"}
                        </p>
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant={publicLinkEnabled ? "outline" : "default"}
                      size="sm"
                      onClick={() => handleUpdatePublicLink(!publicLinkEnabled)}
                      className={
                        publicLinkEnabled
                          ? "border-red-200 text-red-600 hover:bg-red-50"
                          : "bg-emerald-600 hover:bg-emerald-700"
                      }
                    >
                      {publicLinkEnabled ? "ปิดลิงก์สาธารณะ" : "สร้างลิงก์สาธารณะ"}
                    </Button>
                  </div>

                  {publicLinkEnabled && sharingItem.shareToken && (
                    <div className="space-y-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                      {/* Share URL Box */}
                      <div className="flex items-center gap-2">
                        <Input
                          readOnly
                          value={`${typeof window !== "undefined" ? window.location.origin : ""}/drive/shared/${sharingItem.shareToken}`}
                          className="bg-white text-xs font-mono"
                        />
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => handleCopyShareLink(sharingItem)}
                          className="bg-blue-600 hover:bg-blue-700 gap-1.5 flex-shrink-0"
                        >
                          {copiedLink ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                          {copiedLink ? "คัดลอกแล้ว" : "คัดลอกลิงก์"}
                        </Button>
                      </div>

                      {/* Security Settings for Public Link */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                        <div className="space-y-1">
                          <Label className="text-xs flex items-center gap-1">
                            <Lock className="h-3.5 w-3.5 text-slate-500" />
                            ตั้งรหัสผ่านลิงก์ (ไม่บังคับ)
                          </Label>
                          <Input
                            type="password"
                            placeholder={
                              sharingItem.sharePassword
                                ? "มีรหัสผ่านแล้ว (พิมพ์ใหม่เพื่อเปลี่ยน)"
                                : "ระบุรหัสผ่าน..."
                            }
                            value={publicPassword}
                            onChange={(e) => setPublicPassword(e.target.value)}
                            className="bg-white h-8 text-xs"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">วันหมดอายุลิงก์ (ไม่บังคับ)</Label>
                          <Input
                            type="date"
                            value={publicExpiresAt}
                            onChange={(e) => setPublicExpiresAt(e.target.value)}
                            className="bg-white h-8 text-xs"
                          />
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-1">
                        <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={publicAllowDownload}
                            onChange={(e) => setPublicAllowDownload(e.target.checked)}
                            className="rounded border-slate-300"
                          />
                          อนุญาตให้ผู้รับดาวน์โหลดไฟล์
                        </label>

                        <div className="flex items-center gap-2">
                          {sharingItem.sharePassword && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => handleUpdatePublicLink(true, true)}
                              className="h-7 text-xs"
                            >
                              ปลดรหัสผ่าน
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => handleUpdatePublicLink(true)}
                            className="h-7 text-xs bg-slate-800 hover:bg-slate-900"
                          >
                            บันทึกตั้งค่าลิงก์
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Modal 6: File Preview (Image, PDF, Excel Spreadsheet, Text) */}
      <Dialog
        open={!!previewItem}
        onOpenChange={(open) => {
          if (!open) {
            setPreviewItem(null);
            if (blobPreviewUrl) {
              URL.revokeObjectURL(blobPreviewUrl);
              setBlobPreviewUrl(null);
            }
          }
        }}
      >
        <DialogContent className="sm:max-w-4xl max-h-[92vh] flex flex-col">
          {previewItem && (
            <>
              <DialogHeader className="flex flex-row items-center justify-between border-b border-slate-100 pb-3 pr-6">
                <div className="flex items-center gap-3 min-w-0">
                  {renderFileIcon(previewItem, "h-7 w-7 flex-shrink-0")}
                  <div className="min-w-0">
                    <DialogTitle className="truncate text-base">
                      {previewItem.name}
                    </DialogTitle>
                    <DialogDescription className="text-xs">
                      {formatBytes(previewItem.size)} • แก้ไขเมื่อ{" "}
                      {new Date(previewItem.updatedAt).toLocaleString("th-TH")}
                    </DialogDescription>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  {getDriveItemAccess(previewItem, user?.id, user?.role).canShare && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => openShareModal(previewItem)}
                    className="gap-1.5"
                  >
                    <Share2 className="h-4 w-4" />
                    แชร์
                  </Button>
                  )}
                  <Button
                    size="sm"
                    onClick={() => handleDownload(previewItem)}
                    className="bg-blue-600 hover:bg-blue-700 gap-1.5"
                  >
                    <Download className="h-4 w-4" />
                    ดาวน์โหลด
                  </Button>
                </div>
              </DialogHeader>

              {/* Preview Body */}
              <div className="flex-1 overflow-auto min-h-[360px] max-h-[72vh] bg-slate-50 rounded-xl p-4 flex items-center justify-center">
                {previewLoading ? (
                  <div className="text-center space-y-2">
                    <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-blue-600 mx-auto" />
                    <p className="text-sm text-slate-500">กำลังโหลดตัวอย่างไฟล์...</p>
                  </div>
                ) : excelSheets.length > 0 ? (
                  /* Excel / CSV Table Preview */
                  <div className="w-full h-full flex flex-col gap-3 self-start">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {excelSheets.map((sh, idx) => (
                          <button
                            key={sh.name}
                            onClick={() => setActiveSheetIdx(idx)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                              activeSheetIdx === idx
                                ? "bg-emerald-600 text-white"
                                : "bg-white text-slate-700 border border-slate-200"
                            }`}
                          >
                            {sh.name} ({sh.totalRows} แถว)
                          </button>
                        ))}
                      </div>
                      <span className="text-xs text-slate-500">
                        แสดงตัวอย่างสูงสุด 150 แถวแรก
                      </span>
                    </div>
                    <div className="overflow-auto border border-slate-200 rounded-lg bg-white max-h-[58vh]">
                      <table className="w-full text-xs border-collapse">
                        <tbody>
                          {excelSheets[activeSheetIdx]?.rows.map((row, rIdx) => (
                            <tr
                              key={rIdx}
                              className={
                                rIdx === 0
                                  ? "bg-slate-100 font-semibold text-slate-800 sticky top-0"
                                  : "border-t border-slate-100 hover:bg-blue-50/30"
                              }
                            >
                              <td className="px-2 py-1.5 bg-slate-50 text-slate-400 border-r border-slate-200 text-center w-10">
                                {rIdx + 1}
                              </td>
                              {row.map((cell, cIdx) => (
                                <td
                                  key={cIdx}
                                  className="px-3 py-1.5 border-r border-slate-100 whitespace-nowrap max-w-xs truncate"
                                >
                                  {cell !== null && cell !== undefined ? String(cell) : ""}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : textPreview !== null ? (
                  /* Text / Code Preview */
                  <pre className="w-full h-full self-start bg-slate-900 text-slate-100 p-4 rounded-xl text-xs font-mono overflow-auto whitespace-pre-wrap">
                    {textPreview}
                  </pre>
                ) : blobPreviewUrl && previewItem.mimeType?.startsWith("image/") ? (
                  /* Image Preview */
                  <img
                    src={blobPreviewUrl}
                    alt={previewItem.name}
                    className="max-h-[65vh] max-w-full object-contain rounded-lg shadow-sm"
                  />
                ) : blobPreviewUrl && previewItem.mimeType === "application/pdf" ? (
                  /* PDF Preview */
                  <iframe
                    src={blobPreviewUrl}
                    title={previewItem.name}
                    className="w-full h-[65vh] rounded-lg border border-slate-200 bg-white"
                  />
                ) : blobPreviewUrl && previewItem.mimeType?.startsWith("video/") ? (
                  <video src={blobPreviewUrl} controls className="max-h-[65vh] max-w-full rounded-lg" />
                ) : blobPreviewUrl && previewItem.mimeType?.startsWith("audio/") ? (
                  <audio src={blobPreviewUrl} controls className="w-full max-w-md" />
                ) : (
                  /* Fallback for non-previewable binary files */
                  <div className="text-center space-y-4 py-12">
                    <div className="h-16 w-16 rounded-2xl bg-white shadow-xs flex items-center justify-center mx-auto">
                      {renderFileIcon(previewItem, "h-10 w-10")}
                    </div>
                    <div>
                      <p className="text-base font-semibold text-slate-800">
                        {previewItem.name}
                      </p>
                      <p className="text-xs text-slate-500 mt-1">
                        ไฟล์ประเภทนี้ไม่รองรับการแสดงตัวอย่างบนเบราว์เซอร์โดยตรง กรุณากดดาวน์โหลดเพื่อเปิดไฟล์
                      </p>
                    </div>
                    <Button
                      onClick={() => handleDownload(previewItem)}
                      className="bg-blue-600 hover:bg-blue-700 gap-2"
                    >
                      <Download className="h-4 w-4" />
                      ดาวน์โหลดไฟล์ ({formatBytes(previewItem.size)})
                    </Button>
                  </div>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Confirmation Dialog (Non-blocking modern modal to prevent INP issues) */}
      <Dialog
        open={Boolean(confirmDialog?.isOpen)}
        onOpenChange={(open) => {
          if (!open) setConfirmDialog(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-slate-800">
              <AlertCircle className="h-5 w-5 text-red-500" />
              {confirmDialog?.title || "ยืนยันการทำรายการ"}
            </DialogTitle>
            <DialogDescription className="text-sm text-slate-600 mt-2">
              {confirmDialog?.description}
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center justify-end gap-2.5 mt-5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setConfirmDialog(null)}
              className="text-slate-600"
            >
              ยกเลิก
            </Button>
            <Button
              type="button"
              variant={confirmDialog?.variant || "destructive"}
              size="sm"
              onClick={async () => {
                const action = confirmDialog?.onConfirm;
                setConfirmDialog(null);
                if (action) await action();
              }}
              className="gap-1.5"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {confirmDialog?.confirmText || "ยืนยัน"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function DrivePage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center min-h-[40vh] text-slate-500 text-sm">
          กำลังโหลดคลังไฟล์...
        </div>
      }
    >
      <DrivePageInner />
    </Suspense>
  );
}
