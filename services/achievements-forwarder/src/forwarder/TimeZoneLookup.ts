/**
 * Port for "give me this user's time zone from progress". Used to
 * decorate `workout.logged.v1` events with the user's IANA zone so
 * the achievements Worker can resolve the correct local date for
 * days-in-a-row streak badges.
 *
 * Production implementation signs a request to the progress
 * service's `/internal/progress/today/{userId}` route with SigV4;
 * tests supply an in-memory fake. A lookup failure MUST return
 * `null`: the forwarder's contract is that the event is forwarded
 * even if the zone cannot be read.
 */
export interface TimeZoneLookup {
  lookup(userId: string): Promise<string | null>;
}
