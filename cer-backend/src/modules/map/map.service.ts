import prisma from "../../config/prisma";
import { uploadDocument, shuffleCardsPerColumn } from "./map.utils";
import { httpError } from "../../utils/http-error";
import { buildBreakdown } from "../submission/submission.service";

const mapInclude = {
  mapGroups: {
    include: { group: true },
  },
  createdBy: {
    include: { role: true, group: true },
  },
  cards: true,
  connections: {
    include: { from: true, to: true },
  },
  submissions: {
    include: {
      user: { include: { role: true, group: true } },
      answers: true,
    },
  },
} as const;

/** Normalise map: expose groups[] array alongside legacy mapGroups */
function normaliseMap(map: any) {
  if (!map) return null;
  return {
    ...map,
    groups: map.mapGroups?.map((mg: any) => mg.group) ?? [],
  };
}

export const getMapById = async (mapId: string, role?: string) => {
  const map = await prisma.map.findUnique({
    where: { id: mapId },
    include: mapInclude,
  });

  if (!map) return null;

  const normalised = normaliseMap(map);

  if (role === "STUDENT") {
    const [shuffled] = shuffleCardsPerColumn([normalised]);
    return shuffled;
  }

  return normalised;
};

export const createMap = async (
  data: any,
  teacherId: string,
  file?: Express.Multer.File
) => {
  const { document, groupIds, groupId, ...payload } = data;

  // Support both groupId (single, legacy) and groupIds (array, new)
  const resolvedGroupIds: string[] = groupIds
    ? Array.isArray(groupIds)
      ? groupIds
      : [groupIds]
    : groupId
    ? [groupId]
    : [];

  if (resolvedGroupIds.length === 0) {
    throw new Error("At least one group must be specified");
  }

  let documentUrl: string | undefined;

  if (file) {
    const uploaded = await uploadDocument(file);
    documentUrl = uploaded.url;
  }

  const map = await prisma.map.create({
    data: {
      ...payload,
      teacherId,
      documentUrl,
      mapGroups: {
        create: resolvedGroupIds.map((gId: string) => ({ groupId: gId })),
      },
    },
    include: mapInclude,
  });

  return normaliseMap(map);
};

export const getMapsByGroup = async (groupId: string, role?: string) => {
  const maps = await prisma.map.findMany({
    where: {
      mapGroups: { some: { groupId } },
    },
    include: mapInclude,
  });

  const normalised = maps.map(normaliseMap);

  if (role === "STUDENT") return shuffleCardsPerColumn(normalised);
  return normalised;
};

export const getSubmissionsByMap = async (mapId: string) => {
  const [submissions, teacherConnections] = await Promise.all([
    prisma.submission.findMany({
      where: { mapId },
      select: {
        id: true,
        score: true,
        submittedAt: true,
        user: {
          select: {
            id: true,
            fullName: true,
            username: true,
            group: { select: { id: true, name: true } },
          },
        },
        answers: { select: { fromId: true, toId: true } },
      },
      orderBy: { submittedAt: "asc" },
    }),
    prisma.connection.findMany({
      where: { mapId },
      include: { from: true },
    }),
  ]);

  // Untuk tiap submission, hitung breakdown nilai koneksi CE (Claim→Evidence)
  // dan ER (Evidence→Reasoning) berdasarkan jawaban siswa vs kunci jawaban guru.
  return submissions.map((sub) => {
    const correctAnswers: { fromId: string; toId: string }[] = [];
    for (const ans of sub.answers) {
      const match = teacherConnections.find(
        (tc) => tc.fromId === ans.fromId && tc.toId === ans.toId
      );
      if (match) correctAnswers.push({ fromId: ans.fromId, toId: ans.toId });
    }

    const breakdown = buildBreakdown(teacherConnections, correctAnswers);
    const { answers, ...rest } = sub;

    return {
      ...rest,
      ceScore: breakdown.claimEvidence.total > 0 ? breakdown.claimEvidence.percentage : null,
      erScore: breakdown.evidenceReasoning.total > 0 ? breakdown.evidenceReasoning.percentage : null,
    };
  });
};

export const getAllMaps = async () => {
  const maps = await prisma.map.findMany({ include: mapInclude });
  return maps.map(normaliseMap);
};

export const addGroupToMap = async (mapId: string, groupId: string) => {
  return prisma.mapGroup.create({
    data: { mapId, groupId },
  });
};

export const removeGroupFromMap = async (mapId: string, groupId: string) => {
  return prisma.mapGroup.delete({
    where: { mapId_groupId: { mapId, groupId } },
  });
};

