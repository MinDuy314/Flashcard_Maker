"use client";

import React, { useState } from "react";
import type { WorkspaceFolder } from "@/types";
import {
  ChevronDown,
  ChevronRight,
  Folder,
  FolderPlus,
  Pencil,
  Trash2,
} from "lucide-react";

interface FolderTreeProps {
  folders: WorkspaceFolder[];
  selectedFolderId: string | null;
  onSelectFolder: (folderId: string | null) => void;
  onCreateFolder: (parentId: string | null, name: string) => Promise<void>;
  onRenameFolder: (folderId: string, name: string) => Promise<void>;
  onDeleteFolder: (folderId: string) => Promise<void>;
}

export function FolderTree({
  folders,
  selectedFolderId,
  onSelectFolder,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
}: FolderTreeProps) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [creatingParentId, setCreatingParentId] = useState<string | null | undefined>(
    undefined
  );
  const [newFolderName, setNewFolderName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");

  const toggleExpand = (id: string) => {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim() || creatingParentId === undefined) return;
    await onCreateFolder(creatingParentId, newFolderName.trim());
    if (creatingParentId) {
      setExpanded((prev) => ({ ...prev, [creatingParentId]: true }));
    }
    setNewFolderName("");
    setCreatingParentId(undefined);
  };

  const handleRenameSubmit = async (e: React.FormEvent, id: string) => {
    e.preventDefault();
    if (!editingName.trim()) return;
    await onRenameFolder(id, editingName.trim());
    setEditingId(null);
  };

  const renderBranch = (parentId: string | null, depth: number) => {
    const children = folders.filter((f) => f.parentId === parentId);
    if (children.length === 0 && creatingParentId !== parentId) return null;

    return (
      <div className={depth > 0 ? "ml-3 pl-2 border-l border-slate-200" : ""}>
        {children.map((folder) => {
          const hasChildren = folders.some((f) => f.parentId === folder.id);
          const isOpen = Boolean(expanded[folder.id]);
          const isSelected = selectedFolderId === folder.id;

          return (
            <div key={folder.id} className="my-0.5">
              {editingId === folder.id ? (
                <form
                  onSubmit={(e) => handleRenameSubmit(e, folder.id)}
                  className="flex items-center gap-1 py-1"
                >
                  <input
                    autoFocus
                    type="text"
                    value={editingName}
                    onChange={(e) => setEditingName(e.target.value)}
                    onBlur={() => setEditingId(null)}
                    className="w-full text-xs px-2 py-1 rounded border border-indigo-400 focus:outline-none"
                  />
                </form>
              ) : (
                <div
                  className={`group flex items-center justify-between gap-1 px-2 py-1.5 rounded-lg text-xs cursor-pointer transition-colors ${
                    isSelected
                      ? "bg-indigo-50 text-indigo-700 font-semibold"
                      : "text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  <div
                    onClick={() => onSelectFolder(folder.id)}
                    className="flex items-center gap-1.5 min-w-0 flex-1"
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleExpand(folder.id);
                      }}
                      className="p-0.5 text-slate-400 hover:text-slate-700"
                      aria-label={isOpen ? "Collapse folder" : "Expand folder"}
                    >
                      {hasChildren ? (
                        isOpen ? (
                          <ChevronDown className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5" />
                        )
                      ) : (
                        <span className="inline-block w-3.5" />
                      )}
                    </button>
                    <Folder
                      className="w-3.5 h-3.5 shrink-0"
                      style={{ color: folder.color || "#4f46e5" }}
                    />
                    <span className="truncate">{folder.name}</span>
                  </div>

                  <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      title="New subfolder"
                      onClick={(e) => {
                        e.stopPropagation();
                        setCreatingParentId(folder.id);
                        setNewFolderName("");
                      }}
                      className="p-1 text-slate-400 hover:text-indigo-600 rounded"
                    >
                      <FolderPlus className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      title="Rename folder"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingId(folder.id);
                        setEditingName(folder.name);
                      }}
                      className="p-1 text-slate-400 hover:text-slate-700 rounded"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      title="Delete folder"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (
                          window.confirm(
                            `Delete folder "${folder.name}"? Notes and decks inside will be moved to All Materials.`
                          )
                        ) {
                          void onDeleteFolder(folder.id);
                        }
                      }}
                      className="p-1 text-slate-400 hover:text-red-600 rounded"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              )}

              {(isOpen || creatingParentId === folder.id) &&
                renderBranch(folder.id, depth + 1)}
            </div>
          );
        })}

        {creatingParentId === parentId && (
          <form onSubmit={handleCreateSubmit} className="mt-1 flex items-center gap-1">
            <input
              autoFocus
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Folder name..."
              className="w-full text-xs px-2 py-1 rounded-lg border border-indigo-300 focus:outline-none"
            />
            <button
              type="submit"
              className="px-2 py-1 text-[11px] bg-indigo-600 text-white rounded-lg"
            >
              Add
            </button>
            <button
              type="button"
              onClick={() => setCreatingParentId(undefined)}
              className="px-1.5 py-1 text-[11px] text-slate-500"
            >
              ×
            </button>
          </form>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Folders
        </span>
        <button
          type="button"
          onClick={() => {
            setCreatingParentId(null);
            setNewFolderName("");
          }}
          className="text-xs text-indigo-600 hover:text-indigo-800 flex items-center gap-1 font-medium"
        >
          <FolderPlus className="w-3.5 h-3.5" />
          New
        </button>
      </div>

      <button
        type="button"
        onClick={() => onSelectFolder(null)}
        className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
          selectedFolderId === null
            ? "bg-indigo-50 text-indigo-700"
            : "text-slate-600 hover:bg-slate-100"
        }`}
      >
        All Materials
      </button>

      {renderBranch(null, 0)}
    </div>
  );
}
