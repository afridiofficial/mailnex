// Offers API (Stage 1, 12 Dec 2026): first-class editable offers.
// Auth: the phase.ts hook covers every /api/* route here (401 unauthenticated);
// /api/booking/* stays public and gains no writes. Old settings routes
// (GET/POST/PATCH/DELETE /api/offers) keep their shapes; the rest is additive.
import { archiveOffer, createOffer, defaultOffer, deleteOffer, duplicateOffer,
  getOffer, getOfferVersion, listOffers, listOfferVersions, offerCompleteness,
  offerUsage, previewOffer, publicOffer, setDefaultOffer, updateOffer,
  whatAmISelling } from "@ces/core";

const wrap = (fn: (req: any, reply: any) => Promise<any>) => async (req: any, reply: any) => {
  try { return await fn(req, reply); }
  catch (e: any) {
    if (e?.status) return reply.code(e.status).send({ error: e.message, code: e.code });
    throw e;
  }
};

export async function registerOffers(app: any) {
  app.get("/api/offers", wrap(async (req: any) => {
    const q = req.query ?? {};
    const offers = await listOffers({ status: q.status, kind: q.kind, q: q.q,
      includeArchived: ["1", "true"].includes(String(q.includeArchived)) || q.status === "archived" });
    const withUsage = await Promise.all(offers.map(async (o: any) =>
      ({ ...o, usage: await offerUsage(o.id) })));
    return { offers: withUsage, defaultOfferId: offers.find((o: any) => o.isDefault)?.id ?? null };
  }));
  app.get("/api/offers/default", wrap(async () => {
    const o = await defaultOffer();
    return { offer: o ? publicOffer(o) : null,
      note: o ? "The offer new campaigns start from." : "No default offer set." };
  }));
  app.get("/api/offers/what-am-i-selling", wrap(async () => whatAmISelling()));
  // Builder data: selectable offers (active first-class, drafts named as such).
  app.get("/api/campaigns/builder-data", wrap(async () => {
    const offers = await listOffers({});
    return { offers, defaultOfferId: offers.find((o: any) => o.isDefault)?.id ?? null,
      note: "Pick an active, complete offer; launch blocks draft/archived/expired/incomplete offers." };
  }));
  app.get("/api/offers/:id", wrap(async (req: any) => {
    const o = await getOffer(String(req.params.id));
    return { ...publicOffer(o), usage: await offerUsage(o.id) };
  }));
  app.post("/api/offers", wrap(async (req: any, reply: any) => {
    try { return await createOffer(req.body ?? {}, "owner"); }
    catch (e: any) { return reply.code(e.status ?? 400).send({ error: e.message, code: e.code }); }
  }));
  app.patch("/api/offers/:id", wrap(async (req: any) => updateOffer(String(req.params.id), req.body ?? {}, "owner")));
  app.put("/api/offers/:id", wrap(async (req: any) => updateOffer(String(req.params.id), req.body ?? {}, "owner")));
  app.post("/api/offers/:id/duplicate", wrap(async (req: any) =>
    duplicateOffer(String(req.params.id), "owner", req.body?.name)));
  app.post("/api/offers/:id/archive", wrap(async (req: any) => archiveOffer(String(req.params.id), "owner")));
  app.post("/api/offers/:id/set-default", wrap(async (req: any) => setDefaultOffer(String(req.params.id), "owner")));
  app.delete("/api/offers/:id", wrap(async (req: any) =>
    deleteOffer(String(req.params.id), { confirm: req.body?.confirm === true
      || ["1", "true"].includes(String(req.query?.confirm)) }, "owner")));
  app.get("/api/offers/:id/versions", wrap(async (req: any) => listOfferVersions(String(req.params.id))));
  app.get("/api/offers/:id/versions/:version", wrap(async (req: any) =>
    getOfferVersion(String(req.params.id), Math.floor(Number(req.params.version)))));
  app.get("/api/offers/:id/preview", wrap(async (req: any) => {
    const o = await getOffer(String(req.params.id));
    return previewOffer(o, { store: req.query?.store, firstName: req.query?.firstName });
  }));
  app.post("/api/offers/:id/preview", wrap(async (req: any) => {
    const o = await getOffer(String(req.params.id));
    return previewOffer(o, { store: req.body?.store, firstName: req.body?.firstName });
  }));
  const validate = async (req: any) => {
    const o = await getOffer(String(req.params.id));
    const c = offerCompleteness(o);
    return { offerId: o.id, name: o.name, status: o.status, version: o.version, ...c,
      guaranteeLint: c.warnings.filter((w) => /guarantee|absolute/i.test(w)) };
  };
  app.get("/api/offers/:id/validate", wrap(validate));
  app.post("/api/offers/:id/validate", wrap(validate));
}