export const updateMap = async (
  mapId: string,
  data: any,
  file?: Express.Multer.File
) => {
  const existing = await prisma.map.findUnique({ where: { id: mapId } });
  if (!existing) {
    throw httpError(404, "Map tidak ditemukan");
  }

  const { document, groupIds, groupId, timeoutAt, ...rest } = data;

  const updateData: any = { ...rest };

  if (timeoutAt) updateData.timeoutAt = timeoutAt;

  if (file) {
    const uploaded = await uploadDocument(file);
    updateData.documentUrl = uploaded.url;
  }

  // Dukung penggantian group sekaligus (opsional, hanya jika dikirim)
  const resolvedGroupIds: string[] = groupIds
    ? Array.isArray(groupIds)
      ? groupIds
      : [groupIds]
    : groupId
    ? [groupId]
    : [];

  if (resolvedGroupIds.length > 0) {
    await prisma.mapGroup.deleteMany({ where: { mapId } });
    updateData.mapGroups = {
      create: resolvedGroupIds.map((gId: string) => ({ groupId: gId })),
    };
  }

  const map = await prisma.map.update({
    where: { id: mapId },
    data: updateData,
    include: mapInclude,
  });

  return normaliseMap(map);
};

export const deleteMap = async (mapId: string) => {
  const existing = await prisma.map.findUnique({ where: { id: mapId } });
  if (!existing) {
    throw httpError(404, "Map tidak ditemukan");
  }

  await prisma.$transaction(async (tx) => {
    const submissions = await tx.submission.findMany({
      where: { mapId },
      select: { id: true },
    });
    const submissionIds = submissions.map((s) => s.id);

    if (submissionIds.length > 0) {
      await tx.answerConnection.deleteMany({
        where: { submissionId: { in: submissionIds } },
      });
      await tx.submission.deleteMany({ where: { mapId } });
    }

    await tx.connection.deleteMany({ where: { mapId } });
    await tx.card.deleteMany({ where: { mapId } });
    await tx.mapGroup.deleteMany({ where: { mapId } });
    await tx.map.delete({ where: { id: mapId } });
  });

  return { id: mapId };
};

/**
 * Sinkronisasi penuh CER (cards + connections) milik sebuah map.
 * - Card yang ada `id` valid di DB akan di-update.
 * - Card tanpa `id` (baru dari frontend) akan dibuat.
 * - Card lama yang tidak ada di payload akan dihapus, beserta seluruh
 *   connection yang menempel padanya (cascade manual).
 * - Seluruh connection lama diganti dengan connection baru hasil resolve
 *   dari clientId -> id final di DB.
 */
export const syncMapCer = async (
  mapId: string,
  cards: { id?: string; clientId: string; text: string; column: string }[],
  connections: { fromId: string; toId: string }[]
) => {
  const map = await prisma.map.findUnique({ where: { id: mapId } });
  if (!map) throw httpError(404, "Map tidak ditemukan");

  // Validasi rule CER: 1 card hanya boleh punya 1 koneksi keluar
  const outgoing = new Map<string, number>();
  for (const conn of connections) {
    if (outgoing.has(conn.fromId)) {
      throw httpError(400, "Card hanya boleh punya 1 koneksi keluar");
    }
    outgoing.set(conn.fromId, 1);
  }

  return prisma.$transaction(async (tx) => {
    const existingCards = await tx.card.findMany({ where: { mapId } });
    const existingIds = new Set(existingCards.map((c) => c.id));

    const payloadIds = new Set(
      cards.filter((c) => c.id).map((c) => c.id as string)
    );

    // Card lama yang sudah tidak ada di payload -> hapus (+ connection-nya)
    const idsToDelete = [...existingIds].filter((id) => !payloadIds.has(id));
    if (idsToDelete.length > 0) {
      await tx.connection.deleteMany({
        where: {
          mapId,
          OR: [{ fromId: { in: idsToDelete } }, { toId: { in: idsToDelete } }],
        },
      });
      await tx.card.deleteMany({ where: { id: { in: idsToDelete } } });
    }

    // clientId -> id final di DB
    const idMap = new Map<string, string>();

    for (const c of cards) {
      if (c.id && existingIds.has(c.id)) {
        await tx.card.update({
          where: { id: c.id },
          data: { text: c.text, column: c.column as any },
        });
        idMap.set(c.clientId, c.id);
      } else {
        const created = await tx.card.create({
          data: { text: c.text, column: c.column as any, mapId },
        });
        idMap.set(c.clientId, created.id);
      }
    }

    // Replace seluruh connection map ini dengan hasil resolve dari payload
    await tx.connection.deleteMany({ where: { mapId } });

    const resolvedConnections = connections
      .map((conn) => ({
        fromId: idMap.get(conn.fromId) ?? conn.fromId,
        toId: idMap.get(conn.toId) ?? conn.toId,
      }))
      .filter((c) => c.fromId && c.toId);

    if (resolvedConnections.length > 0) {
      await tx.connection.createMany({
        data: resolvedConnections.map((c) => ({ ...c, mapId })),
      });
    }

    const result = await tx.map.findUnique({
      where: { id: mapId },
      include: mapInclude,
    });

    return normaliseMap(result);
  });
};