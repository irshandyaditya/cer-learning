import Joi from "joi";

// Tenggat waktu (timeoutAt) untuk sementara disembunyikan dari UI.
// Supaya validasi tidak gagal saat field ini tidak dikirim oleh client,
// kita beri default value otomatis (1 tahun dari sekarang) di backend.
const DEFAULT_TIMEOUT_OFFSET_MS = 1000 * 60 * 60 * 24 * 365; // 1 tahun

export const createMapSchema = Joi.object({
  title: Joi.string().required(),
  description: Joi.string().allow("", null),
  document: Joi.any().optional(),
  timeoutAt: Joi.date()
    .optional()
    .default(() => new Date(Date.now() + DEFAULT_TIMEOUT_OFFSET_MS)),
  // Accept either a single groupId OR an array groupIds
  groupId: Joi.string().optional(),
  groupIds: Joi.alternatives().try(
    Joi.array().items(Joi.string()).min(1),
    Joi.string()
  ).optional(),
}).or("groupId", "groupIds");

// Sinkronisasi penuh CER (cards + connections) untuk mode edit oleh TEACHER.
// `id`       -> id Card yang sudah ada di DB (kosongkan untuk card baru)
// `clientId` -> id sementara dari frontend, dipakai untuk resolve koneksi
//               yang menunjuk ke card baru yang belum punya id DB.
export const syncCerSchema = Joi.object({
  cards: Joi.array()
    .items(
      Joi.object({
        id: Joi.string().optional(),
        clientId: Joi.string().required(),
        text: Joi.string().required(),
        column: Joi.string().valid("CLAIM", "EVIDENCE", "REASONING").required(),
      })
    )
    .min(0)
    .required(),
  connections: Joi.array()
    .items(
      Joi.object({
        fromId: Joi.string().required(),
        toId: Joi.string().required(),
      })
    )
    .default([]),
});

export const updateMapSchema = Joi.object({
  title: Joi.string().optional(),
  description: Joi.string().allow("", null).optional(),
  document: Joi.any().optional(),
  // Tetap opsional & tidak wajib diisi (field disembunyikan dari UI)
  timeoutAt: Joi.date().optional(),
  groupId: Joi.string().optional(),
  groupIds: Joi.alternatives().try(
    Joi.array().items(Joi.string()).min(1),
    Joi.string()
  ).optional(),
})
  .min(1)
  .messages({ "object.min": "Tidak ada perubahan yang dikirim" });