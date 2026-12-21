// What Habrio does when something fails. A fixed ladder, never an open-ended AI step: one step per turn, only upwards,
// and every step ends somewhere useful for the resident.
//   1 retry     a model call failed (gemini.js has already tried twice): carry on with keywords and fixed questions
//   2 broaden   still unclear who should do it after the one question: take the best candidate; the card settles the rest
//   3 custom    nothing in the catalogue fits: offer to have a Habrio Assistant arrange it
//   4 human     the resident asks for a person, or it keeps failing: a request for an Assistant to call them

/**
 * @param {'ai_failed'|'provider_unclear'|'no_fit'|'still_lost'|'wants_person'} failure
 * @param {{candidates?: Array<{pc: string}>, step?: number}} at  the candidates so far, and the last step taken for this need
 * @returns {{step: number, action: 'keywords'|'broaden'|'custom_offer'|'human', pc?: string}}
 */
export function ladder(failure, { candidates = [], step = 0 } = {}) {
  if (failure === 'wants_person' || step >= 3) return { step: 4, action: 'human' };
  if (failure === 'ai_failed' && step < 1) return { step: 1, action: 'keywords' };
  if (failure === 'provider_unclear' && candidates[0]?.pc && step < 2) return { step: 2, action: 'broaden', pc: candidates[0].pc };
  return { step: 3, action: 'custom_offer' };
}
