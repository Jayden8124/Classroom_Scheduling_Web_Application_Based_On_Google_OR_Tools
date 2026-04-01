"use client";

import { Pencil, Plus, Trash2, Upload, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";

import Navbar from "@/components/navbar";
import { roomsApi } from "@/lib/api";
import { useAuthStore } from "@/store/auth";
import type { Room } from "@/types";

interface RoomForm {
  building_name: string;
  building: string;
  room_no: string;
  capacity: string;
}

const emptyForm: RoomForm = {
  building_name: "",
  building: "",
  room_no: "",
  capacity: "",
};

const ROOM_REQUIRED_COLS = ["ชื่ออาคาร", "อาคาร", "ห้อง", "จำนวนที่นั่ง"];

async function validateRoomCsvHeaders(file: File): Promise<string[]> {
  if (!file.name.toLowerCase().endsWith(".csv")) return [];
  const text = await file.text();
  const firstLine = text.split(/\r?\n/)[0] ?? "";
  const cleaned = firstLine.replace(/^\uFEFF/, "");
  const headers = cleaned.split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
  return ROOM_REQUIRED_COLS.filter((col) => !headers.includes(col));
}

export default function RoomsPage() {
  const router = useRouter();
  const { user } = useAuthStore();

  // Admin guard
  if (user && user.role !== "ADMIN") {
    router.replace("/home");
    return null;
  }

  const [rooms, setRooms] = useState<Room[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const csvInputRef = useRef<HTMLInputElement>(null);

  // Add form
  const [showAdd, setShowAdd] = useState(false);
  const [addForm, setAddForm] = useState<RoomForm>(emptyForm);
  const [addSaving, setAddSaving] = useState(false);

  // Edit
  const [editId, setEditId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<RoomForm>(emptyForm);
  const [editSaving, setEditSaving] = useState(false);

  // Delete
  const [deleting, setDeleting] = useState<string | null>(null);

  useEffect(() => {
    fetchRooms();
  }, []);

  const fetchRooms = async () => {
    setLoading(true);
    try {
      const res = await roomsApi.list();
      setRooms(res.data);
    } catch {
      toast.error("Failed to load rooms");
    } finally {
      setLoading(false);
    }
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    const missing = await validateRoomCsvHeaders(file);
    if (missing.length > 0) {
      toast.error(`Missing required columns: ${missing.join(", ")}`, {
        duration: 6000,
      });
      return;
    }
    setUploading(true);
    try {
      const res = await roomsApi.uploadCsv(file);
      toast.success(res.data.message);
      await fetchRooms();
    } catch (err: any) {
      toast.error(err.response?.data?.detail || "Failed to import rooms");
    } finally {
      setUploading(false);
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !addForm.building_name.trim() ||
      !addForm.building.trim() ||
      !addForm.room_no.trim()
    ) {
      return toast.error("Please fill in all fields");
    }
    const capacity = parseInt(addForm.capacity);
    if (isNaN(capacity) || capacity < 0)
      return toast.error("Capacity must be a non-negative number");

    setAddSaving(true);
    try {
      const res = await roomsApi.create({
        building_name: addForm.building_name.trim(),
        building: addForm.building.trim(),
        room_no: addForm.room_no.trim(),
        capacity,
      });
      setRooms((prev) => [...prev, res.data]);
      setAddForm(emptyForm);
      setShowAdd(false);
      toast.success("Room added");
    } catch (err: any) {
      toast.error(err.response?.data?.detail || "Failed to add room");
    } finally {
      setAddSaving(false);
    }
  };

  const startEdit = (room: Room) => {
    setEditId(room.id);
    setEditForm({
      building_name: room.building_name,
      building: room.building,
      room_no: room.room_no,
      capacity: String(room.capacity),
    });
  };

  const handleEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editId) return;
    const capacity = parseInt(editForm.capacity);
    if (isNaN(capacity) || capacity < 0)
      return toast.error("Capacity must be a non-negative number");

    setEditSaving(true);
    try {
      const res = await roomsApi.update(editId, {
        building_name: editForm.building_name.trim(),
        building: editForm.building.trim(),
        room_no: editForm.room_no.trim(),
        capacity,
      });
      setRooms((prev) => prev.map((r) => (r.id === editId ? res.data : r)));
      setEditId(null);
      toast.success("Room updated");
    } catch (err: any) {
      toast.error(err.response?.data?.detail || "Failed to update room");
    } finally {
      setEditSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this room?")) return;
    setDeleting(id);
    try {
      await roomsApi.delete(id);
      setRooms((prev) => prev.filter((r) => r.id !== id));
      toast.success("Room deleted");
    } catch {
      toast.error("Failed to delete room");
    } finally {
      setDeleting(null);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      <Navbar active="rooms" />

      <main className="flex-1 p-8 max-w-5xl mx-auto w-full">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">
              Room Management
            </h1>
            <p className="text-sm text-gray-500 mt-1">
              {rooms.length} room{rooms.length !== 1 ? "s" : ""} total
            </p>
          </div>
          <div className="flex items-center gap-3">
            <input
              ref={csvInputRef}
              type="file"
              accept=".csv,.xlsx"
              className="hidden"
              onChange={handleCsvUpload}
            />
            <button
              onClick={() => csvInputRef.current?.click()}
              disabled={uploading}
              className="flex items-center gap-2 text-sm border border-gray-300 bg-white hover:bg-gray-50 text-gray-700 font-semibold px-4 py-2 rounded-lg transition-colors"
            >
              <Upload
                className={`w-4 h-4 ${uploading ? "animate-pulse" : ""}`}
              />
              {uploading ? "Importing…" : "Upload CSV"}
            </button>
            <button
              onClick={() => {
                setShowAdd(true);
                setEditId(null);
              }}
              className="flex items-center gap-2 text-sm bg-primary-500 hover:bg-primary-600 text-white font-semibold px-4 py-2 rounded-lg transition-colors"
            >
              <Plus className="w-4 h-4" />
              Add Room
            </button>
          </div>
        </div>

        <div className="card overflow-hidden">
          {loading ? (
            <div className="p-12 text-center text-gray-400 text-sm">
              Loading…
            </div>
          ) : (
            <table className="w-full text-sm text-center">
              <thead>
                <tr className="border-b border-gray-100 bg-blue-50 text-xs font-semibold text-gray-700 uppercase tracking-wide">
                  <th className="px-5 py-3 text-center">#</th>
                  <th className="px-5 py-3 text-center">Building Name</th>
                  <th className="px-5 py-3 text-center">Code</th>
                  <th className="px-5 py-3 text-center">Room</th>
                  <th className="px-5 py-3 text-center">Capacity</th>
                  <th className="px-5 py-3 w-28"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {/* Add row */}
                {showAdd && (
                  <tr className="border-b border-primary-100 bg-primary-50">
                    <td className="px-5 py-3 text-gray-400 text-xs">New</td>
                    <td className="px-2 py-2">
                      <input
                        value={addForm.building_name}
                        onChange={(e) =>
                          setAddForm({
                            ...addForm,
                            building_name: e.target.value,
                          })
                        }
                        placeholder="Building name"
                        className="input-field !py-1.5 !text-xs"
                      />
                    </td>
                    <td className="px-2 py-2">
                      <input
                        value={addForm.building}
                        onChange={(e) =>
                          setAddForm({ ...addForm, building: e.target.value })
                        }
                        placeholder="e.g. SC08"
                        className="input-field !py-1.5 !text-xs !w-24"
                      />
                    </td>
                    <td className="px-2 py-2">
                      <input
                        value={addForm.room_no}
                        onChange={(e) =>
                          setAddForm({ ...addForm, room_no: e.target.value })
                        }
                        placeholder="e.g. 201"
                        className="input-field !py-1.5 !text-xs !w-24"
                      />
                    </td>
                    <td className="px-2 py-2">
                      <input
                        type="number"
                        value={addForm.capacity}
                        onChange={(e) =>
                          setAddForm({ ...addForm, capacity: e.target.value })
                        }
                        placeholder="0"
                        className="input-field !py-1.5 !text-xs !w-20"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-1.5 justify-center">
                        <button
                          onClick={handleAdd}
                          disabled={addSaving}
                          className="bg-green-500 hover:bg-green-600 text-white text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors"
                        >
                          {addSaving ? "…" : "Save"}
                        </button>
                        <button
                          onClick={() => {
                            setShowAdd(false);
                            setAddForm(emptyForm);
                          }}
                          className="text-gray-400 hover:text-gray-600 transition-colors"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                )}

                {rooms.length === 0 && !showAdd ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-5 py-12 text-center text-gray-400 text-sm"
                    >
                      No rooms yet. Click &quot;Upload CSV&quot; to import rooms
                      or &quot;Add Room&quot; to add manually.
                    </td>
                  </tr>
                ) : (
                  rooms.map((room, idx) => (
                    <tr
                      key={room.id}
                      className="hover:bg-gray-50 transition-colors"
                    >
                      {editId === room.id ? (
                        <>
                          <td className="px-5 py-3 text-gray-400 text-xs tabular-nums">
                            {idx + 1}
                          </td>
                          <td className="px-2 py-2">
                            <input
                              value={editForm.building_name}
                              onChange={(e) =>
                                setEditForm({
                                  ...editForm,
                                  building_name: e.target.value,
                                })
                              }
                              className="input-field !py-1.5 !text-xs"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <input
                              value={editForm.building}
                              onChange={(e) =>
                                setEditForm({
                                  ...editForm,
                                  building: e.target.value,
                                })
                              }
                              className="input-field !py-1.5 !text-xs !w-24"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <input
                              value={editForm.room_no}
                              onChange={(e) =>
                                setEditForm({
                                  ...editForm,
                                  room_no: e.target.value,
                                })
                              }
                              className="input-field !py-1.5 !text-xs !w-24"
                            />
                          </td>
                          <td className="px-2 py-2">
                            <input
                              type="number"
                              value={editForm.capacity}
                              onChange={(e) =>
                                setEditForm({
                                  ...editForm,
                                  capacity: e.target.value,
                                })
                              }
                              className="input-field !py-1.5 !text-xs !w-20"
                            />
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex items-center gap-1.5 justify-center">
                              <button
                                onClick={handleEdit}
                                disabled={editSaving}
                                className="bg-green-500 hover:bg-green-600 text-white text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors"
                              >
                                {editSaving ? "…" : "Save"}
                              </button>
                              <button
                                onClick={() => setEditId(null)}
                                className="text-gray-400 hover:text-gray-600 transition-colors"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="px-5 py-3.5 text-gray-400 text-xs tabular-nums">
                            {idx + 1}
                          </td>
                          <td className="px-5 py-3.5 text-xs text-gray-500">
                            {room.building_name}
                          </td>
                          <td className="px-5 py-3.5 font-mono text-xs font-medium text-gray-600">
                            {room.building}
                          </td>
                          <td className="px-5 py-3.5 font-mono text-xs text-gray-600">
                            {room.room_no}
                          </td>
                          <td className="px-5 py-3.5 font-mono text-xs text-gray-600 tabular-nums">
                            {room.capacity}
                          </td>
                          <td className="px-5 py-3.5">
                            <div className="flex items-center gap-2 justify-center">
                              <button
                                onClick={() => startEdit(room)}
                                className="text-accent-500 hover:text-accent-600 transition-colors"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                onClick={() => handleDelete(room.id)}
                                disabled={deleting === room.id}
                                className="text-red-400 hover:text-red-600 transition-colors"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        </>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </main>
    </div>
  );
}
