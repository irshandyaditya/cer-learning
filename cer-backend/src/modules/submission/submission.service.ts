import prisma from "../../config/prisma";

export const submitAnswer = async (userId: string, mapId: string, answers: any[]) => {
    const submission = await prisma.submission.create({
        data: {
        userId,
        mapId,
        },
    });

    await prisma.answerConnection.createMany({
        data: answers.map(a => ({
        ...a,
        submissionId: submission.id,
        })),
    });

    return submission;
};

// Menghitung breakdown skor per tahap (Claim→Evidence dan Evidence→Reasoning)
// berdasarkan kolom kartu asal (fromId) tiap koneksi.
export const buildBreakdown = (
    teacherConnections: { fromId: string; toId: string; from: { column: string } }[],
    correctAnswers: { fromId: string; toId: string }[]
) => {
    const ceTeacher = teacherConnections.filter(tc => tc.from.column === "CLAIM");
    const erTeacher = teacherConnections.filter(tc => tc.from.column === "EVIDENCE");

    const isIn = (list: { fromId: string; toId: string }[], ans: { fromId: string; toId: string }) =>
        list.some(tc => tc.fromId === ans.fromId && tc.toId === ans.toId);

    const ceCorrect = correctAnswers.filter(ca => isIn(ceTeacher, ca)).length;
    const erCorrect = correctAnswers.filter(ca => isIn(erTeacher, ca)).length;

    const pct = (correct: number, total: number) =>
        total === 0 ? 0 : Math.round((correct / total) * 100);

    return {
        claimEvidence: {
            correct: ceCorrect,
            total: ceTeacher.length,
            percentage: pct(ceCorrect, ceTeacher.length),
        },
        evidenceReasoning: {
            correct: erCorrect,
            total: erTeacher.length,
            percentage: pct(erCorrect, erTeacher.length),
        },
    };
};

export const calculateScore = async (submissionId: string, mapId: string) => {
    const teacherConnections = await prisma.connection.findMany({
        where: { mapId },
        include: { from: true },
    });

    const studentAnswers = await prisma.answerConnection.findMany({
        where: { submissionId },
    });

    const correctAnswers: { fromId: string; toId: string }[] = [];

    for (const ans of studentAnswers) {
        const match = teacherConnections.find(
            tc => tc.fromId === ans.fromId && tc.toId === ans.toId
        );
        if (match) correctAnswers.push({ fromId: ans.fromId, toId: ans.toId });
    }

    const score =
        teacherConnections.length === 0
        ? 0
        : (correctAnswers.length / teacherConnections.length) * 100;

    const breakdown = buildBreakdown(teacherConnections, correctAnswers);

    await prisma.submission.update({
        where: { id: submissionId },
        data: { score },
    });

    return { score, correctAnswers, breakdown };
};
export const getMyResult = async (userId: string, mapId: string) => {
    const submission = await prisma.submission.findFirst({
        where: { userId, mapId },
        include: { answers: true },
        orderBy: { submittedAt: "desc" },
    });

    if (!submission) return null;

    const teacherConnections = await prisma.connection.findMany({
        where: { mapId },
        include: { from: true },
    });

    const correctAnswers: { fromId: string; toId: string }[] = [];
    for (const ans of submission.answers) {
        const match = teacherConnections.find(
            tc => tc.fromId === ans.fromId && tc.toId === ans.toId
        );
        if (match) correctAnswers.push({ fromId: ans.fromId, toId: ans.toId });
    }

    const breakdown = buildBreakdown(teacherConnections, correctAnswers);

    return {
        score: submission.score ?? 0,
        correctAnswers,
        breakdown,
        answers: submission.answers.map(a => ({ fromId: a.fromId, toId: a.toId })),
    };
};