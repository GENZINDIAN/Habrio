// What the chat decided, in words: shared by the AI log and the test chat.
export const PATHS = { info: 'Information', booking: 'Booking', gate: 'Before the paths' };
export const INTENTS = { know: 'Wants to know', do: 'Wants it done', explore: 'Exploring', other: 'Something else' };
export const STEPS = {
  answer: 'Answered', ask_provider: 'Asked which provider', ask_details: 'Asked for details', offer: 'Offered to book', open_card: 'Opened the card', show_now: 'Showed it at once', escalate: 'Took it further',
};
export const REASONS = {
  all_necessary_known: 'everything necessary is known', necessary_missing: 'a necessary detail is missing', go_ahead: 'the resident asked to book; what is missing is marked on it', go_ahead_complete: 'the resident asked to book', cap_reached: 'asked often enough',
  asked_twice: 'asked twice already', card_updated: 'the card changed', card_shown: 'the card is on screen', cart_ready: 'the cart is ready', shows_at_once: 'this kind shows at once',
  need_unclear: 'the need is not clear yet', provider_unclear: 'two or more providers fit', nothing_fits: 'no provider fits', not_offered: 'Habrio does not offer it', info_question: 'a question about the service',
  facts_only: 'answered only from known facts', exploring: 'talking it through', about_habrio: 'about Habrio', greeting: 'a greeting', status: 'asked about a request', out_of_scope: 'outside Habrio',
  offer_declined: 'declined the offer', wants_person: 'asked for a person', still_lost: 'still not understood', emergency: 'an emergency', crash: 'something went wrong', called_off: 'no longer needed', thanks: 'the resident said thanks', not_feasible: 'an Assistant cannot do this', nothing_waiting: 'nothing was waiting', places_shown: 'the places are on screen', stores_shown: 'the stores are on screen', working_it_out: 'not sure yet: helping them work it out; the booking stays as it was', card_reopened: 'asked for the card again', asked_while_booking: 'a question while booking; the booking stays as it was',
};
export const LADDER = { 1: 'the AI did not answer, so keywords and fixed questions were used', 2: 'still unclear, so the likeliest provider was taken', 3: 'offered a custom request', 4: 'passed to a person' };
const COLOURS = { open_card: 'ok', show_now: 'ok', ask_provider: 'ask', ask_details: 'ask', escalate: 'out' };

const words = (map, k) => map[k] || String(k || '').replace(/_/g, ' ');

/** One decision: "Booking · Opened the card: everything necessary is known". */
export function Decision({ t }) {
  return (
    <div className="decision">
      <span className={`lvl ${COLOURS[t.step] || ''}`}>{words(STEPS, t.step)}</span> {words(REASONS, t.step_reason)}
      <span className="muted"> · {words(PATHS, t.path)}{t.intent && t.path !== 'gate' ? ` · ${words(INTENTS, t.intent)}` : ''}{t.questions_asked ? ` · ${t.questions_asked} question${t.questions_asked === 1 ? '' : 's'} so far` : ''}{t.ladder_step > 1 ? ` · fallback step ${t.ladder_step}: ${LADDER[t.ladder_step]}` : ''}</span>
    </div>
  );
}
