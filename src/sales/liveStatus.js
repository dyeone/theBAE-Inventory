// Which plants can go on a live: in stock — available, listed, or in
// acclimation (plants in acclimation are for sale too, 2026-12). One rule for
// the Pre Sale lineup, the Lineup builder and the For Sale tab's sale events;
// the server's copy is api/_lib/pool.js EVENT_STATUSES.
export const LIVE_STATUSES = ['available', 'listed', 'acclimated'];

export const canGoLive = (status) => LIVE_STATUSES.includes(status);
