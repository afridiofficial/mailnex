// Stage 2 API: pilot pack, reply training, sales assets, planning.
// All auth-protected by the phase.ts hook (401 unauthenticated). Training has
// no send path; the pilot pack creates a draft only; assets are downloads.
import { pilotPack, planningState, salesAssets, savePlanner, saveRunbook,
  saveSignature, submitTraining, trainingState } from "@ces/core";

const wrap = (fn: (req: any, reply: any) => Promise<any>) => async (req: any, reply: any) => {
  try { return await fn(req, reply); }
  catch (e: any) {
    if (e?.status) return reply.code(e.status).send({ error: e.message, code: e.code });
    throw e;
  }
};

export async function registerStage2(app: any) {
  app.get("/api/pilot/pack", wrap(async () => pilotPack()));
  app.post("/api/pilot/pack", wrap(async () => pilotPack())); // idempotent ensure
  app.put("/api/pilot/runbook", wrap(async (req: any) =>
    saveRunbook(Array.isArray(req.body?.checked) ? req.body.checked : [])));
  app.get("/api/training", wrap(async () => trainingState()));
  app.post("/api/training/:scenarioId/submit", wrap(async (req: any) =>
    submitTraining(String(req.params.scenarioId),
      { choiceId: req.body?.choiceId, text: req.body?.text })));
  app.get("/api/assets", wrap(async (req: any) => salesAssets(req.query?.offerId)));
  app.get("/api/assets/landing.html", wrap(async (req: any, reply: any) => {
    const a = await salesAssets(req.query?.offerId);
    return reply.type("text/html").header("content-disposition",
      `attachment; filename="${a.landingFilename}"`).send(a.landingHtml);
  }));
  app.put("/api/assets/signature", wrap(async (req: any) => saveSignature(req.body ?? {})));
  app.get("/api/planning", wrap(async () => planningState()));
  app.put("/api/planning", wrap(async (req: any) => savePlanner(req.body ?? {})));
}
