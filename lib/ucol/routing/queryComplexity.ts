const TECHNICAL_TERMS = /\b(api|sdk|oauth|jwt|vector|embedding|neural|gradient|transformer|llm|nlp|http|rest|graphql|supabase|postgres)\b/gi

/**
 * Compute query complexity score [0, 1].
 * Based on token count, sentence nesting, and technical term density.
 */
export function queryComplexity(query: string): number {
  const tokens = query.split(/\s+/).length
  const tokenScore = Math.min(1, tokens / 100)

  // Nested clause count (heuristic: count conjunctions + subordinators)
  const clauseMarkers = (query.match(/\b(that|which|where|when|because|if|although|however|therefore|while|whereas)\b/gi) ?? []).length
  const clauseScore = Math.min(1, clauseMarkers / 5)

  // Technical term density
  const techTerms = (query.match(TECHNICAL_TERMS) ?? []).length
  const techScore = Math.min(1, techTerms / 5)

  return (tokenScore * 0.4 + clauseScore * 0.3 + techScore * 0.3)
}
