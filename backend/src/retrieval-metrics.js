export function scoreRetrieval(cases, retrievedById, k) {
  const answerable = cases.filter((item) => item.expectIds.length > 0)
  let hits = 0
  let reciprocal = 0
  for (const item of answerable) {
    const got = (retrievedById[item.id] || []).slice(0, k)
    if (item.expectIds.some((id) => got.includes(id))) hits += 1
    const rank = got.findIndex((id) => item.expectIds.includes(id))
    if (rank >= 0) reciprocal += 1 / (rank + 1)
  }
  const silent = cases.filter((item) => item.expectIds.length === 0)
  let abstentions = 0
  let falseHits = 0
  for (const item of silent) {
    const got = retrievedById[item.id] || []
    if (got.length === 0) abstentions += 1
    else falseHits += 1
  }
  return {
    k,
    answerable: answerable.length,
    recallAtK: answerable.length ? hits / answerable.length : null,
    mrr: answerable.length ? reciprocal / answerable.length : null,
    unanswerable: silent.length,
    abstentions,
    falseHits,
  }
}
