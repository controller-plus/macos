// "Paired once, paired for good": a remembered phone leaves only by Remove or Forget. This is
// the one bound on how many are kept (a record is about 200 bytes), shared by the pairing store
// and by everything saved per phone (its layout choice, its layout approval, its controller
// choice), so none of them runs out before the others. New pairings at capacity are refused;
// existing pairings are never evicted.
export const MAX_REMEMBERED_PHONES = 512;
